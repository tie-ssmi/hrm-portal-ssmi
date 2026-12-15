/**
 * One-time import of the old SSMI Stock Google Sheets into Firestore
 * (collections used by functions/src/stock.ts and the React portal).
 *
 * Source A — read the Google Sheet directly (recommended):
 *   Share the spreadsheet (Viewer) with the service account's client_email, then
 *   node scripts/import-stock.js <service-account.json> --sheet <spreadsheet id or URL> --dry-run
 *   (needs the Google Sheets API enabled on the service account's project)
 *
 * Source B — a JSON file from exportStockJson()
 *   (ssmi-portal-react/apps-script/export-stock-json.gs):
 *   node scripts/import-stock.js <service-account.json> <export.json> --dry-run
 *
 * Drop --dry-run to actually write.
 *
 * Re-runnable: every document gets a deterministic id, so a second run
 * overwrites instead of duplicating.
 *
 * --reset  first DELETES everything in stock_products, stock_requests,
 *          stock_logs and stock_feedback, so Firestore becomes an exact copy of
 *          the export (use it for the final import on go-live day - it removes
 *          test requests and anything written since the previous import).
 *
 * --copy-images  copy product images and restock proofs from Google Drive into
 *          Firebase Storage (stock-products/<uuid>.<ext>, stock-proofs/<reqId>/<uuid>.<ext>)
 *          and store the Storage download URLs instead of Drive links. The uuid is
 *          derived from the Drive file id, so re-runs reuse files instead of re-uploading.
 *
 * --since YYYY-MM-DD [--until YYYY-MM-DD]  CATCH-UP mode, for requests made in the old
 *          system AFTER the switch-over (e.g. someone still used the old Web App):
 *          only Requests dated in that range (Vientiane dates, inclusive) are copied;
 *          products, logs and feedback are NOT touched; a req_id that already exists in
 *          Firestore is skipped (never overwritten). Because the old system only changed
 *          the sheet, stock in Firestore is adjusted like the new system would have:
 *            Completed (withdraw) -> stock - qty,  Restock (approved restock) -> stock + qty;
 *          other statuses (Pending..., Rejected..., Cancelled) are copied without stock moves
 *          (a Pending one can then be approved in the new system, which moves stock then).
 *          A request whose product is missing or whose stock would go below 0 is skipped
 *          and listed. --no-stock copies the requests without changing any stock.
 *          Example (4 Dec 2026):
 *            node scripts/import-stock.js <sa.json> --sheet <id|url> --since 2026-12-04 --dry-run
 *
 * Get service account: Firebase Console -> Project Settings -> Service Accounts -> Generate new private key
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
// firebase-admin is installed under functions/ in this repo.
const req = (() => {
  try {
    require.resolve('firebase-admin')
    return require
  } catch {
    return require('module').createRequire(path.join(__dirname, '..', 'functions', 'package.json'))
  }
})()
const admin = req('firebase-admin')
const { getStorage, getDownloadURL } = req('firebase-admin/storage')

const argv = process.argv.slice(2).map((a) => a.trim())
const VALUE_FLAGS = ['--sheet', '--since', '--until']
const flagValue = (f) => (argv.indexOf(f) >= 0 ? argv[argv.indexOf(f) + 1] ?? '' : '')
const SHEET = flagValue('--sheet').replace(/^.*\/spreadsheets\/d\/([^/?#]+).*$/, '$1')
const SINCE = flagValue('--since')
const UNTIL = flagValue('--until') || (SINCE ? '9999-12-31' : '')
const NO_STOCK = argv.includes('--no-stock')
const [saPath, jsonPath] = argv.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(argv[i - 1]))
const DRY = argv.includes('--dry-run')
const RESET = argv.includes('--reset')
const COPY_IMAGES = argv.includes('--copy-images')
const COLLECTIONS = ['stock_products', 'stock_requests', 'stock_logs', 'stock_feedback']
if (!saPath || (!jsonPath && !SHEET)) {
  console.error('Usage: node scripts/import-stock.js <service-account.json> (--sheet <id|url> | <export.json>) [--dry-run] [--reset] [--copy-images]')
  console.error('   or: node scripts/import-stock.js <service-account.json> (--sheet <id|url> | <export.json>) --since YYYY-MM-DD [--until YYYY-MM-DD] [--no-stock] [--dry-run]')
  process.exit(1)
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
if (SINCE && (!DAY_RE.test(SINCE) || !DAY_RE.test(UNTIL) || UNTIL < SINCE)) {
  console.error('--since / --until must be dates like 2026-12-04 (until >= since).')
  process.exit(1)
}
if (SINCE && (RESET || COPY_IMAGES)) {
  console.error('--since cannot be combined with --reset or --copy-images.')
  process.exit(1)
}

const serviceAccount = require(path.resolve(saPath))
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  storageBucket: `${serviceAccount.project_id}.firebasestorage.app`,
})
const db = admin.firestore()

// ------------------------------------------------------------ Drive images -> Firebase Storage

/** Drive file id from a share link / thumbnail link / bare id; null for anything else. */
function driveId(u) {
  const s = String(u ?? '').trim()
  const m = s.match(/\/file\/d\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/)
  if (m) return m[1]
  return /^[\w-]{20,}$/.test(s) ? s : null
}

