import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FilePlus,
  Maximize2,
  PlusSquare,
  RefreshCw,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { Point, Quad } from "../engine/types";
import {
  clampPoint,
  clampQuad,
  rotatePoint,
  rotateQuad,
  type RotationDegrees,
} from "../engine/preprocessing/rectify";
import type { FrameCacheEntry, PageState, WorkspaceDocument } from "../workspace/types";
import { FILE_ACCEPT_STRING } from "./EmptyWorkspace";

export interface DocumentCanvasProps {
  documents: WorkspaceDocument[];
  activeDoc: WorkspaceDocument;
  activePage: PageState;
  activePageIndex: number;
  frameEntry: FrameCacheEntry | null;
  frameLoading: boolean;
  frameError: string | null;
  selectedLineId: string | null;
  showOverlay: boolean;
  drawLineMode: boolean;
  busyOcr: boolean;
  onSelectDocument: (docId: string) => void;
  onRemoveDocument: (docId: string) => void;
  onAddFiles: (files: File[]) => void;
  onOpenCamera?: () => void;
  onSelectPage: (pageIndex: number) => void;
  onOpenPageRange: () => void;
  onRotatePage: () => void;
  onToggleOverlay: () => void;
  onToggleDrawLineMode: () => void;
  onSelectLine: (lineId: string | null) => void;
  onPreviewLineQuad: (lineId: string, quad: Quad) => void;
  onCommitLineQuad: (lineId: string, quad: Quad, previousQuad: Quad) => void;
  onAddLine: (quad: Quad) => void;
  onDeleteSelectedLine: () => void;
  onRerecognizeSelectedLine: () => void;
}

function rotatedDimensions(
  imgW: number,
  imgH: number,
  rotation: RotationDegrees
): { rotW: number; rotH: number } {
  if (rotation === 90 || rotation === 270) {
    return { rotW: imgH, rotH: imgW };
  }
  return { rotW: imgW, rotH: imgH };
}

function toOriginalPoint(
  rotPt: Point,
  imgW: number,
  imgH: number,
  rotation: RotationDegrees
): Point {
  if (rotation === 0) return clampPoint(rotPt, imgW, imgH);
  const { rotW, rotH } = rotatedDimensions(imgW, imgH, rotation);
  const invRot = ((360 - rotation) % 360) as RotationDegrees;
  return clampPoint(rotatePoint(rotPt, rotW, rotH, invRot), imgW, imgH);
}

type BoxHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type BoxDragMode = BoxHandle | "move";

interface RotRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const MIN_BOX_SIZE = 6;

