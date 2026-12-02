import type {
  DetectorPresetId,
  EngineStatus,
  ExecutionProvider,
  OcrMode,
  OcrPageResult,
  OcrProgressEvent,
  Quad,
  RecognizedLine,
} from "../engine/types";
import { quadToBBox, type RotationDegrees } from "../engine/preprocessing/rectify";
import type { DecodedFrame, LoadedDocument } from "../formats/types";
import type {
  EditHistoryCommand,
  EditableLine,
  FrameCacheEntry,
  PageState,
  WorkspaceDocument,
  WorkspaceState,
} from "./types";
import { recognizedLineToEditable } from "./types";

const MAX_HISTORY_ENTRIES = 100;

export const INITIAL_ENGINE_STATUS: EngineStatus = {
  state: "uninitialized",
  provider: "wasm",
  webgpuSupported: false,
  manifestLoaded: false,
  detectorLoaded: false,
  recognizerLoaded: false,
  usingCustomRecognizer: false,
};

export function createInitialWorkspaceState(): WorkspaceState {
  return {
    documents: [],
    activeDocId: null,
    activePageIndex: 0,
    selectedLineId: null,
    mode: "document",
    detectorPreset: "ftc-standard",
    executionProvider: "wasm",
    engineStatus: { ...INITIAL_ENGINE_STATUS },
    customRecMissing: false,
    showOverlay: true,
    drawLineMode: false,
    past: [],
    future: [],
    batchProgress: null,
    announcement: "",
  };
}

export function createDefaultPageState(
  pageIndex: number,
  executionProvider: ExecutionProvider,
  label = `Page ${pageIndex + 1}`
): PageState {
  return {
    pageIndex,
    label,
    width: 0,
    height: 0,
    rotation: 0,
    status: "idle",
    lines: [],
    progress: null,
    executionProvider,
    durationMs: 0,
  };
}

function cloneLines(lines: readonly EditableLine[]): EditableLine[] {
  return lines.map((line, index) => ({
    ...line,
    order: index,
    quad: line.quad.map((p) => ({ x: p.x, y: p.y })) as Quad,
    bbox: { ...line.bbox },
  }));
}

function normalizeLineOrder(lines: readonly EditableLine[]): EditableLine[] {
  return lines.map((line, idx) => ({
    ...line,
    order: idx,
  }));
}

function updateDocumentPage(
  state: WorkspaceState,
  docId: string,
  pageIndex: number,
  updater: (page: PageState, doc: WorkspaceDocument) => PageState
): WorkspaceState {
  let changed = false;
  const documents = state.documents.map((doc) => {
    if (doc.id !== docId) return doc;
    const hadPage = Boolean(doc.pages[pageIndex]);
    const existing =
      doc.pages[pageIndex] ??
      createDefaultPageState(
        pageIndex,
        state.executionProvider,
        doc.format === "gif" && doc.isAnimatedOrMultiPage
          ? `Frame ${pageIndex + 1} / ${doc.pageCount}`
          : `Page ${pageIndex + 1}`
      );
    const nextPage = updater(existing, doc);
    if (hadPage && nextPage === existing) return doc;
    changed = true;
    return {
      ...doc,
      pages: {
        ...doc.pages,
        [pageIndex]: nextPage,
      },
    };
  });
  return changed ? { ...state, documents } : state;
}

function pushEditHistory(
  state: WorkspaceState,
  command: EditHistoryCommand
): WorkspaceState {
  const nextPast = [...state.past, command];
  if (nextPast.length > MAX_HISTORY_ENTRIES) {
    nextPast.shift();
  }
  return {
    ...state,
    past: nextPast,
    future: [],
  };
}