/** Stable UUID (v5-style, SHA-1) for a Drive file, so re-runs reuse the same object name. */
function uuidFor(key) {
  const h = crypto.createHash('sha1').update(`ssmi-stock:${key}`).digest()
  h[6] = (h[6] & 0x0f) | 0x50
  h[8] = (h[8] & 0x3f) | 0x80
  const x = h.subarray(0, 16).toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic' }

async function downloadDrive(id) {
  for (const url of [
    `https://drive.google.com/uc?export=download&id=${id}`,
    `https://drive.google.com/thumbnail?id=${id}&sz=w1600`,
  ]) {
    try {
      const r = await fetch(url, { redirect: 'follow' })
      const type = (r.headers.get('content-type') || '').split(';')[0]
      if (r.ok && type.startsWith('image/')) return { type, buf: Buffer.from(await r.arrayBuffer()) }
    } catch {
      /* try the next url */
    }
  }
  return null
}

/** Copies one Drive file to `${folder}/<uuid>.<ext>` (skips if already there); returns its download URL. */
async function copyToStorage(id, folder) {
  const bucket = getStorage().bucket()
  const uuid = uuidFor(`${folder}/${id}`)
  const [existing] = await bucket.getFiles({ prefix: `${folder}/${uuid}.` })
  if (existing.length) return getDownloadURL(existing[0])
  const img = await downloadDrive(id)
  if (!img) return null
  const file = bucket.file(`${folder}/${uuid}.${EXT[img.type] || 'jpg'}`)
  await file.save(img.buf, {
    contentType: img.type,
    resumable: false,
    metadata: { cacheControl: 'public, max-age=31536000', metadata: { firebaseStorageDownloadTokens: crypto.randomUUID(), driveId: id } },
  })
  return getDownloadURL(file)
}

/** Runs `fn` over `items` with at most `n` in flight. */
async function pool(items, n, fn) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++])
  }))
}

/** Rewrites product.image / request.proofUrls from Drive links to Firebase Storage URLs. */
async function copyImages(products, requests) {
  const jobs = new Map() // `${folder}|${driveId}` -> { folder, id }
  const add = (folder, u) => {
    const id = driveId(u)
    if (id) jobs.set(`${folder}|${id}`, { folder, id })
  }
  products.forEach((p) => add('stock-products', p.data.image))
  requests.forEach((r) => r.data.proofUrls.forEach((u) => add(`stock-proofs/${r.docId}`, u)))
  console.log(`images: ${jobs.size} distinct Drive file(s) to copy${DRY ? ' (dry run - nothing copied)' : ''}`)
  if (DRY || !jobs.size) return

  const urlOf = new Map()
  const failed = []
  let done = 0
  await pool([...jobs.entries()], 8, async ([key, { folder, id }]) => {
    try {
      const url = await copyToStorage(id, folder)
      if (url) urlOf.set(key, url)
      else failed.push(id)
    } catch (e) {
      failed.push(`${id} (${e.message})`)
    }
    process.stdout.write(`  ${++done}/${jobs.size}\r`)
  })
  console.log()

  const swap = (folder, u) => urlOf.get(`${folder}|${driveId(u)}`) ?? u
  products.forEach((p) => (p.data.image = swap('stock-products', p.data.image)))
  requests.forEach((r) => (r.data.proofUrls = r.data.proofUrls.map((u) => swap(`stock-proofs/${r.docId}`, u))))
  console.log(`images: ${urlOf.size} copied/reused, ${failed.length} failed (kept as Drive links)`)
  if (failed.length) console.log('  failed:', failed.slice(0, 20).join(', '))
}

