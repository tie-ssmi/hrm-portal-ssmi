"use client";

// ** core
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { useRouter } from "next/navigation";

// ** assets / icons
import {
  Calendar as CalendarIcon,
  Send,
  Clock,
  CheckCircle,
  XCircle,
  Sun,
  Sunset,
  FileText,
  Users,
  ArrowRight,
  User,
  Upload,
  Timer,
  X,
  HelpCircle,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
} from "lucide-react";

// ** shared components
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Field, FieldLabel } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Combobox } from "@/components/ui/combobox";

// ** third party
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { format, isWeekend } from "date-fns";
import { driver } from "driver.js";
import "driver.js/dist/driver.css";

// ** config / utils / types / hooks
import { useAuth } from "@/lib/auth-context";
import { useHRM } from "@/lib/hrm-context";
import {
  leaveKeys,
  usePendingDocLeaves,
  useUpcomingLeaves,
} from "@/lib/use-leave-queries";
import { formatPolicyLimit } from "@/lib/format";
import { cn } from "@/lib/utils";

// ** services
import {
  buildInitialLeaveApprovals,
  getLeaveApproverRuleText,
  getLeaveRecipientText,
  getRequiredLeaveApprovers,
} from "@/services/leave-approval";
import {
  isLeaveEditable,
  LeaveAlreadyReviewedError,
  updateLeaveRequest,
} from "@/services/leaves";
import { fetchWorkLocationType } from "@/services/workLocations";
import {
  fetchOfficialHolidays,
  buildHolidayDateKeySet,
} from "@/services/officialHolidays";
import { calcLeaveDuration, getMaxLeaveEndDate } from "@/lib/leave-duration";
import {
  fetchActivePolicies,
  policyMatchesAudience,
  policyMatchesGender,
  resolveEmployeePolicyLimit,
} from "@/services/policies";
import {
  fetchActiveLegalBasis,
  legalBasisToReference,
} from "@/services/legalBasis";
import type { LegalBasisEntry } from "@/lib/types";
import { fetchCurrentLeaveBalancesV2 } from "@/services/leave-balances";
import { resolveEmployeeEmploymentStatus } from "@/lib/employment-status";
import { getEmployees } from "@/services/employees";
import {
  uploadAttachment,
  UploadTruncatedError,
  UPLOAD_TRUNCATED_MESSAGE,
} from "@/services/attachment-upload";
import FileUpload from "@/components/fileUpload";
import { useSignatureGate } from "@/hooks/use-signature-gate";
import { signatureStamp } from "@/services/signature";

type Period = "morning" | "afternoon";
type LeaveTypeOption = {
  value: string;
  requestType: string;
  policyUuid: string | undefined;
  policyId: string;
  policyName: string | undefined;
  label: string;
  documentRequired?: "yes" | "option" | "no";
  countMode?: "workingDays" | "calendarDays";
  // Balance remaining for this policy at render time, before this request's
  // own duration comes off it. Saved on the leave doc as both
  // remainingDaysBeforeRequest and (minus the duration)
  // remainingDaysAfterRequest, and it caps how far the end-date calendar
  // will let the request run — see getMaxLeaveEndDate.
  remainingDays?: number;
};

type DocUploadChoice = "now" | "later" | "skip" | null;

function getVientianeDateStr(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Vientiane",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// The "ອີງຕາມ" lines as saved on the leave doc, numbered in form order.
function toLegalBasisEntries(lines: string[]): LegalBasisEntry[] {
  return lines
    .map((l) => l.trim())
    .filter(Boolean)
    .map((detail, i) => ({ detail, order: i + 1 }));
}

function formatDuration(d: number): string {
  return d === 0.5 ? "0.5 ວັນ" : d === 1 ? "1 ວັນ" : `${d} ວັນ`;
}

// Synthesized "ding" — no audio asset needed. Called from a submit-button
// click handler, so it always has a user-gesture context (AudioContext-safe
// on Safari/iOS).
function playSuccessSound() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // AudioContext unavailable/blocked — silently skip, popup still shows
  }
}

function getStatusIcon(status: string) {
  switch (status) {
    case "approved":
      return <CheckCircle className="w-3 h-3" />;
    case "rejected":
      return <XCircle className="w-3 h-3" />;
    default:
      return <Clock className="w-3 h-3" />;
  }
}

function getStatusBadgeClass(status: string) {
  switch (status) {
    case "approved":
      return "bg-emerald-100 text-emerald-700 border-emerald-200";
    case "rejected":
      return "bg-red-100 text-red-700 border-red-200";
    default:
      return "bg-amber-100 text-amber-700 border-amber-200";
  }
}

function getStatusVariant(status: string) {
  switch (status) {
    case "approved":
      return "default" as const;
    case "rejected":
      return "destructive" as const;
    default:
      return "secondary" as const;
  }
}

function SectionHeader({
  number,
  icon: Icon,
  title,
}: {
  number: number;
  icon: React.ElementType;
  title: string;
}) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <div className="flex items-center justify-center w-6 h-6 rounded-full bg-primary text-primary-foreground text-xs font-bold shrink-0">
        {number}
      </div>
      <Icon className="w-4 h-4 text-muted-foreground" />
      <span className="text-sm font-semibold">{title}</span>
    </div>
  );
}