export type WorkspaceAction =
  | { type: "ADD_DOCUMENTS"; docs: LoadedDocument[] }
  | { type: "REMOVE_DOCUMENT"; docId: string }
  | { type: "SET_ACTIVE_DOCUMENT"; docId: string }
  | { type: "SET_ACTIVE_PAGE"; pageIndex: number }
  | { type: "SELECT_LINE"; lineId: string | null }
  | { type: "SET_MODE"; mode: OcrMode }
  | { type: "SET_DETECTOR_PRESET"; preset: DetectorPresetId }
  | { type: "SET_EXECUTION_PROVIDER"; provider: ExecutionProvider }
  | { type: "SET_ENGINE_STATUS"; status: EngineStatus }
  | { type: "SET_CUSTOM_REC_MISSING"; missing: boolean }
  | { type: "SET_SHOW_OVERLAY"; show: boolean }
  | { type: "SET_DRAW_LINE_MODE"; enabled: boolean }
  | { type: "SET_ANNOUNCEMENT"; message: string }
  | {
      type: "SET_FRAME_METADATA";
      docId: string;
      pageIndex: number;
      width: number;
      height: number;
      label: string;
    }
  | {
      type: "ROTATE_PAGE";
      docId: string;
      pageIndex: number;
      rotation?: RotationDegrees;
    }
  | { type: "START_PAGE_OCR"; docId: string; pageIndex: number }
  | {
      type: "PAGE_OCR_PROGRESS";
      docId: string;
      pageIndex: number;
      event: OcrProgressEvent;
      completedPages?: number;
      totalPages?: number;
    }
  | {
      type: "COMPLETE_PAGE_OCR";
      docId: string;
      pageIndex: number;
      result: OcrPageResult;
    }
  | { type: "CANCEL_PAGE_OCR"; docId: string; pageIndex: number }
  | { type: "ERROR_PAGE_OCR"; docId: string; pageIndex: number; error: string }
  | {
      type: "SET_BATCH_PROGRESS";
      batch: { active: boolean; completedPages: number; totalPages: number } | null;
    }
  | {
      type: "UPDATE_LINE_TEXT";
      docId: string;
      pageIndex: number;
      lineId: string;
      text: string;
    }
  | {
      type: "PREVIEW_LINE_QUAD";
      docId: string;
      pageIndex: number;
      lineId: string;
      quad: Quad;
    }
  | {
      type: "COMMIT_LINE_QUAD";
      docId: string;
      pageIndex: number;
      lineId: string;
      quad: Quad;
      previousQuad?: Quad;
    }
  | {
      type: "ADD_LINE";
      docId: string;
      pageIndex: number;
      quad: Quad;
      lineId?: string;
      text?: string;
      confidence?: number;
    }
  | {
      type: "DELETE_LINE";
      docId: string;
      pageIndex: number;
      lineId: string;
    }
  | {
      type: "MOVE_LINE";
      docId: string;
      pageIndex: number;
      fromIndex: number;
      toIndex: number;
    }
  | {
      type: "REPLACE_RECOGNIZED_LINE";
      docId: string;
      pageIndex: number;
      lineId: string;
      recognized: RecognizedLine;
    }
  | { type: "UNDO" }
  | { type: "REDO" }
  | { type: "CLEAR_ALL" };

let lineIdCounter = 0;
function nextCustomLineId(): string {
  lineIdCounter += 1;
  return `custom-line-${Date.now()}-${lineIdCounter}`;
}

