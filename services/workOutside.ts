// ** third party
import { collection, deleteField, doc, getDocs, query, runTransaction, where, type DocumentData } from 'firebase/firestore'

// ** config / utils / types / hooks
import { db } from '@/lib/firebase'
import { getVientianeIsoDate } from '@/lib/server-time'
import type { SignatureStamp } from '@/types/signature'
import type {
  OffsiteEditChange,
  OffsiteEditHistoryEntry,
  OffsiteRequestDoc,
  WorkOutsideRecord,
} from '@/types/workOutside'

// ** services
import { logAudit } from '@/services/audit-log'
import { pickTodayOffsiteRequest } from '@/lib/offsite-today'
import {
  getOffsiteApprovalBlock,
  getOffsiteEditBlock,
  OFFSITE_EDIT_BLOCK_MESSAGE,
  OffsiteApprovalError,
  type OffsiteEditBlock,
  resolveOffsiteStatus,
  type OffsiteApprover,
} from '@/services/offsite-approval'

export async function fetchAllTodayOffsite(): Promise<OffsiteRequestDoc[]> {
  // Vientiane, not UTC — toISOString() still said yesterday until 07:00 local.
  const today = getVientianeIsoDate()

  // A request active today must not have ended yet — bound on endDate so this
  // doesn't download every approved offsite request the company has ever had.
  try {
    const snap = await getDocs(
      query(
        collection(db, 'workOutside'),
        where('status', '==', 'approved'),
        where('endDate', '>=', today),
      )
    )
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() } as OffsiteRequestDoc))
      .filter(r => r.startDate <= today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
  } catch {
    // Composite index missing/still building — fall back to the un-scoped scan.
    const snap = await getDocs(
      query(collection(db, 'workOutside'), where('status', '==', 'approved'))
    )
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() } as OffsiteRequestDoc))
      .filter(r => r.startDate <= today && r.endDate >= today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
  }
}

export async function fetchTodayOffsiteByWorkLocation(workLocationUid: string): Promise<OffsiteRequestDoc[]> {
  if (!workLocationUid) return []

  // Vientiane, not UTC — toISOString() still said yesterday until 07:00 local.
  const today = getVientianeIsoDate()
  const col = collection(db, 'workOutside')

  try {
    const snap = await getDocs(
      query(
        col,
        where('requester.workLocation.uuid', '==', workLocationUid),
        where('status', '==', 'approved'),
        where('endDate', '>=', today),
      ),
    )
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as OffsiteRequestDoc))
      .filter((r) => r.startDate <= today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
  } catch {
    const snap = await getDocs(
      query(col, where('requester.workLocation.uuid', '==', workLocationUid), where('status', '==', 'approved')),
    )
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() } as OffsiteRequestDoc))
      .filter((r) => r.startDate <= today && r.endDate >= today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
  }
}

type OffsiteApprovalEntry = WorkOutsideRecord['approvals'][number]

