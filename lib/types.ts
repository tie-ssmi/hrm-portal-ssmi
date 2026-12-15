import type { User as FirebaseUser } from "firebase/auth";
import type { SignatureStamp } from "@/types/signature";

export interface RolePermissions {
  AuditDashboard: boolean;
  CLive: boolean;
  LPB: boolean;
  approveBranch: boolean;
  approveDepartment: boolean;
  dashboard: boolean;
  filter: boolean;
  highDashboard: boolean;
  highManageLeave: boolean;
  highManageOffsite: boolean;
  housekeeper: boolean;
  loginAdmin: boolean;
  manageEmployee: boolean;
  manageLeave: boolean;
  manageNews: boolean;
  manageOffsite: boolean;
  managePolicy: boolean;
  manageRole: boolean;
  secretaty: boolean;
  viewEmployee: boolean;
  viewLeave: boolean;
  viewNews: boolean;
  viewOffsite: boolean;
  viewPolicy: boolean;
  viewRole: boolean;
}

export interface DepartmentInfo {
  department?: string;
  title?: string;
  uuid?: string;
  nameLo?: string;
  nameEn?: string;
}

export interface WorkLocationInfo {
  uuid?: string;
  name?: string;
  nameLo?: string;
  code?: string;
}

export interface EducationEntry {
  education?: string;
  graduatedFrom?: string;
  major?: string;
}

export interface TrainingEntry {
  title?: string;
  fromDate?: string;
  toDate?: string;
  graduatedFrom?: string;
}

export interface DocEntry {
  name: string;
  url: string;
  addAt: string;
}

export interface Employee {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  avatar?: string;
  department: string | DepartmentInfo;
  position: string;
  employeeId: string;
  phone: string;
  joinDate: string;
  manager?: string;
  // Extended employee data from Firestore
  uuid?: string;
  uid?: string;
  firstNameEn?: string;
  firstNameLo?: string;
  lastNameEn?: string;
  lastNameLo?: string;
  tel?: string;
  dateOfBirth?: string;
  gender?: string;
  bloodType?: string;
  maritalStatus?: string;
  religion?: string;
  ethnicity?: string;
  placeOfBirth?: string;
  cityOfBirth?: string;
  provinceOfBirth?: string;
  currentProvince?: string;
  currentDistrict?: string;
  currentVillage?: string;
  housingType?: string;
  numberOfFamilyMembers?: string;
  emergencyContactNumber?: string;
  educations?: EducationEntry[];
  education?: string;
  graduatedFrom?: string;
  major?: string;
  trainings?: TrainingEntry[];
  drivingLicenseType?: string;
  jobTitle?: string;
  jobTitleLo?: string;
  role?: string;
  rolesUid?: string;
  rolesName?: string;
  rolePermissions?: RolePermissions;
  employeeType?: string;
  workLocation?: string | WorkLocationInfo;
  salary?: string;
  profileImage?: string;
  photo3x4Url?: string;
  idCardPhotoUrl?: string;
  criminalRecordUrl?: string;
  declarationUrl?: string;
  combinedDocumentUrl?: string;
  docs?: DocEntry[];
  createdAt?: any;
  // Written by the admin repo (HRM-System-SSMI) — employment lifecycle
  hireDate?: string;
  employmentStatus?: string;
  statusHistory?: EmploymentStatusEntry[];
  managerUid?: string;
  workCalendarId?: string;
  isActive?: boolean;
  resignedAt?: string | null;
}

export interface EmploymentStatusEntry {
  status: string;
  from: string;
  to: string | null;
}

