// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import * as ort from "onnxruntime-web";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeCer, computeGraphemeCer } from "../../../src/engine/decoding/ctc";
import { detectLines } from "../../../src/engine/detection/detector";
import { recognizeCrop, recognizeQuad } from "../../../src/engine/recognition/recognizer";
import { buildIdToToken, verifySha256 } from "../../../src/engine/runtime/manifest";
import type { ModelManifest } from "../../../src/engine/types";
import { decodePngFile } from "./pngHelper";

interface GoldenSingleLine {
  size: [number, number];
  scaled_width_at_h64: number;
  tile_count: number;
  onnx: {
    text: string;
    confidence: number;
  };
}

interface GoldenDoc {
  detector_intermediate: {
    original_size: [number, number];
    resized_dims: [number, number];
    sorted_boxes: Array<[number, number, number, number]>;
  };
  onnx: {
    text: string;
    confidence: number;
    boxes: Array<[number, number, number, number]>;
    lines: Array<{
      box: [number, number, number, number];
      text: string;
      confidence: number;
    }>;
  };
}

interface ParityGolden {
  single_line_ocr: Record<string, GoldenSingleLine>;
  document_ocr: Record<string, GoldenDoc>;
}

const ROOT = process.cwd();
const MANIFEST_PATH = path.join(ROOT, "public/models/manifest.json");
const VOCAB_PATH = path.join(ROOT, "public/models/vocab_v3.json");
const DET_PATH = path.join(ROOT, "public/models/detector.onnx");
const REC_PATH = path.join(ROOT, "public/models/rec_v6.onnx");
const GOLDEN_PATH = path.join(ROOT, "tests/fixtures/parity-golden.json");

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) as ModelManifest;
const golden = JSON.parse(fs.readFileSync(GOLDEN_PATH, "utf8")) as ParityGolden;

let detSession: ort.InferenceSession;
let recSession: ort.InferenceSession;
let idToToken: string[];

describe("JS OCR engine parity against parity-golden.json (Node ONNX)", () => {
  beforeAll(async () => {
    const detBytes = fs.readFileSync(DET_PATH);
    const recBytes = fs.readFileSync(REC_PATH);
    const vocabBytes = fs.readFileSync(VOCAB_PATH);

    await verifySha256(detBytes, manifest.artifacts.detector.sha256, "detector.onnx");
    await verifySha256(recBytes, manifest.artifacts.rec_v6.sha256, "rec_v6.onnx");
    await verifySha256(vocabBytes, manifest.artifacts.vocab_v3.sha256, "vocab_v3.json");

    idToToken = buildIdToToken(
      JSON.parse(vocabBytes.toString("utf8")) as Record<string, number>
    );

    detSession = await ort.InferenceSession.create(detBytes);
    recSession = await ort.InferenceSession.create(recBytes);
  }, 60_000);

  afterAll(async () => {
    await detSession?.release().catch(() => undefined);
    await recSession?.release().catch(() => undefined);
  });

  it("matches single-line OCR fixtures (line-khmer, line-english, line-mixed, stacked, overlong, dark-bg, lowres, rotated)", async () => {
    const stride = manifest.contracts.recognizer.downsample_stride;

    for (const [relPath, expected] of Object.entries(golden.single_line_ocr)) {
      const fullPath = path.join(ROOT, relPath);
      const { width, height, rgba } = decodePngFile(fullPath);
      expect([width, height]).toEqual(expected.size);

      const result = await recognizeCrop(recSession, idToToken, rgba, width, height, {
        downsampleStride: stride,
      });

      const cer = computeCer(expected.onnx.text, result.text);
      const gcer = computeGraphemeCer(expected.onnx.text, result.text);

      console.log(
        `[line] ${path.basename(relPath)}: tiles=${result.tileCount}/${expected.tile_count} ` +
          `scaledW=${result.scaledWidth}/${expected.scaled_width_at_h64} ` +
          `conf=${result.confidence.toFixed(4)}/${expected.onnx.confidence.toFixed(4)} ` +
          `cer=${cer.toFixed(4)} gcer=${gcer.toFixed(4)}`
      );

      expect(result.scaledWidth).toBe(expected.scaled_width_at_h64);
      expect(result.tileCount).toBe(expected.tile_count);
      expect(cer).toBe(0);
      expect(gcer).toBe(0);
    }
  }, 60_000);

  it("matches document OCR fixtures (page-mixed, khmer-page, khmer-dense)", async () => {
    const detCfg = manifest.contracts.detector;
    const stride = manifest.contracts.recognizer.downsample_stride;

    for (const [relPath, expected] of Object.entries(golden.document_ocr)) {
      const fullPath = path.join(ROOT, relPath);
      const { width, height, rgba } = decodePngFile(fullPath);
      expect([width, height]).toEqual(expected.detector_intermediate.original_size);

      const detected = await detectLines(detSession, rgba, width, height, {
        thresh: detCfg.det_db_thresh,
        boxThresh: detCfg.det_db_box_thresh,
        minSize: detCfg.min_size,
        unclipRatio: detCfg.det_db_unclip_ratio,
      });

      const recognizedLines: string[] = [];
      for (const line of detected) {
        const rec = await recognizeQuad(
          recSession,
          idToToken,
          rgba,
          width,
          height,
          line.quad,
          { downsampleStride: stride }
        );
        if (rec.text.trim()) {
          recognizedLines.push(rec.text);
        }
      }

      const fullText = recognizedLines.join("\n");
      const cer = computeCer(expected.onnx.text, fullText);
      const gcer = computeGraphemeCer(expected.onnx.text, fullText);

      console.log(
        `[doc] ${path.basename(relPath)}: boxes=${detected.length}/${expected.onnx.boxes.length} ` +
          `lines=${recognizedLines.length}/${expected.onnx.lines.length} ` +
          `cer=${cer.toFixed(4)} gcer=${gcer.toFixed(4)}`
      );
      expect(detected.length).toBe(expected.onnx.boxes.length);
      expect(recognizedLines.length).toBe(expected.onnx.lines.length);
      expect(cer).toBeLessThanOrEqual(0.025);
      expect(gcer).toBeLessThanOrEqual(0.035);
    }
  }, 120_000);
});
