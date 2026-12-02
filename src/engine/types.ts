/**
 * Core domain types for the browser OCR engine and Web Worker bridge.
 */

export interface Point {
  x: number;
  y: number;
}

/** Four corners in original image pixel space: [topLeft, topRight, bottomRight, bottomLeft]. */
export type Quad = [Point, Point, Point, Point];

export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type OcrMode = "document" | "line-only";

export type DetectorPresetId =
  | "ftc-standard"
  | "khmer-coeng-safe"
  | "high-res-dense"
  | "tight-split";

export interface DetectorOptions {
  maxSide?: number;
  thresh?: number;
  boxThresh?: number;
  minSize?: number;
  unclipRatio?: number;
  padXFrac?: number;
  padYFrac?: number;
  mergeOrphanMarks?: boolean;
}

export interface DetectorPreset {
  id: DetectorPresetId;
  label: string;
  description: string;
  options: Required<DetectorOptions>;
}

export const DETECTOR_PRESETS: readonly DetectorPreset[] = [
  {
    id: "ftc-standard",
    label: "FTC Standard",
    description: "Exact native parity (960px, unclip 3.0)",
    options: {
      maxSide: 960,
      thresh: 0.3,
      boxThresh: 0.5,
      minSize: 3,
      unclipRatio: 3.0,
      padXFrac: 0,
      padYFrac: 0,
      mergeOrphanMarks: false,
    },
  },
  {
    id: "khmer-coeng-safe",
    label: "Khmer Coeng Safe",
    description: "Expands boxes for stacked Khmer marks & merges fragments",
    options: {
      maxSide: 960,
      thresh: 0.28,
      boxThresh: 0.48,
      minSize: 3,
      unclipRatio: 3.4,
      padXFrac: 0.45,
      padYFrac: 0.28,
      mergeOrphanMarks: true,
    },
  },
  {
    id: "high-res-dense",
    label: "High-Res Small Print",
    description: "1600px cap, sensitive thresholds & safety margin",
    options: {
      maxSide: 1600,
      thresh: 0.24,
      boxThresh: 0.42,
      minSize: 3,
      unclipRatio: 3.0,
      padXFrac: 0.18,
      padYFrac: 0.14,
      mergeOrphanMarks: true,
    },
  },
  {
    id: "tight-split",
    label: "Tight Line Split",
    description: "Compact unclip (2.0) to separate closely stacked lines",
    options: {
      maxSide: 960,
      thresh: 0.36,
      boxThresh: 0.56,
      minSize: 3,
      unclipRatio: 2.0,
      padXFrac: 0,
      padYFrac: 0,
      mergeOrphanMarks: false,
    },
  },
] as const;

export type ExecutionProvider = "wasm" | "webgpu";

export type OcrProgressStage =
  | "initializing"
  | "detecting"
  | "recognizing"
  | "complete"
  | "cancelled";

export interface DetectedLine {
  id: string;
  quad: Quad;
  bbox: BBox;
  /** Mean detector probability inside the contour mask (uncalibrated). */
  score: number;
}

export interface RecognizedLine {
  id: string;
  text: string;
  /**
   * Uncalibrated mean max-softmax probability across output frames.
   * Useful for relative ranking/highlighting, not a calibrated probability.
   */
  confidence: number;
  quad: Quad;
  bbox: BBox;
  tileCount: number;
}

export interface OcrPageResult {
  text: string;
  /** Mean uncalibrated confidence across non-empty recognized lines. */
  confidence: number;
  lines: RecognizedLine[];
  boxes: BBox[];
  elapsedMs: number;
  provider: ExecutionProvider;
  mode: OcrMode;
  width: number;
  height: number;
}

export interface OcrProgressEvent {
  stage: OcrProgressStage;
  completedLines: number;
  totalLines: number;
  elapsedMs: number;
  provider: ExecutionProvider;
  message: string;
  partialLine?: RecognizedLine;
}

export interface ModelArtifactInfo {
  file: string;
  url: string;
  bytes: number;
  sha256: string;
  redistributable: boolean;
  license: string;
}

export interface ModelManifest {
  schema_version: number;
  bundle_version: string;
  generated_at: string;
  contracts: {
    detector: {
      inputs: Array<{ name: string; shape: string[]; type: string }>;
      outputs: Array<{ name: string; shape: string[]; type: string }>;
      max_side_len: number;
      min_size: number;
      det_db_thresh: number;
      det_db_box_thresh: number;
      det_db_unclip_ratio: number;
      mean: [number, number, number];
      std: [number, number, number];
      channel_order: string;
    };
    recognizer: {
      inputs: Array<{ name: string; shape: string[]; type: string }>;
      outputs: Array<{ name: string; shape: string[]; type: string }>;
      model_version: number;
      in_channels: number;
      img_h: number;
      img_w: number;
      downsample_stride: number;
      norm_mean: number[];
      norm_std: number[];
      vocab_size: number;
      ctc_classes: number;
      ctc_offset: number;
      blank_id: number;
      pad_id: number;
    };
  };
  artifacts: {
    detector: ModelArtifactInfo;
    rec_v6: ModelArtifactInfo;
    vocab_v3: ModelArtifactInfo;
    rec_v6_meta?: ModelArtifactInfo;
  };
}

export type EngineLifecycleState =
  | "uninitialized"
  | "loading"
  | "ready"
  | "running"
  | "error"
  | "disposed";

export interface EngineStatus {
  state: EngineLifecycleState;
  provider: ExecutionProvider;
  webgpuSupported: boolean;
  manifestLoaded: boolean;
  detectorLoaded: boolean;
  recognizerLoaded: boolean;
  usingCustomRecognizer: boolean;
  customRecognizerWarning?: string;
  bundleVersion?: string;
  error?: string;
}

export interface RgbaImage {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}
