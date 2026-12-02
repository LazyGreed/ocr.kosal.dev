// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import * as ort from "onnxruntime-web";
import { describe, expect, it } from "vitest";
import {
  applyProportionalPadding,
  MAX_PAD_X,
  MAX_PAD_Y,
  postprocessDbNetProbMap,
} from "../../../src/engine/detection/contours";
import { detectLines } from "../../../src/engine/detection/detector";
import {
  mergeOrphanMarkLines,
  sortBoxesReadingOrder,
} from "../../../src/engine/detection/order";
import {
  bboxToQuad,
  clampQuad,
  extractLineCrop,
  inverseTransformQuad,
  quadToBBox,
  rotatePoint,
  rotateQuad,
  scaleQuad,
  transformQuad,
} from "../../../src/engine/preprocessing/rectify";
import {
  DETECTOR_PRESETS,
  type BBox,
  type DetectedLine,
  type Quad,
} from "../../../src/engine/types";
import { decodePngFile } from "./pngHelper";

describe("sortBoxesReadingOrder", () => {
  it("handles empty input and sorts multi-line boxes top-to-bottom, left-to-right", () => {
    expect(sortBoxesReadingOrder([])).toEqual([]);

    const boxes: BBox[] = [
      { x: 200, y: 100, w: 80, h: 20 },
      { x: 20, y: 102, w: 60, h: 18 },
      { x: 50, y: 20, w: 120, h: 22 },
      { x: 210, y: 22, w: 90, h: 20 },
      { x: 30, y: 200, w: 100, h: 20 },
    ];

    const sorted = sortBoxesReadingOrder(boxes);
    expect(sorted).toEqual([
      { x: 50, y: 20, w: 120, h: 22 },
      { x: 210, y: 22, w: 90, h: 20 },
      { x: 20, y: 102, w: 60, h: 18 },
      { x: 200, y: 100, w: 80, h: 20 },
      { x: 30, y: 200, w: 100, h: 20 },
    ]);
  });

  it("splits lines when vertical center distance exceeds max(4, medianH * 0.7)", () => {
    const boxes: BBox[] = [
      { x: 100, y: 0, w: 40, h: 10 }, // cy = 5
      { x: 10, y: 8, w: 40, h: 10 }, // cy = 13 -> diff = 8 > 7 (10 * 0.7)
    ];
    const sorted = sortBoxesReadingOrder(boxes);
    expect(sorted[0].x).toBe(100);
    expect(sorted[1].x).toBe(10);
  });
});

function makeDetectedLine(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  score = 0.9
): DetectedLine {
  const bbox: BBox = { x, y, w, h };
  return { id, bbox, quad: bboxToQuad(bbox), score };
}

