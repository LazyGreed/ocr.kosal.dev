import { useId, useRef, useState } from "react";
import { Camera, Clipboard, FileUp } from "lucide-react";
import type { OcrMode } from "../engine/types";
import type { OfflineStatus } from "../offline/cacheManager";

export const FILE_ACCEPT_STRING =
  "image/*,.heic,.heif,.tiff,.tif,.avif,.svg,.bmp,.pdf,application/pdf";

export interface EmptyWorkspaceProps {
  mode: OcrMode;
  loadingFiles: boolean;
  loadError: string | null;
  offlineStatus: OfflineStatus | null;
  customRecMissing: boolean;
  onModeChange: (mode: OcrMode) => void;
  onFilesSelected: (files: File[]) => void;
  onPasteButtonClick: () => Promise<void>;
  onOpenOffline: () => void;
  onLoadCustomRecFile: (file: File) => Promise<void>;
}

export function EmptyWorkspace({
  mode,
  loadingFiles,
  loadError,
  offlineStatus,
  customRecMissing,
  onModeChange,
  onFilesSelected,
  onPasteButtonClick,
  onOpenOffline,
  onLoadCustomRecFile,
}: EmptyWorkspaceProps) {
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const customRecInputRef = useRef<HTMLInputElement | null>(null);
  const modeGroupId = useId();

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 py-8 sm:px-6 sm:py-12">
      <div className="border border-rules bg-paper p-6 sm:p-10">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-widest text-graphite">
            FTC V6 · On-Device OCR Workbench
          </p>
          <h1 className="mt-2 font-sans text-4xl font-bold tracking-tight text-ink sm:text-5xl">
            Text,{" "}
            <em className="font-serif font-normal italic text-cobalt-deep">
              liberated.
            </em>
          </h1>
          <p className="mt-3 text-base text-graphite sm:text-lg">
            Private, on-device Khmer and English text recognition.
          </p>
        </div>

        {/* Mode toggle */}
        <div className="mt-6 border-t border-rules pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span
              id={modeGroupId}
              className="font-mono text-xs uppercase tracking-wider text-graphite"
            >
              Recognition Mode
            </span>
            <div
              role="radiogroup"
              aria-labelledby={modeGroupId}
              className="inline-flex border border-rules bg-paper-alt"
            >
              <button
                type="button"
                role="radio"
                aria-checked={mode === "document"}
                onClick={() => onModeChange("document")}
                className={`min-h-11 px-4 py-2 text-xs font-semibold transition-colors md:min-h-10 ${
                  mode === "document"
                    ? "bg-ink text-paper"
                    : "bg-transparent text-ink hover:bg-paper"
                }`}
              >
                Full Page
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === "line-only"}
                onClick={() => onModeChange("line-only")}
                className={`min-h-11 border-l border-rules px-4 py-2 text-xs font-semibold transition-colors md:min-h-10 ${
                  mode === "line-only"
                    ? "bg-ink text-paper"
                    : "bg-transparent text-ink hover:bg-paper"
                }`}
              >
                Cropped Line
              </button>
            </div>
          </div>
          <p className="mt-2 text-xs text-graphite">
            {mode === "document"
              ? "Full Page runs DBNet line detection followed by FTC V6 recognition across every detected line."
              : "Cropped Line skips detection and runs FTC V6 directly on a single horizontal text strip."}
          </p>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (!dragActive) setDragActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragActive(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const files = Array.from(e.dataTransfer.files);
            if (files.length > 0) {
              onFilesSelected(files);
            }
          }}
          className={`mt-6 border border-dashed p-6 transition-colors sm:p-8 ${
            dragActive
              ? "border-cobalt bg-paper-alt"
              : "border-rules bg-paper-alt"
          }`}
        >
          <div className="flex flex-col items-start gap-5">
            <div>
              <p className="text-sm font-semibold text-ink">
                {loadingFiles
                  ? "Decoding document in browser..."
                  : "Drop images or PDFs here, or choose a local input source"}
              </p>
              <p className="mt-1 text-xs text-graphite">
                You can also press Ctrl+V (Cmd+V) anywhere on this page to
                paste a clipboard image.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep disabled:opacity-50"
              >
                <FileUp className="h-4 w-4" aria-hidden="true" />
                <span>Choose Files</span>
              </button>

              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex min-h-11 items-center gap-2 border border-rules bg-paper px-4 py-2 text-sm font-medium text-ink transition-colors hover:border-ink disabled:opacity-50"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                <span>Take Photo</span>
              </button>

              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => void onPasteButtonClick()}
                className="inline-flex min-h-11 items-center gap-2 border border-rules bg-paper px-4 py-2 text-sm font-medium text-ink transition-colors hover:border-ink disabled:opacity-50"
              >
                <Clipboard className="h-4 w-4" aria-hidden="true" />
                <span>Paste Image</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={FILE_ACCEPT_STRING}
              aria-label="Choose files for OCR"
              className="sr-only"
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                if (files.length > 0) onFilesSelected(files);
              }}
            />

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              aria-label="Take photo for OCR"
              className="sr-only"
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                if (files.length > 0) onFilesSelected(files);
              }}
            />
          </div>
        </div>

        {loadError ? (
          <div
            role="alert"
            className="mt-4 border border-danger bg-paper-alt px-3.5 py-2.5 text-xs font-medium text-danger"
          >
            {loadError}
          </div>
        ) : null}

        {customRecMissing ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-warning bg-paper-alt px-3.5 py-2.5 text-xs">
            <p className="text-ink">
              Public recognizer weights (<span className="font-mono">rec_v6.onnx</span>)
              returned 404. Side-load a local <span className="font-mono">rec_v6.onnx</span>{" "}
              file to enable recognition.
            </p>
            <button
              type="button"
              onClick={() => customRecInputRef.current?.click()}
              className="min-h-11 border border-ink bg-ink px-3 py-1.5 font-mono text-xs text-paper hover:bg-cobalt-deep md:min-h-9"
            >
              Load rec_v6.onnx
            </button>
            <input
              ref={customRecInputRef}
              type="file"
              accept=".onnx"
              aria-label="Load local rec_v6.onnx weights"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void onLoadCustomRecFile(file);
              }}
            />
          </div>
        ) : null}

        {/* Explicit supported formats & offline status bar */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-rules pt-4 text-xs text-graphite">
          <p className="font-mono">
            Formats: PNG, JPEG, WebP, BMP, GIF (frames), SVG, AVIF, TIFF
            (multi-page), HEIC, PDF
          </p>
          <button
            type="button"
            onClick={onOpenOffline}
            className="inline-flex min-h-11 items-center font-mono text-cobalt-deep underline-offset-2 hover:underline md:min-h-0"
          >
            {offlineStatus?.offlineReady
              ? "Offline bundle verified"
              : offlineStatus === null
                ? "Checking offline cache..."
                : "Offline bundle not cached"}
          </button>
        </div>
      </div>
    </section>
  );
}