export interface AttendanceRecord {
  id: string;
  _id?: string;
  date: string;
  checkIn?: string;
  checkInTime?: string;
  checkOut?: string;
  checkOutTime?: string | null;
  status:
    | "present"
    | "late"
    | "absent"
    | "leave"
    | "offsite"
    | "not_check_in"
    | "not_checked_in"
    | "trip";
  checkInLocation?: {
    lat: number;
    lng: number;
    address?: string;
  };
  checkOutLocation?: {
    lat: number;
    lng: number;
    address?: string;
  };
  // GPS accuracy (meters), source IP, and non-blocking spoofing-suspicion
  // flags captured server-side for later admin review — see recordCheckIn/
  // recordCheckOut in functions/src/index.ts. Never used to block a request.
  checkInAccuracy?: number;
  checkOutAccuracy?: number;
  checkInIp?: string;
  checkOutIp?: string;
  checkInUserAgent?: string;
  checkOutUserAgent?: string;
  checkInLocationFlags?: string[];
  checkOutLocationFlags?: string[];
  isOffsite?: boolean;
  checkInImageURL?: string;
  checkOutImageURL?: string;
  workHours?: number;
  // Set by recordCheckOut when the server clock says the punch was before 17:00.
  // Orthogonal to `status` — an early leaver is still present/late for the day.
  earlyCheckOut?: boolean;
  earlyCheckOutReason?: string;
  earlyCheckOutMinutes?: number;
  // ນະໂຍບາຍພິເສດ (specialPolicy) — ບັນທຶກໂດຍ recordCheckIn. policyChoice ມີສະເພາະ custom:
  // "morning" = ນັບຕົງເວລາ ເລີກປົກກະຕິ, "evening" = ກັບໄດ້ຕັ້ງແຕ່ policyLeaveFrom
  specialPolicyId?: string;
  policyLateUntil?: string;
  policyLeaveFrom?: string;
  policyChoice?: "morning" | "evening";
  uid?: string;
  userUuid?: string;
  fullNameEn?: string;
  fullNameLo?: string;
  employeeImage?: string;
  jobTitle?: string;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  note?: string | null;
  department?: {
    name: string;
    uid: string;
  };
  workLocation?: {
    code?: string;
    name: string;
    uid?: string;
  };
}

export type LeaveApproverRole = "departmentHead" | "hr" | "manager";

export interface LeaveApprovalStep {
  role: LeaveApproverRole;
  decision: "pending" | "approved" | "rejected";
  reviewedBy?: string;
  reviewedAt?: string;
  // Approver's signature, stamped on approve (e-signatures).
  signature?: SignatureStamp;
}

export interface TaskDelegation {
  responsibilities: boolean;
  documentSigning: boolean;
  o9Approval: boolean;
  other: boolean;
  otherReason: string | null;
}

// One regulation clause copied off the `legalBasis` collection at
// submission time. Snapshotted (not referenced by id) so a later edit to
// the regulation never rewrites what an already-filed request cites.
export interface LegalBasisEntry {
  detail: string;
  order: number;
}

