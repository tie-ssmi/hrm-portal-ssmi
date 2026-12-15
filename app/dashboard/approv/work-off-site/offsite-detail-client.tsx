"use client";

// ** core
import { lazy, Suspense, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// ** assets / icons
import {
  ArrowLeft,
  Briefcase,
  Building2,
  BookMarked,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  Pencil,
  FileText,
  History,
  Lock,
  Users,
  Wrench,
  ShieldUser,
  XCircle,
} from "lucide-react";

// ** shared components
import { Button } from "@/components/ui/button";
import { ApprovalStep } from "@/components/offsite/ApprovalStep";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { ActivityTypeBadge } from "@/components/offsite/ActivityTypeBadge";
import { OffsiteTypeDetails } from "@/components/offsite/OffsiteTypeDetails";

const CreateRequestDialog = lazy(() =>
  import("@/components/offsite/CreateRequestDialog").then((m) => ({
    default: m.CreateRequestDialog,
  })),
);

// ** third party
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { doc, getDoc } from "firebase/firestore";
import { toast } from "sonner";

// ** config / utils / types / hooks
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import { formatDateRange, formatLaoDate, withLaoHonorific } from "@/lib/format";
import { useEmployeeGenders } from "@/hooks/use-employee-genders";
import type { OffsiteRequestDoc } from "@/types/workOutside";

// ** services
import { extractWorkLocationLog } from "@/services/audit-log";
import { useSignatureGate } from "@/hooks/use-signature-gate";
import { signatureStamp } from "@/services/signature";
import {
  getOffsiteApprovalBlock,
  getOffsiteEditBlock,
  OFFSITE_EDIT_BLOCK_MESSAGE,
  OFFSITE_APPROVAL_BLOCK_MESSAGE,
  OffsiteApprovalError,
  offsiteApprovalErrorMessage,
  type OffsiteApprover,
} from "@/services/offsite-approval";
import {
  fetchOffsiteEditHistory,
  updateOffsiteApproval,
} from "@/services/workOutside";

// ─── Sub-components ───────────────────────────────────────────────────────────

function InfoField({
  label,
  value,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ReactNode;
}) {
  return (
    <div className="bg-card rounded-lg border p-3">
      <div className="text-muted-foreground mb-1.5 inline-flex items-center gap-2 text-xs">
        {icon}
        <span>{label}</span>
      </div>
      <p className="text-foreground text-sm font-medium">{value || "—"}</p>
    </div>
  );
}

function StatusBanner({ status }: { status: string }) {
  if (status === "approved")
    return (
      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-400">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        ອະນຸມັດແລ້ວ
      </div>
    );
  if (status === "rejected")
    return (
      <div className="border-destructive/30 bg-destructive/5 text-destructive flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium">
        <XCircle className="h-4 w-4 shrink-0" />
        ປະຕິເສດແລ້ວ
      </div>
    );
  return (
    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-400">
      <Clock className="h-4 w-4 shrink-0" />
      ລໍຖ້າອະນຸມັດ
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-6 pb-8">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-20 w-full rounded-xl" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-16 rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-32 rounded-lg" />
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function OffsiteDetailClient() {
  const router = useRouter();
  const { user } = useAuth();
  const { ensureSignature, dialog: signatureGateDialog } = useSignatureGate(
    user?.uid || user?.id || undefined,
    "approve",
  );
  const queryClient = useQueryClient();
  // Read the id from window.location after mount, not useSearchParams() — in
  // this static export useSearchParams() causes a hydration mismatch (see
  // CLAUDE.md). null = not read yet, so the page shows a skeleton instead of
  // flashing "not found" for one render.
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    setId(new URLSearchParams(window.location.search).get("id") ?? "");
  }, []);

  const [action, setAction] = useState<"approve" | "reject" | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const {
    data: record,
    isLoading,
    error,
  } = useQuery<OffsiteRequestDoc | null>({
    queryKey: ["workOutside", id],
    queryFn: async () => {
      if (!id) return null;
      const snap = await getDoc(doc(db, "workOutside", id));
      if (!snap.exists()) return null;
      return { id: snap.id, ...snap.data() } as OffsiteRequestDoc;
    },
    enabled: !!id,
  });

  const teammateGenders = useEmployeeGenders(
    (record?.teammate ?? []).filter((t) => !t.gender).map((t) => t.uid),
  );

  const canApproveDept = user?.rolePermissions?.approveDepartment ?? false;
  const canApproveBranch = user?.rolePermissions?.approveBranch ?? false;
  // The portal fills the `departmentHead` slot ONLY, for both permissions —
  // approveDepartment and approveBranch differ in data scope (own department vs
  // whole branch), not in which slot they fill. `hr` (approvals[1]) and
  // `manager` (approvals[2]) are approved in the admin app. Mapping
  // approveBranch -> "manager" and adding "hr" here let one person clear several
  // steps of the chain, or skip the department head entirely.
  const myRoles: string[] = [];
  if (canApproveDept || canApproveBranch) myRoles.push("departmentHead");

  // The admin app pads a 2-step `approvals` array to length 3 with null when it
  // writes the HR decision. Reading `.role` / `.decision` straight off those
  // entries threw and took the whole page down for any such request.
  const approvals = (record?.approvals ?? []).filter(Boolean);

  const pendingSlot = approvals.find(
    (ap) => ap.decision === "pending" && myRoles.includes(ap.role),
  );

  const approver: OffsiteApprover = {
    uid: user?.uid || user?.id || "",
    workLocationUuid:
      typeof user?.workLocation === "object"
        ? (user.workLocation as { uuid?: string })?.uuid
        : undefined,
    departmentUuid:
      typeof user?.department === "object"
        ? (user.department as { uuid?: string })?.uuid
        : undefined,
    canApproveDepartment: canApproveDept,
    canApproveBranch,
  };
  // Reachable by direct URL with any id — re-apply the list's scope, and refuse
  // the requester and anyone on the trip (see getOffsiteApprovalBlock).
  const approvalBlock = record ? getOffsiteApprovalBlock(record, approver) : null;
  const canAct = record?.status === "pending" && !!pendingSlot && !approvalBlock;
  // ຫົວໜ້າພະແນກ (ໃນຂອບເຂດ) ແກ້ໄຂໄດ້ ຕາບໃດທີ່ຍັງ pending ແລະ HR / manager ຍັງບໍ່ຕັດສິນ
  // — ທັງກ່ອນ ແລະ ຫຼັງກົດອະນຸມັດ. HR ອະນຸມັດແລ້ວ → ແກ້ບໍ່ໄດ້ (getOffsiteEditBlock).
  const isDeptHead = canApproveDept || canApproveBranch;
  const editBlock = record && isDeptHead ? getOffsiteEditBlock(record, approver) : null;
  const canEdit = !!record && isDeptHead && editBlock === null;

  const { data: editHistory = [] } = useQuery({
    queryKey: ["workOutside", id, "editHistory"],
    queryFn: () => fetchOffsiteEditHistory(id ?? ""),
    enabled: !!id && !!record,
  });

  async function handleConfirm() {
    if (!action || !confirmed || !record) return;
    const reviewedBy =
      [user?.firstNameLo || user?.firstName, user?.lastNameLo || user?.lastName]
        .filter(Boolean)
        .join(" ") ||
      approver.uid;

    // Approving signs the step; rejecting carries no signature.
    const signature = action === "approve" ? await ensureSignature() : null;
    if (action === "approve" && !signature) return;

    setIsProcessing(true);
    try {
      await updateOffsiteApproval({
        requestId: record.id,
        decision: action === "approve" ? "approved" : "rejected",
        approver,
        reviewedBy,
        signature: signature
          ? signatureStamp(signature, approver.uid, reviewedBy)
          : undefined,
        rejectReason:
          action === "reject" ? rejectReason.trim() || undefined : undefined,
        actorRoleUuid: user?.rolesUid,
        actorRoleName: user?.rolesName,
        workLocation: extractWorkLocationLog(user?.workLocation),
      });
      toast.success(action === "approve" ? "ອະນຸມັດສຳເລັດ" : "ປະຕິເສດສຳເລັດ");
      setAction(null);
      setConfirmed(false);
      setRejectReason("");
    } catch (err) {
      toast.error(offsiteApprovalErrorMessage(err));
      // The live document refused (cancelled, decided by someone else, ...):
      // close the dialog so the refetched state below is what the user sees.
      if (err instanceof OffsiteApprovalError) {
        setAction(null);
        setConfirmed(false);
      }
    } finally {
      // Refetch either way — after a refusal this page's copy is known stale.
      // The "workOutside" prefix also refreshes the approval list.
      await queryClient.invalidateQueries({ queryKey: ["workOutside"] });
      setIsProcessing(false);
    }
  }

  if (id === null || isLoading) return <PageSkeleton />;

  if (error || !record) {
    return (
      <div className="space-y-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => router.back()}
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          ກັບຄືນ
        </Button>
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-lg font-semibold">ບໍ່ພົບຂໍ້ມູນ</p>
            <p className="text-muted-foreground mt-1 text-sm">ຄຳຂໍ ID: {id}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5 pb-24">
        {/* Back + Header */}
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => router.back()}
            className="mb-2 -ml-2"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            ກັບຄືນ
          </Button>

          <div className="border-primary/20 from-primary/8 to-background rounded-xl border bg-linear-to-r p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground font-mono text-xs">
                {record.requestNo}
              </span>
              <ActivityTypeBadge code={record.activityType.code} name={record.activityType.name} />
            </div>
            <h1 className="text-foreground text-lg font-bold">
              {record.subject}
            </h1>
            {record.createdAt && (
              <p className="text-muted-foreground mt-1 text-xs">
                ຍື່ນວັນທີ: {formatLaoDate(record.createdAt.slice(0, 10))}
              </p>
            )}
          </div>
        </div>

        {/* Status Banner */}
        <StatusBanner status={record.status} />

        {canEdit && (
          <Button
            type="button"
            variant="outline"
            className="w-full gap-2"
            onClick={() => setEditOpen(true)}
          >
            <Pencil className="h-4 w-4" /> ແກ້ໄຂຄຳຂໍ
          </Button>
        )}

        {/* Requester */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <InfoField
            label="ຜູ້ຍື່ນຄຳຂໍ"
            value={record.requester.fullNameLo || record.requester.fullNameEn}
            icon={<Users className="h-3.5 w-3.5" />}
          />
          <InfoField
            label="ຕຳແໜ່ງ"
            value={record.requester.jobTitle}
            icon={<Briefcase className="h-3.5 w-3.5" />}
          />
          <InfoField
            label="ພະແນກ"
            value={
              record.requester.department.title ||
              record.requester.department.department
            }
            icon={<Building2 className="h-3.5 w-3.5" />}
          />
        </div>

        {/* Trip Details */}
        <Card>
          <CardHeader className="px-4 pt-4 pb-3">
            <CardTitle className="text-sm font-semibold">
              ລາຍລະອຽດການເດີນທາງ
            </CardTitle>
          </CardHeader>
          <Separator />
          <CardContent className="space-y-4 pt-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <InfoField
                label="ວັນທີ"
                value={`${formatDateRange(record.startDate, record.endDate)} (${record.durationDays} ມື້)`}
                icon={<CalendarRange className="h-3.5 w-3.5" />}
              />
              {/* ບໍ່ລວມມື້ພັກທີ່ຕິດ "ບໍ່ໄລ່ອັດຕາກິນ" — ເບິ່ງ lib/offsite-work-days.ts */}
              {record.workingDays != null && (
                <InfoField
                  label="ໄລ່ອັດຕາກິນ"
                  value={`${record.workingDays} ມື້`}
                  icon={<CalendarRange className="h-3.5 w-3.5" />}
                />
              )}
            </div>

            {record.objective && (
              <div className="rounded-lg border p-3">
                <p className="text-muted-foreground mb-1.5 inline-flex items-center gap-1.5 text-xs">
                  <ClipboardList className="h-3.5 w-3.5" /> ຈຸດປະສົງ
                </p>
                <p className="text-foreground text-sm leading-6 whitespace-pre-wrap">
                  {record.objective}
                </p>
              </div>
            )}

            {record.references?.length > 0 && (
              <div className="rounded-lg border p-3">
                <p className="text-muted-foreground mb-1.5 inline-flex items-center gap-1.5 text-xs">
                  <BookMarked className="h-3.5 w-3.5" /> ອີງຕາມ
                </p>
                <ul className="list-disc space-y-1 pl-4 text-sm">
                  {record.references.map((ref, i) => (
                    <li key={i}>{ref}</li>
                  ))}
                </ul>
              </div>
            )}

            {record.scheduleDetails?.length > 0 && (
              <div>
                <p className="text-muted-foreground mb-2 inline-flex items-center gap-1.5 text-xs">
                  <CalendarRange className="h-3.5 w-3.5" /> ຕາຕະລາງກຳນົດການ
                </p>
                <div className="space-y-2">
                  {record.scheduleDetails.map((day, i) => (
                    <div key={i} className="rounded-lg border p-3">
                      <p className="text-sm font-semibold">
                        {day.date}
                        {day.noMealAllowance && (
                        <span className="bg-muted text-muted-foreground ml-2 rounded px-1.5 py-0.5 text-xs font-medium">
                          ບໍ່ໄລ່ອັດຕາກິນ
                        </span>
                      )}
                      </p>
                      <div className="mt-2 space-y-1.5">
                        {day.timeline.map((entry, j) => (
                          <div key={j} className="flex gap-3 text-sm">
                            <span className="text-muted-foreground w-28 shrink-0">
                              {entry.time}
                            </span>
                            <span className="flex-1">{entry.details}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {record.equipmentUsed && (
              <div className="rounded-lg border p-3">
                <p className="text-muted-foreground mb-1.5 inline-flex items-center gap-1.5 text-xs">
                  <Wrench className="h-3.5 w-3.5" /> ອຸປະກອນທີ່ນຳໃຊ້
                </p>
                <p className="text-foreground text-sm leading-6 whitespace-pre-wrap">
                  {record.equipmentUsed}
                </p>
              </div>
            )}

            <OffsiteTypeDetails record={record} />
          </CardContent>
        </Card>

        {/* Document */}
        {record.docLink && (
          <a href={record.docLink} target="_blank" rel="noopener noreferrer">
            <div className="border-primary/20 bg-primary/5 text-primary hover:bg-primary/10 mb-2 flex items-center gap-2 rounded-lg border p-3 text-sm transition-colors">
              <FileText className="h-4 w-4 shrink-0" />
              <span className="flex-1 truncate">ເບິ່ງເອກະສານທີ່ແນບ</span>
              <ExternalLink className="h-4 w-4 shrink-0" />
            </div>
          </a>
        )}

        {/* Teammates */}
        {record.teammate.length > 0 && (
          <Card>
            <CardHeader className="px-4 pt-4 pb-3">
              <CardTitle className="text-sm font-semibold">
                ສະມາຊິກທີມ ({record.teammate.length} ຄົນ)
              </CardTitle>
            </CardHeader>
            <Separator />
            <CardContent className="pt-4">
              <div className="space-y-2">
                {record.teammate.map((tm) => (
                  <div
                    key={tm.uid}
                    className="bg-muted/30 flex items-center justify-between rounded-lg border px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {withLaoHonorific(
                          tm.fullNameLo || tm.fullNameEn,
                          tm.gender ?? teammateGenders[tm.uid],
                        )}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {tm.jobTitle}
                      </p>
                    </div>
                    <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-xs">
                      {tm.position}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Approval Timeline */}
        <Card>
          <CardHeader className="px-4 pt-4 pb-3">
            <CardTitle className="text-sm font-semibold">
              ຂັ້ນຕອນການອະນຸມັດ
            </CardTitle>
          </CardHeader>
          <Separator />
          <CardContent className="px-4 pt-4 pb-2">
            {approvals.map((ap, i) => (
              <ApprovalStep
                key={ap.role}
                approval={ap}
                index={i}
                total={approvals.length}
              />
            ))}
          </CardContent>
          {record.rejectReason && (
            <div className="border-destructive/30 bg-destructive/5 text-destructive mx-4 mb-4 rounded-lg border p-3 text-sm">
              ເຫດຜົນປະຕິເສດ: {record.rejectReason}
            </div>
          )}
        </Card>

        {/* Why the action bar is hidden even though the department-head slot is
            still pending — without this the buttons just vanish. */}
        {record.status === "pending" && !!pendingSlot && approvalBlock && (
          <div className="text-muted-foreground bg-muted/40 flex items-start gap-2 rounded-lg border p-3 text-sm">
            <ShieldUser className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{OFFSITE_APPROVAL_BLOCK_MESSAGE[approvalBlock]}</span>
          </div>
        )}

        {/* Edit locked: HR / manager already decided */}
        {isDeptHead && editBlock === "hr_decided" && (
          <div className="text-muted-foreground bg-muted/40 flex items-start gap-2 rounded-lg border p-3 text-sm">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{OFFSITE_EDIT_BLOCK_MESSAGE.hr_decided}</span>
          </div>
        )}

        {/* Edit history (department-head edits) */}
        {editHistory.length > 0 && (
          <Card>
            <CardHeader className="px-4 pt-4 pb-3">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <History className="h-4 w-4" /> ປະຫວັດການແກ້ໄຂ ({editHistory.length})
              </CardTitle>
            </CardHeader>
            <Separator />
            <CardContent className="space-y-3 px-4 pt-4 pb-4">
              {editHistory.map((entry) => (
                <div key={entry.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{entry.editedByName}</span>
                    <span className="text-muted-foreground text-xs">
                      {new Date(entry.editedAt).toLocaleString("lo-LA", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  {entry.editReason && (
                    <p className="text-muted-foreground mt-1 text-xs">
                      ເຫດຜົນ: {entry.editReason}
                    </p>
                  )}
                  <ul className="mt-2 space-y-1">
                    {(entry.changes ?? []).map((c) => (
                      <li key={c.field} className="text-xs break-words">
                        <span className="text-muted-foreground">{c.label}: </span>
                        <span className="line-through opacity-60">{c.before ?? "-"}</span>
                        {" → "}
                        <span className="font-medium">{c.after ?? "-"}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Meta */}
        <p className="text-muted-foreground/40 text-center text-xs">
          {record.requestNo} · ສ້າງໂດຍ {record.createdBy} ·{" "}
          {formatLaoDate(record.createdAt.slice(0, 10))}
        </p>
      </div>

      {/* Sticky Action Bar */}
      {canAct && (
        <div className="bg-background/95 supports-backdrop-filter:bg-background/80 safe-bottom border-t px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-lg gap-3">
            <Button
              type="button"
              variant="outline"
              className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive flex-1 gap-2"
              onClick={() => {
                setAction("reject");
                setConfirmed(false);
              }}
              disabled={isProcessing}
            >
              <XCircle className="h-4 w-4" /> ປະຕິເສດ
            </Button>
            <Button
              type="button"
              className="flex-1 gap-2 bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => {
                setAction("approve");
                setConfirmed(false);
              }}
              disabled={isProcessing}
            >
              <CheckCircle2 className="h-4 w-4" /> ອະນຸມັດ
            </Button>
          </div>
        </div>
      )}

      {editOpen && (
        <Suspense fallback={null}>
          <CreateRequestDialog
            open={editOpen}
            onOpenChange={setEditOpen}
            onSuccess={() =>
              queryClient.invalidateQueries({ queryKey: ["workOutside"] })
            }
            initialData={record}
            editAs="approver"
          />
        </Suspense>
      )}

      {/* Confirm Dialog */}
      <Dialog
        open={!!action}
        onOpenChange={(open) => {
          if (!open) {
            setAction(null);
            setConfirmed(false);
            setRejectReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {action === "approve" ? "ຢືນຢັນການອະນຸມັດ" : "ຢືນຢັນການປະຕິເສດ"}
            </DialogTitle>
            <DialogDescription>
              {action === "approve" ? "ອະນຸມັດ" : "ປະຕິເສດ"}ຄຳຂໍ{" "}
              <span className="font-mono font-semibold">
                {record.requestNo}
              </span>
            </DialogDescription>
          </DialogHeader>

          {action === "reject" && (
            <div className="space-y-2">
              <p className="text-muted-foreground text-sm">
                ເຫດຜົນການປະຕິເສດ (ທາງເລືອກ)
              </p>
              <Textarea
                placeholder="ລະບຸເຫດຜົນ..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                rows={3}
                disabled={isProcessing}
              />
            </div>
          )}

          <label
            htmlFor="confirm-action"
            className="hover:bg-muted/50 flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors select-none"
          >
            <Checkbox
              id="confirm-action"
              checked={confirmed}
              onCheckedChange={(v) => setConfirmed(v === true)}
              disabled={isProcessing}
              className="mt-0.5 shrink-0"
            />
            <span className="text-sm leading-relaxed">
              ຂ້ອຍໄດ້ກວດສອບຂໍ້ມູນແລ້ວ ແລະ ຢືນຢັນການ
              {action === "approve" ? "ອະນຸມັດ" : "ປະຕິເສດ"}
            </span>
          </label>

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={isProcessing}>
                ຍົກເລີກ
              </Button>
            </DialogClose>
            <Button
              variant={action === "reject" ? "destructive" : "default"}
              className={
                action === "approve"
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : ""
              }
              onClick={handleConfirm}
              disabled={!confirmed || isProcessing}
            >
              {isProcessing
                ? "ກຳລັງດຳເນີນການ..."
                : action === "approve"
                  ? "ອະນຸມັດ"
                  : "ປະຕິເສດ"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {signatureGateDialog}
    </>
  );
}
