"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  CloudOff,
  Download,
  Flashlight,
  FlashlightOff,
  ImageUp,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  SwitchCamera,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react";
import { apiRequest, DEMO_FALLBACK_ENABLED } from "@/lib/api-client";
import { demoStore } from "@/lib/demo-store";
import type { ScanEvent, Ticket } from "@/lib/types";
import { cn, formatRelativeTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const GATES = [
  "Gate A · Main Lawn",
  "Gate B · VIP Lounge",
  "Gate C · Backstage",
];

const SCAN_COOLDOWN_MS = 3000;
const DETECT_INTERVAL_MS = 180;

interface DetectedBarcodeLike {
  rawValue: string;
  format: string;
}

interface BarcodeDetectorLike {
  detect: (
    source: HTMLVideoElement | ImageBitmap | HTMLImageElement | HTMLCanvasElement
  ) => Promise<DetectedBarcodeLike[]>;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function playFeedbackTone(kind: "success" | "warn" | "error", enabled: boolean) {
  if (!enabled || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (kind === "success") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(990, now + 0.11);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else if (kind === "warn") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520, now);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.setValueAtTime(175, now + 0.12);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.3);
    }

    setTimeout(() => ctx.close().catch(() => {}), 450);
  } catch {
    // Ignore audio context blocks
  }
}

