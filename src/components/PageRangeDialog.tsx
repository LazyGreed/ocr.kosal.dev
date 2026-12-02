import { useEffect, useId, useMemo, useState } from "react";
import { parsePageRange } from "../formats/types";
import { ModalDialog } from "./ModalDialog";

export interface PageRangeDialogProps {
  open: boolean;
  pageCount: number;
  unitLabel: "page" | "frame";
  onRunRange: (indices: number[]) => void;
  onDismiss: () => void;
}

export function PageRangeDialog({
  open,
  pageCount,
  unitLabel,
  onRunRange,
  onDismiss,
}: PageRangeDialogProps) {
  const [rangeText, setRangeText] = useState(
    pageCount > 1 ? `1-${pageCount}` : "1"
  );
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  useEffect(() => {
    if (open) {
      setRangeText(pageCount > 1 ? `1-${pageCount}` : "1");
    }
  }, [open, pageCount]);

  const parsed = useMemo(() => {
    try {
      const indices = parsePageRange(rangeText, Math.max(1, pageCount));
      return { indices, error: null as string | null };
    } catch (err) {
      return {
        indices: [] as number[],
        error: err instanceof Error ? err.message : "Invalid page range.",
      };
    }
  }, [rangeText, pageCount]);

  return (
    <ModalDialog
      open={open}
      onDismiss={onDismiss}
      title={`Select ${unitLabel === "frame" ? "Frames" : "Pages"} for OCR`}
      closedBy="any"
      maxWidthClass="max-w-md"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed.error || parsed.indices.length === 0) return;
          onRunRange(parsed.indices);
        }}
        className="flex flex-col gap-4"
      >
        <p id={hintId} className="text-sm text-graphite">
          Specify individual {unitLabel} numbers or inclusive ranges from 1 to{" "}
          <span className="font-mono tabular-nums text-ink">{pageCount}</span>,
          for example <span className="font-mono text-xs text-ink">1, 3-5</span>.
        </p>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={inputId}
              className="text-xs font-medium uppercase tracking-wider text-graphite"
            >
              {unitLabel === "frame" ? "Frame Range" : "Page Range"}
            </label>
            <button
              type="button"
              onClick={() => setRangeText(pageCount > 1 ? `1-${pageCount}` : "1")}
              className="font-mono text-xs text-cobalt-deep underline-offset-2 hover:underline"
            >
              All ({pageCount})
            </button>
          </div>
          <input
            id={inputId}
            type="text"
            value={rangeText}
            onChange={(e) => setRangeText(e.target.value)}
            aria-describedby={parsed.error ? `${hintId} ${errorId}` : hintId}
            aria-invalid={parsed.error ? "true" : undefined}
            autoFocus
            className="min-h-11 w-full border border-rules bg-paper-alt px-3 py-2 font-mono text-sm text-ink focus:border-cobalt"
          />
          {parsed.error ? (
            <p id={errorId} role="alert" className="text-xs font-medium text-danger">
              {parsed.error}
            </p>
          ) : (
            <p className="font-mono text-xs tabular-nums text-graphite">
              Selected {parsed.indices.length} {unitLabel}
              {parsed.indices.length === 1 ? "" : "s"} (
              {parsed.indices.map((i) => i + 1).join(", ")})
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rules pt-3">
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-10 border border-rules bg-paper px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-paper-alt"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={Boolean(parsed.error) || parsed.indices.length === 0}
            className="min-h-10 border border-ink bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep disabled:opacity-50"
          >
            Recognize Selected
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
