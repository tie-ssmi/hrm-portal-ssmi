import type { SignatureStamp } from '@/types/signature'
// The 5 form types the portal offers. formType and activityType.code pair 1:1
// (see ACTIVITY_TYPES in lib/offsite-form-types.ts). A doc with no formType is
// a pre-4-type request — read it as 'workOutside'.
export type FormType = 'workOutside' | 'overtime' | 'training' | 'audit' | 'visit'
export type CurrentActivityCode = 'GENERAL' | 'OVERTIME' | 'TRAINING' | 'AUDIT' | 'VISIT'
// Codes from the old 6-type form. No longer selectable, but still on old docs.
// TRAINING existed in both sets and is listed once, in CurrentActivityCode.
export type LegacyActivityCode = 'MEET_CLIENT' | 'MEETING' | 'BOOTH' | 'PROMO' | 'OTHERS'
export type ActivityCode = CurrentActivityCode | LegacyActivityCode

// One row holds one currency; the other is null.
export interface CostItem {
  no: number
  item: string
  lak: number | null
  usd: number | null
  remark?: string
}

export interface CostTotals {
  lak: number
  usd: number
  usdConvertedToLak: number
  grandTotalLak: number
}

export interface Coordinator {
  name: string
  phone: string
}

export interface DocumentChecklistGroup {
  group: string
  items: { no: number; item: string; remark?: string }[]
}

export interface Department {
  uuid: string
  title: string
  department: string
}

export interface WorkLocation {
  uuid: string
  code: string
  nameLo: string
  nameEn?: string
}

export interface TeammateEntry {
  uid: string
  fullNameEn: string
  fullNameLo: string
  email: string
  jobTitle: string
  jobTitleLo?: string
  department: Department
  position: string
  remark: string
  photoUrl?: string
  // Stored since 2026-12-01 for the honorific (ທ່ານ / ທ່ານ ນາງ); older docs
  // lack it and the UI looks it up by uid (useEmployeeGenders).
  gender?: string
}

export interface ScheduleTimelineEntry {
  time: string
  details: string
}

export interface ScheduleDay {
  date: string
  dateIso?: string
  timeline: ScheduleTimelineEntry[]
  // Rest day (Sat/Sun/holiday) of a multi-day request not worked: no meal
  // allowance, not counted, no check-in. See lib/offsite-work-days.ts.
  noMealAllowance?: boolean
}

export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface WorkOutsideRecord {
  requestNo: string
  requester: {
    uid: string
    fullNameEn: string
    fullNameLo: string
    email: string
    jobTitle: string
    department: Department
    workLocation: WorkLocation
    photoUrl?: string
  }
  activityType: { code: ActivityCode; name: string }
  subject: string
  references: string[]
  objective: string
  scheduleDetails: ScheduleDay[]
  equipmentUsed: string
  departmentUid: string
  requesterWorkLocationUid: string
  startDate: string
  endDate: string
  durationDays: number
  // Days worked (check-in allowed, counted, meal allowance) and their count.
  // Written for every type but overtime since 2026-12; older docs lack them
  // and every day of startDate..endDate counts. See lib/offsite-work-days.ts.
  workDates?: string[]
  workingDays?: number
  monthKey: string
  teammateTitle: number
  teammate: TeammateEntry[]
  participantIds: (string | {
    uid: string
    fullNameEn: string
    fullNameLo: string
    department?: { uuid: string; title: string; department: string }
    image?: string | null
  })[]
  participantUids?: string[]
  participantCount: number
  status: RequestStatus
  requiredApprovers: string[]
  // Requester had LPB when filing (since 2026-12). Read through
  // isLpbRequestDoc: older docs don't carry it.
  requesterLpb?: boolean
  // reviewedByUid is written by the portal's departmentHead approval (since
  // 2026-11-26); older entries carry only the reviewer's name in reviewedBy.
  approvals: {
    role: string
    decision: string
    reviewedAt?: string
    reviewedBy?: string
    reviewedByUid?: string
    // Approver's signature, stamped on approve (e-signatures).
    signature?: SignatureStamp
  }[]
  rejectReason: null | string
  createdAt: string
  createdBy: string
  createdByUid: string
  // Stamped when the requester submits (e-signatures).
  requesterSignature?: SignatureStamp
  updatedAt: string
  updatedBy: string
  docLink?: string | null
  // Set by a department head's edit (saveOffsiteApproverEdit). Names the
  // workOutsideEditHistory entry written in the same transaction — firestore.rules
  // require it, so no head edit goes unrecorded.
  updatedByUid?: string
  lastEditHistoryId?: string
  editCount?: number

  // ── Per-type fields. All optional so pre-4-type docs still type-check. ──
  formType?: FormType
  location?: string
  details?: string
  customerName?: string
  startTime?: string // "HH:mm"
  endTime?: string // "HH:mm"
  totalHours?: number // overtime
  estimatedCost?: number // LAK; equals costTotals.grandTotalLak when costItems exist
  costItems?: CostItem[]
  exchangeRate?: { lakPerUsd: number }
  costTotals?: CostTotals
  organizer?: string
  registrationDeadline?: string // "YYYY-MM-DD"
  coordinators?: Coordinator[]
  documentChecklist?: DocumentChecklistGroup[]
  notes?: string[]
  // Set only on docs imported from paper forms; the portal never writes them.
  documentDate?: string
  documentPlace?: string
}

export type OffsiteRequestDoc = WorkOutsideRecord & { id: string }

// One department-head edit — top-level collection workOutsideEditHistory/{id}
// (not a subcollection: workOutside/{id}/{any} is writable by any approver).
// Immutable once written.
export interface OffsiteEditChange {
  field: string
  label: string
  before: string | null
  after: string | null
}

export interface OffsiteEditHistoryEntry {
  id: string
  requestId: string
  requestNo?: string
  participantIds: string[]
  editedByUid: string
  editedByName: string
  editedAt: string
  editReason: string
  changes: OffsiteEditChange[]
}

export interface WorkLocationDoc {
  uuid: string
  code: string
  nameLo: string
  nameEn?: string
  deletedAt?: string | null
}

export interface EmployeeDoc {
  uid: string
  firstNameEn: string
  lastNameEn: string
  firstNameLo: string
  lastNameLo: string
  email: string
  jobTitle: string
  jobTitleLo?: string
  department: Department
  workLocation?: WorkLocation | string
  workLocationUid?: string
  status?: string
  profileImage?: string
  photo3x4Url?: string
  gender?: string
}