describe("mergeOrphanMarkLines", () => {
  it("merges detached Khmer coeng orphan in page-mixed into its parent line", () => {
    const lines: DetectedLine[] = [
      makeDetectedLine("line-0", 65, 37, 325, 45, 0.88),
      makeDetectedLine("line-1", 331, 70, 17, 19, 0.94),
      makeDetectedLine("line-2", 64, 136, 526, 39, 0.91),
      makeDetectedLine("line-3", 65, 229, 514, 42, 0.92),
      makeDetectedLine("line-4", 65, 305, 341, 59, 0.89),
    ];

    const merged = mergeOrphanMarkLines(lines);
    expect(merged).toHaveLength(4);
    expect(merged[0].bbox).toEqual({ x: 65, y: 37, w: 325, h: 52 });
    expect(merged[0].quad).toEqual(bboxToQuad({ x: 65, y: 37, w: 325, h: 52 }));
    expect(merged[0].score).toBe(0.94);
    expect(merged.slice(1).map((l) => l.bbox)).toEqual([
      { x: 64, y: 136, w: 526, h: 39 },
      { x: 65, y: 229, w: 514, h: 42 },
      { x: 65, y: 305, w: 341, h: 59 },
    ]);
  });

  it("leaves normal multi-line boxes at khmer-page scale untouched", () => {
    const khmerPageLines: DetectedLine[] = [
      makeDetectedLine("line-0", 76, 66, 298, 60, 0.95),
      makeDetectedLine("line-1", 78, 182, 564, 46, 0.92),
      makeDetectedLine("line-2", 78, 245, 595, 49, 0.93),
      makeDetectedLine("line-3", 78, 311, 499, 45, 0.91),
      makeDetectedLine("line-4", 78, 373, 612, 49, 0.94),
      makeDetectedLine("line-5", 81, 439, 532, 45, 0.9),
    ];

    const result = mergeOrphanMarkLines(khmerPageLines);
    expect(result).toHaveLength(khmerPageLines.length);
    expect(result.map((l) => l.bbox)).toEqual(khmerPageLines.map((l) => l.bbox));
  });

  it("keeps isolated small boxes unmerged when outside parent proximity thresholds", () => {
    const lines: DetectedLine[] = [
      makeDetectedLine("line-0", 60, 40, 300, 44, 0.9),
      makeDetectedLine("line-1", 60, 120, 300, 44, 0.9),
      makeDetectedLine("line-2", 60, 200, 300, 44, 0.9),
      makeDetectedLine("line-3", 450, 320, 18, 18, 0.85),
    ];

    const result = mergeOrphanMarkLines(lines);
    expect(result).toHaveLength(4);
    expect(result[3].bbox).toEqual({ x: 450, y: 320, w: 18, h: 18 });
  });

  it("absorbs nested fragment boxes strictly inside a tall headline box", () => {
    const lines: DetectedLine[] = [
      makeDetectedLine("line-0", 0, 81, 927, 252, 0.96),
      makeDetectedLine("line-1", 756, 265, 54, 47, 0.99),
      makeDetectedLine("line-2", 33, 349, 840, 57, 0.94),
    ];

    const result = mergeOrphanMarkLines(lines);
    expect(result).toHaveLength(2);
    expect(result[0].bbox).toEqual({ x: 0, y: 81, w: 927, h: 252 });
    expect(result[0].score).toBe(0.99);
    expect(result[1].bbox).toEqual({ x: 33, y: 349, w: 840, h: 57 });
  });
});

describe("applyProportionalPadding and postprocessDbNetProbMap padding caps", () => {
  it("caps proportional padding at MAX_PAD_X=32 and MAX_PAD_Y=18 after orphan merging", () => {
    const lines: DetectedLine[] = [
      makeDetectedLine("line-0", 40, 81, 800, 252, 0.96),
      makeDetectedLine("line-1", 756, 265, 54, 47, 0.99),
      makeDetectedLine("line-2", 50, 349, 780, 57, 0.94),
    ];

    const merged = mergeOrphanMarkLines(lines);
    const padded = applyProportionalPadding(merged, 930, 474, 0.45, 0.28);

    expect(padded).toHaveLength(2);
    // Headline h=252 -> raw pad (113, 71) capped to (32, 18)
    expect(padded[0].bbox).toEqual({
      x: 40 - MAX_PAD_X,
      y: 81 - MAX_PAD_Y,
      w: 800 + MAX_PAD_X * 2,
      h: 252 + MAX_PAD_Y * 2,
    });
    expect(padded[0].quad).toEqual(bboxToQuad(padded[0].bbox));

    // Smaller second line h=57 -> px=round(57*0.45)=26 <= 32, py=round(57*0.28)=16 <= 18
    expect(padded[1].bbox).toEqual({
      x: 50 - 26,
      y: 349 - 16,
      w: 780 + 52,
      h: 57 + 32,
    });
  });

  it("caps padding at MAX_PAD_X and MAX_PAD_Y when postprocessDbNetProbMap is called directly", () => {
    const probW = 300;
    const probH = 300;
    const origW = 1200;
    const origH = 1200;
    const probMap = new Float32Array(probW * probH);

    // Tall centered block: orig x=[400..800], y=[400..600], unclipped h ~ 400
    for (let y = 100; y <= 150; y++) {
      for (let x = 100; x <= 200; x++) {
        probMap[y * probW + x] = 0.95;
      }
    }

    const unpadded = postprocessDbNetProbMap(probMap, probW, probH, origW, origH, {
      unclipRatio: 1.5,
      padXFrac: 0,
      padYFrac: 0,
    });
    const padded = postprocessDbNetProbMap(probMap, probW, probH, origW, origH, {
      unclipRatio: 1.5,
      padXFrac: 0.5,
      padYFrac: 0.5,
    });

    expect(unpadded).toHaveLength(1);
    expect(padded).toHaveLength(1);
    expect(unpadded[0].bbox.h).toBeGreaterThan(200);
    expect(unpadded[0].bbox.x - padded[0].bbox.x).toBe(MAX_PAD_X);
    expect(unpadded[0].bbox.y - padded[0].bbox.y).toBe(MAX_PAD_Y);
    expect(padded[0].bbox.w - unpadded[0].bbox.w).toBe(MAX_PAD_X * 2);
    expect(padded[0].bbox.h - unpadded[0].bbox.h).toBe(MAX_PAD_Y * 2);
  });
});

