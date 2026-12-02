import type {
  BBox,
  DetectorPresetId,
  EngineStatus,
  ExecutionProvider,
  OcrMode,
  OcrProgressStage,
  Quad,
  RecognizedLine,
} from "../engine/types";
import type { RotationDegrees } from "../engine/preprocessing/rectify";
import type { DecodedFrame, LoadedDocument, SupportedFormat } from "../formats/types";

export type PageOcrStatus =
  | "idle"
  | "loading"
  | "processing"
  | "partial"
  | "completed"
  | "cancelled"
  | "error";

export interface EditableLine {
  id: string;
  order: number;
  quad: Quad;
  bbox: BBox;
  originalText: string;
  text: string;
  confidence: number;
  tileCount: number;
}

export interface PageProgress {
  stage: OcrProgressStage;
  completedLines: number;
  totalLines: number;
  completedPages: number;
  totalPages: number;
  elapsedMs: number;
  message: string;
}

export interface PageState {
  pageIndex: number;
  label: string;
  width: number;
  height: number;
  rotation: RotationDegrees;
  status: PageOcrStatus;
  lines: EditableLine[];
  progress: PageProgress | null;
  executionProvider: ExecutionProvider;
  durationMs: number;
  error?: string;
}

export interface WorkspaceDocument {
  id: string;
  name: string;
  mimeType: string;
  format: SupportedFormat;
  pageCount: number;
  isAnimatedOrMultiPage: boolean;
  defaultMode: OcrMode;
  loadedDoc: LoadedDocument;
  pages: Record<number, PageState>;
}

export interface EditHistoryCommand {
  docId: string;
  pageIndex: number;
  beforeLines: EditableLine[];
  afterLines: EditableLine[];
  beforeSelectedLineId: string | null;
  afterSelectedLineId: string | null;
  label: string;
}

export interface BatchProgressState {
  active: boolean;
  completedPages: number;
  totalPages: number;
}

export interface FrameCacheEntry {
  key: string;
  frame: DecodedFrame;
  previewUrl: string;
  isObjectUrl: boolean;
}

export interface WorkspaceState {
  documents: WorkspaceDocument[];
  activeDocId: string | null;
  activePageIndex: number;
  selectedLineId: string | null;
  mode: OcrMode;
  detectorPreset: DetectorPresetId;
  executionProvider: ExecutionProvider;
  engineStatus: EngineStatus;
  customRecMissing: boolean;
  showOverlay: boolean;
  drawLineMode: boolean;
  past: EditHistoryCommand[];
  future: EditHistoryCommand[];
  batchProgress: BatchProgressState | null;
  announcement: string;
}

export function recognizedLineToEditable(
  line: RecognizedLine,
  order: number
): EditableLine {
  return {
    id: line.id,
    order,
    quad: line.quad.map((p) => ({ x: p.x, y: p.y })) as Quad,
    bbox: { ...line.bbox },
    originalText: line.text,
    text: line.text,
    confidence: line.confidence,
    tileCount: line.tileCount,
  };
}