export interface LeaveRequest {
  id: string;
  leaveUserUuid?: string;
  leaveUserName?: string;
  leaveImage?: string | null;
  leaveGender?: string;
  species?: "owner" | "instead";
  type: string;
  policyUuid?: string;
  policyId?: string;
  policyName?: string;
  createdBy?: string;
  createdByUid?: string;
  // Stamped when the employee submits their own request (e-signatures).
  requesterSignature?: SignatureStamp;
  startDate: string;
  startPeriod?: "morning" | "afternoon";
  endDate: string;
  endPeriod?: "morning" | "afternoon";
  duration?: number;
  reason: string;
  departmentUid?: string;
  departmentNameLo?: string;
  departmentNameEn?: string;
  workLocationUid?: string;
  workLocationNameLo?: string;
  // Formal salutation line for the printed/PDF leave doc — who the request
  // is addressed to. Computed at submission time from duration + LPB scope,
  // see getLeaveRecipientText in services/leave-approval.ts.
  to?: string;
  // Two snapshots of the policy balance, both taken at submission time:
  // what was left going in, and what is left once this request's own
  // duration comes off it (e.g. 5 available, request 4 -> before 5, after 1).
  remainingDaysBeforeRequest?: number;
  remainingDaysAfterRequest?: number;
  successorUid?: string;
  successorNameLo?: string;
  successorNameEn?: string;
  successorGender?: string;
  taskDelegation?: TaskDelegation;
  jobTitle?: string;
  jobTitleLo?: string;
  doc?: string;
  docLink?: string;
  docStatus?: "now" | "later" | null;
  requiredApprovers?: LeaveApproverRole[];
  approvals?: LeaveApprovalStep[];
  // Active `leave` clauses from the legalBasis collection, sorted by order.
  // Hyphenated key on purpose — that is the field name on the Firestore doc.
  "legal-basis"?: LegalBasisEntry[];
  // "cancelled" is written by the admin app when a leave is withdrawn.
  status: "pending" | "approved" | "rejected" | "cancelled";
  createdAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface OffsiteRequest {
  id: string;
  date: string;
  location: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdBy?: string;
}

export interface ProfileUpdateRequest {
  id: string;
  field: string;
  oldValue: string;
  newValue: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface LeaveBalance {
  annual: number;
  annualUsed: number;
  sick: number;
  sickUsed: number;
  personal: number;
  personalUsed: number;
}

export interface LeavePolicy {
  annual: number;
  sick: number;
  personal: number;
}

export type EmploymentStatus = "intern" | "probation95" | "permanent";
// "lifetime" = granted once per employment; never refills (not monthly, yearly,
// or on an employment-status change).
export type PolicyRuleLimitType = "month" | "year" | "event" | "unlimited" | "lifetime";

export interface PolicyRule {
  employmentStatus: EmploymentStatus;
  eligible: boolean;
  limitType?: PolicyRuleLimitType;
  limitDay?: number;
  reason?: string;
}

export interface PolicyRecord {
  id: string;
  uuid?: string;
  role?: string | null;
  name?: string;
  description?: string;
  note?: string;
  days?: number;
  limitDay?: number;
  limitType?: string;
  requestType: string;
  leavePolicy: LeavePolicy;
  documentRequired?: "yes" | "option" | "no";
  countMode?: "workingDays" | "calendarDays";
  active?: boolean;
  rules?: PolicyRule[];
  order?: number;
  // Extra eligibility set in the admin policy form (see policyMatchesAudience):
  // "all" / absent = everyone; otherwise must equal employee.maritalStatus ("ໂສດ", ...)
  maritalStatus?: string;
  // Must have been permanent for N months, counted by calendar month (day ignored)
  minPermanentMonths?: number;
}

// Authoritative per-employee, per-policy, per-period balance — written by the
// admin repo's runLeaveBalanceSummaryV2 (HRM-System-SSMI/functions/src/index.ts).
// Doc id is "{period}_{uid}_{policyId}" where period is "YYYY" (year policies),
// "YYYY-MM" (month policies) or "lifetime" (lifetime policies — periodStart
// "2000-01-01" / periodEnd "2999-12-31", so the current-period filter always
// keeps it). Coexists in the same `leaveBalance` collection as the older LeaveBalanceRecord docs above — distinguish via schemaVersion.
export interface LeaveBalanceV2 {
  id: string;
  uid: string;
  policyId: string;
  policyUuid: string;
  policyName: string;
  periodType: "month" | "year" | "lifetime";
  period: string;
  periodStart: string; // "YYYY-MM-DD"
  periodEnd: string; // "YYYY-MM-DD"
  employmentStatusAtGrant: EmploymentStatus;
  countMode: "workingDays" | "calendarDays";
  entitlement: number;
  adjustment: number;
  available: number;
  used: number;
  pending: number;
  remaining: number;
  locked: boolean;
  schemaVersion: number;
}

export interface LateRecord {
  date: string;
  minutes: number;
  fine: number;
}

export interface GeoFence {
  lat: number;
  lng: number;
  radius: number; // in meters
  name: string;
}

export interface GoogleLoginOutcome {
  success: boolean;
  error?: string;
  requiresPasswordLink?: boolean;
  requiresPasswordSetup?: boolean;
  email?: string;
}

export interface AuthContextType {
  user: Employee | null;
  firebaseUser: FirebaseUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  // errorCode ແມ່ນ FirebaseError.code (ເຊັ່ນ 'auth/too-many-requests') ຫຼື 'account-mismatch' / 'in-flight'
  login: (email: string, password: string) => Promise<{ success: boolean; errorCode?: string }>;
  loginWithGoogle: (linkPassword?: string) => Promise<GoogleLoginOutcome>;
  // Populated when Google sign-in completes via a full-page redirect (iOS
  // standalone PWA — see shouldUseGoogleRedirect in auth-context.tsx) instead
  // of a popup, since the outcome can't be returned directly from a button
  // click handler after the page reloads. LoginForm applies it the same way
  // it applies loginWithGoogle's return value, then clears it.
  googleRedirectOutcome: GoogleLoginOutcome | null;
  clearGoogleRedirectOutcome: () => void;
  // ຕັ້ງເມື່ອບັນຊີ Auth ຖືກ signOut ເພາະບໍ່ມີ employees/{auth uid} (auth uid ≠ doc id ພະນັກງານ) —
  // ເກີດໄດ້ທັງຕອນ login ແລະ ຕອນເປີດ app ທີ່ session ຄ້າງຢູ່, LoginForm ສະແດງແລ້ວ clear
  accountMismatchError: string | null;
  clearAccountMismatchError: () => void;
  setupPasswordForCurrentUser: (
    password: string,
  ) => Promise<{ success: boolean; error?: string }>;
  resetPassword: (
    email: string,
  ) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  updateProfile: (updates: Partial<Employee>) => void;
}

export interface HRMContextType {
  todayAttendance: AttendanceRecord | null;
  attendanceHistory: AttendanceRecord[];
  leaveBalance: LeaveBalance;
  leaveRequests: LeaveRequest[];
  submitLeaveRequest: (
    request: Omit<LeaveRequest, "id" | "status" | "createdAt">,
    options?: { autoApproveDeptHead?: boolean; autoApproveManager?: boolean; reviewedBy?: string },
  ) => Promise<void>;
  reviewLeaveRequest: (
    requestId: string,
    role: LeaveApproverRole,
    decision: "approved" | "rejected",
    reviewedBy?: string,
  ) => Promise<void>;
  offsiteRequests: OffsiteRequest[];
  submitOffsiteRequest: (
    request: Omit<OffsiteRequest, "id" | "status" | "createdAt">,
  ) => Promise<void>;
  profileUpdateRequests: ProfileUpdateRequest[];
  submitProfileUpdate: (
    request: Omit<ProfileUpdateRequest, "id" | "status" | "createdAt">,
  ) => Promise<void>;
  lateRecords: LateRecord[];
  totalFines: number;
  isWithinGeofence: (lat: number, lng: number) => boolean;
  distanceToOffice: (lat: number, lng: number) => number | null;
  geoFenceStatus: "loading" | "found" | "no_coordinates" | "not_found";
  // The signed-in user's work location coordinates, when configured — null
  // while loading or when the work location has no GPS set (geoFenceStatus
  // covers which). Used e.g. by WeatherWidget instead of a hardcoded city.
  geoFence: GeoFence | null;
}

export interface AuditLog {
  id: string; // Firestore doc id

