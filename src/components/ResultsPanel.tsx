import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  Play,
  Redo2,
  RefreshCw,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  DETECTOR_PRESETS,
  type DetectorPresetId,
  type ExecutionProvider,
  type OcrMode,
} from "../engine/types";
import type {
  BatchProgressState,
  PageState,
  WorkspaceDocument,
} from "../workspace/types";
import { ArchivalSelect } from "./ArchivalSelect";

const LINE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export interface ResultsPanelProps {
  activeDoc: WorkspaceDocument;
  activePage: PageState;
  activePageIndex: number;
  selectedLineId: string | null;
  mode: OcrMode;
  detectorPreset: DetectorPresetId;
  executionProvider: ExecutionProvider;
  canUndo: boolean;
  canRedo: boolean;
  busyOcr: boolean;
  batchProgress: BatchProgressState | null;
  customRecMissing: boolean;
  onModeChange: (mode: OcrMode) => void;
  onDetectorPresetChange: (preset: DetectorPresetId) => void;
  onRecognizePage: () => void;
  onRecognizeRange: () => void;
  onRecognizeAll: () => void;
  onCancelOcr: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onCopyPage: () => Promise<void>;
  onCopyAll: () => Promise<void>;
  onExportTxt: () => void;
  onExportJson: () => void;
  onClearAll: () => void;
  onSelectLine: (lineId: string) => void;
  onUpdateLineText: (lineId: string, text: string) => void;
  onRerecognizeLine: (lineId: string) => void;
  onMoveLine: (fromIndex: number, toIndex: number) => void;
  onDeleteLine: (lineId: string) => void;
  onLoadCustomRecFile: (file: File) => Promise<void>;
}

function estimateRows(text: string): number {
  const newlineCount = text.split("\n").length;
  const wrappedEstimate = Math.ceil(Math.max(1, text.length) / 56);
  return Math.max(1, Math.min(6, Math.max(newlineCount, wrappedEstimate)));
}