export default function ScannerPwaPage() {
  const queryClient = useQueryClient();
  const [gateId, setGateId] = useState(GATES[0]);
  const [deviceId] = useState("dev_scanner_01");
  const [offlineMode, setOfflineMode] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [lastResult, setLastResult] = useState<ScanEvent | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [detectorEngine, setDetectorEngine] = useState<"native" | "wasm" | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [isScanningFile, setIsScanningFile] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [cooldownFlash, setCooldownFlash] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastDetectAtRef = useRef(0);
  const lastScannedRef = useRef<{ code: string; at: number } | null>(null);
  const verifyingRef = useRef(false);

  const { data: tickets = [] } = useQuery<Ticket[]>({
    queryKey: ["tickets"],
    queryFn: async () => {
      try {
        const res = await apiRequest<{ data: Ticket[] }>("/tickets");
        return res.data;
      } catch {
        return DEMO_FALLBACK_ENABLED ? demoStore.getTickets() : [];
      }
    },
  });

  const { data: scanLog = [] } = useQuery<ScanEvent[]>({
    queryKey: ["scan-events"],
    queryFn: () => demoStore.getScanEvents(),
  });

  const pendingSyncCount = scanLog.filter((s) => !s.synced).length;

  // Capture PWA install prompt when supported
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === "accepted") {
      toast.success("Passflow Scanner installed!");
    }
    setInstallPrompt(null);
  };

  // Initialize native BarcodeDetector or ZXing WASM ponyfill
  const getDetector = useCallback(async (): Promise<BarcodeDetectorLike> => {
    if (detectorRef.current) return detectorRef.current;

    const nativeAvailable =
      typeof window !== "undefined" && "BarcodeDetector" in window;

    if (nativeAvailable) {
      try {
        const NativeCtor = (
          window as unknown as {
            BarcodeDetector: {
              new (opts: { formats: string[] }): BarcodeDetectorLike;
              getSupportedFormats?: () => Promise<string[]>;
            };
          }
        ).BarcodeDetector;
        const formats = NativeCtor.getSupportedFormats
          ? await NativeCtor.getSupportedFormats()
          : [];
        if (formats.includes("qr_code")) {
          const nativeDetector = new NativeCtor({ formats: ["qr_code"] });
          detectorRef.current = nativeDetector;
          setDetectorEngine("native");
          return nativeDetector;
        }
      } catch {
        // Fall through to ZXing WASM ponyfill
      }
    }

    const { BarcodeDetector: PonyfillDetector } = await import("barcode-detector/ponyfill");
    const wasmDetector = new PonyfillDetector({
      formats: ["qr_code"],
    }) as unknown as BarcodeDetectorLike;
    detectorRef.current = wasmDetector;
    setDetectorEngine("wasm");
    return wasmDetector;
  }, []);

  const handleVerify = useCallback(
    async (rawCode: string) => {
      const trimmed = rawCode.trim();
      if (!trimmed || verifyingRef.current) return;
      verifyingRef.current = true;

      try {
        let evt: ScanEvent;
        if (!offlineMode) {
          try {
            const res = await apiRequest<{ data: ScanEvent }>("/scanner/verify", {
              method: "POST",
              headers: {
                "x-device-id": deviceId,
                "x-gate-id": gateId,
              },
              body: JSON.stringify({
                qrPayload: trimmed,
                gateId,
                deviceId,
              }),
            });
            evt = res.data;
          } catch {
            if (!DEMO_FALLBACK_ENABLED) {
              throw new Error("Ticket verification service unavailable");
            }
            evt = demoStore.verifyScan({
              rawCode: trimmed,
              gateId,
              deviceId,
              offline: false,
            });
          }
        } else {
          evt = demoStore.verifyScan({
            rawCode: trimmed,
            gateId,
            deviceId,
            offline: true,
          });
        }

        setLastResult(evt);
        setManualCode("");
        await queryClient.invalidateQueries({ queryKey: ["scan-events"] });
        await queryClient.invalidateQueries({ queryKey: ["tickets"] });

        if (evt.result === "ADMITTED") {
          playFeedbackTone("success", soundEnabled);
          navigator.vibrate?.([80]);
          toast.success(`Admitted at ${gateId}`);
        } else if (evt.result === "QUEUED_OFFLINE") {
          playFeedbackTone("warn", soundEnabled);
          navigator.vibrate?.([60, 40, 60]);
          toast.warning("Queued locally — will sync on reconnect");
        } else {
          playFeedbackTone("error", soundEnabled);
          navigator.vibrate?.([140, 60, 140]);
          toast.error(evt.note ?? evt.result);
        }
      } catch (err) {
        playFeedbackTone("error", soundEnabled);
        toast.error(err instanceof Error ? err.message : "Scan failed");
      } finally {
        verifyingRef.current = false;
      }
    },
    [deviceId, gateId, offlineMode, queryClient, soundEnabled]
  );

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(
    async (mode: "environment" | "user" = facingMode) => {
      stopCamera();
      setCameraError(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera API unavailable. Open on HTTPS or localhost.");
        toast.error("Camera API unavailable in this browser context.");
        return;
      }

      try {
        // Warm up BarcodeDetector / ZXing WASM in parallel with camera request
        const [detector, stream] = await Promise.all([
          getDetector(),
          navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          }),
        ]);

        streamRef.current = stream;

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          const caps = videoTrack.getCapabilities?.() as { torch?: boolean } | undefined;
          setTorchSupported(Boolean(caps?.torch));
        }

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play();
        }

        setCameraActive(true);

        const scanLoop = async (timestamp: number) => {
          if (!streamRef.current || !videoRef.current) return;

          if (
            timestamp - lastDetectAtRef.current >= DETECT_INTERVAL_MS &&
            videoRef.current.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA &&
            !verifyingRef.current
          ) {
            lastDetectAtRef.current = timestamp;
            try {
              const barcodes = await detector.detect(videoRef.current);
              if (barcodes.length > 0) {
                const raw = barcodes[0].rawValue?.trim();
                const now = Date.now();
                const prev = lastScannedRef.current;
                const isRepeat =
                  prev && prev.code === raw && now - prev.at < SCAN_COOLDOWN_MS;

                if (raw && !isRepeat) {
                  lastScannedRef.current = { code: raw, at: now };
                  setCooldownFlash(true);
                  setTimeout(() => setCooldownFlash(false), 380);
                  await handleVerify(raw);
                }
              }
            } catch {
              // Ignore transient decode errors on motion-blurred frames
            }
          }

          rafRef.current = requestAnimationFrame(scanLoop);
        };

        rafRef.current = requestAnimationFrame(scanLoop);
      } catch (err) {
        stopCamera();
        const message =
          err instanceof Error && err.name === "NotAllowedError"
            ? "Camera permission denied. Allow access in your browser settings."
            : "Could not access camera. You can also upload a QR screenshot below.";
        setCameraError(message);
        toast.error(message);
      }
    },
    [facingMode, getDetector, handleVerify, stopCamera]
  );

  // Stop camera on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const toggleFacingMode = async () => {
    const next = facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);
    if (cameraActive) {
      await startCamera(next);
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      toast.error("Flashlight is not supported on this camera.");
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setIsScanningFile(true);
    try {
      const detector = await getDetector();
      const bitmap = await createImageBitmap(file);
      const barcodes = await detector.detect(bitmap);
      bitmap.close?.();

      if (!barcodes.length || !barcodes[0].rawValue) {
        toast.error("No QR code found in that image.");
        playFeedbackTone("error", soundEnabled);
        return;
      }

      await handleVerify(barcodes[0].rawValue);
    } catch {
      toast.error("Could not decode QR from image.");
    } finally {
      setIsScanningFile(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const pending = scanLog.filter((s) => !s.synced);
      if (pending.length > 0 && !offlineMode) {
        try {
          await apiRequest("/scanner/sync", {
            method: "POST",
            body: JSON.stringify({ deviceId, scans: pending }),
          });
        } catch {
          // Fall back to local conflict reconciliation
        }
      }
      await new Promise((r) => setTimeout(r, 450));
      const { syncedCount, duplicatesFlagged } = demoStore.syncOfflineQueue();
      await queryClient.invalidateQueries({ queryKey: ["scan-events"] });
      await queryClient.invalidateQueries({ queryKey: ["tickets"] });

      if (syncedCount === 0) {
        toast.info("Queue is already up to date");
      } else if (duplicatesFlagged > 0) {
        playFeedbackTone("error", soundEnabled);
        toast.error(
          `Synced ${syncedCount} scan(s) — ${duplicatesFlagged} DUPLICATE_ADMISSION conflict(s) flagged!`
        );
      } else {
        playFeedbackTone("success", soundEnabled);
        toast.success(`Synced ${syncedCount} scan(s) cleanly`);
      }
    } finally {
      setSyncing(false);
    }
  };

  const resultStyle = lastResult
    ? lastResult.result === "ADMITTED"
      ? "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-100"
      : lastResult.result === "QUEUED_OFFLINE"
        ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-100"
        : "border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-100"
    : "";

  return (
    <div className="mx-auto max-w-5xl px-4 pb-20 pt-8 sm:px-6">
      {/* Top Bar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <Badge variant={offlineMode ? "warning" : "success"}>
              {offlineMode ? <WifiOff className="size-3" /> : <Wifi className="size-3" />}
              {offlineMode ? "Offline queue" : "Online · atomic check-in"}
            </Badge>
            <Badge variant="mono">{deviceId}</Badge>
            {detectorEngine && (
              <Badge variant="outline" className="font-mono text-[10px]">
                engine: {detectorEngine === "native" ? "BarcodeDetector" : "ZXing WASM"}
              </Badge>
            )}
          </div>
          <h1 className="text-3xl font-semibold tracking-tight">Gate Scanner PWA</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time QR decoding via{" "}
            <code className="font-mono text-xs">barcode-detector</code> (native with ZXing
            WASM fallback).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {installPrompt && (
            <Button variant="outline" size="sm" onClick={handleInstallPwa}>
              <Download className="size-3.5" />
              Install app
            </Button>
          )}

          <Button
            variant="ghost"
            size="icon"
            className="size-9 border border-border bg-card"
            onClick={() => setSoundEnabled((prev) => !prev)}
            aria-label={soundEnabled ? "Mute scan chimes" : "Unmute scan chimes"}
            title={soundEnabled ? "Scan sound on" : "Scan sound off"}
          >
            {soundEnabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          </Button>

          <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs">
            <CloudOff className="size-3.5 text-muted-foreground" />
            <span className="font-medium">Offline</span>
            <Switch checked={offlineMode} onCheckedChange={setOfflineMode} />
          </div>

          <Button
            variant={pendingSyncCount > 0 ? "emerald" : "outline"}
            size="sm"
            disabled={syncing}
            onClick={handleSync}
          >
            <RefreshCw className={cn("size-3.5", syncing && "animate-spin")} />
            Sync now{pendingSyncCount > 0 ? ` (${pendingSyncCount})` : ""}
          </Button>
        </div>
      </div>

      <div className="mt-7 grid grid-cols-1 gap-7 lg:grid-cols-5">
        {/* Left: Scanner Surface */}
        <div className="space-y-5 lg:col-span-3">
          {/* Oversized Unmistakable Result Banner */}
          {lastResult && (
            <div className={cn("rounded-2xl border p-5 transition-all", resultStyle)}>
              <div className="flex items-start gap-3.5">
                {lastResult.result === "ADMITTED" ? (
                  <CheckCircle2 className="mt-0.5 size-8 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : lastResult.result === "QUEUED_OFFLINE" ? (
                  <AlertTriangle className="mt-0.5 size-8 shrink-0 text-amber-600 dark:text-amber-400" />
                ) : (
                  <XCircle className="mt-0.5 size-8 shrink-0 text-rose-600 dark:text-rose-400" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-xs uppercase tracking-widest opacity-75">
                    {lastResult.ticketId} · {lastResult.tierName}
                  </p>
                  <p className="mt-0.5 text-2xl font-semibold tracking-tight">
                    {lastResult.result.replaceAll("_", " ")}
                  </p>
                  <p className="mt-1 text-xs opacity-85">{lastResult.note}</p>
                </div>
              </div>
            </div>
          )}

          <Card className="overflow-hidden">
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-b border-border bg-muted/30 py-3.5">
              <CardTitle className="flex items-center gap-2 text-sm">
                <ScanLine className="size-4" />
                Live QR viewport
              </CardTitle>
              <Select value={gateId} onValueChange={setGateId}>
                <SelectTrigger className="h-8 w-48 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {GATES.map((g) => (
                    <SelectItem key={g} value={g}>
                      {g}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardHeader>

            <CardContent className="space-y-5 p-6">
              {/* Viewfinder */}
              <div
                className={cn(
                  "relative flex aspect-[16/10] w-full flex-col items-center justify-center overflow-hidden rounded-2xl border bg-zinc-950 text-zinc-100 transition-all",
                  cooldownFlash
                    ? "border-emerald-400 ring-4 ring-emerald-400/35"
                    : "border-border"
                )}
              >
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={cn(
                    "absolute inset-0 h-full w-full object-cover",
                    !cameraActive && "hidden"
                  )}
                />

                {/* Subtle dark vignette around reticle when camera is active */}
                {cameraActive && (
                  <div className="pointer-events-none absolute inset-0 bg-radial from-transparent via-black/15 to-black/55" />
                )}

                {/* Corner reticle */}
                <div className="pointer-events-none relative z-10 flex size-44 items-center justify-center">
                  <span className="absolute left-0 top-0 h-7 w-7 rounded-tl-xl border-l-[2.5px] border-t-[2.5px] border-emerald-400" />
                  <span className="absolute right-0 top-0 h-7 w-7 rounded-tr-xl border-r-[2.5px] border-t-[2.5px] border-emerald-400" />
                  <span className="absolute bottom-0 left-0 h-7 w-7 rounded-bl-xl border-b-[2.5px] border-l-[2.5px] border-emerald-400" />
                  <span className="absolute bottom-0 right-0 h-7 w-7 rounded-br-xl border-b-[2.5px] border-r-[2.5px] border-emerald-400" />
                  {cameraActive && (
                    <div className="h-0.5 w-36 bg-emerald-400/90 shadow-[0_0_14px_#10b981] animate-scan-line" />
                  )}
                </div>

                {!cameraActive && (
                  <div className="relative z-10 mt-4 max-w-xs px-4 text-center">
                    <p className="text-xs text-zinc-300">
                      {cameraError ?? "Point your camera at a Passflow QR code to verify instantly."}
                    </p>
                  </div>
                )}

                {/* Active camera status pill */}
                {cameraActive && (
                  <div className="absolute left-3.5 top-3.5 z-10 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 font-mono text-[10px] text-white backdrop-blur-md">
                    <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse-soft" />
                    Scanning QR…
                  </div>
                )}

                {/* Camera controls */}
                <div className="absolute bottom-3.5 left-3.5 right-3.5 z-10 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleImageUpload}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      className="bg-zinc-900/80 text-white backdrop-blur-md hover:bg-zinc-800 border border-white/10"
                      disabled={isScanningFile}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImageUp className="size-3.5" />
                      {isScanningFile ? "Reading…" : "Scan image"}
                    </Button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {cameraActive && torchSupported && (
                      <Button
                        size="icon"
                        variant="secondary"
                        className="size-8 bg-zinc-900/80 text-white backdrop-blur-md hover:bg-zinc-800 border border-white/10"
                        onClick={toggleTorch}
                        aria-label="Toggle flashlight"
                      >
                        {torchOn ? (
                          <FlashlightOff className="size-3.5" />
                        ) : (
                          <Flashlight className="size-3.5" />
                        )}
                      </Button>
                    )}

                    {cameraActive && (
                      <Button
                        size="icon"
                        variant="secondary"
                        className="size-8 bg-zinc-900/80 text-white backdrop-blur-md hover:bg-zinc-800 border border-white/10"
                        onClick={toggleFacingMode}
                        aria-label="Switch camera"
                      >
                        <SwitchCamera className="size-3.5" />
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant={cameraActive ? "destructive" : "emerald"}
                      onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                    >
                      {cameraActive ? (
                        <>
                          <CameraOff className="size-3.5" />
                          Stop
                        </>
                      ) : (
                        <>
                          <Camera className="size-3.5" />
                          Start scanner
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </div>

              {/* Manual verify form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleVerify(manualCode);
                }}
                className="flex gap-2"
              >
                <Input
                  placeholder="Paste signed QR payload or ticket ID (e.g. tkt_9F2A8C)"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  className="font-mono text-xs"
                />
                <Button type="submit" className="shrink-0">
                  Verify
                </Button>
              </form>

              {/* Quick test passes */}
              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Quick-scan wallet passes (click twice to test duplicate detection)
                </p>
                <div className="flex flex-wrap gap-2">
                  {tickets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => void handleVerify(t.signedPayload)}
                      className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs transition-colors hover:border-foreground/40 hover:bg-secondary/60 cursor-pointer"
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          t.status === "VALID" ? "bg-emerald-500" : "bg-rose-500"
                        )}
                      />
                      <span className="font-mono font-medium">{t.id}</span>
                      <span className="text-muted-foreground">v{t.version}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void handleVerify("bad.signature.tampered")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-rose-300 bg-rose-50/50 px-3 py-1.5 text-xs text-rose-700 hover:bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 cursor-pointer"
                  >
                    <ShieldAlert className="size-3.5" />
                    Fake QR
                  </button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right: Audit & Sync Queue */}
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">Recent scan events</CardTitle>
                <Badge variant="mono">{scanLog.length} total</Badge>
              </div>
            </CardHeader>
            <CardContent className="max-h-[520px] space-y-2.5 overflow-y-auto pt-0">
              {scanLog.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl border border-border bg-background p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium text-foreground">{s.ticketId}</span>
                    <Badge
                      variant={
                        s.result === "ADMITTED"
                          ? "success"
                          : s.result === "QUEUED_OFFLINE"
                            ? "warning"
                            : "danger"
                      }
                      className="text-[10px]"
                    >
                      {s.result}
                    </Badge>
                  </div>
                  <p className="mt-1 text-muted-foreground">{s.note}</p>
                  <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
                    <span>{s.gateId}</span>
                    <span>
                      {!s.synced ? "pending sync · " : ""}
                      {formatRelativeTime(s.scannedAtDevice)}
                    </span>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
