"use client";

import { useEffect, useRef } from "react";
import QRCode from "qrcode";

interface QrCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

export function QrCanvas({ value, size = 220, className }: QrCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    QRCode.toCanvas(
      canvasRef.current,
      value,
      {
        width: size,
        margin: 2,
        errorCorrectionLevel: "M",
        color: {
          dark: "#09090b",
          light: "#ffffff",
        },
      },
      (err) => {
        if (err) console.error("QR generation failed:", err);
      }
    );
  }, [value, size]);

  return (
    <div
      className={`inline-flex items-center justify-center rounded-2xl border border-zinc-200 bg-white p-3 shadow-xs ${className ?? ""}`}
    >
      <canvas ref={canvasRef} width={size} height={size} className="block rounded-lg" />
    </div>
  );
}