export function workspaceReducer(
  state: WorkspaceState,
  action: WorkspaceAction
): WorkspaceState {
  switch (action.type) {
    case "ADD_DOCUMENTS": {
      if (action.docs.length === 0) return state;
      const newDocs: WorkspaceDocument[] = action.docs.map((loaded) => ({
        id: loaded.id,
        name: loaded.name,
        mimeType: loaded.mimeType,
        format: loaded.format,
        pageCount: loaded.pageCount,
        isAnimatedOrMultiPage: loaded.isAnimatedOrMultiPage,
        defaultMode: loaded.defaultMode,
        loadedDoc: loaded,
        pages: {},
      }));
      const hadNoDocs = state.documents.length === 0;
      const nextDocuments = [...state.documents, ...newDocs];
      const nextActiveDocId = hadNoDocs ? newDocs[0].id : state.activeDocId;
      const nextActivePageIndex = hadNoDocs ? 0 : state.activePageIndex;
      return {
        ...state,
        documents: nextDocuments,
        activeDocId: nextActiveDocId,
        activePageIndex: nextActivePageIndex,
        selectedLineId: hadNoDocs ? null : state.selectedLineId,
        announcement:
          action.docs.length === 1
            ? `Loaded ${action.docs[0].name}.`
            : `Loaded ${action.docs.length} documents.`,
      };
    }

    case "REMOVE_DOCUMENT": {
      const remaining = state.documents.filter((d) => d.id !== action.docId);
      const removedActive = state.activeDocId === action.docId;
      const nextActiveDocId = removedActive
        ? (remaining[0]?.id ?? null)
        : state.activeDocId;
      const nextPageIndex = removedActive ? 0 : state.activePageIndex;
      return {
        ...state,
        documents: remaining,
        activeDocId: nextActiveDocId,
        activePageIndex: nextPageIndex,
        selectedLineId: removedActive ? null : state.selectedLineId,
        past: state.past.filter((cmd) => cmd.docId !== action.docId),
        future: state.future.filter((cmd) => cmd.docId !== action.docId),
      };
    }

    case "SET_ACTIVE_DOCUMENT": {
      if (state.activeDocId === action.docId) return state;
      const exists = state.documents.some((d) => d.id === action.docId);
      if (!exists) return state;
      return {
        ...state,
        activeDocId: action.docId,
        activePageIndex: 0,
        selectedLineId: null,
        drawLineMode: false,
      };
    }

    case "SET_ACTIVE_PAGE": {
      const doc = state.documents.find((d) => d.id === state.activeDocId);
      if (!doc) return state;
      const clamped = Math.max(0, Math.min(doc.pageCount - 1, action.pageIndex));
      if (clamped === state.activePageIndex) return state;
      return {
        ...state,
        activePageIndex: clamped,
        selectedLineId: null,
        drawLineMode: false,
      };
    }

    case "SELECT_LINE":
      if (state.selectedLineId === action.lineId) return state;
      return {
        ...state,
        selectedLineId: action.lineId,
      };

    case "SET_MODE":
      return {
        ...state,
        mode: action.mode,
      };

    case "SET_DETECTOR_PRESET":
      return {
        ...state,
        detectorPreset: action.preset,
      };

    case "SET_EXECUTION_PROVIDER":
      return {
        ...state,
        executionProvider: action.provider,
      };

    case "SET_ENGINE_STATUS":
      return {
        ...state,
        engineStatus: action.status,
        executionProvider: action.status.provider,
        customRecMissing:
          action.status.recognizerLoaded ? false : state.customRecMissing,
      };

    case "SET_CUSTOM_REC_MISSING":
      return {
        ...state,
        customRecMissing: action.missing,
      };

    case "SET_SHOW_OVERLAY":
      return {
        ...state,
        showOverlay: action.show,
      };

    case "SET_DRAW_LINE_MODE":
      return {
        ...state,
        drawLineMode: action.enabled,
      };

    case "SET_ANNOUNCEMENT":
      return {
        ...state,
        announcement: action.message,
      };

    case "SET_FRAME_METADATA":
      return updateDocumentPage(state, action.docId, action.pageIndex, (page) => {
        if (
          page.width === action.width &&
          page.height === action.height &&
          page.label === action.label
        ) {
          return page;
        }
        return {
          ...page,
          width: action.width,
          height: action.height,
          label: action.label,
        };
      });

    case "ROTATE_PAGE":
      return updateDocumentPage(state, action.docId, action.pageIndex, (page) => ({
        ...page,
        rotation:
          action.rotation ?? (((page.rotation + 90) % 360) as RotationDegrees),
      }));

    case "START_PAGE_OCR":
      return updateDocumentPage(state, action.docId, action.pageIndex, (page) => ({
        ...page,
        status: "loading",
        lines: [],
        error: undefined,
        durationMs: 0,
        executionProvider: state.executionProvider,
        progress: {
          stage: "initializing",
          completedLines: 0,
          totalLines: 0,
          completedPages: state.batchProgress?.completedPages ?? 0,
          totalPages: state.batchProgress?.totalPages ?? 1,
          elapsedMs: 0,
          message: "Preparing page for recognition...",
        },
      }));

    case "PAGE_OCR_PROGRESS": {
      const { docId, pageIndex, event } = action;
      return updateDocumentPage(state, docId, pageIndex, (page) => {
        let nextLines = page.lines;
        let nextStatus = page.status;

        if (event.partialLine) {
          const exists = page.lines.some((l) => l.id === event.partialLine!.id);
          if (!exists) {
            nextLines = [
              ...page.lines,
              recognizedLineToEditable(event.partialLine, page.lines.length),
            ];
          }
          nextStatus = "partial";
        } else if (
          event.stage === "detecting" ||
          event.stage === "recognizing" ||
          event.stage === "initializing"
        ) {
          nextStatus = page.lines.length > 0 ? "partial" : "processing";
        }

        return {
          ...page,
          status: nextStatus,
          lines: nextLines,
          executionProvider: event.provider,
          durationMs: event.elapsedMs,
          progress: {
            stage: event.stage,
            completedLines: event.completedLines,
            totalLines: event.totalLines,
            completedPages:
              action.completedPages ?? state.batchProgress?.completedPages ?? 0,
            totalPages:
              action.totalPages ?? state.batchProgress?.totalPages ?? 1,
            elapsedMs: event.elapsedMs,
            message: event.message,
          },
        };
      });
    }

    case "COMPLETE_PAGE_OCR": {
      const { docId, pageIndex, result } = action;
      const lines = result.lines.map((line, index) =>
        recognizedLineToEditable(line, index)
      );
      const next = updateDocumentPage(state, docId, pageIndex, (page) => ({
        ...page,
        status: "completed",
        lines,
        width: result.width || page.width,
        height: result.height || page.height,
        executionProvider: result.provider,
        durationMs: result.elapsedMs,
        error: undefined,
        progress: {
          stage: "complete",
          completedLines: lines.length,
          totalLines: lines.length,
          completedPages: state.batchProgress?.completedPages ?? 1,
          totalPages: state.batchProgress?.totalPages ?? 1,
          elapsedMs: result.elapsedMs,
          message: `Completed ${lines.length} line${lines.length === 1 ? "" : "s"}.`,
        },
      }));
      return {
        ...next,
        selectedLineId: lines[0]?.id ?? null,
        announcement: `Recognition complete: ${lines.length} line${lines.length === 1 ? "" : "s"}.`,
      };
    }

    case "CANCEL_PAGE_OCR": {
      const next = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (page) => ({
          ...page,
          status: "cancelled",
          error: undefined,
          progress: page.progress
            ? {
                ...page.progress,
                stage: "cancelled",
                message:
                  page.lines.length > 0
                    ? `Cancelled. Kept ${page.lines.length} partial line${page.lines.length === 1 ? "" : "s"}.`
                    : "OCR cancelled.",
              }
            : null,
        })
      );
      return {
        ...next,
        announcement: "OCR recognition cancelled.",
      };
    }

    case "ERROR_PAGE_OCR": {
      const next = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (page) => ({
          ...page,
          status: "error",
          error: action.error,
        })
      );
      return {
        ...next,
        announcement: `OCR error: ${action.error}`,
      };
    }

    case "SET_BATCH_PROGRESS":
      return {
        ...state,
        batchProgress: action.batch,
      };

    case "UPDATE_LINE_TEXT": {
      const doc = state.documents.find((d) => d.id === action.docId);
      const page = doc?.pages[action.pageIndex];
      if (!page) return state;
      const target = page.lines.find((l) => l.id === action.lineId);
      if (!target || target.text === action.text) return state;

      const beforeLines = cloneLines(page.lines);
      const afterLines = normalizeLineOrder(
        beforeLines.map((l) =>
          l.id === action.lineId ? { ...l, text: action.text } : l
        )
      );

      const nextState = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (p) => ({
          ...p,
          lines: afterLines,
        })
      );
      return pushEditHistory(nextState, {
        docId: action.docId,
        pageIndex: action.pageIndex,
        beforeLines,
        afterLines,
        beforeSelectedLineId: state.selectedLineId,
        afterSelectedLineId: action.lineId,
        label: "Edit line text",
      });
    }

    case "PREVIEW_LINE_QUAD": {
      return updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (page) => ({
          ...page,
          lines: page.lines.map((l) =>
            l.id === action.lineId
              ? {
                  ...l,
                  quad: action.quad.map((p) => ({ x: p.x, y: p.y })) as Quad,
                  bbox: quadToBBox(action.quad),
                }
              : l
          ),
        })
      );
    }

    case "COMMIT_LINE_QUAD": {
      const doc = state.documents.find((d) => d.id === action.docId);
      const page = doc?.pages[action.pageIndex];
      if (!page) return state;
      const target = page.lines.find((l) => l.id === action.lineId);
      if (!target) return state;

      const startQuad = action.previousQuad ?? target.quad;
      const sameQuad = startQuad.every(
        (pt, i) =>
          Math.abs(pt.x - action.quad[i].x) < 0.01 &&
          Math.abs(pt.y - action.quad[i].y) < 0.01
      );
      if (sameQuad) return state;

      const beforeLines = cloneLines(
        page.lines.map((l) =>
          l.id === action.lineId
            ? {
                ...l,
                quad: startQuad.map((p) => ({ x: p.x, y: p.y })) as Quad,
                bbox: quadToBBox(startQuad),
              }
            : l
        )
      );
      const afterLines = cloneLines(
        page.lines.map((l) =>
          l.id === action.lineId
            ? {
                ...l,
                quad: action.quad.map((p) => ({ x: p.x, y: p.y })) as Quad,
                bbox: quadToBBox(action.quad),
              }
            : l
        )
      );

      const nextState = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (p) => ({
          ...p,
          lines: afterLines,
        })
      );
      return pushEditHistory(nextState, {
        docId: action.docId,
        pageIndex: action.pageIndex,
        beforeLines,
        afterLines,
        beforeSelectedLineId: state.selectedLineId,
        afterSelectedLineId: action.lineId,
        label: "Adjust line box",
      });
    }

    case "ADD_LINE": {
      const doc = state.documents.find((d) => d.id === action.docId);
      if (!doc) return state;
      const page =
        doc.pages[action.pageIndex] ??
        createDefaultPageState(action.pageIndex, state.executionProvider);
      const beforeLines = cloneLines(page.lines);
      const newLineId = action.lineId ?? nextCustomLineId();
      const initialText = action.text ?? "";
      const newLine: EditableLine = {
        id: newLineId,
        order: beforeLines.length,
        quad: action.quad.map((p) => ({ x: p.x, y: p.y })) as Quad,
        bbox: quadToBBox(action.quad),
        originalText: initialText,
        text: initialText,
        confidence: action.confidence ?? 0,
        tileCount: 0,
      };
      const afterLines = normalizeLineOrder([...beforeLines, newLine]);

      const nextState = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (p) => ({
          ...p,
          status: p.status === "idle" ? "completed" : p.status,
          lines: afterLines,
        })
      );
      return pushEditHistory(
        {
          ...nextState,
          selectedLineId: newLineId,
          drawLineMode: false,
        },
        {
          docId: action.docId,
          pageIndex: action.pageIndex,
          beforeLines,
          afterLines,
          beforeSelectedLineId: state.selectedLineId,
          afterSelectedLineId: newLineId,
          label: "Add line box",
        }
      );
    }

    case "DELETE_LINE": {
      const doc = state.documents.find((d) => d.id === action.docId);
      const page = doc?.pages[action.pageIndex];
      if (!page) return state;
      const idx = page.lines.findIndex((l) => l.id === action.lineId);
      if (idx === -1) return state;

      const beforeLines = cloneLines(page.lines);
      const afterLines = normalizeLineOrder(
        beforeLines.filter((l) => l.id !== action.lineId)
      );
      const nextSelected =
        state.selectedLineId === action.lineId
          ? (afterLines[Math.min(idx, afterLines.length - 1)]?.id ?? null)
          : state.selectedLineId;

      const nextState = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (p) => ({
          ...p,
          lines: afterLines,
        })
      );
      return pushEditHistory(
        {
          ...nextState,
          selectedLineId: nextSelected,
        },
        {
          docId: action.docId,
          pageIndex: action.pageIndex,
          beforeLines,
          afterLines,
          beforeSelectedLineId: state.selectedLineId,
          afterSelectedLineId: nextSelected,
          label: "Delete line",
        }
      );
    }

    case "MOVE_LINE": {
      const doc = state.documents.find((d) => d.id === action.docId);
      const page = doc?.pages[action.pageIndex];
      if (!page) return state;
      const { fromIndex, toIndex } = action;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= page.lines.length ||
        toIndex >= page.lines.length
      ) {
        return state;
      }

      const beforeLines = cloneLines(page.lines);
      const reordered = cloneLines(page.lines);
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);
      const afterLines = normalizeLineOrder(reordered);

      const nextState = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (p) => ({
          ...p,
          lines: afterLines,
        })
      );
      return pushEditHistory(
        {
          ...nextState,
          selectedLineId: moved.id,
        },
        {
          docId: action.docId,
          pageIndex: action.pageIndex,
          beforeLines,
          afterLines,
          beforeSelectedLineId: state.selectedLineId,
          afterSelectedLineId: moved.id,
          label: "Reorder line",
        }
      );
    }

    case "REPLACE_RECOGNIZED_LINE": {
      const doc = state.documents.find((d) => d.id === action.docId);
      const page = doc?.pages[action.pageIndex];
      if (!page) return state;
      const beforeLines = cloneLines(page.lines);
      const afterLines = normalizeLineOrder(
        beforeLines.map((l) =>
          l.id === action.lineId
            ? {
                ...l,
                text: action.recognized.text,
                originalText: action.recognized.text,
                confidence: action.recognized.confidence,
                tileCount: action.recognized.tileCount,
                quad: action.recognized.quad.map((p) => ({
                  x: p.x,
                  y: p.y,
                })) as Quad,
                bbox: { ...action.recognized.bbox },
              }
            : l
        )
      );

      const nextState = updateDocumentPage(
        state,
        action.docId,
        action.pageIndex,
        (p) => ({
          ...p,
          lines: afterLines,
        })
      );
      return pushEditHistory(nextState, {
        docId: action.docId,
        pageIndex: action.pageIndex,
        beforeLines,
        afterLines,
        beforeSelectedLineId: state.selectedLineId,
        afterSelectedLineId: action.lineId,
        label: "Re-recognize line",
      });
    }

    case "UNDO": {
      if (state.past.length === 0) return state;
      const cmd = state.past[state.past.length - 1];
      const remainingPast = state.past.slice(0, -1);
      const nextState = updateDocumentPage(
        state,
        cmd.docId,
        cmd.pageIndex,
        (page) => ({
          ...page,
          lines: cloneLines(cmd.beforeLines),
        })
      );
      return {
        ...nextState,
        activeDocId: cmd.docId,
        activePageIndex: cmd.pageIndex,
        selectedLineId: cmd.beforeSelectedLineId,
        past: remainingPast,
        future: [cmd, ...state.future],
        announcement: `Undid ${cmd.label}.`,
      };
    }

    case "REDO": {
      if (state.future.length === 0) return state;
      const cmd = state.future[0];
      const remainingFuture = state.future.slice(1);
      const nextState = updateDocumentPage(
        state,
        cmd.docId,
        cmd.pageIndex,
        (page) => ({
          ...page,
          lines: cloneLines(cmd.afterLines),
        })
      );
      return {
        ...nextState,
        activeDocId: cmd.docId,
        activePageIndex: cmd.pageIndex,
        selectedLineId: cmd.afterSelectedLineId,
        past: [...state.past, cmd],
        future: remainingFuture,
        announcement: `Redid ${cmd.label}.`,
      };
    }

    case "CLEAR_ALL":
      return {
        ...createInitialWorkspaceState(),
        mode: state.mode,
        detectorPreset: state.detectorPreset,
        executionProvider: state.executionProvider,
        engineStatus: state.engineStatus,
        customRecMissing: state.customRecMissing,
        announcement: "Workspace cleared.",
      };
  }
}