// ------------------------------------------------------------ Google Sheets source

/** OAuth token for the service account with the Sheets read-only scope (signed JWT, no extra deps). */
async function sheetsToken() {
  const crypto = require('crypto')
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(serviceAccount.private_key, 'base64url')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  })
  if (!res.ok) throw new Error(`Token request failed: ${res.status} ${await res.text()}`)
  return (await res.json()).access_token
}

let SHEET_TZ = 'Asia/Vientiane'

/** Reads Products / Requests / SystemLogs / Feedbacks tabs as row objects (header row = keys). */
async function readSpreadsheet(id) {
  const token = await sheetsToken()
  const api = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`
  const get = async (url) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (r.ok) return r.json()
    const body = await r.text()
    if (r.status === 403 && body.includes('SERVICE_DISABLED')) {
      throw new Error(`Google Sheets API is disabled for this project. Enable it, wait a minute, retry:\n  https://console.cloud.google.com/apis/library/sheets.googleapis.com?project=${serviceAccount.project_id}`)
    }
    if (r.status === 403 || r.status === 404) {
      throw new Error(`Cannot open the spreadsheet (${r.status}). Share it (Viewer) with:\n  ${serviceAccount.client_email}`)
    }
    throw new Error(`Sheets API ${r.status}: ${body}`)
  }
  const meta = await get(`${api}?fields=properties(title,timeZone),sheets.properties.title`)
  SHEET_TZ = meta.properties.timeZone || SHEET_TZ
  const titles = meta.sheets.map((s) => s.properties.title)
  console.log(`Spreadsheet "${meta.properties.title}" (time zone ${SHEET_TZ}), tabs: ${titles.join(', ')}`)
  const wanted = { products: 'Products', requests: 'Requests', logs: 'SystemLogs', feedbacks: 'Feedbacks' }
  const present = Object.entries(wanted).filter(([, t]) => titles.includes(t))
  for (const [, t] of Object.entries(wanted)) if (!titles.includes(t)) console.warn(`  ! tab "${t}" not found - skipped`)
  const qs = present.map(([, t]) => `ranges=${encodeURIComponent(`'${t}'`)}`).join('&')
  const batch = await get(`${api}/values:batchGet?${qs}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`)
  const out = { exportedAt: `live sheet ${new Date().toISOString()}`, products: [], requests: [], logs: [], feedbacks: [] }
  batch.valueRanges.forEach((vr, n) => {
    const [header = [], ...rows] = vr.values ?? []
    out[present[n][0]] = rows
      .filter((row) => row.some((c) => c !== '' && c != null))
      .map((row) => Object.fromEntries(header.map((h, i) => [String(h).trim(), row[i] ?? ''])))
  })
  return out
}

/** Milliseconds `tz` is ahead of UTC at instant `ts`. */
function tzOffset(tz, ts) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(ts))
      .map((x) => [x.type, x.value]),
  )
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000
}

/** Sheets date serial (days since 1899-12-30, spreadsheet-local) -> epoch ms. */
function serialToTs(v) {
  const local = Math.round((v - 25569) * 86400000)
  return local - tzOffset(SHEET_TZ, local)
}

