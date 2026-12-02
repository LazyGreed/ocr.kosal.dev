import * as ort from "onnxruntime-web";
import type { DetectedLine } from "../types";
import { buildDetectorTensor } from "../preprocessing/image";
import {
  applyProportionalPadding,
  postprocessDbNetProbMap,
  type ContourExtractionOptions,
} from "./contours";
import { mergeOrphanMarkLines, sortLinesReadingOrder } from "./order";

export interface DetectorRunOptions extends ContourExtractionOptions {
  maxSide?: number;
  mergeOrphanMarks?: boolean;
  inputName?: string;
  outputName?: string;
}

/**
 * Run DBNet ONNX line detection on an RGBA image and return reading-order-sorted
 * `DetectedLine` items in original image pixel coordinates.
 */
export async function detectLines(
  session: ort.InferenceSession,
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: DetectorRunOptions = {}
): Promise<DetectedLine[]> {
  if (width <= 0 || height <= 0) return [];

  const tensorSpec = buildDetectorTensor(rgba, width, height, options.maxSide);
  const inputName = options.inputName ?? session.inputNames[0] ?? "x";
  const outputName = options.outputName ?? session.outputNames[0] ?? "sigmoid_0.tmp_0";

  const inputTensor = new ort.Tensor("float32", tensorSpec.data, [
    1,
    3,
    tensorSpec.height,
    tensorSpec.width,
  ]);

  let outTensor: ort.Tensor | undefined;
  try {
    const outputs = await session.run({ [inputName]: inputTensor });
    outTensor = outputs[outputName] ?? outputs[session.outputNames[0]];
    if (!outTensor) {
      throw new Error(`Detector output tensor '${outputName}' missing from session run.`);
    }

    const rawData = await outTensor.getData();
    const probMap =
      rawData instanceof Float32Array
        ? rawData
        : new Float32Array(rawData as ArrayLike<number>);

    const detected = postprocessDbNetProbMap(
      probMap,
      tensorSpec.width,
      tensorSpec.height,
      width,
      height,
      {
        thresh: options.thresh ?? 0.3,
        boxThresh: options.boxThresh ?? 0.5,
        minSize: options.minSize ?? 3,
        unclipRatio: options.unclipRatio ?? 3.0,
        padXFrac: 0,
        padYFrac: 0,
      }
    );

    const ordered = options.mergeOrphanMarks
      ? mergeOrphanMarkLines(detected)
      : sortLinesReadingOrder(detected);

    const padXFrac = options.padXFrac ?? 0;
    const padYFrac = options.padYFrac ?? 0;
    const padded =
      padXFrac > 0 || padYFrac > 0
        ? applyProportionalPadding(ordered, width, height, padXFrac, padYFrac)
        : ordered;

    return padded.map((line, index) => ({
      ...line,
      id: `line-${index}`,
    }));
  } finally {
    inputTensor.dispose();
    outTensor?.dispose();
  }
}
