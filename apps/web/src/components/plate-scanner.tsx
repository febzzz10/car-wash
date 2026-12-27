import {
  AlertTriangle,
  Camera,
  Check,
  RotateCcw,
  ScanLine,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { normalizeRegistration } from "@washpro/domain";
import { confidenceBand, type PlateCandidate } from "../lib/plate-normalise";
import { isOnnxOcrReady, prewarmOnnxOcr } from "../lib/plate-onnx-ocr";
import {
  cropPlateCanvas,
  DEFAULT_BIKE_CROP,
  DEFAULT_CAR_CROP,
  downscaleToCanvas,
  type CropBox,
} from "../lib/plate-preprocess";
import {
  readNumberPlate,
  type PlateFallbackError,
  type PlateReadOutcome,
} from "../lib/plate-reader";
import { useToast } from "./toast";
import { Button, Dialog } from "./ui";

type ScannerStage = "camera" | "crop" | "reading" | "confirm";

export interface PlateScannerDialogProps {
  readonly onClose: () => void;
  readonly onConfirm: (registration: {
    readonly display: string;
    readonly search: string;
  }) => void;
  readonly open: boolean;
  readonly reader?: (canvas: HTMLCanvasElement) => Promise<PlateReadOutcome>;
}

export function PlateScannerDialog({
  onClose,
  onConfirm,
  open,
  reader = (canvas) => readNumberPlate(canvas),
}: PlateScannerDialogProps) {
  const toast = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const frameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [stage, setStage] = useState<ScannerStage>("camera");
  const [camBusy, setCamBusy] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [framePreviewUrl, setFramePreviewUrl] = useState<string | null>(null);
  const [cropPreviewUrl, setCropPreviewUrl] = useState<string | null>(null);
  const [cropBox, setCropBox] = useState<CropBox>(DEFAULT_CAR_CROP);
  const [candidates, setCandidates] = useState<readonly PlateCandidate[]>([]);
  const [readSource, setReadSource] = useState<
    "workers_ai" | "on_device" | null
  >(null);
  const [fallbackUsed, setFallbackUsed] = useState(false);
  const [fallbackError, setFallbackError] = useState<PlateFallbackError | null>(
    null,
  );
  const [offlineModelState, setOfflineModelState] = useState<
    "idle" | "loading" | "ready" | "unavailable"
  >(() => (isOnnxOcrReady() ? "ready" : "idle"));
  const [plateInput, setPlateInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current !== null) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const resetAll = useCallback(() => {
    stopCamera();
    frameCanvasRef.current = null;
    cropCanvasRef.current = null;
    setStage("camera");
    setCamBusy(false);
    setCamError(null);
    setFramePreviewUrl(null);
    setCropPreviewUrl(null);
    setCropBox(DEFAULT_CAR_CROP);
    setCandidates([]);
    setReadSource(null);
    setFallbackUsed(false);
    setFallbackError(null);
    setPlateInput("");
    setInputError(null);
  }, [stopCamera]);

  const startCamera = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      navigator.mediaDevices === undefined ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setCamError(
        "Camera is not available on this device. Upload a photo or type the plate manually.",
      );
      return;
    }
    setCamBusy(true);
    setCamError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          height: { ideal: 1080 },
          width: { ideal: 1920 },
        },
      });
      streamRef.current = stream;
      if (videoRef.current !== null) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
    } catch {
      setCamError(
        "Unable to open the camera. Allow camera access, upload a photo, or type the plate manually.",
      );
    } finally {
      setCamBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      resetAll();
      return;
    }
    let cancelled = false;
    void startCamera();
    if (!isOnnxOcrReady()) {
      setOfflineModelState("loading");
      void prewarmOnnxOcr().then((ok) => {
        if (!cancelled) {
          setOfflineModelState(ok ? "ready" : "unavailable");
        }
      });
    } else {
      setOfflineModelState("ready");
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") stopCamera();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stopCamera();
    };
  }, [open, resetAll, startCamera, stopCamera]);

  function handleCaptureFrame() {
    const video = videoRef.current;
    if (video === null || video.videoWidth === 0 || video.videoHeight === 0) {
      setCamError("Camera preview is not ready yet. Please try again.");
      return;
    }
    const frameCanvas = downscaleToCanvas(video, 1280);
    stopCamera();
    frameCanvasRef.current = frameCanvas;
    setFramePreviewUrl(frameCanvas.toDataURL("image/jpeg", 0.85));
    setCropBox(DEFAULT_CAR_CROP);
    setStage("crop");
  }

  async function handleFileSelected(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    stopCamera();
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      const frameCanvas = downscaleToCanvas(bitmap, 1280);
      bitmap.close();
      frameCanvasRef.current = frameCanvas;
      setFramePreviewUrl(frameCanvas.toDataURL("image/jpeg", 0.85));
      setCropBox(DEFAULT_CAR_CROP);
      setStage("crop");
      setCamError(null);
    } catch {
      toast.error("Could not load that image. Please try another photo.");
    }
  }

  async function handleReadPlate() {
    const frame = frameCanvasRef.current;
    if (frame === null) return;
    const cropped = cropPlateCanvas(frame, cropBox, 0.08);
    cropCanvasRef.current = cropped;
    setCropPreviewUrl(cropped.toDataURL("image/jpeg", 0.9));
    setStage("reading");
    setFallbackError(null);
    setInputError(null);

    try {
      const outcome = await reader(cropped);
      setCandidates(outcome.candidates);
      setReadSource(outcome.source);
      setFallbackUsed(outcome.fallbackUsed);
      setFallbackError(outcome.fallbackError ?? null);
      const best = outcome.candidates[0];
      if (best !== undefined && best.confidence >= 45) {
        setPlateInput(best.display);
      } else {
        setPlateInput("");
      }
      setStage("confirm");
    } catch {
      setCandidates([]);
      setReadSource("on_device");
      setFallbackUsed(true);
      setFallbackError(
        typeof navigator !== "undefined" && navigator.onLine === false
          ? "offline_model_not_ready"
          : "ocr_failed",
      );
      setPlateInput("");
      setStage("confirm");
    }
  }

  function handleRetake() {
    frameCanvasRef.current = null;
    cropCanvasRef.current = null;
    setFramePreviewUrl(null);
    setCropPreviewUrl(null);
    setCandidates([]);
    setReadSource(null);
    setFallbackUsed(false);
    setFallbackError(null);
    setPlateInput("");
    setInputError(null);
    setStage("camera");
    void startCamera();
  }

  function handleManualEntry() {
    stopCamera();
    setCandidates([]);
    setReadSource(null);
    setFallbackUsed(false);
    setFallbackError(null);
    setInputError(null);
    setStage("confirm");
  }

  function handleConfirmSubmit() {
    let normalized: { readonly display: string; readonly search: string };
    try {
      normalized = normalizeRegistration(plateInput);
    } catch {
      setInputError("Enter a valid registration number.");
      return;
    }
    if (normalized.search.length < 3) {
      setInputError("Enter at least 3 characters.");
      return;
    }
    onConfirm(normalized);
    onClose();
  }

  const bestCandidate = candidates[0];
  const bestBand =
    bestCandidate !== undefined
      ? confidenceBand(bestCandidate.confidence)
      : "low";

  return (
    <Dialog onClose={onClose} open={open} title="Scan number plate">
      <div className="plate-scanner">
        <input
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={(event) => void handleFileSelected(event)}
          ref={fileInputRef}
          type="file"
        />

        {stage === "camera" ? (
          <>
            <div className="plate-scanner__viewport">
              <video
                autoPlay
                className="plate-scanner__video"
                muted
                playsInline
                ref={videoRef}
              />
              <div aria-hidden="true" className="plate-scanner__guide" />
            </div>
            {camBusy ? (
              <p className="step-intro" role="status">
                Starting camera…
              </p>
            ) : null}
            {camError === null ? null : (
              <div className="form-alert" role="alert">
                {camError}
              </div>
            )}
            {offlineModelState === "loading" ? (
              <p className="plate-scanner__offline-hint" role="status">
                Preparing offline plate OCR…
              </p>
            ) : offlineModelState === "ready" ? (
              <p className="plate-scanner__offline-hint" role="status">
                Offline plate OCR ready
              </p>
            ) : offlineModelState === "unavailable" ? (
              <p className="plate-scanner__offline-hint" role="status">
                {typeof navigator !== "undefined" && navigator.onLine === false
                  ? "Offline plate OCR not cached yet — open Scan plate once while online."
                  : "Offline plate OCR unavailable on this browser."}
              </p>
            ) : null}
            <div className="plate-scanner__actions">
              <Button
                disabled={camBusy || camError !== null}
                onClick={handleCaptureFrame}
                type="button"
              >
                <Camera size={17} /> Capture photo
              </Button>
              <Button
                onClick={() => fileInputRef.current?.click()}
                tone="secondary"
                type="button"
              >
                <Upload size={17} /> Upload photo
              </Button>
              <Button
                onClick={handleManualEntry}
                tone="quiet"
                type="button"
              >
                Type manually
              </Button>
            </div>
          </>
        ) : null}

        {stage === "crop" && framePreviewUrl !== null ? (
          <>
            <p className="step-intro">
              Align the box tightly around the number plate, then tap{" "}
              <strong>Read plate</strong>.
            </p>
            <div className="plate-scanner__crop-wrap">
              <div className="plate-scanner__crop-stage">
                <img
                  alt="Captured vehicle frame"
                  className="plate-scanner__frame"
                  src={framePreviewUrl}
                />
                <div
                  aria-hidden="true"
                  className="plate-scanner__crop-box"
                  style={{
                    height: `${cropBox.height * 100}%`,
                    left: `${cropBox.x * 100}%`,
                    top: `${cropBox.y * 100}%`,
                    width: `${cropBox.width * 100}%`,
                  }}
                />
              </div>
            </div>
            <div className="plate-scanner__presets">
              <Button
                onClick={() => setCropBox(DEFAULT_CAR_CROP)}
                tone="secondary"
                type="button"
              >
                Single-line (Car)
              </Button>
              <Button
                onClick={() => setCropBox(DEFAULT_BIKE_CROP)}
                tone="secondary"
                type="button"
              >
                Two-line (Bike)
              </Button>
            </div>
            <div className="plate-scanner__sliders">
              <label>
                <span>Vertical position</span>
                <input
                  max={Math.max(0, 1 - cropBox.height)}
                  min={0}
                  onChange={(event) =>
                    setCropBox((prev) => ({
                      ...prev,
                      y: Number(event.target.value),
                    }))
                  }
                  step={0.02}
                  type="range"
                  value={cropBox.y}
                />
              </label>
              <label>
                <span>Horizontal position</span>
                <input
                  max={Math.max(0, 1 - cropBox.width)}
                  min={0}
                  onChange={(event) =>
                    setCropBox((prev) => ({
                      ...prev,
                      x: Number(event.target.value),
                    }))
                  }
                  step={0.02}
                  type="range"
                  value={cropBox.x}
                />
              </label>
              <label>
                <span>Crop height</span>
                <input
                  max={0.7}
                  min={0.14}
                  onChange={(event) => {
                    const height = Number(event.target.value);
                    setCropBox((prev) => ({
                      ...prev,
                      height,
                      y: Math.min(prev.y, 1 - height),
                    }));
                  }}
                  step={0.02}
                  type="range"
                  value={cropBox.height}
                />
              </label>
            </div>
            <div className="plate-scanner__actions">
              <Button onClick={() => void handleReadPlate()} type="button">
                <ScanLine size={17} /> Read plate
              </Button>
              <Button onClick={handleRetake} tone="secondary" type="button">
                <RotateCcw size={17} /> Retake
              </Button>
            </div>
          </>
        ) : null}

        {stage === "reading" ? (
          <div className="plate-scanner__reading">
            {cropPreviewUrl !== null ? (
              <img
                alt="Cropped number plate"
                className="plate-scanner__crop-preview"
                src={cropPreviewUrl}
              />
            ) : null}
            <p className="step-intro" role="status">
              Reading number plate…
            </p>
          </div>
        ) : null}

        {stage === "confirm" ? (
          <>
            {cropPreviewUrl !== null ? (
              <img
                alt="Cropped number plate preview"
                className="plate-scanner__crop-preview"
                src={cropPreviewUrl}
              />
            ) : null}

            {readSource !== null ? (
              <div
                className={`plate-scanner__status plate-scanner__status--${bestBand}`}
              >
                {bestBand === "low" ? (
                  <AlertTriangle aria-hidden="true" size={16} />
                ) : (
                  <Check aria-hidden="true" size={16} />
                )}
                <span>
                  {readSource === "workers_ai"
                    ? "Cloud AI"
                    : fallbackUsed
                      ? "On-device OCR (fallback)"
                      : "On-device OCR"}
                  {bestCandidate !== undefined
                    ? ` · ${bestCandidate.confidence}% confidence`
                    : fallbackError === "offline_model_not_ready"
                      ? " · Offline model not loaded yet"
                      : " · No confident read"}
                  {bestBand === "high"
                    ? " — verify before using."
                    : bestBand === "medium"
                      ? " — check every character."
                      : fallbackError === "offline_model_not_ready"
                        ? " — open Scan plate once while online, or type the plate manually."
                        : " — type the plate manually."}
                </span>
              </div>
            ) : null}

            {candidates.length > 1 ? (
              <div className="plate-scanner__chips">
                {candidates.map((candidate) => (
                  <button
                    className="plate-scanner__chip font-mono"
                    key={candidate.search}
                    onClick={() => {
                      setPlateInput(candidate.display);
                      setInputError(null);
                    }}
                    type="button"
                  >
                    {candidate.display} ({candidate.confidence}%)
                  </button>
                ))}
              </div>
            ) : null}

            <label>
              <span>Registration number</span>
              <input
                autoCapitalize="characters"
                autoComplete="off"
                className="font-mono"
                onChange={(event) => {
                  setPlateInput(event.target.value.toUpperCase());
                  setInputError(null);
                }}
                placeholder="KL 01 AB 1234"
                spellCheck={false}
                value={plateInput}
              />
            </label>
            {inputError === null ? null : (
              <div className="form-alert" role="alert">
                {inputError}
              </div>
            )}
            <div className="dialog-actions">
              <Button onClick={handleRetake} tone="secondary" type="button">
                <RotateCcw size={17} /> Retake
              </Button>
              <Button onClick={onClose} tone="quiet" type="button">
                Cancel
              </Button>
              <Button
                disabled={plateInput.trim().length < 3}
                onClick={handleConfirmSubmit}
                type="button"
              >
                Use plate
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
