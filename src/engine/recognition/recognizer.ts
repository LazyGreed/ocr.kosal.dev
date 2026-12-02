import * as ort from "onnxruntime-web";
import type { Quad } from "../types";
import {
  decodeGreedyCtc,
  mergeOverlappingTileTexts,
} from "../decoding/ctc";
import {
  prepareV6Tiles,
  V6_DEFAULT_MAX_TILE_WIDTH,
  V6_IMG_HEIGHT,
} from "../preprocessing/image";
import { extractLineCrop } from "../preprocessing/rectify";

export class OcrCancelledError extends Error {
  constructor(message = "OCR job cancelled") {
    super(message);
    this.name = "OcrCancelledError";
  }
}

export interface RecognizerRunOptions {
  inputName?: string;
  outputName?: string;
  maxTileWidth?: number;
  fixedWidth?: number;
  downsampleStride?: number;
  isCancelled?: () => boolean;
}

export interface CropRecognitionResult {
  text: string;
  confidence: number;
  tileCount: number;
  scaledWidth: number;
}

/**
 * Recognize a single horizontal line crop (`RGBA`) using `rec_v6.onnx`.
 * Handles aspect-ratio scaling to `H=64`, optional tiling for overlong lines,
 * tile seam merging, and greedy CTC + `khnormal` decoding.
 */
export async function recognizeCrop(
  session: ort.InferenceSession,
  idToToken: readonly string[],
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: RecognizerRunOptions = {}
): Promise<CropRecognitionResult> {
  if (width <= 0 || height <= 0) {
    return { text: "", confidence: 0, tileCount: 0, scaledWidth: 0 };
  }

  const maxTileWidth = options.maxTileWidth ?? V6_DEFAULT_MAX_TILE_WIDTH;
  const downsampleStride = options.downsampleStride ?? 4;
  const inputName = options.inputName ?? session.inputNames[0] ?? "images";
  const outputName = options.outputName ?? session.outputNames[0] ?? "logits";

  const { tiles, scaledWidth } = prepareV6Tiles(
    rgba,
    width,
    height,
    maxTileWidth,
    options.fixedWidth
  );
  if (tiles.length === 0) {
    return { text: "", confidence: 0, tileCount: 0, scaledWidth };
  }

  const tileTexts: string[] = [];
  const tileConfidences: number[] = [];

  for (const tile of tiles) {
    if (options.isCancelled?.()) {
      throw new OcrCancelledError();
    }

    const inputTensor = new ort.Tensor("float32", tile.data, [
      1,
      1,
      V6_IMG_HEIGHT,
      tile.width,
    ]);

    let outTensor: ort.Tensor | undefined;
    try {
      const outputs = await session.run({ [inputName]: inputTensor });
      outTensor = outputs[outputName] ?? outputs[session.outputNames[0]];
      if (!outTensor) {
        throw new Error(`Recognizer output tensor '${outputName}' missing from session run.`);
      }

      const numFrames = Number(outTensor.dims[1] ?? 0);
      const numClasses = Number(outTensor.dims[2] ?? 0);
      const validFrames = Math.min(
        numFrames,
        Math.max(1, Math.floor(tile.contentWidth / downsampleStride))
      );

      const rawData = await outTensor.getData();
      const logits =
        rawData instanceof Float32Array
          ? rawData
          : new Float32Array(rawData as ArrayLike<number>);

      const decoded = decodeGreedyCtc(
        logits,
        numFrames,
        numClasses,
        validFrames,
        idToToken
      );
      tileTexts.push(decoded.text);
      tileConfidences.push(decoded.confidence);
    } finally {
      inputTensor.dispose();
      outTensor?.dispose();
    }
  }

  const text =
    tileTexts.length === 1 ? tileTexts[0] : mergeOverlappingTileTexts(tileTexts);
  let confSum = 0;
  for (const c of tileConfidences) confSum += c;
  const confidence = tileConfidences.length > 0 ? confSum / tileConfidences.length : 0;

  return {
    text,
    confidence,
    tileCount: tiles.length,
    scaledWidth,
  };
}

/**
 * Extract (and perspective-rectify if skewed) a `Quad` from a full page image
 * and recognize it with `rec_v6.onnx`.
 */
export async function recognizeQuad(
  session: ort.InferenceSession,
  idToToken: readonly string[],
  pageRgba: Uint8ClampedArray | Uint8Array,
  pageWidth: number,
  pageHeight: number,
  quad: Quad,
  options: RecognizerRunOptions = {}
): Promise<CropRecognitionResult> {
  const crop = extractLineCrop(pageRgba, pageWidth, pageHeight, quad);
  if (crop.width <= 0 || crop.height <= 0) {
    return { text: "", confidence: 0, tileCount: 0, scaledWidth: 0 };
  }
  return recognizeCrop(
    session,
    idToToken,
    crop.data,
    crop.width,
    crop.height,
    options
  );
}
