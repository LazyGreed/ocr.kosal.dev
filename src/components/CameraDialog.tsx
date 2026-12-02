import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, FileUp, RefreshCw } from "lucide-react";
import { ModalDialog } from "./ModalDialog";

export interface CameraDialogProps {
  open: boolean;
  onCapture: (file: File) => void;
  onDismiss: () => void;
}

type FacingMode = "environment" | "user";
type StreamStatus = "idle" | "requesting" | "ready" | "error";

function mapCameraError(err: unknown): string {
  if (err instanceof DOMException || (err instanceof Error && err.name)) {
    const name = err.name;
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Camera permission was denied. Allow camera access in your browser or use the file picker below.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No camera device was detected. Use the file picker below to select or snap a photo.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "The camera is currently busy in another application. Close it or use the file picker below.";
    }
  }
  return err instanceof Error
    ? err.message
    : "Unable to open camera stream. Use the file picker below.";
}

export function CameraDialog({
  open,
  onCapture,
  onDismiss,
}: CameraDialogProps) {
  const [facingMode, setFacingMode] = useState<FacingMode>("environment");
  const [streamStatus, setStreamStatus] = useState<StreamStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopStream = useCallback(() => {
    const active = streamRef.current;
    if (active) {
      for (const track of active.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopStream();
      setStreamStatus("idle");
      setErrorMessage(null);
      setCapturing(false);
      return;
    }

    let cancelled = false;
    stopStream();
    setStreamStatus("requesting");
    setErrorMessage(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setStreamStatus("error");
      setErrorMessage(
        "Live camera preview is unavailable in this browser context. Use the file picker below to choose or capture an image."
      );
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })
      .then(async (stream) => {
        if (cancelled) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        if (!cancelled) {
          setStreamStatus("ready");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setStreamStatus("error");
        setErrorMessage(mapCameraError(err));
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facingMode, stopStream]);

  const handleClose = useCallback(() => {
    stopStream();
    onDismiss();
  }, [onDismiss, stopStream]);

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0 || capturing) {
      return;
    }

    setCapturing(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setErrorMessage("Could not initialize image capture canvas.");
        setCapturing(false);
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), "image/png");
      });

      canvas.width = 0;
      canvas.height = 0;

      if (!blob) {
        setErrorMessage("Failed to encode captured frame as PNG.");
        setCapturing(false);
        return;
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const file = new File([blob], `camera-capture-${stamp}.png`, {
        type: "image/png",
      });
      stopStream();
      onCapture(file);
      onDismiss();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to capture photo."
      );
      setCapturing(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onDismiss={handleClose}
      title="Camera Capture"
      maxWidthClass="max-w-2xl"
    >
      <div className="flex flex-col gap-4">
        <div className="relative aspect-video w-full overflow-hidden border border-rules bg-ink">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="h-full w-full object-contain"
          />

          {streamStatus === "requesting" ? (
            <div className="absolute inset-0 flex items-center justify-center bg-ink/80 px-4 text-center font-mono text-xs text-paper">
              Requesting camera access...
            </div>
          ) : null}

          {streamStatus === "error" ? (
            <div className="absolute inset-0 flex items-center justify-center bg-paper-alt/95 p-5">
              <div
                role="alert"
                className="max-w-md border border-danger bg-paper px-4 py-3 text-xs font-medium text-danger"
              >
                {errorMessage}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={streamStatus !== "ready" || capturing}
              onClick={() => void handleCapture()}
              className="inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2 text-xs font-semibold text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep disabled:opacity-40 md:min-h-9"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              <span>{capturing ? "Capturing..." : "Capture Photo"}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setFacingMode((prev) =>
                  prev === "environment" ? "user" : "environment"
                )
              }
              className="inline-flex min-h-11 items-center gap-1.5 border border-rules bg-paper-alt px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-ink md:min-h-9"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Switch Camera ({facingMode === "environment" ? "Rear" : "Front"})
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-11 items-center gap-1.5 border border-rules bg-paper px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-ink md:min-h-9"
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Use File Picker</span>
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="min-h-11 border border-rules bg-paper px-3 py-2 text-xs font-medium text-graphite transition-colors hover:border-ink hover:text-ink md:min-h-9"
            >
              Close
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="Choose or capture photo file"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) {
              stopStream();
              onCapture(file);
              onDismiss();
            }
          }}
        />
      </div>
    </ModalDialog>
  );
}