// The portal's ONLY write path for an offsite decision — the approval list and
// the detail page both call this. It fills the `departmentHead` slot; `hr` and
// `manager` are decided in the admin app.
//
// Everything is checked against the live document inside one transaction,
// because both pages act on a cached copy that can be stale:
//   - the requester may have cancelled since the page loaded — rejecting it
//     anyway overwrote `cancelled` and emailed them a rejection;
//   - notifyNewOffsiteRequest alerts BOTH approveBranch and approveDepartment
//     holders for the same slot, so two approvers can decide it at once, and the
//     second used to write its stale array over the first decision.
// Throws OffsiteApprovalError when the live document refuses; show it with
// offsiteApprovalErrorMessage.
export async function updateOffsiteApproval(params: {
  requestId: string
  decision: 'approved' | 'rejected'
  approver: OffsiteApprover
  reviewedBy: string
  rejectReason?: string
  // The approver's signature — stamped on approve only, never on reject.
  signature?: SignatureStamp
  actorRoleUuid?: string
  actorRoleName?: string
  workLocation?: { code?: string; nameLo?: string; uuid?: string }
}): Promise<void> {
  const {
    requestId, decision, approver, reviewedBy, rejectReason,
    signature, actorRoleUuid, actorRoleName, workLocation,
  } = params
  const action = decision === 'approved' ? 'offsite.request.approve' : 'offsite.request.reject'
  const ref = doc(db, 'workOutside', requestId)

  try {
    const { before, after, targetName } = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists()) throw new OffsiteApprovalError('not_found')

      const data = snap.data() as WorkOutsideRecord
      if (data.status !== 'pending') throw new OffsiteApprovalError('not_pending')

      const block = getOffsiteApprovalBlock(data, approver)
      if (block) throw new OffsiteApprovalError(block)

      // Null entries are kept in place, not compacted: the admin app addresses
      // hr / manager by array index ([1] / [2]).
      const approvals = (data.approvals ?? []) as (OffsiteApprovalEntry | null)[]
      const index = approvals.findIndex((a) => a?.role === 'departmentHead')
      // No slot used to fall through to `status = decision`, deciding the whole
      // request and skipping HR / manager. Refuse instead.
      if (index < 0) throw new OffsiteApprovalError('no_slot')
      if (approvals[index]?.decision !== 'pending') throw new OffsiteApprovalError('already_decided')

      const now = new Date().toISOString()
      const updatedApprovals = approvals.map((a, i) =>
        a && i === index
          ? {
              ...a,
              decision,
              reviewedBy,
              reviewedByUid: approver.uid,
              reviewedAt: now,
              ...(decision === 'approved' && signature ? { signature } : {}),
            }
          : a,
      )
      const status = resolveOffsiteStatus(updatedApprovals)

      const update: DocumentData = {
        approvals: updatedApprovals,
        updatedAt: now,
        updatedBy: reviewedBy,
        ...(status !== 'pending' ? { status } : {}),
        ...(decision === 'rejected' && rejectReason ? { rejectReason } : {}),
      }
      tx.update(ref, update)

      return {
        before: { status: data.status, approvals },
        after: update,
        targetName: data.requester?.fullNameLo || data.requester?.fullNameEn,
      }
    })

    await logAudit({
      action,
      actorUid: approver.uid,
      actorName: reviewedBy,
      actorRoleUuid: actorRoleUuid ?? '',
      actorRoleName,
      workLocation,
      targetType: 'workOutside',
      targetId: requestId,
      targetName,
      before,
      after,
      reason: decision === 'rejected' ? rejectReason : undefined,
      status: 'SUCCESS',
    })
  } catch (error) {
    await logAudit({
      action,
      actorUid: approver.uid,
      actorName: reviewedBy,
      actorRoleUuid: actorRoleUuid ?? '',
      actorRoleName,
      workLocation,
      targetType: 'workOutside',
      targetId: requestId,
      status: 'FAILED',
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

// ─── Department-head edit + history ──────────────────────────────────────────

export class OffsiteEditError extends Error {
  readonly code: OffsiteEditBlock | 'not_found' | 'no_changes'

  constructor(code: OffsiteEditBlock | 'not_found' | 'no_changes') {
    super(`Offsite edit refused: ${code}`)
    this.name = 'OffsiteEditError'
    this.code = code
  }
}

export function offsiteEditErrorMessage(error: unknown): string {
  if (error instanceof OffsiteEditError) {
    if (error.code === 'not_found') return 'ບໍ່ພົບຄຳຂໍນີ້'
    if (error.code === 'no_changes') return 'ບໍ່ມີຂໍ້ມູນທີ່ປ່ຽນແປງ'
    return OFFSITE_EDIT_BLOCK_MESSAGE[error.code]
  }
  return 'ບັນທຶກການແກ້ໄຂບໍ່ສຳເລັດ ກະລຸນາລອງໃໝ່'
}

const EDIT_FIELD_LABEL: Record<string, string> = {
  formType: 'ປະເພດຟອມ',
  activityType: 'ປະເພດກິດຈະກຳ',
  subject: 'ຫົວຂໍ້',
  startDate: 'ວັນເລີ່ມ',
  endDate: 'ວັນສິ້ນສຸດ',
  durationDays: 'ຈຳນວນວັນ',
  teammate: 'ສະມາຊິກທີມ',
  location: 'ສະຖານທີ່',
  details: 'ລາຍລະອຽດ',
  customerName: 'ລູກຄ້າ',
  startTime: 'ເວລາເລີ່ມ',
  endTime: 'ເວລາສິ້ນສຸດ',
  totalHours: 'ຈຳນວນຊົ່ວໂມງ',
  estimatedCost: 'ຄ່າໃຊ້ຈ່າຍ',
  costItems: 'ລາຍການຄ່າໃຊ້ຈ່າຍ',
  organizer: 'ຜູ້ຈັດ',
  registrationDeadline: 'ກຳນົດລົງທະບຽນ',
  coordinators: 'ຜູ້ປະສານງານ',
  notes: 'ໝາຍເຫດ',
  docLink: 'ເອກະສານແນບ',
  requiredApprovers: 'ຂັ້ນຕອນອະນຸມັດ',
}

// Bookkeeping fields that change on every save or only mirror another field —
// not worth a history line.
const EDIT_FIELD_SKIP = new Set([
  'updatedAt', 'updatedBy', 'updatedByUid', 'lastEditHistoryId', 'editCount',
  'participantIds', 'participantUids', 'participantCount', 'teammateTitle',
  'monthKey', 'approvals', 'costTotals', 'exchangeRate', 'documentChecklist',
])

function stableStringify(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`
}

// Human-readable value for the history list. Teammates → names; other arrays /
// objects → compact JSON, capped so one entry can't bloat the doc.
function describeValue(field: string, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (field === 'teammate' && Array.isArray(value)) {
    return value.map((t) => (t as { fullNameLo?: string; fullNameEn?: string })?.fullNameLo || (t as { fullNameEn?: string })?.fullNameEn || '?').join(', ')
  }
  if (field === 'activityType' && typeof value === 'object') {
    const a = value as { code?: string; name?: string }
    return [a.code, a.name].filter(Boolean).join(' — ')
  }
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object')) return value.join(', ')
  const text = typeof value === 'object' ? stableStringify(value) : String(value)
  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}

// Save a department head's edit. Everything is re-checked against the LIVE doc
// inside the transaction (HR may have decided since the form opened), and the
// history entry is written in the same transaction — firestore.rules refuse a
// head edit whose lastEditHistoryId doesn't name a new entry.
//
// `nextApprovers`: the new chain when a type switch changed it, else null. The
// rebuilt approvals keep every decision of a role the new chain still has
// (the head's), taken from the live doc, not the form's copy.
export async function saveOffsiteApproverEdit(params: {
  requestId: string
  approver: OffsiteApprover
  payload: Record<string, unknown>
  removedKeys: string[]
  nextApprovers: string[] | null
  editReason: string
  editorName: string
  actorRoleUuid?: string
  actorRoleName?: string
  workLocation?: { code?: string; nameLo?: string; uuid?: string }
}): Promise<void> {
  const {
    requestId, approver, payload, removedKeys, nextApprovers, editReason, editorName,
    actorRoleUuid, actorRoleName, workLocation,
  } = params
  const ref = doc(db, 'workOutside', requestId)
  const historyRef = doc(collection(db, 'workOutsideEditHistory'))

  try {
    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists()) throw new OffsiteEditError('not_found')
      const data = snap.data() as WorkOutsideRecord
      const live = data as unknown as Record<string, unknown>

      const block = getOffsiteEditBlock(data, approver)
      if (block) throw new OffsiteEditError(block)

      const update: Record<string, unknown> = { ...payload }
      if (nextApprovers) {
        update.requiredApprovers = nextApprovers
        update.approvals = nextApprovers.map((role) => {
          const kept = (data.approvals ?? []).find((a) => a?.role === role)
          return kept ?? { role, decision: 'pending' }
        })
      }

      const changes: OffsiteEditChange[] = [
        ...Object.keys(update),
        ...removedKeys.filter((k) => live[k] !== undefined),
      ]
        .filter((key) => !EDIT_FIELD_SKIP.has(key))
        .filter((key) => stableStringify(live[key]) !== stableStringify(update[key]))
        .map((key) => ({
          field: key,
          label: EDIT_FIELD_LABEL[key] ?? key,
          before: describeValue(key, live[key]),
          after: describeValue(key, update[key]),
        }))
      if (changes.length === 0) throw new OffsiteEditError('no_changes')

      const now = new Date().toISOString()
      tx.set(historyRef, {
        requestId,
        requestNo: data.requestNo ?? null,
        // Lets the requester and teammates read their own request's history.
        participantIds: data.participantIds ?? [],
        editedByUid: approver.uid,
        editedByName: editorName,
        editedAt: now,
        editReason,
        changes,
      })
      tx.update(ref, {
        ...update,
        ...Object.fromEntries(removedKeys.map((k) => [k, deleteField()])),
        updatedAt: now,
        updatedBy: editorName,
        updatedByUid: approver.uid,
        lastEditHistoryId: historyRef.id,
        editCount: ((live.editCount as number | undefined) ?? 0) + 1,
      })

      return {
        changes,
        targetName: data.requester?.fullNameLo || data.requester?.fullNameEn,
      }
    })

    await logAudit({
      action: 'offsite.request.approverEdit',
      actorUid: approver.uid,
      actorName: editorName,
      actorRoleUuid: actorRoleUuid ?? '',
      actorRoleName,
      workLocation,
      targetType: 'workOutside',
      targetId: requestId,
      targetName: result.targetName,
      before: Object.fromEntries(result.changes.map((c) => [c.field, c.before])),
      after: Object.fromEntries(result.changes.map((c) => [c.field, c.after])),
      reason: editReason,
      status: 'SUCCESS',
    })
  } catch (error) {
    await logAudit({
      action: 'offsite.request.approverEdit',
      actorUid: approver.uid,
      actorName: editorName,
      actorRoleUuid: actorRoleUuid ?? '',
      actorRoleName,
      workLocation,
      targetType: 'workOutside',
      targetId: requestId,
      reason: editReason,
      status: 'FAILED',
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

export async function fetchOffsiteEditHistory(requestId: string): Promise<OffsiteEditHistoryEntry[]> {
  if (!requestId) return []
  // Sorted client-side: requestId == + orderBy would need a composite index.
  const snap = await getDocs(
    query(collection(db, 'workOutsideEditHistory'), where('requestId', '==', requestId)),
  )
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<OffsiteEditHistoryEntry, 'id'>) }))
    .sort((a, b) => b.editedAt.localeCompare(a.editedAt))
}

// The fully-approved offsite request covering `isoDate` that lists this user,
// or null — gates offsite check-in/out on the attendance page. The server
// re-checks in recordCheckIn / recordCheckOut. Two queries because the rules
// only let an employee list docs they created or appear in participantIds.
export async function fetchTodayOffsiteRequest(
  userUuid: string,
  isoDate: string,
): Promise<OffsiteRequestDoc | null> {
  if (!userUuid) return null
  const col = collection(db, 'workOutside')
  const [byParticipant, byCreator] = await Promise.all([
    getDocs(query(col, where('participantIds', 'array-contains', userUuid))),
    getDocs(query(col, where('createdByUid', '==', userUuid))),
  ])
  const seen = new Set<string>()
  const requests: OffsiteRequestDoc[] = []
  for (const d of [...byParticipant.docs, ...byCreator.docs]) {
    if (seen.has(d.id)) continue
    seen.add(d.id)
    requests.push({ id: d.id, ...d.data() } as OffsiteRequestDoc)
  }
  return pickTodayOffsiteRequest(requests, userUuid, isoDate)
}
