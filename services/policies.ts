import { collection, getDocs, limit, query, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import type { EmploymentStatus, LeavePolicy, LeaveRequest, PolicyRecord, PolicyRule } from '@/lib/types'

const LEAVE_TYPE_ALIASES: Record<string, LeaveRequest['type']> = {
  annual: 'annual',
  annualleave: 'annual',
  annual_leave: 'annual',
  sick: 'sick',
  sickleave: 'sick',
  sick_leave: 'sick',
  personal: 'personal',
  personalleave: 'personal',
  personal_leave: 'personal',
  unpaid: 'unpaid',
  unpaidleave: 'unpaid',
  unpaid_leave: 'unpaid',
}

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function toOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function parseLeavePolicy(data: Record<string, unknown>): LeavePolicy {
  const leaveBalance = (data.leaveBalance ?? data.leavePolicy) as Record<string, unknown> | undefined

  return {
    annual: toNumber(leaveBalance?.annual ?? data.annualLeave ?? data.annual, 15),
    sick: toNumber(leaveBalance?.sick ?? data.sickLeave ?? data.sick, 10),
    personal: toNumber(leaveBalance?.personal ?? data.personalLeave ?? data.personal, 5),
  }
}

function normalizeValue(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function parsePolicyType(data: Record<string, unknown>): LeaveRequest['type'] | undefined {
  const candidates = [data.type, data.leaveType, data.name, data.code]

  for (const candidate of candidates) {
    const normalized = normalizeValue(candidate).replace(/\s+/g, '').replace(/-/g, '_')
    const mapped = LEAVE_TYPE_ALIASES[normalized] ?? LEAVE_TYPE_ALIASES[normalized.replace(/_/g, '')]
    if (mapped) {
      return mapped
    }
  }

  return undefined
}

function toPolicyRecord(id: string, data: Record<string, unknown>): PolicyRecord {
  const rawRole = data.role ?? data.canUse
  const role = typeof rawRole === 'string' ? rawRole : rawRole === null ? null : undefined
  const businessId =
    typeof data.id === 'string'
      ? data.id
      : typeof data.uuid === 'string'
        ? data.uuid
        : id
  const name =
    typeof data.name === 'string'
      ? data.name
      : typeof data.leaveType === 'string'
        ? data.leaveType
        : typeof data.type === 'string'
          ? data.type
          : undefined
  const parsedType = parsePolicyType(data)
  const requestType = parsedType ?? name ?? businessId

  const docReq = data.documentRequired
  const documentRequired: 'yes' | 'option' | 'no' | undefined =
    docReq === 'yes' || docReq === 'option' || docReq === 'no' ? docReq : undefined

  // Absent on pre-v2 policy docs — default matches the admin repo's own
  // back-compat default so both apps treat an unset countMode the same way.
  const countMode: 'workingDays' | 'calendarDays' =
    data.countMode === 'calendarDays' ? 'calendarDays' : 'workingDays'

  // active has no v1 equivalent (admin's legacy mirror only covers
  // days/limitDay/limitType/canUse/documentRequired) — read it directly.
  const active = data.active !== false

  const rules = Array.isArray(data.rules) ? (data.rules as PolicyRule[]) : undefined

  return {
    id: businessId,
    uuid: id,
    role,
    name,
    description: typeof data.description === 'string' ? data.description : undefined,
    note: typeof data.note === 'string' ? data.note : undefined,
    days: toOptionalNumber(data.days),
    limitDay: toOptionalNumber(data.limitDay),
    limitType: typeof data.limitType === 'string' ? data.limitType : undefined,
    requestType,
    leavePolicy: parseLeavePolicy(data),
    documentRequired,
    countMode,
    active,
    rules,
    order: toOptionalNumber(data.order),
    maritalStatus: typeof data.maritalStatus === 'string' ? data.maritalStatus : undefined,
    minPermanentMonths: toOptionalNumber(data.minPermanentMonths),
  }
}

// No rules[] on the doc means every employment status shares the same limit
// (v1 policy, or a v2 doc that never differentiates) — the flat days/limitType
// fields already represent that shared limit, so no rule is "not eligible."
export function resolveEmployeePolicyLimit(
  policy: PolicyRecord,
  employmentStatus: EmploymentStatus,
): { eligible: boolean; limitType?: string; limitDay?: number } {
  if (policy.rules?.length) {
    const rule = policy.rules.find((r) => r.employmentStatus === employmentStatus)
    if (!rule) return { eligible: false }
    return { eligible: rule.eligible, limitType: rule.limitType, limitDay: rule.limitDay }
  }
  return { eligible: true, limitType: policy.limitType, limitDay: policy.days ?? policy.limitDay }
}

export async function fetchPolicyByUuid(uuid: string): Promise<PolicyRecord | null> {
  try {
    const policiesRef = collection(db, 'policies')
    const q = query(policiesRef, where('uuid', '==', uuid), limit(1))
    const snapshot = await getDocs(q)

    if (snapshot.empty) return null

    const policyDoc = snapshot.docs[0]
    const data = policyDoc.data() as Record<string, unknown>

    return toPolicyRecord(policyDoc.id, data)
  } catch (error) {
    console.error('Error fetching policy by uuid:', error)
    return null
  }
}

// Mirror of the admin repo's functions/src/policy-audience.ts — keep the two in
// step. Used only on the fallback path (no leaveBalance v2 doc yet); when a doc
// exists the admin has already applied these checks.
//   maritalStatus      "all"/absent = everyone, else exact match with employee.maritalStatus
//   minPermanentMonths permanent for N calendar months (day ignored) since the
//                      earliest "permanent" statusHistory entry; e.g. 12 and
//                      permanent 2026-11-13 → eligible from 11/2027. No entry → not eligible.
export type PolicyAudiencePerson = {
  maritalStatus?: string | null
  statusHistory?: Array<{ status?: string; from?: string }> | null
}

// "YYYY-MM-DD" or "DD/MM/YYYY" (or "DD-MM-YYYY") → year*12 + month index
function monthIndexOf(value?: string): number | null {
  const v = (value ?? '').trim()
  let m = /^(\d{4})-(\d{1,2})/.exec(v)
  if (m) return Number(m[1]) * 12 + Number(m[2]) - 1
  m = /^\d{1,2}[/-](\d{1,2})[/-](\d{4})/.exec(v)
  return m ? Number(m[2]) * 12 + Number(m[1]) - 1 : null
}

export function policyMatchesAudience(
  policy: PolicyRecord,
  person: PolicyAudiencePerson | null | undefined,
  forDate: Date = new Date(),
): boolean {
  const marital = normalizeValue(policy.maritalStatus)
  if (marital && marital !== 'all' && marital !== normalizeValue(person?.maritalStatus)) return false
  const minMonths = policy.minPermanentMonths ?? 0
  if (minMonths > 0) {
    const starts = (person?.statusHistory ?? [])
      .filter((e) => e?.status === 'permanent')
      .map((e) => monthIndexOf(e.from))
      .filter((n): n is number => n != null)
    if (starts.length === 0) return false
    const now = forDate.getFullYear() * 12 + forDate.getMonth()
    if (now - Math.min(...starts) < minMonths) return false
  }
  return true
}

export function policyMatchesGender(policy: PolicyRecord, gender?: string | null): boolean {
  const normalizedRole = normalizeValue(policy.role)
  return normalizedRole === 'all' || normalizedRole === normalizeValue(gender)
}

// Every active policy, in admin display order, with no gender filter — for
// callers that decide visibility themselves (e.g. the dashboard balance card,
// which trusts the admin's leaveBalance v2 docs over the local gender check).
export async function fetchActivePolicies(): Promise<PolicyRecord[]> {
  try {
    const snapshot = await getDocs(collection(db, 'policies'))
    return snapshot.docs
      .map((docSnapshot) => toPolicyRecord(docSnapshot.id, docSnapshot.data() as Record<string, unknown>))
      .filter((policy) => policy.active !== false)
      // Admin-set display order; policies without one go last.
      .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
  } catch (error) {
    console.error('Error fetching policies:', error)
    return []
  }
}

export async function fetchPoliciesForGender(gender?: string | null): Promise<PolicyRecord[]> {
  const policies = await fetchActivePolicies()
  return policies.filter((policy) => policyMatchesGender(policy, gender))
}