export function frameCacheKey(docId: string, pageIndex: number): string {
  return `${docId}::${pageIndex}`;
}

export async function renderFramePreviewUrl(
  frame: DecodedFrame
): Promise<{ previewUrl: string; isObjectUrl: boolean }> {
  if (typeof document === "undefined") {
    return { previewUrl: "", isObjectUrl: false };
  }

  const canvas = document.createElement("canvas");
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { previewUrl: "", isObjectUrl: false };
  }

  if (typeof ImageData !== "undefined") {
    const clamped = new Uint8ClampedArray(frame.rgba.length);
    clamped.set(frame.rgba);
    const imgData = new ImageData(clamped, frame.width, frame.height);
    ctx.putImageData(imgData, 0, 0);
  }

  try {
    if (
      typeof canvas.toBlob === "function" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function"
    ) {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), "image/png");
      });
      if (blob) {
        const objectUrl = URL.createObjectURL(blob);
        canvas.width = 0;
        canvas.height = 0;
        return { previewUrl: objectUrl, isObjectUrl: true };
      }
    }
    const dataUrl = canvas.toDataURL("image/png");
    canvas.width = 0;
    canvas.height = 0;
    return { previewUrl: dataUrl, isObjectUrl: false };
  } catch {
    canvas.width = 0;
    canvas.height = 0;
    return { previewUrl: "", isObjectUrl: false };
  }
}

