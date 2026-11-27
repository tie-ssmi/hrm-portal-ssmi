"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export const OFFSITE_APPROVAL_ROLE_LABEL: Record<string, string> = {
  departmentHead: "ຫົວໜ້າພະແນກ",
  hr: "ຝ່າຍ HR",
  manager: "ຄະນະອຳນວຍການ",
};

export type OffsiteApprovalEntry = {
  role: string;
  decision: string;
  reviewedBy?: string;
  reviewedAt?: string;
};

export function ApprovalStep({
  approval,
  index,
  total,
}: {
  approval: OffsiteApprovalEntry;
  index: number;
  total: number;
}) {
  const isApproved = approval.decision === "approved";
  const isRejected = approval.decision === "rejected";
  const isPending = approval.decision === "pending";

  return (
    <div className="flex items-start gap-3">
      <div className="flex flex-col items-center">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold transition-colors ${
            isApproved
              ? "border-emerald-500 bg-emerald-50 text-emerald-600 dark:bg-emerald-950"
              : ""
          } ${isRejected ? "border-destructive bg-destructive/10 text-destructive" : ""} ${
            isPending
              ? "border-muted-foreground/30 bg-muted text-muted-foreground"
              : ""
          }`}
        >
          {isApproved ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : isRejected ? (
            <XCircle className="h-4 w-4" />
          ) : (
            <span>{index + 1}</span>
          )}
        </div>
        {index < total - 1 && (
          <div
            className={`mt-1 h-6 w-0.5 ${isApproved ? "bg-emerald-300 dark:bg-emerald-700" : "bg-muted"}`}
          />
        )}
      </div>

      <div className="flex-1 pb-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-foreground text-sm font-semibold">
            {OFFSITE_APPROVAL_ROLE_LABEL[approval.role] ?? approval.role}
          </p>
          <Badge
            variant={
              isApproved ? "default" : isRejected ? "destructive" : "secondary"
            }
            className={`text-xs ${isApproved ? "bg-emerald-600 hover:bg-emerald-600" : ""}`}
          >
            {isApproved ? "ອະນຸມັດແລ້ວ" : isRejected ? "ປະຕິເສດ" : "ລໍຖ້າ"}
          </Badge>
        </div>
        {approval.reviewedBy && (
          <p className="text-muted-foreground mt-0.5 text-xs">
            ໂດຍ: {approval.reviewedBy}
          </p>
        )}
        {approval.reviewedAt && (
          <p className="text-muted-foreground text-xs">
            {new Date(approval.reviewedAt).toLocaleDateString("lo-LA", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}
          </p>
        )}
        {isPending && (
          <p className="text-muted-foreground/60 mt-0.5 text-xs">
            ຍັງບໍ່ໄດ້ດຳເນີນການ
          </p>
        )}
      </div>
    </div>
  );
}
