/**
 * Read-only: dump one employee's attendance record for one day, plus any audit
 * log entries that touched it — to answer "why does this check-in show the
 * wrong time / not_check_in?".
 *
 * Usage:
 *   node scripts/check-attendance-day.js <service-account.json> <YYYY-MM-DD> <name fragment | userUuid>
 *
 * Example:
 *   node scripts/check-attendance-day.js ./sa.json 2026-10-29 ສຸດາລິນ
 */

const admin = (() => {
  try {
    return require('firebase-admin')
  } catch {
    return require('../functions/node_modules/firebase-admin')
  }
})()
const path = require('path')

const [saPath, dateKey, who] = process.argv.slice(2)
if (!saPath || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey || '') || !who) {
  console.error('Usage: node scripts/check-attendance-day.js <service-account.json> <YYYY-MM-DD> <name|userUuid>')
  process.exit(1)
}

admin.initializeApp({ credential: admin.credential.cert(require(path.resolve(saPath))) })
const db = admin.firestore()

async function findEmployees() {
  const byId = await db.collection('employees').doc(who).get()
  if (byId.exists) return [{ id: byId.id, ...byId.data() }]
  const all = await db.collection('employees').get()
  return all.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((e) =>
      [e.firstNameLo, e.lastNameLo, e.firstNameEn, e.lastNameEn, e.firstName, e.lastName]
        .filter(Boolean)
        .some((n) => String(n).includes(who)),
    )
}

const SKIP = new Set(['employeeImage', 'checkInUserAgent', 'checkOutUserAgent'])

;(async () => {
  const emps = await findEmployees()
  if (emps.length === 0) {
    console.log('No employee matches', who)
    return
  }
  for (const e of emps) {
    const uuid = e.uuid || e.id
    console.log(`\n=== ${e.firstNameLo || ''} ${e.lastNameLo || ''} (${e.firstNameEn || ''} ${e.lastNameEn || ''}) uuid=${uuid}`)

    const snap = await db.collection('attendance').where('userUuid', '==', uuid).where('dateKey', '==', dateKey).get()
    if (snap.empty) console.log('  (no attendance doc with this userUuid + dateKey)')
    for (const d of snap.docs) {
      console.log(`  attendance/${d.id}`)
      const data = d.data()
      for (const k of Object.keys(data).sort()) {
        if (SKIP.has(k)) continue
        console.log(`    ${k}: ${JSON.stringify(data[k])}`)
      }
      console.log(`    checkInUserAgent: ${data.checkInUserAgent || '-'}`)
      console.log(`    checkOutUserAgent: ${data.checkOutUserAgent || '-'}`)

      const audits = await db.collection('auditLogs').where('targetId', '==', d.id).get()
      console.log(`  auditLogs for this doc: ${audits.size}`)
      for (const a of audits.docs) console.log('   ', JSON.stringify(a.data()))
    }

    // Docs for the same day stored under another id/date format
    const loose = await db.collection('attendance').where('userUuid', '==', uuid).get()
    const others = loose.docs.filter((d) => {
      const x = d.data()
      return (x.dateKey === dateKey || String(x.date || '').includes(dateKey.split('-').reverse().join('-'))) &&
        !snap.docs.some((s) => s.id === d.id)
    })
    for (const d of others) console.log(`  OTHER doc same day: attendance/${d.id}`, JSON.stringify({ date: d.data().date, dateKey: d.data().dateKey, checkInTime: d.data().checkInTime, status: d.data().status }))
  }
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
