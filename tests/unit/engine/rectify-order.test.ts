import { describe, expect, it } from "vitest";
import { sortBoxesReadingOrder } from "../../../src/engine/detection/order";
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
import type { BBox, Quad } from "../../../src/engine/types";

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