describe("DETECTOR_PRESETS profile differentiation", () => {
  it("produces visibly distinct bounding boxes and counts on page-mixed.png", async () => {
    const detBytes = fs.readFileSync(
      path.join(process.cwd(), "public/models/detector.onnx")
    );
    const imgPath = path.join(
      process.cwd(),
      "tests/fixtures/generated/page-mixed.png"
    );
    const { width, height, rgba } = decodePngFile(imgPath);
    const session = await ort.InferenceSession.create(detBytes);

    try {
      const resultsByPreset = new Map<string, DetectedLine[]>();
      for (const preset of DETECTOR_PRESETS) {
        const lines = await detectLines(
          session,
          rgba,
          width,
          height,
          preset.options
        );
        resultsByPreset.set(preset.id, lines);
      }

      const ftc = resultsByPreset.get("ftc-standard")!;
      const khmer = resultsByPreset.get("khmer-coeng-safe")!;
      const highRes = resultsByPreset.get("high-res-dense")!;
      const tight = resultsByPreset.get("tight-split")!;

      expect(ftc.length).toBe(5);
      expect(khmer.length).toBe(4);
      expect(highRes.length).toBe(4);
      expect(tight.length).toBe(5);

      // Khmer Coeng Safe expands line boxes compared to FTC Standard
      expect(khmer[0].bbox.w).toBeGreaterThan(ftc[0].bbox.w);
      expect(khmer[0].bbox.h).toBeGreaterThan(ftc[0].bbox.h);

      // High-Res Dense has distinct padding from Khmer Coeng Safe
      expect(highRes[0].bbox).not.toEqual(khmer[0].bbox);
      expect(highRes[0].bbox.h).toBeGreaterThan(ftc[0].bbox.h);

      // Tight Split produces more compact boxes than FTC Standard
      expect(tight[0].bbox.w).toBeLessThan(ftc[0].bbox.w);
      expect(tight[0].bbox.h).toBeLessThan(ftc[0].bbox.h);
    } finally {
      await session.release().catch(() => undefined);
    }
  }, 30_000);
});