function getRotRect(rotQuad: Quad): RotRect {
  const xs = rotQuad.map((p) => p.x);
  const ys = rotQuad.map((p) => p.y);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

function computeResizedRect(
  initial: RotRect,
  mode: BoxDragMode,
  dx: number,
  dy: number,
  rotW: number,
  rotH: number
): RotRect {
  if (mode === "move") {
    const w = initial.x1 - initial.x0;
    const h = initial.y1 - initial.y0;
    const x0 = Math.max(0, Math.min(Math.max(0, rotW - w), initial.x0 + dx));
    const y0 = Math.max(0, Math.min(Math.max(0, rotH - h), initial.y0 + dy));
    return { x0, y0, x1: x0 + w, y1: y0 + h };
  }

  let { x0, y0, x1, y1 } = initial;
  const minW = Math.min(MIN_BOX_SIZE, rotW);
  const minH = Math.min(MIN_BOX_SIZE, rotH);

  if (mode === "w" || mode === "nw" || mode === "sw") {
    x0 = Math.max(0, Math.min(initial.x1 - minW, initial.x0 + dx));
  }
  if (mode === "e" || mode === "ne" || mode === "se") {
    x1 = Math.min(rotW, Math.max(initial.x0 + minW, initial.x1 + dx));
  }
  if (mode === "n" || mode === "nw" || mode === "ne") {
    y0 = Math.max(0, Math.min(initial.y1 - minH, initial.y0 + dy));
  }
  if (mode === "s" || mode === "sw" || mode === "se") {
    y1 = Math.min(rotH, Math.max(initial.y0 + minH, initial.y1 + dy));
  }

  return { x0, y0, x1, y1 };
}

function rectToOriginalQuad(
  rect: RotRect,
  imgW: number,
  imgH: number,
  rotation: RotationDegrees
): Quad {
  const rotCorners: Quad = [
    { x: rect.x0, y: rect.y0 },
    { x: rect.x1, y: rect.y0 },
    { x: rect.x1, y: rect.y1 },
    { x: rect.x0, y: rect.y1 },
  ];
  return clampQuad(
    [
      toOriginalPoint(rotCorners[0], imgW, imgH, rotation),
      toOriginalPoint(rotCorners[1], imgW, imgH, rotation),
      toOriginalPoint(rotCorners[2], imgW, imgH, rotation),
      toOriginalPoint(rotCorners[3], imgW, imgH, rotation),
    ],
    imgW,
    imgH
  );
}

function getImageTransformStyle(
  imgW: number,
  imgH: number,
  scale: number,
  rotation: RotationDegrees
): React.CSSProperties {
  const { rotW, rotH } = rotatedDimensions(imgW, imgH, rotation);
  const base: React.CSSProperties = {
    width: `${imgW * scale}px`,
    height: `${imgH * scale}px`,
    transformOrigin: "top left",
    position: "absolute",
    top: 0,
    left: 0,
    maxWidth: "none",
    userSelect: "none",
    pointerEvents: "none",
  };
  switch (rotation) {
    case 0:
      return base;
    case 90:
      return {
        ...base,
        transform: `translate(${rotW * scale}px, 0px) rotate(90deg)`,
      };
    case 180:
      return {
        ...base,
        transform: `translate(${rotW * scale}px, ${rotH * scale}px) rotate(180deg)`,
      };
    case 270:
      return {
        ...base,
        transform: `translate(0px, ${rotH * scale}px) rotate(270deg)`,
      };
  }
}

export function DocumentCanvas({
  documents,
  activeDoc,
  activePage,
  activePageIndex,
  frameEntry,
  frameLoading,
  frameError,
  selectedLineId,
  showOverlay,
  drawLineMode,
  busyOcr,
  onSelectDocument,
  onRemoveDocument,
  onAddFiles,
  onOpenCamera,
  onSelectPage,
  onOpenPageRange,
  onRotatePage,
  onToggleOverlay,
  onToggleDrawLineMode,
  onSelectLine,
  onPreviewLineQuad,
  onCommitLineQuad,
  onAddLine,
  onDeleteSelectedLine,
  onRerecognizeSelectedLine,
}: DocumentCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const addFileInputRef = useRef<HTMLInputElement | null>(null);

  const [zoomMode, setZoomMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState(1);
  const [viewportSize, setViewportSize] = useState({ width: 640, height: 480 });
  const [pageJumpInput, setPageJumpInput] = useState(String(activePageIndex + 1));

  // Interaction states for pan, vertex drag, and draw box
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  const dragBoxRef = useRef<{
    pointerId: number;
    lineId: string;
    mode: BoxDragMode;
    initialQuad: Quad;
    initialRect: RotRect;
    startRotPt: Point;
  } | null>(null);

  const [drawRect, setDrawRect] = useState<{
    start: Point;
    current: Point;
  } | null>(null);
  const drawPointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    setPageJumpInput(String(activePageIndex + 1));
  }, [activePageIndex, activeDoc.id]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      setViewportSize({
        width: el.clientWidth || 640,
        height: el.clientHeight || 480,
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const imgW = frameEntry?.frame.width ?? (activePage.width || 1);
  const imgH = frameEntry?.frame.height ?? (activePage.height || 1);
  const rotation = activePage.rotation;
  const { rotW, rotH } = rotatedDimensions(imgW, imgH, rotation);

  const fitScale = useMemo(() => {
    const availW = Math.max(120, viewportSize.width - 32);
    const availH = Math.max(120, viewportSize.height - 32);
    const s = Math.min(availW / rotW, availH / rotH);
    return Math.max(0.1, Math.min(4, Number.isFinite(s) ? s : 1));
  }, [viewportSize.width, viewportSize.height, rotW, rotH]);

  const effectiveScale = zoomMode === "fit" ? fitScale : manualScale;

  const clientToRotatedImagePoint = useCallback(
    (clientX: number, clientY: number): Point => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
      const rx = ((clientX - rect.left) / rect.width) * rotW;
      const ry = ((clientY - rect.top) / rect.height) * rotH;
      return {
        x: Math.max(0, Math.min(rotW, rx)),
        y: Math.max(0, Math.min(rotH, ry)),
      };
    },
    [rotW, rotH]
  );

  const handleStagePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!frameEntry) return;
    if (drawLineMode) {
      e.preventDefault();
      e.stopPropagation();
      const pt = clientToRotatedImagePoint(e.clientX, e.clientY);
      drawPointerIdRef.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrawRect({ start: pt, current: pt });
      return;
    }

    // Clicked empty background inside SVG -> deselect line & start panning if overflowing
    if (e.target === svgRef.current) {
      onSelectLine(null);
      const vp = viewportRef.current;
      if (vp) {
        panStateRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          scrollLeft: vp.scrollLeft,
          scrollTop: vp.scrollTop,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }
  };

  const handleStagePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragBoxRef.current && dragBoxRef.current.pointerId === e.pointerId) {
      const { lineId, mode, initialRect, startRotPt } = dragBoxRef.current;
      const rotPt = clientToRotatedImagePoint(e.clientX, e.clientY);
      const dx = rotPt.x - startRotPt.x;
      const dy = rotPt.y - startRotPt.y;
      const nextRect = computeResizedRect(initialRect, mode, dx, dy, rotW, rotH);
      const nextQuad = rectToOriginalQuad(nextRect, imgW, imgH, rotation);
      onPreviewLineQuad(lineId, nextQuad);
      return;
    }

    if (drawPointerIdRef.current === e.pointerId && drawRect) {
      const pt = clientToRotatedImagePoint(e.clientX, e.clientY);
      setDrawRect((prev) => (prev ? { ...prev, current: pt } : null));
      return;
    }

    if (panStateRef.current && panStateRef.current.pointerId === e.pointerId) {
      const vp = viewportRef.current;
      if (!vp) return;
      const dx = e.clientX - panStateRef.current.startX;
      const dy = e.clientY - panStateRef.current.startY;
      vp.scrollLeft = panStateRef.current.scrollLeft - dx;
      vp.scrollTop = panStateRef.current.scrollTop - dy;
    }
  };

  const handleStagePointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragBoxRef.current && dragBoxRef.current.pointerId === e.pointerId) {
      const { lineId, initialQuad } = dragBoxRef.current;
      dragBoxRef.current = null;
      const line = activePage.lines.find((l) => l.id === lineId);
      if (line) {
        onCommitLineQuad(lineId, line.quad, initialQuad);
      }
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }

    if (drawPointerIdRef.current === e.pointerId && drawRect) {
      drawPointerIdRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const x0 = Math.min(drawRect.start.x, drawRect.current.x);
      const y0 = Math.min(drawRect.start.y, drawRect.current.y);
      const x1 = Math.max(drawRect.start.x, drawRect.current.x);
      const y1 = Math.max(drawRect.start.y, drawRect.current.y);
      setDrawRect(null);

      if (x1 - x0 >= 6 && y1 - y0 >= 6) {
        const rotCorners: Quad = [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ];
        const origQuad = clampQuad(
          [
            toOriginalPoint(rotCorners[0], imgW, imgH, rotation),
            toOriginalPoint(rotCorners[1], imgW, imgH, rotation),
            toOriginalPoint(rotCorners[2], imgW, imgH, rotation),
            toOriginalPoint(rotCorners[3], imgW, imgH, rotation),
          ],
          imgW,
          imgH
        );
        onAddLine(origQuad);
      }
      return;
    }

    if (panStateRef.current && panStateRef.current.pointerId === e.pointerId) {
      panStateRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleWheelZoom = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const next = Math.max(0.15, Math.min(5, effectiveScale * delta));
    setZoomMode("manual");
    setManualScale(next);
  };

  const unitLabel =
    activeDoc.format === "gif" && activeDoc.isAnimatedOrMultiPage
      ? "Frame"
      : "Page";

  const selectedRect = useMemo(() => {
    const selectedLine = activePage.lines.find((l) => l.id === selectedLineId);
    if (!selectedLine) return null;
    const rotQuad = rotateQuad(selectedLine.quad, imgW, imgH, rotation);
    return getRotRect(rotQuad);
  }, [activePage.lines, selectedLineId, imgW, imgH, rotation]);

  const handleRadius = Math.max(4.5, 7 / effectiveScale);
  const strokeUnit = Math.max(1, 1.75 / effectiveScale);

  return (
    <div className="flex h-full min-h-0 flex-col bg-paper">
      {/* Document queue strip */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-rules bg-paper-alt px-3 py-1.5">
        {documents.map((doc) => {
          const isActive = doc.id === activeDoc.id;
          return (
            <div
              key={doc.id}
              className={`flex min-h-[45px] shrink-0 items-center border md:min-h-9 ${
                isActive
                  ? "border-ink bg-paper text-ink"
                  : "border-rules bg-paper-alt text-graphite hover:text-ink"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectDocument(doc.id)}
                className="min-h-[45px] max-w-44 truncate px-2.5 py-1 text-left text-xs font-medium md:min-h-9"
                title={doc.name}
              >
                {doc.name}
              </button>
              <button
                type="button"
                onClick={() => onRemoveDocument(doc.id)}
                aria-label={`Remove ${doc.name}`}
                className="inline-flex h-full min-h-[45px] min-w-11 items-center justify-center border-l border-rules px-1.5 text-graphite hover:text-danger md:min-h-9 md:min-w-8"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          );
        })}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {onOpenCamera ? (
            <button
              type="button"
              onClick={onOpenCamera}
              aria-label="Capture photo with camera"
              className="inline-flex min-h-[45px] shrink-0 items-center gap-1.5 border border-rules bg-paper px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-ink md:min-h-9"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Camera</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => addFileInputRef.current?.click()}
            className="inline-flex min-h-[45px] shrink-0 items-center gap-1.5 border border-rules bg-paper px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-ink md:min-h-9"
          >
            <FilePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Files</span>
          </button>
        </div>

        <input
          ref={addFileInputRef}
          type="file"
          multiple
          accept={FILE_ACCEPT_STRING}
          aria-label="Add more files to queue"
          className="sr-only"
          onChange={(e) => {
            const files = e.target.files ? Array.from(e.target.files) : [];
            e.target.value = "";
            if (files.length > 0) onAddFiles(files);
          }}
        />
      </div>

      {/* Canvas toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rules bg-paper px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setZoomMode("manual");
              setManualScale(Math.max(0.15, effectiveScale / 1.2));
            }}
            aria-label="Zoom out"
            className="inline-flex min-h-[45px] min-w-11 items-center justify-center border border-rules bg-paper-alt px-2 text-ink hover:border-ink md:min-h-9 md:min-w-9"
          >
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setZoomMode("fit")}
            aria-pressed={zoomMode === "fit"}
            className={`inline-flex min-h-[45px] items-center gap-1 border px-2.5 font-mono text-xs md:min-h-9 ${
              zoomMode === "fit"
                ? "border-ink bg-ink text-paper"
                : "border-rules bg-paper-alt text-ink hover:border-ink"
            }`}
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Fit</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setZoomMode("manual");
              setManualScale(1);
            }}
            aria-pressed={zoomMode === "manual" && Math.abs(manualScale - 1) < 0.01}
            className={`min-h-[45px] border px-2.5 font-mono text-xs md:min-h-9 ${
              zoomMode === "manual" && Math.abs(manualScale - 1) < 0.01
                ? "border-ink bg-ink text-paper"
                : "border-rules bg-paper-alt text-ink hover:border-ink"
            }`}
          >
            100%
          </button>
          <button
            type="button"
            onClick={() => {
              setZoomMode("manual");
              setManualScale(Math.min(5, effectiveScale * 1.2));
            }}
            aria-label="Zoom in"
            className="inline-flex min-h-[45px] min-w-11 items-center justify-center border border-rules bg-paper-alt px-2 text-ink hover:border-ink md:min-h-9 md:min-w-9"
          >
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="px-1.5 font-mono text-xs tabular-nums text-graphite">
            {Math.round(effectiveScale * 100)}%
          </span>

          <button
            type="button"
            onClick={onRotatePage}
            aria-label="Rotate page 90 degrees"
            className="inline-flex min-h-[45px] items-center gap-1 border border-rules bg-paper-alt px-2.5 font-mono text-xs text-ink hover:border-ink md:min-h-9"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{rotation}°</span>
          </button>
        </div>

        {/* Overlay & box editing tools */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={onToggleOverlay}
            aria-pressed={showOverlay}
            className="inline-flex min-h-[45px] items-center gap-1.5 border border-rules bg-paper-alt px-2.5 text-xs font-medium text-ink hover:border-ink md:min-h-9"
          >
            {showOverlay ? (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{showOverlay ? "Hide Boxes" : "Show Boxes"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleDrawLineMode}
            aria-pressed={drawLineMode}
            disabled={!frameEntry || busyOcr}
            className={`inline-flex min-h-[45px] items-center gap-1.5 border px-2.5 text-xs font-medium disabled:opacity-50 md:min-h-9 ${
              drawLineMode
                ? "border-cobalt bg-cobalt text-paper"
                : "border-rules bg-paper-alt text-ink hover:border-ink"
            }`}
          >
            <PlusSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{drawLineMode ? "Drawing Box..." : "Add Line"}</span>
          </button>

          {selectedLineId ? (
            <>
              <button
                type="button"
                onClick={onRerecognizeSelectedLine}
                disabled={busyOcr}
                aria-label="Re-recognize selected line"
                className="inline-flex min-h-[45px] items-center gap-1 border border-rules bg-paper-alt px-2.5 text-xs font-medium text-ink hover:border-ink disabled:opacity-50 md:min-h-9"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Re-run Line</span>
              </button>
              <button
                type="button"
                onClick={onDeleteSelectedLine}
                disabled={busyOcr}
                aria-label="Delete selected line"
                className="inline-flex min-h-[45px] items-center gap-1 border border-rules bg-paper-alt px-2.5 text-xs font-medium text-danger hover:border-danger disabled:opacity-50 md:min-h-9"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete</span>
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* Multi-page / Multi-frame navigator */}
      {activeDoc.pageCount > 1 || activeDoc.isAnimatedOrMultiPage ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rules bg-paper-alt px-3 py-1.5 text-xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={activePageIndex <= 0}
              onClick={() => onSelectPage(activePageIndex - 1)}
              aria-label={`Previous ${unitLabel.toLowerCase()}`}
              className="inline-flex min-h-[45px] min-w-11 items-center justify-center border border-rules bg-paper text-ink hover:border-ink disabled:opacity-40 md:min-h-9 md:min-w-9"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="px-2 font-mono font-medium tabular-nums text-ink">
              {unitLabel} {activePageIndex + 1} / {activeDoc.pageCount}
            </span>
            <button
              type="button"
              disabled={activePageIndex >= activeDoc.pageCount - 1}
              onClick={() => onSelectPage(activePageIndex + 1)}
              aria-label={`Next ${unitLabel.toLowerCase()}`}
              className="inline-flex min-h-[45px] min-w-11 items-center justify-center border border-rules bg-paper text-ink hover:border-ink disabled:opacity-40 md:min-h-9 md:min-w-9"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = Number.parseInt(pageJumpInput, 10);
                if (!Number.isNaN(parsed)) {
                  const clamped = Math.max(
                    1,
                    Math.min(activeDoc.pageCount, parsed)
                  );
                  onSelectPage(clamped - 1);
                }
              }}
              className="flex items-center gap-1"
            >
              <label htmlFor="page-jump-input" className="text-graphite">
                Jump
              </label>
              <input
                id="page-jump-input"
                type="number"
                min={1}
                max={activeDoc.pageCount}
                value={pageJumpInput}
                onChange={(e) => setPageJumpInput(e.target.value)}
                className="min-h-[45px] w-16 border border-rules bg-paper px-2 font-mono text-xs tabular-nums text-ink md:min-h-9"
              />
              <button
                type="submit"
                className="min-h-[45px] border border-rules bg-paper px-2.5 font-mono text-xs text-ink hover:border-ink md:min-h-9"
              >
                Go
              </button>
            </form>

            {activeDoc.pageCount > 1 ? (
              <button
                type="button"
                onClick={onOpenPageRange}
                className="min-h-[45px] border border-rules bg-paper px-2.5 font-mono text-xs text-cobalt-deep hover:border-ink md:min-h-9"
              >
                Pages...
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Scrollable image + SVG overlay viewport */}
      <div
        ref={viewportRef}
        onWheel={handleWheelZoom}
        className="relative flex flex-1 items-start justify-center overflow-auto bg-paper-alt p-4"
      >
        {frameLoading ? (
          <div className="m-auto border border-rules bg-paper px-4 py-3 font-mono text-xs text-graphite">
            Decoding {unitLabel.toLowerCase()} {activePageIndex + 1}...
          </div>
        ) : frameError ? (
          <div
            role="alert"
            className="m-auto max-w-md border border-danger bg-paper p-4 text-xs text-danger"
          >
            {frameError}
          </div>
        ) : frameEntry ? (
          <div
            className="relative m-auto shrink-0 border border-rules bg-paper"
            style={{
              width: `${rotW * effectiveScale}px`,
              height: `${rotH * effectiveScale}px`,
            }}
          >
            {frameEntry.previewUrl ? (
              <img
                src={frameEntry.previewUrl}
                alt={`${activeDoc.name} ${unitLabel.toLowerCase()} ${activePageIndex + 1}`}
                width={imgW}
                height={imgH}
                draggable={false}
                style={getImageTransformStyle(
                  imgW,
                  imgH,
                  effectiveScale,
                  rotation
                )}
              />
            ) : null}

            <svg
              ref={svgRef}
              viewBox={`0 0 ${rotW} ${rotH}`}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              style={{
                width: "100%",
                height: "100%",
                touchAction: drawLineMode ? "none" : "auto",
                cursor: drawLineMode ? "crosshair" : "grab",
              }}
              className="absolute inset-0 block"
              aria-label="Text line bounding polygons"
            >
              {showOverlay
                ? activePage.lines.map((line, index) => {
                    const rotQuad = rotateQuad(
                      line.quad,
                      imgW,
                      imgH,
                      rotation
                    );
                    const pointsAttr = rotQuad
                      .map((p) => `${p.x},${p.y}`)
                      .join(" ");
                    const isSelected = line.id === selectedLineId;
                    const rect = isSelected ? getRotRect(rotQuad) : null;
                    const midX = rect ? (rect.x0 + rect.x1) / 2 : 0;
                    const midY = rect ? (rect.y0 + rect.y1) / 2 : 0;
                    const handles: Array<{
                      key: BoxHandle;
                      x: number;
                      y: number;
                      cursor: string;
                    }> = rect
                      ? [
                          { key: "nw", x: rect.x0, y: rect.y0, cursor: "nwse-resize" },
                          { key: "n", x: midX, y: rect.y0, cursor: "ns-resize" },
                          { key: "ne", x: rect.x1, y: rect.y0, cursor: "nesw-resize" },
                          { key: "e", x: rect.x1, y: midY, cursor: "ew-resize" },
                          { key: "se", x: rect.x1, y: rect.y1, cursor: "nwse-resize" },
                          { key: "s", x: midX, y: rect.y1, cursor: "ns-resize" },
                          { key: "sw", x: rect.x0, y: rect.y1, cursor: "nesw-resize" },
                          { key: "w", x: rect.x0, y: midY, cursor: "ew-resize" },
                        ]
                      : [];
                    return (
                      <g key={line.id}>
                        <polygon
                          points={pointsAttr}
                          fill={
                            isSelected
                              ? "rgba(72, 91, 255, 0.16)"
                              : "rgba(53, 72, 213, 0.06)"
                          }
                          stroke={isSelected ? "#485BFF" : "#3548D5"}
                          strokeWidth={
                            isSelected ? strokeUnit * 1.6 : strokeUnit
                          }
                          style={{
                            cursor: drawLineMode
                              ? "crosshair"
                              : isSelected
                                ? "move"
                                : "pointer",
                            touchAction:
                              isSelected && !drawLineMode ? "none" : "auto",
                          }}
                          onPointerDown={(e) => {
                            if (drawLineMode) return;
                            e.stopPropagation();
                            if (!isSelected) {
                              onSelectLine(line.id);
                              return;
                            }
                            if (!rect) return;
                            e.preventDefault();
                            dragBoxRef.current = {
                              pointerId: e.pointerId,
                              lineId: line.id,
                              mode: "move",
                              initialQuad: line.quad.map((p) => ({
                                ...p,
                              })) as Quad,
                              initialRect: rect,
                              startRotPt: clientToRotatedImagePoint(
                                e.clientX,
                                e.clientY
                              ),
                            };
                            try {
                              svgRef.current?.setPointerCapture(e.pointerId);
                            } catch {
                              // Ignore synthetic pointer events
                            }
                          }}
                        >
                          <title>{`Line ${index + 1}`}</title>
                        </polygon>
                        {isSelected
                          ? handles.map((handle) => (
                              <rect
                                key={handle.key}
                                data-handle={handle.key}
                                x={handle.x - handleRadius}
                                y={handle.y - handleRadius}
                                width={handleRadius * 2}
                                height={handleRadius * 2}
                                fill="#F7F7F2"
                                stroke="#485BFF"
                                strokeWidth={strokeUnit * 1.4}
                                style={{
                                  touchAction: "none",
                                  cursor: handle.cursor,
                                }}
                                onPointerDown={(e) => {
                                  if (!rect) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  dragBoxRef.current = {
                                    pointerId: e.pointerId,
                                    lineId: line.id,
                                    mode: handle.key,
                                    initialQuad: line.quad.map((p) => ({
                                      ...p,
                                    })) as Quad,
                                    initialRect: rect,
                                    startRotPt: clientToRotatedImagePoint(
                                      e.clientX,
                                      e.clientY
                                    ),
                                  };
                                  try {
                                    svgRef.current?.setPointerCapture(
                                      e.pointerId
                                    );
                                  } catch {
                                    // Ignore synthetic pointer events
                                  }
                                }}
                              />
                            ))
                          : null}
                      </g>
                    );
                  })
                : null}

              {drawRect ? (
                <rect
                  x={Math.min(drawRect.start.x, drawRect.current.x)}
                  y={Math.min(drawRect.start.y, drawRect.current.y)}
                  width={Math.abs(drawRect.current.x - drawRect.start.x)}
                  height={Math.abs(drawRect.current.y - drawRect.start.y)}
                  fill="rgba(72, 91, 255, 0.14)"
                  stroke="#485BFF"
                  strokeDasharray={`${4 * strokeUnit} ${3 * strokeUnit}`}
                  strokeWidth={strokeUnit * 1.4}
                />
              ) : null}
            </svg>
          </div>
        ) : null}
      </div>

      {/* Canvas footer status */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-rules bg-paper px-3 py-1.5 font-mono text-xs text-graphite">
        <span>
          {frameEntry
            ? `${frameEntry.frame.width}x${frameEntry.frame.height} px`
            : "No frame decoded"}
        </span>
        <div className="flex flex-wrap items-center gap-3 tabular-nums">
          {selectedRect ? (
            <span className="text-cobalt-deep">
              Box {Math.round(selectedRect.x1 - selectedRect.x0)}×
              {Math.round(selectedRect.y1 - selectedRect.y0)} px
            </span>
          ) : null}
          <span>
            {drawLineMode
              ? "Drag across text line to add box (Esc to cancel)"
              : `${activePage.lines.length} line box${activePage.lines.length === 1 ? "" : "es"}`}
          </span>
        </div>
      </div>
    </div>
  );
}