export class FramePreviewCache {
  private readonly entries = new Map<string, FrameCacheEntry>();
  private readonly inflight = new Map<string, Promise<FrameCacheEntry>>();

  get(docId: string, pageIndex: number): FrameCacheEntry | undefined {
    return this.entries.get(frameCacheKey(docId, pageIndex));
  }

  async getOrLoad(
    doc: WorkspaceDocument,
    pageIndex: number
  ): Promise<FrameCacheEntry> {
    const key = frameCacheKey(doc.id, pageIndex);
    const existing = this.entries.get(key);
    if (existing) return existing;

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const task = (async () => {
      const frame = await doc.loadedDoc.getFrame(pageIndex);
      const { previewUrl, isObjectUrl } = await renderFramePreviewUrl(frame);
      const entry: FrameCacheEntry = {
        key,
        frame,
        previewUrl,
        isObjectUrl,
      };
      this.entries.set(key, entry);
      return entry;
    })().finally(() => {
      this.inflight.delete(key);
    });

    this.inflight.set(key, task);
    return task;
  }

  revokeForDocument(docId: string): void {
    const prefix = `${docId}::`;
    for (const [key, entry] of this.entries.entries()) {
      if (key.startsWith(prefix)) {
        if (
          entry.isObjectUrl &&
          entry.previewUrl &&
          typeof URL !== "undefined" &&
          typeof URL.revokeObjectURL === "function"
        ) {
          URL.revokeObjectURL(entry.previewUrl);
        }
        this.entries.delete(key);
      }
    }
  }

  revokeAll(): void {
    for (const entry of this.entries.values()) {
      if (
        entry.isObjectUrl &&
        entry.previewUrl &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(entry.previewUrl);
      }
    }
    this.entries.clear();
  }
}
