"use client";

// ** core
import { useCallback, useRef, useState } from "react";

// ** components
import { SignatureDialog } from "@/components/signature/signature-dialog";

// ** third party
import { useQueryClient } from "@tanstack/react-query";

// ** apis / hooks
import { fetchMySignature } from "@/services/signature";

// ** types
import type { EmployeeSignature } from "@/types/signature";

// Signing at submit / approve time. ensureSignature() resolves the person's
// saved signature; when there is none it opens the pad (draw only — uploads
// stay on the profile page behind employeeSelfEdit) and resolves once it is
// saved, or null when the person closes the pad, which callers treat as
// "don't submit". Render `dialog` once in the component.
export function useSignatureGate(
  uid: string | undefined,
  purpose: "submit" | "approve" = "submit",
) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const pending = useRef<((sig: EmployeeSignature | null) => void) | null>(
    null,
  );

  const settle = useCallback((sig: EmployeeSignature | null) => {
    const resolve = pending.current;
    pending.current = null;
    resolve?.(sig);
  }, []);

  const ensureSignature =
    useCallback(async (): Promise<EmployeeSignature | null> => {
      if (!uid) return null;
      const existing = await queryClient.fetchQuery({
        queryKey: ["mySignature", uid],
        queryFn: () => fetchMySignature(uid),
        staleTime: 60_000,
      });
      if (existing) return existing;
      settle(null);
      return new Promise((resolve) => {
        pending.current = resolve;
        setOpen(true);
      });
    }, [uid, queryClient, settle]);

  const dialog = uid ? (
    <SignatureDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) settle(null);
      }}
      uid={uid}
      allowUpload={false}
      title={purpose === "approve" ? "ເຊັນກ່ອນອະນຸມັດ" : "ເຊັນກ່ອນສົ່ງ"}
      description="ທ່ານຍັງບໍ່ມີລາຍເຊັນ. ເຊັນເທື່ອດຽວ ລະບົບຈະເກັບໄວ້ໃຊ້ຕໍ່ໄປ."
      onSaved={(sig) => {
        queryClient.setQueryData(["mySignature", uid], sig);
        settle(sig);
        setOpen(false);
      }}
    />
  ) : null;

  return { ensureSignature, dialog };
}