  // Which system wrote this entry — stamped server-side in logAuditEvent, not
  // client-supplied. This app is always "portal"; other values are reserved
  // for other systems (e.g. the separate admin project) that may write to the
  // same auditLogs collection in the future.
  systemType: string;

  // "domain.entity.action" — e.g. "leave.request.approve", "auth.forceLogout.trigger"
  action: string;

  // Actor (ຜູ້ກະທຳ)
  actorUid: string;
  actorName: string;
  actorRoleUuid: string;
  actorRoleName?: string;
  workLocation?: {
    code?: string;
    nameLo?: string;
    uuid?: string;
  };

  // Target / resource affected
  targetType: string; // "employees" | "leaves" | "workOutside" | "systemSettings" ...
  targetId: string;
  targetName?: string;

  // Change tracking — always present (stamped {} server-side when an action
  // has no natural prior/new state, e.g. login/logout, so every stored entry
  // has both fields rather than sometimes omitting them).
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  changedFields?: string[];

  // Intent + outcome
  reason?: string;
  status: "SUCCESS" | "FAILED";
  errorMessage?: string;

  // Technical context — only what's obtainable from a static-export client app;
  // ipAddress/requestMethod stay undefined unless a future Cloud Function populates them.
  ipAddress?: string;
  userAgent?: string;
  requestUrl?: string;
  requestMethod?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

  // Multi-tenancy — unused today (single-tenant SSMI portal) but reserved for
  // if the app ever splits by company/branch.
  companyId?: string;
  branchId?: string;

  createdAt: string; // ISO 8601
}
