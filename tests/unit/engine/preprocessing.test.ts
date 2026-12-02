import { describe, expect, it } from "vitest";
import {
  buildDetectorTensor,
  ensureLightBackground,
  prepareV6Tiles,
  resizeBilinearGray,
  resizeBilinearRgb,
  rgbaToRgbWhiteComposite,
  rgbToGrayscaleItu601,
} from "../../../src/engine/preprocessing/image";

describe("image preprocessing", () => {
  it("composites RGBA over white and computes ITU-R BT.601 grayscale matching PIL L", () => {
    // Pixel 0: opaque red, Pixel 1: transparent (becomes white), Pixel 2: ~50% black (becomes ~128)
    const rgba = new Uint8ClampedArray([
      200, 100, 50, 255,
      0, 0, 0, 0,
      0, 0, 0, 128,
    ]);
    const rgb = rgbaToRgbWhiteComposite(rgba, 3, 1);
    expect(Array.from(rgb)).toEqual([200, 100, 50, 255, 255, 255, 127, 127, 127]);

    const gray = rgbToGrayscaleItu601(rgb, 3, 1);
    const expectedP0 = (200 * 19595 + 100 * 38470 + 50 * 7471 + 0x8000) >> 16;
    expect(Array.from(gray)).toEqual([expectedP0, 255, 127]);
  });

  it("inverts dark background images and preserves light background images", () => {
    // 10 pixels: 8 dark (10), 2 bright (240) -> dark background -> invert
    const darkBg = new Uint8Array([10, 10, 10, 10, 10, 10, 10, 10, 240, 240]);
    const inverted = ensureLightBackground(darkBg, 10, 1);
    expect(inverted[0]).toBe(245);
    expect(inverted[8]).toBe(15);

    // 10 pixels: 8 bright (245), 2 dark (15) -> light background -> unchanged
    const lightBg = new Uint8Array([245, 245, 245, 245, 245, 245, 245, 245, 15, 15]);
    const preserved = ensureLightBackground(lightBg, 10, 1);
    expect(preserved).toBe(lightBg);
  });

  it("resizes gray and RGB buffers with cv2.INTER_LINEAR coordinate mapping", () => {
    const gray = new Uint8Array([0, 100, 100, 200]);
    const up = resizeBilinearGray(gray, 2, 2, 4, 4);
    expect(up.length).toBe(16);
    expect(up[0]).toBe(0);
    expect(up[3]).toBe(100);
    expect(up[12]).toBe(100);
    expect(up[15]).toBe(200);

    const rgb = new Uint8Array([
      10, 20, 30, 110, 120, 130,
      10, 20, 30, 110, 120, 130,
    ]);
    const rgbUp = resizeBilinearRgb(rgb, 2, 2, 4, 2);
    expect(rgbUp.length).toBe(4 * 2 * 3);
    expect(Array.from(rgbUp.slice(0, 3))).toEqual([10, 20, 30]);
    expect(Array.from(rgbUp.slice(9, 12))).toEqual([110, 120, 130]);
  });

  it("builds detector tensor rounded to multiples of 32 and capped at 960 by default", () => {
    const rgba = new Uint8ClampedArray(1920 * 1080 * 4).fill(255);
    const tensor = buildDetectorTensor(rgba, 1920, 1080);
    expect(tensor.width).toBe(960);
    expect(tensor.height).toBe(544); // round(1080 * 0.5 / 32) * 32 = round(16.875) * 32 = 544
    expect(tensor.data.length).toBe(3 * 960 * 544);
  });

  it("supports configurable maxSide (e.g. 1280 vs 960) clamped to [256, 2048]", () => {
    const rgba = new Uint8ClampedArray(1600 * 1200 * 4).fill(255);
    const defaultTensor = buildDetectorTensor(rgba, 1600, 1200);
    const highResTensor = buildDetectorTensor(rgba, 1600, 1200, 1280);

    expect(defaultTensor.width).toBe(960);
    expect(defaultTensor.height).toBe(736);
    expect(highResTensor.width).toBe(1280);
    expect(highResTensor.height).toBe(960);
    expect(highResTensor.width).toBeGreaterThan(defaultTensor.width);
    expect(highResTensor.height).toBeGreaterThan(defaultTensor.height);
    expect(highResTensor.width % 32).toBe(0);
    expect(highResTensor.height % 32).toBe(0);

    const clampedLow = buildDetectorTensor(rgba, 1600, 1200, 100);
    expect(clampedLow.width).toBe(256);

    const largeRgba = new Uint8ClampedArray(3000 * 2000 * 4).fill(255);
    const clampedHigh = buildDetectorTensor(largeRgba, 3000, 2000, 4096);
    expect(clampedHigh.width).toBe(2048);
  });

  it("prepares v6 tiles with zero-normalized padding for fixedWidth and 25% overlap for overlong lines", () => {
    // 100x64 image -> fixedWidth=256 pads right [100..256) with 0.0
    const shortRgba = new Uint8ClampedArray(100 * 64 * 4).fill(255);
    const padded = prepareV6Tiles(shortRgba, 100, 64, 4096, 256);
    expect(padded.scaledWidth).toBe(100);
    expect(padded.tiles).toHaveLength(1);
    expect(padded.tiles[0].width).toBe(256);
    expect(padded.tiles[0].contentWidth).toBe(100);
    // White pixel (255) -> +1.0, padded tail -> 0.0
    expect(padded.tiles[0].data[0]).toBeCloseTo(1.0, 5);
    expect(padded.tiles[0].data[100]).toBe(0);

    // 4400x64 image with maxTileWidth=4096 -> 2 tiles: [0..4096] and [304..4400]
    const longRgba = new Uint8ClampedArray(4400 * 64 * 4).fill(255);
    const tiled = prepareV6Tiles(longRgba, 4400, 64, 4096);
    expect(tiled.scaledWidth).toBe(4400);
    expect(tiled.tiles).toHaveLength(2);
    expect(tiled.tiles[0].offsetX).toBe(0);
    expect(tiled.tiles[1].offsetX).toBe(4400 - 4096);
  });
});