export default function LeaveRequestForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { submitLeaveRequest, leaveBalance } = useHRM();
  const loggedInUserUuid = user?.uid || user?.id || "";
  const { ensureSignature, dialog: signatureGateDialog } =
    useSignatureGate(loggedInUserUuid || undefined);
  const requesterName =
    [user?.firstNameLo || user?.firstName, user?.lastNameLo || user?.lastName]
      .filter(Boolean)
      .join(" ") || "";
  const departmentUuid =
    typeof user?.department === "object" ? user.department?.uuid : undefined;
  const workLocationUuid =
    typeof user?.workLocation === "object"
      ? user.workLocation?.uuid
      : undefined;
  const workLocationNameLo =
    typeof user?.workLocation === "object"
      ? user.workLocation?.nameLo
      : undefined;

  const [selectedPolicyValue, setSelectedPolicyValue] = useState("annual");
  const [selectedSuccessorUid, setSelectedSuccessorUid] = useState("");
  const [delegateResponsibilities, setDelegateResponsibilities] = useState(false);
  const [delegateDocumentSigning, setDelegateDocumentSigning] = useState(false);
  const [delegateO9Approval, setDelegateO9Approval] = useState(false);
  const [delegateOther, setDelegateOther] = useState(false);
  const [delegateOtherReason, setDelegateOtherReason] = useState("");
  const [leaveStartDate, setLeaveStartDate] = useState<Date>();
  const [startPeriod, setStartPeriod] = useState<Period>("morning");
  const [leaveEndDate, setLeaveEndDate] = useState<Date>();
  const [endPeriod, setEndPeriod] = useState<Period>("afternoon");
  const [leaveReason, setLeaveReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [docUploadChoice, setDocUploadChoice] = useState<DocUploadChoice>(null);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [isCopySending, setIsCopySending] = useState(false);
  const [showSuccessDialog, setShowSuccessDialog] = useState(false);

  const annualRemaining = leaveBalance.annual - leaveBalance.annualUsed;
  const sickRemaining = leaveBalance.sick - leaveBalance.sickUsed;
  const personalRemaining = leaveBalance.personal - leaveBalance.personalUsed;

  const employmentStatus = useMemo(
    () => (user ? resolveEmployeeEmploymentStatus(user) : "permanent"),
    [user],
  );

  const { data: officialHolidays = [] } = useQuery({
    queryKey: ["officialHolidays"],
    queryFn: fetchOfficialHolidays,
    enabled: !!loggedInUserUuid,
    staleTime: 24 * 60 * 60 * 1000,
  });

  const holidaySet = useMemo(
    () => buildHolidayDateKeySet(officialHolidays, workLocationUuid),
    [officialHolidays, workLocationUuid],
  );

  const { data: policyRecords = [] } = useQuery({
    // Unfiltered — leaveTypeOptions applies the gender check itself, only for
    // policies without an admin leaveBalance v2 doc.
    queryKey: ["policies", "active"],
    queryFn: fetchActivePolicies,
  });

  // Regulation clauses printed on the leave doc. Snapshotted onto the request
  // at submit time so a later edit in admin never rewrites a filed request.
  // The form starts from these and the user may edit, add or remove lines;
  // what's in the form is what gets saved.
  const { data: legalBasis, isSuccess: legalBasisLoaded } = useQuery({
    queryKey: ["legalBasis", "leave"],
    queryFn: () => fetchActiveLegalBasis("leave"),
    staleTime: 24 * 60 * 60 * 1000,
  });
  const defaultReferences = useMemo(
    () =>
      (legalBasis ?? [])
        .map((e) => legalBasisToReference(e.detail))
        .filter(Boolean),
    [legalBasis],
  );
  const [references, setReferences] = useState<string[]>([]);
  // Fill the defaults once they load, unless the user already typed some.
  const referencesTouchedRef = useRef(false);
  useEffect(() => {
    if (!legalBasisLoaded || referencesTouchedRef.current) return;
    setReferences(defaultReferences);
  }, [legalBasisLoaded, defaultReferences]);

  function changeReferences(next: string[]) {
    referencesTouchedRef.current = true;
    setReferences(next);
  }

  function applyDefaultReferences() {
    referencesTouchedRef.current = false;
    setReferences(defaultReferences);
  }

  const { data: leaveBalancesV2 = [] } = useQuery({
    queryKey: ["leaveBalanceV2", loggedInUserUuid],
    queryFn: () => fetchCurrentLeaveBalancesV2(loggedInUserUuid),
    enabled: !!loggedInUserUuid,
  });

  // Keyed by both policyUuid and policyId — services/policies.ts sets
  // PolicyRecord.uuid to the Firestore *document id*, which may or may not be
  // the same value as leaveBalance.policyUuid depending on how the policies
  // collection was seeded, so we match against whichever one lines up.
  const leaveBalanceByPolicyUuid = useMemo(() => {
    const map = new Map<string, (typeof leaveBalancesV2)[number]>();
    for (const b of leaveBalancesV2) {
      if (b.policyUuid) map.set(b.policyUuid, b);
      if (b.policyId) map.set(b.policyId, b);
    }
    return map;
  }, [leaveBalancesV2]);

  const {
    data: myCurrentLeaveRequests = [],
    refetch: refetchMyCurrentLeaves,
    error: myCurrentLeavesError,
  } = useUpcomingLeaves(loggedInUserUuid);

  const { data: pendingDocLeaves = [] } = usePendingDocLeaves(loggedInUserUuid);

  // Declared after myCurrentLeaveRequests so typeof resolves correctly
  const [selectedLeave, setSelectedLeave] = useState<
    (typeof myCurrentLeaveRequests)[number] | null
  >(null);
  // Request being edited in the form above. Only set while every approval
  // slot is still pending — see isLeaveEditable.
  const [editingLeave, setEditingLeave] = useState<
    (typeof myCurrentLeaveRequests)[number] | null
  >(null);

  const isHousekeeper = user?.rolePermissions?.housekeeper === true;
  const isCLive = user?.rolePermissions?.CLive === true;
  const isLPB = user?.rolePermissions?.LPB === true;
  const filterByDepartment = isHousekeeper || isLPB;

  const { data: employeesData = [] } = useQuery({
    queryKey: [
      "employees",
      filterByDepartment ? departmentUuid : null,
      workLocationUuid ?? null,
    ],
    queryFn: () =>
      getEmployees({
        ...(filterByDepartment ? { departmentUuid } : {}),
        workLocationUuid,
      }),
    enabled: !!workLocationUuid,
  });

  const successorOptions = useMemo(
    () =>
      employeesData.filter((emp) => (emp.uid || emp.id) !== loggedInUserUuid),
    [employeesData, loggedInUserUuid],
  );

  const selectedSuccessor = useMemo(
    () =>
      successorOptions.find(
        (emp) => (emp.uid || emp.id) === selectedSuccessorUid,
      ),
    [successorOptions, selectedSuccessorUid],
  );

  const leaveTypeOptions = useMemo(() => {
    const fallback: LeaveTypeOption[] = [
      {
        value: "annual",
        requestType: "annual",
        policyUuid: undefined,
        policyId: "",
        policyName: "Annual Leave",
        label: `Annual Leave (ສູງສຸດ ${annualRemaining} ມື້)`,
        remainingDays: annualRemaining,
      },
      {
        value: "sick",
        requestType: "sick",
        policyUuid: undefined,
        policyId: "",
        policyName: "Sick Leave",
        label: `Sick Leave (ສູງສຸດ ${sickRemaining} ມື້)`,
        remainingDays: sickRemaining,
      },
      {
        value: "personal",
        requestType: "personal",
        policyUuid: undefined,
        policyId: "",
        policyName: "Personal Leave",
        label: `Personal Leave (ສູງສຸດ ${personalRemaining} ມື້)`,
        remainingDays: personalRemaining,
      },
      {
        value: "unpaid",
        requestType: "unpaid",
        policyUuid: undefined,
        policyId: "",
        policyName: "Unpaid Leave",
        label: "Unpaid Leave",
      },
    ];
    const seen = new Set<string>();
    const filtered = policyRecords
      .filter((p) => p.requestType)
      .map((p) => {
        const value = p.uuid || p.id;
        if (seen.has(value)) return null;
        seen.add(value);

        // leaveBalance v2 doc (if the manual balance job has run for this
        // employee/policy/period) takes over the label and can hide the
        // option when nothing's left. The admin only creates one for policies
        // the employee is eligible for (gender + employment status), so a doc
        // means "offer it" even when the local gender/rule checks disagree —
        // keeps this list in step with the admin's leave-days report. Without
        // a doc, fall back to those local checks and the static policy-limit
        // label. Unlike PolicyList, unlimited/event policies stay selectable
        // here — an employee still needs to be able to submit against them.
        const balance =
          (p.uuid && leaveBalanceByPolicyUuid.get(p.uuid)) ||
          leaveBalanceByPolicyUuid.get(p.id) ||
          undefined;
        const limit = resolveEmployeePolicyLimit(p, employmentStatus);
        if (!balance) {
          if (!policyMatchesGender(p, user?.gender)) return null;
          if (!policyMatchesAudience(p, user)) return null;
          if (!limit.eligible) return null;
        }
        if (balance) {
          if (balance.remaining <= 0) return null;
          return {
            value,
            requestType: p.requestType,
            policyUuid: p.uuid,
            policyId: p.id,
            policyName: p.name,
            label: `${balance.policyName}(${balance.remaining} ວັນ)`,
            documentRequired: p.documentRequired,
            countMode: p.countMode,
            remainingDays: balance.remaining,
          };
        }

        const baseLabel = p.name?.trim() || p.requestType;
        const limitLabel = formatPolicyLimit(limit.limitDay, limit.limitType);
        return {
          value,
          requestType: p.requestType,
          policyUuid: p.uuid,
          policyId: p.id,
          policyName: p.name,
          label: limitLabel ? `${baseLabel} (${limitLabel})` : baseLabel,
          documentRequired: p.documentRequired,
          countMode: p.countMode,
          remainingDays: limit.limitDay,
        };
      })
      .filter((o) => o !== null) as LeaveTypeOption[];
    return filtered.length > 0 ? filtered : fallback;
  }, [
    annualRemaining,
    employmentStatus,
    leaveBalance.annualUsed,
    leaveBalance.personalUsed,
    leaveBalance.sickUsed,
    leaveBalanceByPolicyUuid,
    personalRemaining,
    policyRecords,
    sickRemaining,
    user?.gender,
  ]);

  const selectedPolicy = useMemo(
    () =>
      leaveTypeOptions.find((o) => o.value === selectedPolicyValue) ??
      leaveTypeOptions[0],
    [leaveTypeOptions, selectedPolicyValue],
  );

  const duration = useMemo(
    () =>
      calcLeaveDuration({
        startDate: leaveStartDate,
        startPeriod,
        endDate: leaveEndDate,
        endPeriod,
        holidayDateKeys: holidaySet,
        countMode: selectedPolicy?.countMode,
      }),
    [
      leaveStartDate,
      startPeriod,
      leaveEndDate,
      endPeriod,
      holidaySet,
      selectedPolicy?.countMode,
    ],
  );

  // Latest end date the policy balance still covers. Weekends and holidays
  // cost nothing, so this reaches past them — 5 days from Mon 07/09 normally
  // ends Fri 11/09, but a holiday on 11/09 pushes it to Mon 14/09.
  //
  // fitEndPeriod lets a half-day balance reach the further date (4.5 days
  // gets to 11/09 by finishing at midday); the effect below then sets the
  // period that makes it fit, so the offered date is never overrun.
  const maxEndDate = useMemo(
    () =>
      getMaxLeaveEndDate({
        startDate: leaveStartDate,
        startPeriod,
        holidayDateKeys: holidaySet,
        countMode: selectedPolicy?.countMode,
        remainingDays: selectedPolicy?.remainingDays,
        fitEndPeriod: true,
      }),
    [
      leaveStartDate,
      startPeriod,
      holidaySet,
      selectedPolicy?.countMode,
      selectedPolicy?.remainingDays,
    ],
  );

  // Switching policy, start date or period can shrink the window under an
  // already-picked end date — drop it rather than submit an over-budget range.
  useEffect(() => {
    if (leaveEndDate && maxEndDate && leaveEndDate > maxEndDate) {
      setLeaveEndDate(undefined);
    }
  }, [leaveEndDate, maxEndDate]);

  // Fit the end period to what is left. A 4.5-day balance running to 11/09
  // only works as a half day, so finishing in the morning (or, having started
  // in the afternoon, staying on afternoons) is chosen for the user rather
  // than left as an over-budget range they have to notice and fix. Only steps
  // in when the current pairing actually overruns — a choice that fits is
  // left alone.
  const remainingDays = selectedPolicy?.remainingDays;
  const countMode = selectedPolicy?.countMode;
  // calendarDays policies count every day, so weekends and official holidays
  // are pickable; workingDays policies grey them out.
  const isNonWorkingDay = (d: Date) =>
    countMode !== "calendarDays" &&
    (isWeekend(d) || holidaySet.has(format(d, "yyyy-MM-dd")));
  useEffect(() => {
    if (!leaveStartDate || !leaveEndDate || remainingDays == null) return;
    const args = {
      startDate: leaveStartDate,
      startPeriod,
      endDate: leaveEndDate,
      holidayDateKeys: holidaySet,
      countMode,
    };
    const current = calcLeaveDuration({ ...args, endPeriod });
    if (current != null && current <= remainingDays) return;

    const trimmed = calcLeaveDuration({ ...args, endPeriod: "morning" });
    if (trimmed != null && trimmed <= remainingDays) setEndPeriod("morning");
  }, [
    leaveStartDate,
    leaveEndDate,
    startPeriod,
    endPeriod,
    holidaySet,
    countMode,
    remainingDays,
  ]);

  const approverRuleText = useMemo(
    () => getLeaveApproverRuleText(duration),
    [duration],
  );

  const documentRequired = useMemo(
    () => selectedPolicy?.documentRequired ?? "no",
    [selectedPolicy],
  );

  // Loading a request into the form sets its policy and doc choice together;
  // skip the reset for that one policy change so the doc choice survives.
  const keepDocChoiceForPolicyRef = useRef<string | null>(null);
  useEffect(() => {
    const keep = keepDocChoiceForPolicyRef.current === selectedPolicyValue;
    keepDocChoiceForPolicyRef.current = null;
    if (keep) return;
    setDocUploadChoice(null);
    setDocFile(null);
  }, [selectedPolicyValue]);

  const prevOptionsRef = useRef<string>("");
  useEffect(() => {
    const firstValue = leaveTypeOptions[0]?.value;
    if (!firstValue) return;
    const optionsKey = leaveTypeOptions.map((o) => o.value).join(",");
    if (optionsKey === prevOptionsRef.current) return;
    prevOptionsRef.current = optionsKey;
    const exists = leaveTypeOptions.some(
      (o) => o.value === selectedPolicyValue,
    );
    if (!exists) setSelectedPolicyValue(firstValue);
  }, [leaveTypeOptions, selectedPolicyValue]);

  useEffect(() => {
    if (myCurrentLeavesError) {
      toast.error("ໂຫຼດຄຳຮ້ອງຂໍລາພັກບໍ່ໄດ້");
      console.error(myCurrentLeavesError);
    }
  }, [myCurrentLeavesError]);

  // ── Driver.js tour ──
  const TOUR_KEY = "leave-form-tour-seen";

  const startTour = useCallback(() => {
    const driverObj = driver({
      showProgress: true,
      animate: true,
      overlayColor: "rgba(0,0,0,0.55)",
      nextBtnText: "ຕໍ່ໄປ",
      prevBtnText: "ກັບຄືນ",
      doneBtnText: "ເຂົ້າໃຈແລ້ວ",
      progressText: "{{current}} / {{total}}",
      steps: [
        {
          element: "#leave-section-type",
          popover: {
            title: "ເລືອກປະເພດການລາ",
            description:
              "ເລືອກປະເພດການລາທີ່ຕ້ອງການ ເຊັ່ນ: ລາພັກຜ່ອນ, ລາເຈັບ, ລາກິດສ່ວນຕົວ ຯລຯ",
            side: "bottom" as const,
            align: "center" as const,
          },
        },
        {
          element: "#leave-section-dates",
          popover: {
            title: "ກຳນົດໄລຍະເວລາ",
            description:
              "ເລືອກວັນເລີ່ມ-ສິ້ນສຸດ ແລະ ຊ່ວງເວລາ (ເຊົ້າ/ບ່າຍ) ພ້ອມໃສ່ເຫດຜົນການລາ",
            side: "bottom" as const,
            align: "center" as const,
          },
        },
        {
          element: "#leave-section-successor",
          popover: {
            title: "ເລືອກຜູ້ຮັບວຽກຕໍ່",
            description:
              "ເລືອກເພື່ອນຮ່ວມງານທີ່ຈະຮັບຜິດຊອບວຽກແທນໃນຊ່ວງທີ່ລາ (ບໍ່ບັງຄັບ)",
            side: "bottom" as const,
            align: "center" as const,
          },
        },
        {
          element: "#leave-submit-btn",
          popover: {
            title: "ສົ່ງຄຳຮ້ອງຂໍ",
            description: "ກວດສອບຂໍ້ມູນໃຫ້ຖືກຕ້ອງແລ້ວກົດສົ່ງ",
            side: "top" as const,
            align: "center" as const,
          },
        },
        {
          element: "#leave-recent-requests",
          popover: {
            title: "ຄຳຮ້ອງຂໍລ່າສຸດ",
            description:
              "ເບິ່ງສະຖານະຄຳຮ້ອງຂໍທີ່ຜ່ານມາ — ກົດເພື່ອເບິ່ງລາຍລະອຽດ",
            side: "top" as const,
            align: "center" as const,
          },
        },
      ],
      onDestroyed: () => {
        localStorage.setItem(TOUR_KEY, "1");
      },
    });
    driverObj.drive();
  }, []);

  useEffect(() => {
    if (!localStorage.getItem(TOUR_KEY)) {
      const timer = setTimeout(startTour, 600);
      return () => clearTimeout(timer);
    }
  }, [startTour]);

  function handleStartDateSelect(date?: Date) {
    setLeaveStartDate(date);
    if (date && leaveEndDate && date > leaveEndDate) setLeaveEndDate(undefined);
  }

  function handleStartPeriodChange(period: Period) {
    setStartPeriod(period);
    if (
      leaveStartDate &&
      leaveEndDate &&
      leaveStartDate.toDateString() === leaveEndDate.toDateString() &&
      period === "afternoon"
    ) {
      setEndPeriod("afternoon");
    }
  }

  function resetForm() {
    setEditingLeave(null);
    setSelectedPolicyValue(leaveTypeOptions[0]?.value || "annual");
    setSelectedSuccessorUid("");
    setDelegateResponsibilities(false);
    setDelegateDocumentSigning(false);
    setDelegateO9Approval(false);
    setDelegateOther(false);
    setDelegateOtherReason("");
    setLeaveStartDate(undefined);
    setStartPeriod("morning");
    setLeaveEndDate(undefined);
    setEndPeriod("afternoon");
    setLeaveReason("");
    applyDefaultReferences();
    setDocUploadChoice(null);
    setDocFile(null);
  }

  function startEditLeave(leave: (typeof myCurrentLeaveRequests)[number]) {
    const option =
      leaveTypeOptions.find(
        (o) =>
          (leave.policyUuid && o.policyUuid === leave.policyUuid) ||
          (leave.policyId && o.policyId === leave.policyId),
      ) ?? leaveTypeOptions.find((o) => o.value === leave.type);
    if (option) {
      keepDocChoiceForPolicyRef.current = option.value;
      setSelectedPolicyValue(option.value);
    }
    setLeaveStartDate(new Date(`${leave.startDate}T00:00:00`));
    setStartPeriod(leave.startPeriod ?? "morning");
    setLeaveEndDate(new Date(`${leave.endDate}T00:00:00`));
    setEndPeriod(leave.endPeriod ?? "afternoon");
    setLeaveReason(leave.reason ?? "");
    // A request filed before "ອີງຕາມ" was saved starts from the defaults.
    const savedReferences = leave["legal-basis"]?.map((e) => e.detail);
    if (savedReferences?.length) changeReferences(savedReferences);
    else applyDefaultReferences();
    setSelectedSuccessorUid(leave.successorUid ?? "");
    setDelegateResponsibilities(!!leave.taskDelegation?.responsibilities);
    setDelegateDocumentSigning(!!leave.taskDelegation?.documentSigning);
    setDelegateO9Approval(!!leave.taskDelegation?.o9Approval);
    setDelegateOther(!!leave.taskDelegation?.other);
    setDelegateOtherReason(leave.taskDelegation?.otherReason ?? "");
    setDocUploadChoice(
      leave.docStatus === "now"
        ? "now"
        : leave.docStatus === "later"
          ? "later"
          : null,
    );
    setDocFile(null);
    setEditingLeave(leave);
    setSelectedLeave(null);
    document
      .getElementById("leave-section-type")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const handleCopyAutoSend = async () => {
    if (!selectedLeave) return;
    const signature = await ensureSignature();
    if (!signature) return;
    setIsCopySending(true);
    try {
      const {
        id: _id,
        status: _status,
        createdAt: _createdAt,
        approvals: _approvals,
        requiredApprovers: _requiredApprovers,
        reviewedBy: _reviewedBy,
        reviewedAt: _reviewedAt,
        ...rest
      } = selectedLeave;

      const newDuration = calcLeaveDuration({
        startDate: new Date(selectedLeave.startDate),
        startPeriod: "afternoon",
        endDate: new Date(selectedLeave.endDate),
        endPeriod: "afternoon",
        holidayDateKeys: holidaySet,
      });

      await submitLeaveRequest({
        ...rest,
        requesterSignature: signatureStamp(
          signature,
          loggedInUserUuid,
          requesterName,
        ),
        startPeriod: "afternoon",
        endPeriod: "afternoon",
        duration: newDuration ?? undefined,
      });
      await refetchMyCurrentLeaves();
      toast.success("ສົ່ງຄຳຮ້ອງຂໍລາຕອນບ່າຍສຳເລັດ");
      setSelectedLeave(null);
    } catch (err) {
      toast.error("ບໍ່ສາມາດສົ່ງຄຳຮ້ອງຂໍໄດ້");
      console.error(err);
    } finally {
      setIsCopySending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveStartDate || !leaveEndDate) {
      toast.error("ກະລຸນາເລືອກວັນທີ");
      return;
    }
    if (
      countMode !== "calendarDays" &&
      (isWeekend(leaveStartDate) || isWeekend(leaveEndDate))
    ) {
      toast.error("ບໍ່ສາມາດລາໃນວັນເສົາ-ອາທິດ");
      return;
    }
    if (!duration || duration <= 0) {
      toast.error("ວັນສິ້ນສຸດຕ້ອງຫຼັງວັນເລີ່ມ");
      return;
    }
    if (!leaveReason.trim()) {
      toast.error("ກະລຸນາໃສ່ເຫດຜົນ");
      return;
    }
    if (
      (documentRequired === "yes" || documentRequired === "option") &&
      docUploadChoice === null
    ) {
      toast.error("ກະລຸນາເລືອກວິທີອັບໂຫຼດເອກະສານ");
      return;
    }
    if (docUploadChoice === "now" && !docFile && !editingLeave?.docLink) {
      toast.error("ກະລຸນາເລືອກໄຟລ໌ເອກະສານ");
      return;
    }
    if (
      selectedSuccessor &&
      !delegateResponsibilities &&
      !delegateDocumentSigning &&
      !delegateO9Approval &&
      !delegateOther
    ) {
      toast.error("ກະລຸນາເລືອກໜ້າທີ່ທີ່ຈະມອບໝາຍໃຫ້ຜູ້ຮັບວຽກຕໍ່ຢ່າງໜ້ອຍໜຶ່ງຢ່າງ");
      return;
    }
    if (selectedSuccessor && delegateOther && !delegateOtherReason.trim()) {
      toast.error("ກະລຸນາລະບຸລາຍລະອຽດໜ້າທີ່ອື່ນໆ");
      return;
    }

    // The requester signs a new request; an edit keeps the original stamp.
    const signature = editingLeave ? null : await ensureSignature();
    if (!editingLeave && !signature) return;

    setIsSubmitting(true);
    try {
      const createdBy =
        [
          user?.firstNameLo || user?.firstName,
          user?.lastNameLo || user?.lastName,
        ]
          .filter(Boolean)
          .join(" ") || undefined;
      const dept =
        typeof user?.department === "object" && user.department
          ? (user.department as any)
          : undefined;

      // Upload file to Firebase Storage if user chose 'now'
      let docLink: string | undefined = undefined;
      if (docUploadChoice === "now" && docFile) {
        const ext = docFile.name.split(".").pop() ?? "file";
        docLink = await uploadAttachment(
          `leaves/${loggedInUserUuid}/${Date.now()}.${ext}`,
          docFile,
        );
      }

      const workLocationType = await fetchWorkLocationType(workLocationUuid);
      const legalBasisEntries = toLegalBasisEntries(references);

      if (editingLeave) {
        // Approvals are rebuilt from the new duration — a 2-day request
        // stretched to 3 days now also needs the manager slot.
        await updateLeaveRequest({
          leaveId: editingLeave.id,
          approvals: buildInitialLeaveApprovals(duration ?? undefined),
          requiredApprovers: getRequiredLeaveApprovers(duration ?? undefined),
          actorUid: loggedInUserUuid,
          actorName: createdBy,
          updates: {
            type: selectedPolicy?.requestType || "annual",
            policyUuid: selectedPolicy?.policyUuid,
            policyId: selectedPolicy?.policyId || undefined,
            policyName: selectedPolicy?.policyName || selectedPolicy?.label,
            startDate: format(leaveStartDate, "yyyy-MM-dd"),
            startPeriod,
            endDate: format(leaveEndDate, "yyyy-MM-dd"),
            endPeriod,
            duration: duration ?? undefined,
            reason: leaveReason,
            "legal-basis":
              legalBasisEntries.length > 0 ? legalBasisEntries : undefined,
            successorUid: selectedSuccessor?.uid,
            successorNameLo: selectedSuccessor
              ? [selectedSuccessor.firstNameLo, selectedSuccessor.lastNameLo]
                  .filter(Boolean)
                  .join(" ")
              : undefined,
            successorNameEn: selectedSuccessor
              ? [selectedSuccessor.firstNameEn, selectedSuccessor.lastNameEn]
                  .filter(Boolean)
                  .join(" ")
              : undefined,
            successorGender: selectedSuccessor?.gender,
            taskDelegation: selectedSuccessor
              ? {
                  responsibilities: delegateResponsibilities,
                  documentSigning: delegateDocumentSigning,
                  o9Approval: delegateO9Approval,
                  other: delegateOther,
                  otherReason: delegateOther
                    ? delegateOtherReason.trim() || null
                    : null,
                }
              : undefined,
            to: getLeaveRecipientText(
              duration,
              isLPB,
              workLocationNameLo,
              workLocationType,
            ),
            remainingDaysBeforeRequest: selectedPolicy?.remainingDays,
            remainingDaysAfterRequest:
              selectedPolicy?.remainingDays != null && duration != null
                ? selectedPolicy.remainingDays - duration
                : selectedPolicy?.remainingDays,
            docStatus:
              docUploadChoice === "now"
                ? "now"
                : docUploadChoice === "later"
                  ? "later"
                  : null,
            // A new file replaces the old one; "now" with no new file keeps
            // the existing attachment; any other choice drops it.
            docLink:
              docUploadChoice === "now"
                ? (docLink ?? editingLeave.docLink)
                : undefined,
          },
        });
        queryClient.invalidateQueries({ queryKey: leaveKeys.all });
        await refetchMyCurrentLeaves();
        toast.success("ແກ້ໄຂຄຳຮ້ອງຂໍສຳເລັດ");
        resetForm();
        return;
      }

      await submitLeaveRequest(
        {
          leaveUserUuid: loggedInUserUuid || undefined,
          requesterSignature: signature
            ? signatureStamp(signature, loggedInUserUuid, requesterName)
            : undefined,
          leaveImage: user?.profileImage || user?.photo3x4Url || null,
          leaveUserName: createdBy,
          leaveGender: user?.gender,
          species: "owner",
          createdByUid: loggedInUserUuid || undefined,
          type: selectedPolicy?.requestType || "annual",
          policyUuid: selectedPolicy?.policyUuid,
          policyId: selectedPolicy?.policyId || undefined,
          policyName: selectedPolicy?.policyName || selectedPolicy?.label,
          createdBy,
          startDate: format(leaveStartDate, "yyyy-MM-dd"),
          startPeriod,
          endDate: format(leaveEndDate, "yyyy-MM-dd"),
          endPeriod,
          duration: duration ?? undefined,
          reason: leaveReason,
          "legal-basis": legalBasisEntries.length > 0 ? legalBasisEntries : undefined,
          departmentUid: departmentUuid || dept?.uuid,
          departmentNameLo: dept?.department,
          departmentNameEn: dept?.title,
          successorUid: selectedSuccessor?.uid,
          successorNameLo: selectedSuccessor
            ? [selectedSuccessor.firstNameLo, selectedSuccessor.lastNameLo]
                .filter(Boolean)
                .join(" ")
            : undefined,
          successorNameEn: selectedSuccessor
            ? [selectedSuccessor.firstNameEn, selectedSuccessor.lastNameEn]
                .filter(Boolean)
                .join(" ")
            : undefined,
          successorGender: selectedSuccessor?.gender,
          taskDelegation: selectedSuccessor
            ? {
                responsibilities: delegateResponsibilities,
                documentSigning: delegateDocumentSigning,
                o9Approval: delegateO9Approval,
                other: delegateOther,
                otherReason: delegateOther ? delegateOtherReason.trim() || null : null,
              }
            : undefined,
          jobTitle: user?.jobTitle || user?.position,
          jobTitleLo: user?.jobTitleLo || undefined,
          workLocationUid: workLocationUuid,
          workLocationNameLo: workLocationNameLo,
          to: getLeaveRecipientText(duration, isLPB, workLocationNameLo, workLocationType),
          // Both sides of the deduction: what was left going in, and what is
          // left after this request. 5 available minus a 4-day request saves
          // before 5, after 1. The "after" figure falls back to the raw
          // balance only when there is no duration to subtract (dates
          // incomplete), which the submit guard already rules out.
          remainingDaysBeforeRequest: selectedPolicy?.remainingDays,
          remainingDaysAfterRequest:
            selectedPolicy?.remainingDays != null && duration != null
              ? selectedPolicy.remainingDays - duration
              : selectedPolicy?.remainingDays,
          docStatus:
            docUploadChoice === "now"
              ? "now"
              : docUploadChoice === "later"
                ? "later"
                : null,
          docLink,
        },
        isCLive || isHousekeeper
          ? { autoApproveDeptHead: true }
          : undefined,
      );
      await refetchMyCurrentLeaves();
      playSuccessSound();
      setShowSuccessDialog(true);
      resetForm();
    } catch (err) {
      if (err instanceof LeaveAlreadyReviewedError) {
        toast.error("ຄຳຮ້ອງຂໍນີ້ຖືກພິຈາລະນາແລ້ວ ບໍ່ສາມາດແກ້ໄຂໄດ້");
        await refetchMyCurrentLeaves();
        resetForm();
      } else {
        toast.error(
          err instanceof UploadTruncatedError
            ? UPLOAD_TRUNCATED_MESSAGE
            : "ບໍ່ສາມາດສົ່ງຄຳຮ້ອງຂໍໄດ້",
        );
      }
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">ແບບຟອມຂໍພັກຜ່ອນ</CardTitle>
          <CardDescription>ຍື່ນຄຳຮ້ອງຂໍລາພັກ</CardDescription>
          <CardAction>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={startTour}
            >
              <HelpCircle className="w-5 h-5 text-muted-foreground" />
            </Button>
          </CardAction>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            {editingLeave && (
              <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
                <Pencil className="w-4 h-4 shrink-0" />
                <span className="flex-1">
                  ກຳລັງແກ້ໄຂຄຳຮ້ອງຂໍ{" "}
                  {format(new Date(editingLeave.startDate), "dd/MM/yyyy")}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={resetForm}
                >
                  ຍົກເລີກ
                </Button>
              </div>
            )}
            {/* Section 1: Leave type */}
            <div
              id="leave-section-type"
              className="rounded-lg border bg-card p-4 space-y-3"
            >
              <SectionHeader number={1} icon={FileText} title="ປະເພດການລາ" />
              <Combobox
                value={selectedPolicyValue}
                onValueChange={setSelectedPolicyValue}
                options={leaveTypeOptions.map((o) => ({
                  value: o.value,
                  label: o.label,
                }))}
                placeholder="ເລືອກປະເພດ"
                searchPlaceholder="ຄົ້ນຫາປະເພດ..."
              />
            </div>

            {/* Section 2: Dates */}
            <div
              id="leave-section-dates"
              className="rounded-lg border bg-card p-4 space-y-4"
            >
              <SectionHeader
                number={2}
                icon={CalendarIcon}
                title="ໄລຍະເວລາລາ"
              />

              <div className="grid grid-cols-2 gap-3">
                <Field>
                  <FieldLabel>ວັນເລີ່ມຕົ້ນ</FieldLabel>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className={cn(
                          "w-full justify-start text-left font-normal",
                          !leaveStartDate && "text-muted-foreground",
                        )}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {leaveStartDate
                          ? format(leaveStartDate, "dd/MM/yyyy")
                          : "ເລືອກວັນທີ"}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0">
                      <Calendar
                        mode="single"
                        selected={leaveStartDate}
                        onSelect={handleStartDateSelect}
                        disabled={isNonWorkingDay}
                      />
                    </PopoverContent>
                  </Popover>
                  <div className="flex gap-1 mt-1.5">
                    {(["morning", "afternoon"] as Period[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => handleStartPeriodChange(p)}
                        className={cn(
                          "flex-1 flex items-center justify-center gap-1 text-xs py-1.5 rounded border transition-colors",
                          startPeriod === p
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-transparent border-input text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {p === "morning" ? (
                          <>
                            <Sun className="w-3 h-3" /> ເຊົ້າ
                          </>
                        ) : (
                          <>
                            <Sunset className="w-3 h-3" /> ບ່າຍ
                          </>
                        )}
                      </button>
                    ))}
                  </div>
                </Field>

                <Field>
                  <FieldLabel>ວັນສິ້ນສຸດ</FieldLabel>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className={cn(
                          "w-full justify-start text-left font-normal",
                          !leaveEndDate && "text-muted-foreground",
                        )}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {leaveEndDate
                          ? format(leaveEndDate, "dd/MM/yyyy")
                          : "ເລືອກວັນທີ"}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0">
                      <Calendar
                        mode="single"
                        selected={leaveEndDate}
                        onSelect={setLeaveEndDate}
                        disabled={(d) =>
                          isNonWorkingDay(d) ||
                          (!!leaveStartDate && d < leaveStartDate) ||
                          // Past the policy balance — greyed out rather than
                          // rejected after the fact on submit.
                          (!!maxEndDate && d > maxEndDate)
                        }
                      />
                    </PopoverContent>
                  </Popover>
                  <div className="flex gap-1 mt-1.5">
                    {(["morning", "afternoon"] as Period[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        disabled={
                          p === "morning" &&
                          !!(
                            leaveStartDate &&
                            leaveEndDate &&
                            leaveStartDate.toDateString() ===
                              leaveEndDate.toDateString() &&
                            startPeriod === "afternoon"
                          )
                        }
                        onClick={() => setEndPeriod(p)}
                        className={cn(
                          "flex-1 flex items-center justify-center gap-1 text-xs py-1.5 rounded border transition-colors",
                          endPeriod === p
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-transparent border-input text-muted-foreground hover:bg-muted",
                          "disabled:opacity-40 disabled:cursor-not-allowed",
                        )}
                      >
                        {p === "morning" ? (
                          <>
                            <Sun className="w-3 h-3" /> ເຊົ້າ
                          </>
                        ) : (
                          <>
                            <Sunset className="w-3 h-3" /> ບ່າຍ
                          </>
                        )}
                      </button>
                    ))}
                  </div>
                  {maxEndDate && (
                    <p className="text-muted-foreground mt-1.5 text-xs">
                      ເລືອກໄດ້ສູງສຸດ {format(maxEndDate, "dd/MM/yyyy")} (ຍອດຄົງເຫຼືອ{" "}
                      {selectedPolicy?.remainingDays} ວັນ)
                    </p>
                  )}
                </Field>
              </div>

              {duration !== null && (
                <div className="flex items-center gap-3 rounded-md bg-primary/5 border border-primary/20 px-3 py-2">
                  <CalendarIcon className="w-4 h-4 text-primary shrink-0" />
                  <span className="text-sm text-muted-foreground">ຈຳນວນ:</span>
                  <Badge variant="secondary" className="font-semibold">
                    {formatDuration(duration)}
                  </Badge>
                  <span className="text-xs text-muted-foreground ml-auto">
                    {approverRuleText}
                  </span>
                </div>
              )}

              <Field>
                <FieldLabel>ເຫດຜົນ</FieldLabel>
                <Textarea
                  placeholder="ອະທິບາຍເຫດຜົນການລາ..."
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  rows={3}
                />
              </Field>

              <Field>
                <FieldLabel>ອີງຕາມ</FieldLabel>
                <div className="space-y-2">
                  {references.map((ref, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <Textarea
                        value={ref}
                        rows={1}
                        className="min-h-9"
                        placeholder={`ອີງຕາມ ${idx + 1}...`}
                        onChange={(e) =>
                          changeReferences(
                            references.map((r, i) =>
                              i === idx ? e.target.value : r,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          changeReferences(
                            references.filter((_, i) => i !== idx),
                          )
                        }
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  ))}
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => changeReferences([...references, ""])}
                    >
                      <Plus className="w-4 h-4 mr-1" />
                      ເພີ່ມອີງຕາມ
                    </Button>
                    {defaultReferences.length > 0 &&
                      !sameList(references, defaultReferences) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="ml-2 text-muted-foreground"
                          onClick={applyDefaultReferences}
                        >
                          <RotateCcw className="w-4 h-4 mr-1" />
                          ໃຊ້ຕາມລະບຽບ
                        </Button>
                      )}
                  </div>
                </div>
              </Field>
            </div>

            {/* Section 3: Successor */}
            <div
              id="leave-section-successor"
              className="rounded-lg border bg-card p-4 space-y-3"
            >
              <SectionHeader
                number={3}
                icon={Users}
                title="ຜູ້ຮັບວຽກຕໍ່ (ທາງເລືອກ)"
              />
              <Combobox
                value={selectedSuccessorUid}
                onValueChange={setSelectedSuccessorUid}
                options={[
                  { value: "none", label: "ບໍ່ລະບຸ" },
                  ...successorOptions.map((emp) => ({
                    value: emp.uid || emp.id || "",
                    label:
                      [
                        emp.firstNameLo || emp.firstNameEn,
                        emp.lastNameLo || emp.lastNameEn,
                      ]
                        .filter(Boolean)
                        .join(" ") ||
                      emp.email ||
                      "",
                    subLabel: emp.jobTitle,
                  })),
                ]}
                placeholder="ບໍ່ລະບຸ"
                searchPlaceholder="ຄົ້ນຫາຊື່ຫຼືຕຳແໜ່ງ..."
              />
              {selectedSuccessor && (
                <div className="flex items-center gap-3 rounded-md bg-muted/60 px-3 py-2.5">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-muted text-muted-foreground shrink-0">
                    <User className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {[
                        selectedSuccessor.firstNameLo ||
                          selectedSuccessor.firstNameEn,
                        selectedSuccessor.lastNameLo ||
                          selectedSuccessor.lastNameEn,
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {selectedSuccessor.jobTitle}
                    </p>
                  </div>
                </div>
              )}

              {selectedSuccessor && (
                <div className="space-y-2.5 pt-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    ມອບໝາຍໜ້າທີ່ໃຫ້ຜູ້ຮັບວຽກຕໍ່
                  </p>

                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      id="delegate-responsibilities"
                      checked={delegateResponsibilities}
                      onCheckedChange={(c) =>
                        setDelegateResponsibilities(c === true)
                      }
                    />
                    <Label
                      htmlFor="delegate-responsibilities"
                      className="text-sm font-normal cursor-pointer"
                    >
                      ໜ້າທີ່ຮັບຜິດຊອບ
                    </Label>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      id="delegate-document-signing"
                      checked={delegateDocumentSigning}
                      onCheckedChange={(c) =>
                        setDelegateDocumentSigning(c === true)
                      }
                    />
                    <Label
                      htmlFor="delegate-document-signing"
                      className="text-sm font-normal cursor-pointer"
                    >
                      ສິດໃນການເຊັນເອກະສານຕ່າງໆ
                    </Label>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      id="delegate-o9-approval"
                      checked={delegateO9Approval}
                      onCheckedChange={(c) => setDelegateO9Approval(c === true)}
                    />
                    <Label
                      htmlFor="delegate-o9-approval"
                      className="text-sm font-normal cursor-pointer"
                    >
                      ສິດອະນຸມັດລະບົບ O9
                    </Label>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <Checkbox
                      id="delegate-other"
                      checked={delegateOther}
                      onCheckedChange={(c) => {
                        const checked = c === true;
                        setDelegateOther(checked);
                        if (!checked) setDelegateOtherReason("");
                      }}
                    />
                    <Label
                      htmlFor="delegate-other"
                      className="text-sm font-normal cursor-pointer"
                    >
                      ອື່ນໆ
                    </Label>
                  </div>

                  {delegateOther && (
                    <Textarea
                      placeholder="ລະບຸລາຍລະອຽດໜ້າທີ່ອື່ນໆ ຢູ່ບ່ອນນີ້..."
                      value={delegateOtherReason}
                      onChange={(e) => setDelegateOtherReason(e.target.value)}
                      rows={2}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Section 4: Document Upload */}
            {documentRequired !== "no" && (
              <div className="rounded-lg border bg-card p-4 space-y-3">
                <SectionHeader
                  number={4}
                  icon={Upload}
                  title={
                    documentRequired === "yes"
                      ? "ເອກະສານປະກອບ (ຕ້ອງການ)"
                      : "ເອກະສານປະກອບ (ທາງເລືອກ)"
                  }
                />

                {documentRequired === "yes" && (
                  <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                    ປະເພດການລານີ້ຕ້ອງການເອກະສານ — ກະລຸນາເລືອກ
                  </p>
                )}

                <div className="grid grid-cols-1 gap-2">
                  {/* Upload now */}
                  <button
                    type="button"
                    onClick={() => setDocUploadChoice("now")}
                    className={cn(
                      "flex items-center gap-3 rounded-lg border px-4 py-3 text-sm text-left transition-colors",
                      docUploadChoice === "now"
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-input hover:bg-muted",
                    )}
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <div>
                      <p className="font-medium">ອັບໂຫຼດຕອນນີ້</p>
                      <p className="text-xs text-muted-foreground">
                        ເລືອກໄຟລ໌ແນບທັນທີ
                      </p>
                    </div>
                    {docUploadChoice === "now" && (
                      <CheckCircle className="w-4 h-4 ml-auto shrink-0" />
                    )}
                  </button>

                  {/* Upload later */}
                  <button
                    type="button"
                    onClick={() => {
                      setDocUploadChoice("later");
                      setDocFile(null);
                    }}
                    className={cn(
                      "flex items-center gap-3 rounded-lg border px-4 py-3 text-sm text-left transition-colors",
                      docUploadChoice === "later"
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-input hover:bg-muted",
                    )}
                  >
                    <Timer className="w-4 h-4 shrink-0" />
                    <div>
                      <p className="font-medium">ອັບໂຫຼດພາຍຫຼັງ</p>
                      <p className="text-xs text-muted-foreground">
                        ສົ່ງຄຳຮ້ອງກ່ອນ ແລ້ວຄ່ອຍແນບໃຫ້ທີ່ຫຼັງ
                      </p>
                    </div>
                    {docUploadChoice === "later" && (
                      <CheckCircle className="w-4 h-4 ml-auto shrink-0" />
                    )}
                  </button>

                  {/* Skip — only for optional */}
                  {documentRequired === "option" && (
                    <button
                      type="button"
                      onClick={() => {
                        setDocUploadChoice("skip");
                        setDocFile(null);
                      }}
                      className={cn(
                        "flex items-center gap-3 rounded-lg border px-4 py-3 text-sm text-left transition-colors",
                        docUploadChoice === "skip"
                          ? "border-primary bg-primary/5 text-primary"
                          : "border-input hover:bg-muted",
                      )}
                    >
                      <X className="w-4 h-4 shrink-0" />
                      <div>
                        <p className="font-medium">ບໍ່ຕ້ອງການເອກະສານ</p>
                        <p className="text-xs text-muted-foreground">
                          ດຳເນີນການໂດຍບໍ່ຕ້ອງແນບໄຟລ໌
                        </p>
                      </div>
                      {docUploadChoice === "skip" && (
                        <CheckCircle className="w-4 h-4 ml-auto shrink-0" />
                      )}
                    </button>
                  )}
                </div>

                {/* File input — shown when 'now' selected */}
                {docUploadChoice === "now" && (
                  <div className="space-y-2">
                    {editingLeave?.docLink && !docFile && (
                      <a
                        href={editingLeave.docLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 text-xs text-primary hover:underline"
                      >
                        <Paperclip className="w-3 h-3 shrink-0" />
                        ເອກະສານແນບປັດຈຸບັນ (ເລືອກໄຟລ໌ໃໝ່ເພື່ອປ່ຽນ)
                      </a>
                    )}
                    <FileUpload file={docFile} onFileSelect={setDocFile} />
                    {docFile && (
                      <button
                        type="button"
                        onClick={() => setDocFile(null)}
                        className="flex items-center gap-1 text-xs text-destructive hover:underline"
                      >
                        <X className="w-3 h-3" /> ລຶບໄຟລ໌
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <Button
              id="leave-submit-btn"
              type="submit"
              className="w-full h-11"
              size="lg"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <Spinner className="mr-2" />
              ) : (
                <Send className="w-4 h-4 mr-2" />
              )}
              {editingLeave ? "ບັນທຶກການແກ້ໄຂ" : "ສົ່ງຄຳຮ້ອງຂໍ"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Recent requests */}
      <Card id="leave-recent-requests" className="mt-4">
        <CardHeader className="flex justify-between pb-3">
          <CardTitle className="text-base">ຄຳຮ້ອງຂໍລ່າສຸດ</CardTitle>
          {pendingDocLeaves.length > 0 && (
            <Button
              variant="link"
              size="sm"
              onClick={() => router.push("/dashboard/request/leave-doc")}
            >
              ເອກະສານຍ້ອນຫຼັງ
              <span className="ml-1 inline-flex items-center justify-center w-5 h-5 rounded-full bg-red-500 text-white text-[11px] font-bold">
                {pendingDocLeaves.length}
              </span>
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {myCurrentLeaveRequests.length === 0 ? (
            <div className="flex flex-col items-center py-6 text-muted-foreground gap-2">
              <FileText className="w-8 h-8 opacity-30" />
              <p className="text-sm">ຍັງບໍ່ມີຄຳຮ້ອງຂໍ</p>
            </div>
          ) : (
            <div className="space-y-2 ">
              {myCurrentLeaveRequests.map((request) => (
                <button
                  key={request.id}
                  type="button"
                  onClick={() => setSelectedLeave(request)}
                  className="w-full flex items-center gap-3 p-3 rounded-lg border bg-card text-left hover:bg-muted/50 transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">
                      {request.policyName || request.type}
                    </p>
                    <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                      <CalendarIcon className="w-3 h-3" />
                      {format(new Date(request.startDate), "dd/MM")}
                      <ArrowRight className="w-3 h-3" />
                      {format(new Date(request.endDate), "dd/MM/yyyy")}
                      {request.duration !== undefined && (
                        <span className="ml-1 opacity-70">
                          · {formatDuration(request.duration)}
                        </span>
                      )}
                    </p>
                  </div>
                  <Badge
                    variant={getStatusVariant(request.status)}
                    className="flex items-center gap-1 shrink-0"
                  >
                    {getStatusIcon(request.status)}
                    {request.status}
                  </Badge>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Detail dialog */}
      <Dialog
        open={!!selectedLeave}
        onOpenChange={(open) => {
          if (!open) setSelectedLeave(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {selectedLeave?.policyName || selectedLeave?.type}
            </DialogTitle>
          </DialogHeader>
          {selectedLeave &&
            (() => {
              const hasAfternoonContinuation = myCurrentLeaveRequests.some(
                (r) =>
                  r.id !== selectedLeave.id &&
                  r.startDate === selectedLeave.startDate &&
                  r.endDate === selectedLeave.endDate &&
                  r.startPeriod === "afternoon" &&
                  r.endPeriod === "afternoon",
              );
              return (
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">ສະຖານະ</span>
                    <Badge
                      variant={getStatusVariant(selectedLeave.status)}
                      className="flex items-center gap-1"
                    >
                      {getStatusIcon(selectedLeave.status)}
                      {selectedLeave.status}
                    </Badge>
                  </div>
                  <Separator />
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-0.5">
                      <p className="text-xs text-muted-foreground">
                        ວັນເລີ່ມຕົ້ນ
                      </p>
                      <p className="font-medium">
                        {format(
                          new Date(selectedLeave.startDate),
                          "dd MMM yyyy",
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {selectedLeave.startPeriod === "morning"
                          ? "ຕອນເຊົ້າ"
                          : "ຕອນບ່າຍ"}
                      </p>
                    </div>
                    <div className="space-y-0.5">
                      <p className="text-xs text-muted-foreground">
                        ວັນສິ້ນສຸດ
                      </p>
                      <p className="font-medium">
                        {format(new Date(selectedLeave.endDate), "dd MMM yyyy")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {selectedLeave.endPeriod === "morning"
                          ? "ຕອນເຊົ້າ"
                          : "ຕອນບ່າຍ"}
                      </p>
                    </div>
                  </div>
                  {selectedLeave.duration !== undefined && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">ຈຳນວນ</span>
                      <Badge variant="secondary">
                        {formatDuration(selectedLeave.duration)}
                      </Badge>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">ວັນທີຍື່ນ</span>
                    <span>
                      {selectedLeave.createdAt?.includes("T")
                        ? format(
                            new Date(selectedLeave.createdAt),
                            "dd/MM/yyyy HH:mm",
                          )
                        : selectedLeave.createdAt}
                    </span>
                  </div>
                  <Separator />
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">ເຫດຜົນ</p>
                    <p>{selectedLeave.reason}</p>
                    {selectedLeave.species === "instead" && (
                      <p className="mt-2 text-sm text-muted-foreground">
                        ແທນດ້ວຍ: {selectedLeave.createdBy}
                      </p>
                    )}
                  </div>
                  {(selectedLeave.successorNameLo ||
                    selectedLeave.successorNameEn) && (
                    <>
                      <Separator />
                      <div>
                        <p className="text-xs text-muted-foreground mb-1">
                          ຜູ້ຮັບວຽກຕໍ່
                        </p>
                        <p>
                          {selectedLeave.successorNameLo ||
                            selectedLeave.successorNameEn}
                        </p>
                      </div>
                    </>
                  )}
                  {selectedLeave.taskDelegation && (
                    <>
                      <Separator />
                      <div>
                        <p className="text-xs text-muted-foreground mb-2">
                          ໜ້າທີ່ທີ່ມອບໝາຍ
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedLeave.taskDelegation.responsibilities && (
                            <Badge variant="outline" className="text-xs">
                              ໜ້າທີ່ຮັບຜິດຊອບ
                            </Badge>
                          )}
                          {selectedLeave.taskDelegation.documentSigning && (
                            <Badge variant="outline" className="text-xs">
                              ສິດເຊັນເອກະສານ
                            </Badge>
                          )}
                          {selectedLeave.taskDelegation.o9Approval && (
                            <Badge variant="outline" className="text-xs">
                              ສິດອະນຸມັດ O9
                            </Badge>
                          )}
                          {selectedLeave.taskDelegation.other && (
                            <Badge variant="outline" className="text-xs">
                              ອື່ນໆ
                            </Badge>
                          )}
                        </div>
                        {selectedLeave.taskDelegation.other &&
                          selectedLeave.taskDelegation.otherReason && (
                            <p className="text-sm mt-1.5">
                              {selectedLeave.taskDelegation.otherReason}
                            </p>
                          )}
                      </div>
                    </>
                  )}
                  {selectedLeave.docLink && (
                    <>
                      <Separator />
                      <a
                        href={selectedLeave.docLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 text-sm text-primary hover:underline"
                      >
                        <Paperclip className="w-4 h-4 shrink-0" />
                        ເບິ່ງເອກະສານແນບ
                      </a>
                    </>
                  )}
                  {selectedLeave.approvals &&
                    selectedLeave.approvals.length > 0 && (
                      <>
                        <Separator />
                        <div>
                          <p className="text-xs text-muted-foreground mb-2">
                            ການອະນຸມັດ
                          </p>
                          <div className="space-y-1.5">
                            {selectedLeave.approvals
                              .filter(Boolean)
                              .map((approval, i) => (
                                <div
                                  key={i}
                                  className="flex items-center justify-between"
                                >
                                  <span className="text-xs capitalize">
                                    {approval.role}
                                  </span>
                                  <Badge
                                    variant={getStatusVariant(
                                      approval.decision,
                                    )}
                                    className="flex items-center gap-1 text-xs"
                                  >
                                    {getStatusIcon(approval.decision)}
                                    {approval.decision}
                                  </Badge>
                                </div>
                              ))}
                          </div>
                        </div>
                      </>
                    )}

                  {selectedLeave.leaveUserUuid === loggedInUserUuid &&
                    isLeaveEditable(selectedLeave) && (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        onClick={() => startEditLeave(selectedLeave)}
                      >
                        <Pencil className="w-4 h-4 mr-2" />
                        ແກ້ໄຂຄຳຮ້ອງຂໍ
                      </Button>
                    )}

                  {selectedLeave.status === "approved" &&
                    selectedLeave.duration === 0.5 &&
                    selectedLeave.endPeriod === "morning" &&
                    selectedLeave.endDate === getVientianeDateStr() &&
                    !hasAfternoonContinuation && (
                      <Button
                        type="button"
                        className="w-full"
                        disabled={isCopySending}
                        onClick={handleCopyAutoSend}
                      >
                        {isCopySending ? (
                          <Spinner className="mr-2" />
                        ) : (
                          <Send className="w-4 h-4 mr-2" />
                        )}
                        ຂໍລາຕອນບ່າຍຕໍ່ (ອັດຕະໂນມັດ)
                      </Button>
                    )}
                </div>
              );
            })()}
        </DialogContent>
      </Dialog>

      {signatureGateDialog}

      {/* Success popup — shown instead of a toast after a request is submitted */}
      <Dialog open={showSuccessDialog} onOpenChange={setShowSuccessDialog}>
        <DialogContent className="max-w-xs text-center">
          <DialogHeader className="items-center">
            <div className="flex items-center justify-center w-16 h-16 rounded-full bg-emerald-100">
              <CheckCircle className="w-9 h-9 text-emerald-600" />
            </div>
            <DialogTitle>ສົ່ງຄຳຮ້ອງຂໍສຳເລັດ</DialogTitle>
          </DialogHeader>
          <Button onClick={() => setShowSuccessDialog(false)}>
            ຕົກລົງ
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