describe("extractLineCrop and coordinate transforms", () => {
  it("slices exact pixel bytes for axis-aligned quads with zero resampling", () => {
    const imgW = 10;
    const imgH = 8;
    const rgba = new Uint8ClampedArray(imgW * imgH * 4);
    for (let y = 0; y < imgH; y++) {
      for (let x = 0; x < imgW; x++) {
        const idx = (y * imgW + x) * 4;
        rgba[idx] = x * 10;
        rgba[idx + 1] = y * 20;
        rgba[idx + 2] = x + y;
        rgba[idx + 3] = 255;
      }
    }

    const quad = bboxToQuad({ x: 2, y: 3, w: 4, h: 3 });
    const crop = extractLineCrop(rgba, imgW, imgH, quad);
    expect(crop.width).toBe(4);
    expect(crop.height).toBe(3);

    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 4; dx++) {
        const i = (dy * 4 + dx) * 4;
        expect(crop.data[i]).toBe((2 + dx) * 10);
        expect(crop.data[i + 1]).toBe((3 + dy) * 20);
        expect(crop.data[i + 2]).toBe(2 + dx + 3 + dy);
        expect(crop.data[i + 3]).toBe(255);
      }
    }
  });

  it("rectifies a rotated/skewed quad via DLT homography", () => {
    const imgW = 60;
    const imgH = 60;
    const rgba = new Uint8ClampedArray(imgW * imgH * 4).fill(255);

    // Paint a dark stripe rotated 90 degrees (vertical bar from y=10..50, x=20..30)
    for (let y = 10; y < 50; y++) {
      for (let x = 22; x < 28; x++) {
        const idx = (y * imgW + x) * 4;
        rgba[idx] = 10;
        rgba[idx + 1] = 10;
        rgba[idx + 2] = 10;
      }
    }

    // Quad rotated 90deg clockwise so its top-edge goes vertically down (x=32,y=10)->(32,50)
    const rotatedQuad: Quad = [
      { x: 32, y: 10 },
      { x: 32, y: 50 },
      { x: 18, y: 50 },
      { x: 18, y: 10 },
    ];
    const crop = extractLineCrop(rgba, imgW, imgH, rotatedQuad);
    expect(crop.width).toBe(40);
    expect(crop.height).toBe(14);

    // Center horizontal row (dy=7, corresponding to x~25 in source) should be dark across dx
    let darkCount = 0;
    for (let dx = 2; dx < crop.width - 2; dx++) {
      const idx = (7 * crop.width + dx) * 4;
      if (crop.data[idx] < 50) darkCount += 1;
    }
    expect(darkCount).toBeGreaterThan(30);
  });

  it("supports 90/180/270 rotations, zoom/pan transforms, clamping, and scaling", () => {
    const pt = { x: 15, y: 25 };
    const r90 = rotatePoint(pt, 100, 80, 90);
    const r180 = rotatePoint(r90, 80, 100, 90);
    const r270 = rotatePoint(r180, 100, 80, 90);
    const r360 = rotatePoint(r270, 80, 100, 90);
    expect(r360).toEqual(pt);
    expect(rotatePoint(pt, 100, 80, 180)).toEqual(r180);
    expect(rotatePoint(pt, 100, 80, 270)).toEqual(r270);

    const quad: Quad = [
      { x: -5, y: 10 },
      { x: 50, y: 10 },
      { x: 50, y: 30 },
      { x: -5, y: 30 },
    ];
    const clamped = clampQuad(quad, 40, 25);
    expect(quadToBBox(clamped)).toEqual({ x: 0, y: 10, w: 40, h: 15 });

    const view = {
      scale: 2.5,
      offsetX: 30,
      offsetY: -12,
      rotation: 90 as const,
      imageWidth: 100,
      imageHeight: 80,
    };
    const original = bboxToQuad({ x: 12, y: 18, w: 44, h: 16 });
    const projected = transformQuad(original, view);
    const restored = inverseTransformQuad(projected, view);
    for (let i = 0; i < 4; i++) {
      expect(restored[i].x).toBeCloseTo(original[i].x, 6);
      expect(restored[i].y).toBeCloseTo(original[i].y, 6);
    }

    const rotated = rotateQuad(original, 100, 80, 270);
    expect(rotated).toHaveLength(4);
    const scaled = scaleQuad(original, 2, 0.5);
    expect(scaled[0]).toEqual({ x: 24, y: 9 });
  });
});
