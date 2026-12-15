"use client";

// ** core
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";

// ** third party
import SignaturePad from "signature_pad";

// ** config / utils / types / hooks
import { cn } from "@/lib/utils";
import {
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  normalizeSignature,
} from "@/lib/signature-image";

export interface SignaturePadHandle {
  clear: () => void;
  isEmpty: () => boolean;
  // The drawing as the stored 720×400 PNG (trimmed, centred).
  toPng: () => Promise<Blob>;
}

interface Props {
  className?: string;
  onChange?: (empty: boolean) => void;
}

// A 9:5 drawing area for finger, pen or mouse. touch-action: none keeps the
// page from scrolling while signing on a phone. The canvas backing store is
// scaled by devicePixelRatio so strokes stay sharp; a resize (e.g. rotating
// the phone) redraws the strokes at the new size.
export const SignaturePadCanvas = forwardRef<SignaturePadHandle, Props>(
  function SignaturePadCanvas({ className, onChange }, ref) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const padRef = useRef<SignaturePad | null>(null);
    // A ref, so a new onChange each render doesn't rebuild the pad (and wipe it)
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const resize = useCallback(() => {
      const canvas = canvasRef.current;
      const pad = padRef.current;
      if (!canvas || !pad) return;
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      const data = pad.toData();
      canvas.width = canvas.offsetWidth * ratio;
      canvas.height = canvas.offsetHeight * ratio;
      canvas.getContext("2d")?.scale(ratio, ratio);
      pad.clear();
      pad.fromData(data);
    }, []);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const pad = new SignaturePad(canvas, {
        penColor: "#0b1f6b",
        minWidth: 0.8,
        maxWidth: 2.6,
      });
      padRef.current = pad;
      const notify = () => onChangeRef.current?.(pad.isEmpty());
      pad.addEventListener("endStroke", notify);
      resize();
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      return () => {
        observer.disconnect();
        pad.removeEventListener("endStroke", notify);
        pad.off();
        padRef.current = null;
      };
    }, [resize]);

    useImperativeHandle(
      ref,
      () => ({
        clear: () => {
          padRef.current?.clear();
          onChangeRef.current?.(true);
        },
        isEmpty: () => padRef.current?.isEmpty() ?? true,
        toPng: () => {
          const canvas = canvasRef.current!;
          return normalizeSignature(canvas, canvas.width, canvas.height, {
            removeBackground: false,
          });
        },
      }),
      [],
    );

    return (
      <canvas
        ref={canvasRef}
        className={cn(
          "w-full touch-none rounded-md border-2 border-dashed bg-white",
          className,
        )}
        style={{ aspectRatio: `${SIGNATURE_WIDTH} / ${SIGNATURE_HEIGHT}` }}
      />
    );
  },
);
