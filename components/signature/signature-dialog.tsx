"use client";

// ** core
import React, { useEffect, useRef, useState } from "react";

// ** assets / icons
import { Eraser, ImageUp, PenLine } from "lucide-react";

// ** shared components
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import {
  SignaturePadCanvas,
  type SignaturePadHandle,
} from "@/components/signature/signature-pad";

// ** third party
import { toast } from "sonner";

// ** config / utils / types / hooks
import {
  DEFAULT_BG_THRESHOLD,
  SIGNATURE_ERROR_MESSAGE,
  SignatureError,
  normalizeUploadedSignature,
} from "@/lib/signature-image";
import type { EmployeeSignature } from "@/types/signature";

// ** services
import { saveMySignature } from "@/services/signature";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  uid: string;
  // Profile (with employeeSelfEdit on) offers upload too; the first-signature
  // prompt at submit/approve is draw-only.
  allowUpload?: boolean;
  title?: string;
  description?: string;
  onSaved: (signature: EmployeeSignature) => void;
}

function errorText(err: unknown): string {
  if (err instanceof SignatureError) return SIGNATURE_ERROR_MESSAGE[err.code];
  return "ບັນທຶກລາຍເຊັນບໍ່ສຳເລັດ ກະລຸນາລອງໃໝ່";
}

export function SignatureDialog({
  open,
  onOpenChange,
  uid,
  allowUpload = false,
  title = "ລາຍເຊັນຂອງທ່ານ",
  description = "ເຊັນດ້ວຍນິ້ວ ຫຼື ປາກກາໃນກອບລຸ່ມນີ້. ລາຍເຊັນຈະຖືກເກັບໄວ້ໃຊ້ໃນເອກະສານທີ່ທ່ານສົ່ງ ຫຼື ອະນຸມັດ.",
  onSaved,
}: Props) {
  const padRef = useRef<SignaturePadHandle>(null);
  const [tab, setTab] = useState<"draw" | "upload">("draw");
  const [padEmpty, setPadEmpty] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [threshold, setThreshold] = useState(DEFAULT_BG_THRESHOLD);
  const [uploadPng, setUploadPng] = useState<Blob | null>(null);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Reset when reopened
  useEffect(() => {
    if (!open) return;
    setTab("draw");
    setPadEmpty(true);
    setFile(null);
    setThreshold(DEFAULT_BG_THRESHOLD);
  }, [open]);

  // Re-process the upload whenever the file or the threshold changes
  useEffect(() => {
    setUploadPng(null);
    setUploadError(null);
    if (!file) return;
    let cancelled = false;
    normalizeUploadedSignature(file, threshold)
      .then((png) => {
        if (!cancelled) setUploadPng(png);
      })
      .catch((err) => {
        if (!cancelled) setUploadError(errorText(err));
      });
    return () => {
      cancelled = true;
    };
  }, [file, threshold]);

  useEffect(() => {
    if (!uploadPng) {
      setUploadPreview(null);
      return;
    }
    const url = URL.createObjectURL(uploadPng);
    setUploadPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [uploadPng]);

  const canSave = tab === "draw" ? !padEmpty : !!uploadPng;

  async function handleSave() {
    setSaving(true);
    try {
      const png = tab === "draw" ? await padRef.current!.toPng() : uploadPng!;
      const signature = await saveMySignature(uid, png, tab);
      toast.success("ບັນທຶກລາຍເຊັນແລ້ວ");
      onSaved(signature);
      onOpenChange(false);
    } catch (err) {
      console.error(err);
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  const drawPane = (
    <div className="space-y-2">
      <SignaturePadCanvas ref={padRef} onChange={setPadEmpty} />
      <div className="flex items-center justify-between">
        <p className="text-muted-foreground text-xs">
          ໝຸນມືຖືເປັນແນວນອນ ຈະເຊັນງ່າຍຂຶ້ນ
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => padRef.current?.clear()}
          disabled={padEmpty}
        >
          <Eraser className="mr-1 h-4 w-4" /> ລ້າງ
        </Button>
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {allowUpload ? (
          <Tabs value={tab} onValueChange={(v) => setTab(v as "draw" | "upload")}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="draw">
                <PenLine className="mr-1 h-4 w-4" /> ເຊັນໃນຈໍ
              </TabsTrigger>
              <TabsTrigger value="upload">
                <ImageUp className="mr-1 h-4 w-4" /> ອັບໂຫຼດຮູບ
              </TabsTrigger>
            </TabsList>
            <TabsContent value="draw" className="pt-2">
              {drawPane}
            </TabsContent>
            <TabsContent value="upload" className="space-y-3 pt-2">
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm"
              />
              <p className="text-muted-foreground text-xs">
                PNG ຫຼື JPG ບໍ່ເກີນ 5 MB — ເຊັນດ້ວຍປາກກາສີດຳ/ຟ້າ ເທິງເຈ້ຍຂາວ,
                ຖ່າຍໃນບ່ອນແສງພໍ ບໍ່ມີເງົາ
              </p>
              {file && (
                <label className="block space-y-1 text-sm">
                  <span>ລຶບພື້ນຫຼັງ (ເລື່ອນຖ້າພື້ນບໍ່ສະອາດ ຫຼື ເສັ້ນຂາດ)</span>
                  <input
                    type="range"
                    min={120}
                    max={245}
                    value={threshold}
                    onChange={(e) => setThreshold(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
              )}
              {uploadError && (
                <p className="text-destructive text-sm">{uploadError}</p>
              )}
              {uploadPreview && (
                <div className="rounded-md border bg-white p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={uploadPreview}
                    alt="ຕົວຢ່າງລາຍເຊັນ"
                    className="mx-auto aspect-[3/1] w-full object-contain"
                  />
                </div>
              )}
            </TabsContent>
          </Tabs>
        ) : (
          drawPane
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            ຍົກເລີກ
          </Button>
          <Button type="button" onClick={handleSave} disabled={!canSave || saving}>
            {saving && <Spinner className="mr-2" />}
            ບັນທຶກລາຍເຊັນ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
