"use client";

// ** core
import React, { useState } from "react";

// ** assets / icons
import { PenLine } from "lucide-react";

// ** shared components
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SignatureDialog } from "@/components/signature/signature-dialog";

// ** third party
import { useQuery, useQueryClient } from "@tanstack/react-query";

// ** services
import { fetchMySignature, signatureDownloadUrl } from "@/services/signature";

export const mySignatureKey = (uid: string) => ["mySignature", uid] as const;

// The person's own signature on the profile page.
// - none yet → may draw one (first signature is always allowed, see
//   firestore.rules employeeSignatureOk)
// - has one → may replace it (draw or upload) only while
//   adminSettings/employeeSelfEdit is on
export function MySignatureCard({
  uid,
  selfEditEnabled,
}: {
  uid: string;
  selfEditEnabled: boolean | undefined;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data: signature, isLoading } = useQuery({
    queryKey: mySignatureKey(uid),
    queryFn: () => fetchMySignature(uid),
    enabled: !!uid,
  });
  const { data: imageUrl } = useQuery({
    queryKey: ["signatureUrl", signature?.path],
    queryFn: () => signatureDownloadUrl(signature!.path),
    enabled: !!signature?.path,
    staleTime: Infinity,
  });

  const canChange = !signature || selfEditEnabled === true;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">ລາຍເຊັນ</CardTitle>
        <CardDescription>
          ໃຊ້ໃນເອກະສານທີ່ທ່ານສົ່ງຄຳຂໍ ຫຼື ອະນຸມັດ (ລາພັກ, ອອກວຽກນອກ)
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <Skeleton className="aspect-[3/1] w-full max-w-sm" />
        ) : signature ? (
          <div className="max-w-sm rounded-md border bg-white p-2">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageUrl}
                alt="ລາຍເຊັນຂອງທ່ານ"
                className="aspect-[3/1] w-full object-contain"
              />
            ) : (
              <Skeleton className="aspect-[3/1] w-full" />
            )}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            ທ່ານຍັງບໍ່ມີລາຍເຊັນ — ຈະຖືກຂໍໃຫ້ເຊັນຕອນສົ່ງຄຳຂໍ ຫຼື ອະນຸມັດຄັ້ງທຳອິດ
          </p>
        )}

        {canChange ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOpen(true)}
            disabled={isLoading}
          >
            <PenLine className="mr-1 h-4 w-4" />
            {signature ? "ປ່ຽນລາຍເຊັນ" : "ເຊັນ"}
          </Button>
        ) : (
          <p className="text-muted-foreground text-xs">
            ການປ່ຽນລາຍເຊັນ ຕ້ອງໃຫ້ HR ເປີດສິດແກ້ໄຂຂໍ້ມູນສ່ວນຕົວກ່ອນ
          </p>
        )}
      </CardContent>

      <SignatureDialog
        open={open}
        onOpenChange={setOpen}
        uid={uid}
        // Upload only while self-edit is on — a first signature without it is draw-only
        allowUpload={selfEditEnabled === true}
        onSaved={(sig) => queryClient.setQueryData(mySignatureKey(uid), sig)}
      />
    </Card>
  );
}