const str = (v) => String(v ?? '').trim()
const num = (v) => Number(String(v ?? '').replace(/[^0-9.-]+/g, '')) || 0
// Must match productDocId() in functions/src/stock.ts
const productDocId = (branch, code) => `${branch}__${code}`.replace(/\//g, '_')

/** Sheet dates are "yyyy-MM-dd HH:mm:ss" in GMT+7 (getSheetData); also accepts ISO / dd/MM/yyyy. */
function toTs(v) {
  const s = str(v)
  if (!s) return 0
  // Explicit zone (ISO "...Z" / "+07:00"): trust it.
  if (/T.*(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s)) return Date.parse(s) || 0
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (m) return Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}+07:00`)
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) {
    const p = (x) => String(x || 0).padStart(2, '0')
    return Date.parse(`${m[3]}-${p(m[2])}-${p(m[1])}T${p(m[4])}:${p(m[5])}:${p(m[6])}+07:00`)
  }
  const t = Date.parse(s)
  return Number.isNaN(t) ? 0 : t
}

// ------------------------------------------------------------ old Stock names -> HRM names
// HRM is the source of truth. Keep in sync with DEPARTMENTS_LPB / UNIT_PREFIX in
// ssmi-portal-react/src/features/stock/permissions.ts.

const normalizeLao = (s) =>
  String(s ?? '').replace(/ໍ້າ/g, '້ຳ').replace(/ໍາ/g, 'ຳ').replace(/\s+/g, ' ').trim()

/** Same name everywhere. */
const DEPT_RENAME = {
  'ໜ່ວຍງານອະນາໄມ': 'ແມ່ບ້ານ',
  'ຄະນະກວດກາພາຍໃນ': 'ພະແນກກວດກາ',
  'ພະແນກສີນເຊື່ອ (ລັດ)': 'ພະແນກສິນເຊື່ອ ລັດ',
  'ພະແນກສິນເຊື່ອ (ລັດ)': 'ພະແນກສິນເຊື່ອ ລັດ',
  'ພະແນກສິນເຊື່ອ (ຫຼັກຊັບ)': 'ພະແນກສິນເຊື່ອ ຫຼັກຊັບ',
  'ພະແນກອອກແບບການຕະຫຼາດ ແລະ ການສ້າງແບຣນ': 'ພະແນກສື່ສານການຕະຫຼາດ ແລະ ການສ້າງແບຣນ',
  'ພະແນກປະສົບການລູກຄ້າ-ວິເຄາະການຕະຫຼາດ': 'ພະແນກປະສົບການລູກຄ້າ ແລະ ວິເຄາະການຕະຫຼາດ',
}
/** Branch units: old short name -> HRM name without the "ຂະແໜງ"/"ໜ່ວຍງານ" prefix. */
const UNIT_RENAME = { 'ບໍລິການ': 'ບໍລິການ', 'ສິນເຊື່ອ': 'ສິນເຊື່ອ', 'ບັນຊີ': 'ບັນຊີ', 'ບໍລິຫານ-ບຸກຄະລາກອນ': 'ບໍລິຫານ - ບຸກຄະລາກອນ' }
const UNIT_PREFIX = {
  'ນະຄອນຫຼວງວຽງຈັນ': 'ຂະແໜງ',
  'ອຸດົມໄຊ': 'ຂະແໜງ',
  'ໄຊສົມບູນ': 'ຂະແໜງ',
  'ບໍ່ແກ້ວ': 'ໜ່ວຍງານ',
  'ຜົ້ງສາລີ': 'ໜ່ວຍງານ',
  'ຫຼວງນ້ຳທາ': 'ໜ່ວຍງານ',
  'ໄຊຍະບູລີ': 'ໜ່ວຍງານ',
}
const RENAMED = new Map()

/** Old Stock department (+ its branch) -> HRM department name. Unknown names are kept. */
function hrmDept(branch, dept) {
  const d = normalizeLao(dept)
  let out = DEPT_RENAME[d]
  if (!out && UNIT_RENAME[d] && UNIT_PREFIX[normalizeLao(branch)]) out = UNIT_PREFIX[normalizeLao(branch)] + UNIT_RENAME[d]
  out = out || d
  if (out !== d) RENAMED.set(`${d} @ ${branch} -> ${out}`, (RENAMED.get(`${d} @ ${branch} -> ${out}`) ?? 0) + 1)
  return out
}

/** A date cell from either source: Sheets serial number, or a date string. */
const anyTs = (v) => (typeof v === 'number' && v > 0 ? serialToTs(v) : toTs(v))

/** epoch ms -> "yyyy-MM-dd HH:mm:ss" in Vientiane (same text the Apps Script wrote). */
function sheetDate(ts) {
  const d = new Date(ts + 7 * 3600 * 1000).toISOString()
  return `${d.slice(0, 10)} ${d.slice(11, 19)}`
}

/** {month, year} in Vientiane time. */
function monthYear(ts) {
  const d = new Date(ts + 7 * 3600 * 1000)
  return { month: d.getUTCMonth() + 1, year: d.getUTCFullYear() }
}

function mapProduct(p) {
  const id = str(p.id)
  const branch = normalizeLao(p.Branch ?? p.branch)
  if (!id || !branch) return null
  return {
    docId: productDocId(branch, id),
    data: {
      id,
      name: str(p.name),
      category: str(p.category) || 'General',
      unit: str(p.unit),
      branch,
      stock: num(p.stock),
      image: str(p.Image ?? p.image),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
  }
}

function mapRequest(r) {
  const reqId = str(r.req_id)
  if (!reqId) return null
  let items = []
  try {
    items = JSON.parse(String(r.items_json ?? '[]'))
  } catch {
    /* keep empty */
  }
  items = (Array.isArray(items) ? items : []).map((i) => ({
    id: str(i.id),
    name: str(i.name),
    unit: str(i.unit),
    qty: Number(i.qty) || 0,
    ...(i.category ? { category: str(i.category) } : {}),
  }))
  const proof = Object.entries(r).find(([k, v]) => typeof v === 'string' && v.includes('drive.google.com') && !k.includes('json'))
  const rawDate = r.date ?? r.timestamp ?? r.Date
  const ts = anyTs(rawDate)
  const date = typeof rawDate === 'number' && ts ? sheetDate(ts) : str(rawDate)
  const status = str(r.status)
  const { month, year } = ts ? monthYear(ts) : { month: num(r.month), year: num(r.year) }
  return {
    docId: reqId.replace(/\//g, '_'),
    data: {
      req_id: reqId,
      type: status.includes('Restock') || reqId.startsWith('ADD') ? 'restock' : 'withdraw',
      status,
      branch: normalizeLao(r.Branch ?? r.branch),
      department: hrmDept(normalizeLao(r.Branch ?? r.branch), r.department),
      requester: str(r.requester),
      requesterUid: '',
      requesterEmail: '',
      items,
      head_comment: str(r.head_comment),
      wh_comment: str(r.wh_comment),
      proofUrls: proof ? String(proof[1]).split('\n').map((u) => u.trim()).filter(Boolean) : [],
      date,
      ts,
      month,
      year,
      importedFrom: 'sheets',
    },
  }
}

function mapLog(l, i) {
  const ts = anyTs(l.Timestamp ?? l.timestamp ?? l.Date ?? l.date)
  return {
    docId: `sheet-${String(i).padStart(7, '0')}`,
    data: {
      ts,
      user: str(l.User),
      email: '',
      role: str(l.Role),
      department: hrmDept(normalizeLao(l.Branch), l.Department),
      branch: normalizeLao(l.Branch),
      action: str(l.Action),
      details: str(l.Details),
      refId: str(l['Ref ID']) || '-',
      ip: str(l['IP Address']),
      isp: str(l.ISP),
      location: str(l.Location),
      speed: str(l['Speed/Type']),
      importedFrom: 'sheets',
    },
  }
}

function mapFeedback(f, i) {
  return {
    docId: `sheet-${String(i).padStart(6, '0')}`,
    data: {
      ts: anyTs(f.Timestamp),
      user: str(f.User),
      role: str(f.Role),
      department: hrmDept('', f.Department),
      context: str(f.Context),
      rating: num(f.Rating),
      comment: str(f.Comment),
      importedFrom: 'sheets',
    },
  }
}

async function write(collection, rows) {
  const seen = new Map()
  for (const r of rows) {
    if (seen.has(r.docId)) console.warn(`  ! duplicate ${collection}/${r.docId} - the later row wins`)
    seen.set(r.docId, r)
  }
  const list = [...seen.values()]
  console.log(`${collection}: ${list.length} document(s)${DRY ? ' (dry run)' : ''}`)
  if (DRY) {
    if (list[0]) console.log('  sample:', JSON.stringify(list[0].data).slice(0, 400))
    return
  }
  for (let i = 0; i < list.length; i += 400) {
    const batch = db.batch()
    for (const r of list.slice(i, i + 400)) batch.set(db.collection(collection).doc(r.docId), r.data)
    await batch.commit()
    process.stdout.write(`  ${Math.min(i + 400, list.length)}/${list.length}\r`)
  }
  console.log()
}

// ------------------------------------------------------------ catch-up (--since)

/** Copies old-system requests dated SINCE..UNTIL that Firestore does not have yet, moving stock. */
async function catchUp(data) {
  const day = (ts) => sheetDate(ts).slice(0, 10)
  const all = (data.requests ?? []).map(mapRequest).filter(Boolean)
  const undated = all.filter((r) => !r.data.ts)
  const picked = all.filter((r) => r.data.ts && day(r.data.ts) >= SINCE && day(r.data.ts) <= UNTIL)
  console.log(`catch-up ${SINCE} .. ${UNTIL === '9999-12-31' ? 'now' : UNTIL}: ${picked.length} old request(s) in range${NO_STOCK ? ' (--no-stock: stock unchanged)' : ''}`)
  if (undated.length) console.log(`  ! ${undated.length} request(s) without a readable date ignored: ${undated.slice(0, 10).map((r) => r.data.req_id).join(', ')}`)

  const done = { imported: [], exists: [], failed: [] }
  for (const r of picked) {
    const d = r.data
    const sign = NO_STOCK ? 0 : d.type === 'withdraw' && d.status === 'Completed' ? -1 : d.type === 'restock' && d.status === 'Restock' ? 1 : 0
    const label = `${d.req_id} ${d.date} ${d.requester} / ${d.department} @ ${d.branch} [${d.status}]`
    try {
      const res = await db.runTransaction(async (tx) => {
        const reqRef = db.collection('stock_requests').doc(r.docId)
        const prodRefs = sign ? d.items.map((i) => db.collection('stock_products').doc(productDocId(d.branch, i.id))) : []
        const [reqSnap, ...prodSnaps] = await tx.getAll(reqRef, ...prodRefs)
        if (reqSnap.exists) return { exists: true }
        const problems = []
        prodSnaps.forEach((p, n) => {
          const it = d.items[n]
          if (!p.exists) problems.push(`${it.name || it.id}: product not found in ${d.branch}`)
          else if (sign < 0 && Number(p.data().stock) < it.qty) problems.push(`${it.name}: stock ${p.data().stock} < ${it.qty}`)
        })
        if (problems.length) return { problems }
        const moves = prodSnaps.map((p, n) => ({ ref: p.ref, before: Number(p.data().stock), after: Number(p.data().stock) + sign * d.items[n].qty, name: d.items[n].name }))
        if (!DRY) {
          moves.forEach((m) => tx.update(m.ref, { stock: m.after, updatedAt: admin.firestore.FieldValue.serverTimestamp() }))
          tx.set(reqRef, { ...d, importedAt: admin.firestore.FieldValue.serverTimestamp() })
          tx.set(db.collection('stock_logs').doc(), {
            ts: Date.now(),
            at: admin.firestore.FieldValue.serverTimestamp(),
            user: 'System',
            email: '',
            role: '-',
            department: d.department,
            branch: d.branch,
            action: 'Import Old Request',
            details: `Copied from the old system (${d.status}, ${d.date})${moves.length ? ': ' + moves.map((m) => `${m.name} ${m.before}->${m.after}`).join(', ') : ''}`,
            refId: d.req_id,
            importedFrom: 'sheets',
          })
        }
        return { moves }
      })
      if (res.exists) done.exists.push(label)
      else if (res.problems) done.failed.push(`${label}\n      ${res.problems.join('\n      ')}`)
      else done.imported.push(`${label}${res.moves.length ? '\n      ' + res.moves.map((m) => `${m.name}: ${m.before} -> ${m.after}`).join('\n      ') : ''}`)
    } catch (e) {
      done.failed.push(`${label}\n      ${e.message}`)
    }
  }
  const show = (title, list) => list.length && console.log(`${title} (${list.length}):\n  ${list.join('\n  ')}`)
  show(DRY ? 'WOULD IMPORT' : 'IMPORTED', done.imported)
  show('already in the new system - skipped', done.exists)
  show('NOT imported - fix and re-run', done.failed)
  console.log(DRY ? 'Dry run finished - nothing written.' : 'Catch-up finished.')
}

async function run() {
  let data
  try {
    data = SHEET ? await readSpreadsheet(SHEET) : JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  } catch (e) {
    if (SHEET) {
      console.error(e.message)
      process.exit(1)
    }
    console.error(`Cannot read export JSON "${jsonPath}": ${e.message}`)
    console.error('Pass the ssmi-stock-export-*.json file downloaded after running exportStockJson() in Apps Script (not the .gs file).')
    process.exit(1)
  }
  if (!Array.isArray(data.products) || !Array.isArray(data.requests)) {
    console.error('This JSON is not a Stock export (missing products/requests).')
    process.exit(1)
  }
  console.log(`Export from ${data.exportedAt ?? '?'} -> project ${admin.app().options.credential.projectId ?? ''}`)
  if (SINCE) return catchUp(data)
  if (DRY) {
    // Values that must line up with HRM (workLocation.nameLo / department.department).
    const tally = (rows, key) => {
      const m = new Map()
      for (const r of rows) m.set(key(r) || '(empty)', (m.get(key(r) || '(empty)') ?? 0) + 1)
      return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`).join(', ')
    }
    const reqs = (data.requests ?? []).map(mapRequest).filter(Boolean).map((r) => r.data)
    console.log('--- check against HRM ---')
    console.log('product branches:', tally((data.products ?? []).map(mapProduct).filter(Boolean).map((p) => p.data), (p) => p.branch))
    console.log('request branches:', tally(reqs, (r) => r.branch))
    console.log('request departments:', tally(reqs, (r) => r.department))
    console.log('request statuses:', tally(reqs, (r) => r.status))
    const noDate = reqs.filter((r) => !r.ts).map((r) => r.req_id)
    console.log(`requests without a readable date: ${noDate.length}${noDate.length ? ' -> ' + noDate.slice(0, 10).join(', ') : ''}`)
    const dates = reqs.filter((r) => r.ts).map((r) => r.ts).sort((a, b) => a - b)
    if (dates.length) console.log(`request date range: ${sheetDate(dates[0])} .. ${sheetDate(dates.at(-1))}`)
    console.log('-------------------------')
  }
  if (RESET) {
    for (const c of COLLECTIONS) {
      const n = (await db.collection(c).count().get()).data().count
      console.log(`reset ${c}: ${n} existing document(s) ${DRY ? 'would be deleted' : 'deleted'}`)
      if (!DRY && n) await db.recursiveDelete(db.collection(c))
    }
  }
  const products = (data.products ?? []).map(mapProduct).filter(Boolean)
  const requests = (data.requests ?? []).map(mapRequest).filter(Boolean)
  if (COPY_IMAGES) await copyImages(products, requests)
  await write('stock_products', products)
  await write('stock_requests', requests)
  await write('stock_logs', (data.logs ?? []).map(mapLog))
  await write('stock_feedback', (data.feedbacks ?? []).map(mapFeedback))
  console.log(DRY ? 'Dry run finished - nothing written.' : 'Import finished.')
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
