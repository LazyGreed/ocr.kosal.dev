import { UnsupportedVariantError } from "./types.ts";

export const MAX_PIXEL_COUNT = 64_000_000;
export const MAX_RASTER_SIDE = 8192;

export function createDocumentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function assertValidPixelBudget(
  width: number,
  height: number,
  contextLabel: string,
  maxPixels = MAX_PIXEL_COUNT
): void {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new UnsupportedVariantError(
      `${contextLabel} has invalid dimensions (${width}x${height}).`
    );
  }
  if (width * height > maxPixels) {
    throw new UnsupportedVariantError(
      `${contextLabel} dimensions (${width}x${height}) exceed maximum allowed pixel budget (${maxPixels}).`
    );
  }
}

/**
 * Composites RGBA pixels onto an opaque #FFFFFF background in-place or into a
 * fresh Uint8ClampedArray.
 */
export function compositeOverWhite(
  rgba: Uint8Array | Uint8ClampedArray,
  premultiplied = false
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a === 255) {
      out[i] = rgba[i];
      out[i + 1] = rgba[i + 1];
      out[i + 2] = rgba[i + 2];
      out[i + 3] = 255;
    } else if (a === 0) {
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    } else {
      const alpha = a / 255;
      const invAlpha = 1 - alpha;
      if (premultiplied) {
        out[i] = Math.min(255, Math.round(rgba[i] + 255 * invAlpha));
        out[i + 1] = Math.min(255, Math.round(rgba[i + 1] + 255 * invAlpha));
        out[i + 2] = Math.min(255, Math.round(rgba[i + 2] + 255 * invAlpha));
      } else {
        out[i] = Math.round(rgba[i] * alpha + 255 * invAlpha);
        out[i + 1] = Math.round(rgba[i + 1] * alpha + 255 * invAlpha);
        out[i + 2] = Math.round(rgba[i + 2] * alpha + 255 * invAlpha);
      }
      out[i + 3] = 255;
    }
  }
  return out;
}

export function createWhiteCanvas(
  width: number,
  height: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  if (typeof document === "undefined") {
    throw new Error("Canvas rasterization requires a DOM document.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error("Failed to acquire 2D canvas context.");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

export function clampDimensions(
  width: number,
  height: number,
  maxSide: number,
  scale = 1
): { width: number; height: number } {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  let w = width * safeScale;
  let h = height * safeScale;
  const maxDim = Math.max(w, h);
  if (maxDim > maxSide) {
    const ratio = maxSide / maxDim;
    w *= ratio;
    h *= ratio;
  }
  return {
    width: Math.max(1, Math.round(w)),
    height: Math.max(1, Math.round(h)),
  };
}

export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