export function ResultsPanel({
  activeDoc,
  activePage,
  activePageIndex,
  selectedLineId,
  mode,
  detectorPreset,
  executionProvider,
  canUndo,
  canRedo,
  busyOcr,
  batchProgress,
  customRecMissing,
  onModeChange,
  onDetectorPresetChange,
  onRecognizePage,
  onRecognizeRange,
  onRecognizeAll,
  onCancelOcr,
  onUndo,
  onRedo,
  onCopyPage,
  onCopyAll,
  onExportTxt,
  onExportJson,
  onClearAll,
  onSelectLine,
  onUpdateLineText,
  onRerecognizeLine,
  onMoveLine,
  onDeleteLine,
  onLoadCustomRecFile,
}: ResultsPanelProps) {
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const customRecInputRef = useRef<HTMLInputElement | null>(null);
  const lineRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  useEffect(() => {
    if (!selectedLineId) return;
    const el = lineRefs.current.get(selectedLineId);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [selectedLineId]);

  const markCopied = (key: string) => {
    setCopiedTarget(key);
    window.setTimeout(() => {
      setCopiedTarget((curr) => (curr === key ? null : curr));
    }, 1800);
  };

  const hasLinesOnPage = activePage.lines.length > 0;
  const hasAnyLinesInDoc = Object.values(activeDoc.pages).some(
    (p) => p.lines.length > 0
  );
  const isIdleEmpty = activePage.status === "idle" && !hasLinesOnPage;

  const progress = activePage.progress;
  const showProgressBar =
    busyOcr ||
    activePage.status === "loading" ||
    activePage.status === "processing" ||
    activePage.status === "partial";

  const providerLabel =
    (activePage.executionProvider || executionProvider) === "webgpu"
      ? "WebGPU"
      : "WASM FP32";

  const presetOptions = DETECTOR_PRESETS.map((preset) => ({
    value: preset.id,
    label: preset.label,
    description: preset.description,
  }));

  const activePreset =
    DETECTOR_PRESETS.find((p) => p.id === detectorPreset) ??
    DETECTOR_PRESETS[0];
  const showPresetBadge =
    mode === "document" &&
    (activePage.status === "completed" || activePage.status === "partial");

  const animateLines = !shouldReduceMotion && activePage.lines.length <= 35;

  return (
    <div className="flex h-full min-h-0 flex-col bg-paper">
      {/* Compact control bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rules bg-paper px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {busyOcr ? (
            <button
              type="button"
              onClick={onCancelOcr}
              className="inline-flex min-h-[45px] items-center gap-1.5 border border-danger bg-danger px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:opacity-90 md:min-h-9"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRecognizePage}
              className="inline-flex min-h-[45px] items-center gap-1.5 border border-ink bg-ink px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep md:min-h-9"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {mode === "line-only" ? "Recognize Line" : "Recognize Page"}
              </span>
            </button>
          )}

          {activeDoc.pageCount > 1 && !busyOcr ? (
            <>
              <button
                type="button"
                onClick={onRecognizeRange}
                className="min-h-[45px] border border-rules bg-paper-alt px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-ink md:min-h-9"
              >
                Recognize Range
              </button>
              <button
                type="button"
                onClick={onRecognizeAll}
                className="min-h-[45px] border border-rules bg-paper-alt px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-ink md:min-h-9"
              >
                Recognize All
              </button>
            </>
          ) : null}

          <div className="inline-flex border border-rules bg-paper-alt">
            <button
              type="button"
              disabled={busyOcr}
              onClick={() => onModeChange("document")}
              aria-pressed={mode === "document"}
              className={`min-h-[45px] px-2.5 font-mono text-xs transition-colors md:min-h-9 ${
                mode === "document"
                  ? "bg-ink text-paper"
                  : "text-graphite hover:text-ink"
              }`}
            >
              Page
            </button>
            <button
              type="button"
              disabled={busyOcr}
              onClick={() => onModeChange("line-only")}
              aria-pressed={mode === "line-only"}
              className={`min-h-[45px] border-l border-rules px-2.5 font-mono text-xs transition-colors md:min-h-9 ${
                mode === "line-only"
                  ? "bg-ink text-paper"
                  : "text-graphite hover:text-ink"
              }`}
            >
              Line
            </button>
          </div>

          {mode === "document" && !isIdleEmpty ? (
            <div className="min-w-[175px]">
              <ArchivalSelect
                ariaLabel="Detector preset"
                value={detectorPreset}
                options={presetOptions}
                disabled={busyOcr}
                onChange={(val) =>
                  onDetectorPresetChange(val as DetectorPresetId)
                }
                align="left"
                menuMinWidthClass="min-w-[260px]"
              />
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo edit"
            className="inline-flex min-h-[45px] min-w-11 items-center justify-center border border-rules bg-paper-alt px-2 text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9 md:min-w-9"
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo edit"
            className="inline-flex min-h-[45px] min-w-11 items-center justify-center border border-rules bg-paper-alt px-2 text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9 md:min-w-9"
          >
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!hasLinesOnPage}
            onClick={async () => {
              await onCopyPage();
              markCopied("page");
            }}
            className="inline-flex min-h-[45px] items-center gap-1 border border-rules bg-paper-alt px-2.5 text-xs font-medium text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9"
          >
            {copiedTarget === "page" ? (
              <Check
                className="h-3.5 w-3.5 text-cobalt-deep"
                aria-hidden="true"
              />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{copiedTarget === "page" ? "Copied" : "Copy Page"}</span>
          </button>

          {activeDoc.pageCount > 1 ? (
            <button
              type="button"
              disabled={!hasAnyLinesInDoc}
              onClick={async () => {
                await onCopyAll();
                markCopied("all");
              }}
              className="inline-flex min-h-[45px] items-center gap-1 border border-rules bg-paper-alt px-2.5 text-xs font-medium text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9"
            >
              {copiedTarget === "all" ? (
                <Check
                  className="h-3.5 w-3.5 text-cobalt-deep"
                  aria-hidden="true"
                />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedTarget === "all" ? "Copied" : "Copy All"}</span>
            </button>
          ) : null}

          <button
            type="button"
            disabled={!hasAnyLinesInDoc}
            onClick={onExportTxt}
            className="inline-flex min-h-[45px] items-center gap-1 border border-rules bg-paper-alt px-2.5 font-mono text-xs text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>TXT</span>
          </button>

          <button
            type="button"
            disabled={!hasAnyLinesInDoc}
            onClick={onExportJson}
            className="inline-flex min-h-[45px] items-center gap-1 border border-rules bg-paper-alt px-2.5 font-mono text-xs text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>JSON</span>
          </button>

          <button
            type="button"
            onClick={onClearAll}
            className="min-h-[45px] border border-rules bg-paper px-2.5 text-xs font-medium text-danger transition-colors hover:border-danger md:min-h-9"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Real progress & status strip */}
      <div className="shrink-0 border-b border-rules bg-paper-alt px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
          <div className="flex flex-wrap items-center gap-2 text-ink">
            <span className="uppercase tracking-wider text-graphite">
              {activePage.status}
            </span>
            {progress ? (
              <>
                <span aria-hidden="true">/</span>
                <span>{progress.stage}</span>
                {progress.totalLines > 0 ? (
                  <>
                    <span aria-hidden="true">/</span>
                    <span className="tabular-nums">
                      {progress.completedLines} / {progress.totalLines} lines
                    </span>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <span aria-hidden="true">/</span>
                <span className="tabular-nums">
                  {activePage.lines.length} line
                  {activePage.lines.length === 1 ? "" : "s"}
                </span>
              </>
            )}
            {batchProgress?.active ? (
              <>
                <span aria-hidden="true">/</span>
                <span className="tabular-nums text-cobalt-deep">
                  Batch {batchProgress.completedPages} /{" "}
                  {batchProgress.totalPages}
                </span>
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3 tabular-nums text-graphite">
            {activePage.durationMs > 0 ? (
              <span>{Math.round(activePage.durationMs)} ms</span>
            ) : null}
            <span>{providerLabel}</span>
            {showPresetBadge ? (
              <span>· {activePreset.label}</span>
            ) : null}
          </div>
        </div>

        {showProgressBar ? (
          <div className="mt-2">
            {progress && progress.totalLines > 0 ? (
              <progress
                value={progress.completedLines}
                max={progress.totalLines}
                aria-label="OCR line progress"
                className="h-1.5 w-full accent-cobalt"
              />
            ) : (
              <progress
                aria-label="OCR processing"
                className="h-1.5 w-full accent-cobalt"
              />
            )}
            {progress?.message ? (
              <p className="mt-1 font-mono text-xs text-graphite">
                {progress.message}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Side-load rec_v6.onnx banner if missing */}
      {customRecMissing ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-warning bg-paper-alt px-3 py-2.5 text-xs">
          <p className="text-ink">
            Recognizer weights (<span className="font-mono">rec_v6.onnx</span>)
            are not hosted on this deployment (HTTP 404). Load your local{" "}
            <span className="font-mono">rec_v6.onnx</span> file to run OCR.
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
            aria-label="Select local rec_v6.onnx file"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void onLoadCustomRecFile(file);
            }}
          />
        </div>
      ) : null}

      {/* Main results scroll body */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4">
        {activePage.status === "error" && activePage.error ? (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 border border-danger bg-paper-alt p-3 text-xs text-danger"
          >
            <span>{activePage.error}</span>
            <button
              type="button"
              onClick={onRecognizePage}
              className="min-h-11 border border-danger bg-paper px-3 py-1 font-medium text-danger hover:bg-danger hover:text-paper md:min-h-9"
            >
              Retry Page
            </button>
          </div>
        ) : null}

        {activePage.status === "cancelled" ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border border-warning bg-paper-alt p-3 text-xs text-ink">
            <span>
              Recognition cancelled on page {activePageIndex + 1}.{" "}
              {activePage.lines.length > 0
                ? `Preserved ${activePage.lines.length} partial line${activePage.lines.length === 1 ? "" : "s"}.`
                : "No lines recognized before cancellation."}
            </span>
            <button
              type="button"
              onClick={onRecognizePage}
              className="min-h-11 border border-ink bg-ink px-3 py-1 font-medium text-paper hover:bg-cobalt-deep md:min-h-9"
            >
              Re-run Page
            </button>
          </div>
        ) : null}

        {activePage.lines.length === 0 ? (
          <div className="border border-rules bg-paper-alt p-5 sm:p-6">
            {activePage.status === "idle" ? (
              <div className="mx-auto flex max-w-md flex-col gap-4">
                <div>
                  <p className="font-mono text-xs uppercase tracking-wider text-graphite">
                    Mode: {mode === "line-only" ? "Cropped Line" : "Full Page"}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-ink">
                    Ready to recognize {activeDoc.name}
                  </p>
                </div>

                {mode === "document" ? (
                  <ArchivalSelect
                    ariaLabel="Detector preset"
                    label="Detector Profile"
                    value={detectorPreset}
                    options={presetOptions}
                    disabled={busyOcr}
                    onChange={(val) =>
                      onDetectorPresetChange(val as DetectorPresetId)
                    }
                    align="left"
                    menuMinWidthClass="min-w-full"
                  />
                ) : null}

                <div>
                  <button
                    type="button"
                    disabled={busyOcr}
                    onClick={onRecognizePage}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-2 border border-ink bg-ink px-4 py-2 text-xs font-semibold text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep disabled:opacity-40 md:min-h-9"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {mode === "line-only"
                        ? "Recognize Line"
                        : "Recognize Page"}
                    </span>
                  </button>
                </div>

                <p className="border-t border-rules pt-3 font-mono text-xs text-graphite">
                  Drag any box edge to resize height or width · Click lines to
                  sync · Ctrl+Z to undo
                </p>
              </div>
            ) : activePage.status === "loading" ||
              activePage.status === "processing" ? (
              <p className="text-center font-mono text-xs text-graphite">
                {progress?.message ?? "Running on-device OCR..."}
              </p>
            ) : activePage.status === "completed" ? (
              <p className="text-center text-xs text-graphite">
                No text lines detected on this page. Use{" "}
                <span className="font-mono text-ink">Add Line</span> on the
                canvas to annotate a region manually.
              </p>
            ) : null}
          </div>
        ) : (
          <ol className="flex flex-col gap-2.5" aria-label="Recognized text lines">
            {activePage.lines.map((line, index) => {
              const isSelected = line.id === selectedLineId;
              const isEdited = line.text !== line.originalText;
              const numLabel = String(index + 1).padStart(2, "0");

              return (
                <motion.li
                  key={line.id}
                  initial={animateLines ? { opacity: 0, y: 4 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: shouldReduceMotion ? 0.01 : 0.16,
                    ease: LINE_EASE,
                  }}
                  ref={(el) => {
                    if (el) {
                      lineRefs.current.set(line.id, el);
                    } else {
                      lineRefs.current.delete(line.id);
                    }
                  }}
                  onClick={() => onSelectLine(line.id)}
                  className={`border transition-colors ${
                    isSelected
                      ? "border-cobalt bg-paper"
                      : "border-rules bg-paper-alt"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rules px-2.5 py-1.5">
                    <div className="flex items-center gap-2 font-mono text-xs">
                      <span
                        className={`px-1.5 py-0.5 font-semibold tabular-nums ${
                          isSelected
                            ? "bg-cobalt text-paper"
                            : "bg-paper text-ink"
                        }`}
                      >
                        {numLabel}
                      </span>
                      <span className="tabular-nums text-graphite">
                        {(line.confidence * 100).toFixed(1)}% uncal.
                      </span>
                      {isEdited ? (
                        <span className="border border-rules bg-paper px-1.5 py-0.5 text-xs uppercase tracking-wider text-cobalt-deep">
                          Edited
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyOcr}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRerecognizeLine(line.id);
                        }}
                        aria-label={`Re-recognize line ${index + 1}`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper px-2 text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9 md:min-w-9"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveLine(index, index - 1);
                        }}
                        aria-label={`Move line ${index + 1} up`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper px-2 text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9 md:min-w-9"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={index === activePage.lines.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveLine(index, index + 1);
                        }}
                        aria-label={`Move line ${index + 1} down`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper px-2 text-ink transition-colors hover:border-ink disabled:opacity-40 md:min-h-9 md:min-w-9"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          try {
                            await navigator.clipboard?.writeText(line.text);
                            markCopied(line.id);
                          } catch {
                            // Ignore clipboard write refusal
                          }
                        }}
                        aria-label={`Copy line ${index + 1}`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper px-2 text-ink transition-colors hover:border-ink md:min-h-9 md:min-w-9"
                      >
                        {copiedTarget === line.id ? (
                          <Check
                            className="h-3.5 w-3.5 text-cobalt-deep"
                            aria-hidden="true"
                          />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteLine(line.id);
                        }}
                        aria-label={`Delete line ${index + 1}`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper px-2 text-danger transition-colors hover:border-danger md:min-h-9 md:min-w-9"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="p-2">
                    <textarea
                      value={line.text}
                      rows={estimateRows(line.text)}
                      dir="auto"
                      aria-label={`Line ${index + 1} text`}
                      onFocus={() => onSelectLine(line.id)}
                      onChange={(e) => onUpdateLineText(line.id, e.target.value)}
                      className="khmer-text w-full resize-y border border-transparent bg-paper px-2.5 py-1.5 text-base leading-[1.8] text-ink focus:border-cobalt focus:outline-none"
                    />
                  </div>
                </motion.li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
