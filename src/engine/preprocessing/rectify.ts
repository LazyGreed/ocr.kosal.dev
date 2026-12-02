import type { BBox, Point, Quad, RgbaImage } from "../types";

export type RotationDegrees = 0 | 90 | 180 | 270;

export interface ViewTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  rotation?: RotationDegrees;
  imageWidth?: number;
  imageHeight?: number;
}

export function bboxToQuad(bbox: BBox): Quad {
  const { x, y, w, h } = bbox;
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

export function quadToBBox(quad: Quad): BBox {
  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const x0 = Math.floor(Math.min(...xs));
  const y0 = Math.floor(Math.min(...ys));
  const x1 = Math.ceil(Math.max(...xs));
  const y1 = Math.ceil(Math.max(...ys));
  return {
    x: x0,
    y: y0,
    w: Math.max(0, x1 - x0),
    h: Math.max(0, y1 - y0),
  };
}

export function clampPoint(pt: Point, imgW: number, imgH: number): Point {
  return {
    x: Math.max(0, Math.min(imgW, pt.x)),
    y: Math.max(0, Math.min(imgH, pt.y)),
  };
}

export function clampQuad(quad: Quad, imgW: number, imgH: number): Quad {
  return [
    clampPoint(quad[0], imgW, imgH),
    clampPoint(quad[1], imgW, imgH),
    clampPoint(quad[2], imgW, imgH),
    clampPoint(quad[3], imgW, imgH),
  ];
}

export function rotatePoint(
  pt: Point,
  imgW: number,
  imgH: number,
  rotation: RotationDegrees
): Point {
  switch (rotation) {
    case 0:
      return { x: pt.x, y: pt.y };
    case 90:
      return { x: imgH - pt.y, y: pt.x };
    case 180:
      return { x: imgW - pt.x, y: imgH - pt.y };
    case 270:
      return { x: pt.y, y: imgW - pt.x };
  }
}

export function rotateQuad(
  quad: Quad,
  imgW: number,
  imgH: number,
  rotation: RotationDegrees
): Quad {
  return [
    rotatePoint(quad[0], imgW, imgH, rotation),
    rotatePoint(quad[1], imgW, imgH, rotation),
    rotatePoint(quad[2], imgW, imgH, rotation),
    rotatePoint(quad[3], imgW, imgH, rotation),
  ];
}

export function scaleQuad(quad: Quad, scaleX: number, scaleY = scaleX): Quad {
  return [
    { x: quad[0].x * scaleX, y: quad[0].y * scaleY },
    { x: quad[1].x * scaleX, y: quad[1].y * scaleY },
    { x: quad[2].x * scaleX, y: quad[2].y * scaleY },
    { x: quad[3].x * scaleX, y: quad[3].y * scaleY },
  ];
}

export function transformQuad(quad: Quad, view: ViewTransform): Quad {
  const rot = view.rotation ?? 0;
  const base =
    rot !== 0 && view.imageWidth !== undefined && view.imageHeight !== undefined
      ? rotateQuad(quad, view.imageWidth, view.imageHeight, rot)
      : quad;
  return [
    { x: base[0].x * view.scale + view.offsetX, y: base[0].y * view.scale + view.offsetY },
    { x: base[1].x * view.scale + view.offsetX, y: base[1].y * view.scale + view.offsetY },
    { x: base[2].x * view.scale + view.offsetX, y: base[2].y * view.scale + view.offsetY },
    { x: base[3].x * view.scale + view.offsetX, y: base[3].y * view.scale + view.offsetY },
  ];
}

export function inverseTransformQuad(quad: Quad, view: ViewTransform): Quad {
  const invScale = view.scale !== 0 ? 1 / view.scale : 1;
  const unscaled: Quad = [
    { x: (quad[0].x - view.offsetX) * invScale, y: (quad[0].y - view.offsetY) * invScale },
    { x: (quad[1].x - view.offsetX) * invScale, y: (quad[1].y - view.offsetY) * invScale },
    { x: (quad[2].x - view.offsetX) * invScale, y: (quad[2].y - view.offsetY) * invScale },
    { x: (quad[3].x - view.offsetX) * invScale, y: (quad[3].y - view.offsetY) * invScale },
  ];
  const rot = view.rotation ?? 0;
  if (rot === 0 || view.imageWidth === undefined || view.imageHeight === undefined) {
    return unscaled;
  }
  const invRot = ((360 - rot) % 360) as RotationDegrees;
  const rotW = rot === 90 || rot === 270 ? view.imageHeight : view.imageWidth;
  const rotH = rot === 90 || rot === 270 ? view.imageWidth : view.imageHeight;
  return rotateQuad(unscaled, rotW, rotH, invRot);
}

export function isAxisAlignedQuad(quad: Quad): boolean {
  const [p0, p1, p2, p3] = quad;
  return p0.y === p1.y && p2.y === p3.y && p0.x === p3.x && p1.x === p2.x;
}

function solveLinear8x8(A: Float64Array[], b: Float64Array): Float64Array | null {
  const n = 8;
  const M = A.map((row, r) => {
    const ext = new Float64Array(n + 1);
    ext.set(row);
    ext[n] = b[r];
    return ext;
  });

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / pivot;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= M[r][c] * x[c];
    }
    x[r] = sum / M[r][r];
  }
  return x;
}

function computeHomography(srcPts: readonly Point[], dstPts: readonly Point[]): Float64Array | null {
  const A: Float64Array[] = [];
  const b = new Float64Array(8);
  for (let i = 0; i < 4; i++) {
    const u = srcPts[i].x;
    const v = srcPts[i].y;
    const x = dstPts[i].x;
    const y = dstPts[i].y;
    A.push(new Float64Array([u, v, 1, 0, 0, 0, -u * x, -v * x]));
    b[2 * i] = x;
    A.push(new Float64Array([0, 0, 0, u, v, 1, -u * y, -v * y]));
    b[2 * i + 1] = y;
  }
  return solveLinear8x8(A, b);
}

function sliceAxisAlignedRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  imgW: number,
  imgH: number,
  x0Raw: number,
  y0Raw: number,
  x1Raw: number,
  y1Raw: number
): RgbaImage {
  const x0 = Math.max(0, Math.min(imgW, Math.round(x0Raw)));
  const x1 = Math.max(0, Math.min(imgW, Math.round(x1Raw)));
  const y0 = Math.max(0, Math.min(imgH, Math.round(y0Raw)));
  const y1 = Math.max(0, Math.min(imgH, Math.round(y1Raw)));

  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) {
    return { data: new Uint8ClampedArray(0), width: 0, height: 0 };
  }

  const out = new Uint8ClampedArray(w * h * 4);
  const srcStride = imgW * 4;
  const dstStride = w * 4;
  for (let row = 0; row < h; row++) {
    const srcStart = (y0 + row) * srcStride + x0 * 4;
    out.set(rgba.subarray(srcStart, srcStart + dstStride), row * dstStride);
  }
  return { data: out, width: w, height: h };
}

/**
 * Extract a line crop from an RGBA image.
 *
 * - For axis-aligned quads, slices the exact integer clamped bounding box with
 *   ZERO padding and ZERO resampling (100% parity with Python `runtime_helpers.py`).
 * - For skewed/rotated quads, computes a 4-point DLT homography mapping the
 *   rectified strip `[0..outW, 0..outH]` back to `quad` and samples bilinearly.
 */
export function extractLineCrop(
  rgba: Uint8ClampedArray | Uint8Array,
  imgW: number,
  imgH: number,
  quad: Quad
): RgbaImage {
  if (imgW <= 0 || imgH <= 0) {
    return { data: new Uint8ClampedArray(0), width: 0, height: 0 };
  }

  const [p0, p1, p2, p3] = quad;
  if (isAxisAlignedQuad(quad)) {
    return sliceAxisAlignedRgba(
      rgba,
      imgW,
      imgH,
      Math.min(p0.x, p1.x),
      Math.min(p0.y, p3.y),
      Math.max(p0.x, p1.x),
      Math.max(p0.y, p3.y)
    );
  }

  const topW = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const botW = Math.hypot(p2.x - p3.x, p2.y - p3.y);
  const leftH = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const rightH = Math.hypot(p2.x - p1.x, p2.y - p1.y);

  const outW = Math.max(1, Math.round(Math.max(topW, botW)));
  const outH = Math.max(1, Math.round(Math.max(leftH, rightH)));

  const dstCorners: Point[] = [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ];
  const H = computeHomography(dstCorners, quad);
  if (!H) {
    const bbox = quadToBBox(quad);
    return sliceAxisAlignedRgba(
      rgba,
      imgW,
      imgH,
      bbox.x,
      bbox.y,
      bbox.x + bbox.w,
      bbox.y + bbox.h
    );
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const maxX = imgW - 1;
  const maxY = imgH - 1;

  for (let dy = 0; dy < outH; dy++) {
    const v = dy + 0.5;
    const dstRow = dy * outW * 4;
    for (let dx = 0; dx < outW; dx++) {
      const u = dx + 0.5;
      const denom = h6 * u + h7 * v + 1;
      const sx = (h0 * u + h1 * v + h2) / denom - 0.5;
      const sy = (h3 * u + h4 * v + h5) / denom - 0.5;

      const cx = sx < 0 ? 0 : sx > maxX ? maxX : sx;
      const cy = sy < 0 ? 0 : sy > maxY ? maxY : sy;
      const x0 = Math.floor(cx);
      const y0 = Math.floor(cy);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const y1 = y0 < maxY ? y0 + 1 : maxY;
      const fx = cx - x0;
      const fy = cy - y0;
      const invFx = 1 - fx;
      const invFy = 1 - fy;

      const i00 = (y0 * imgW + x0) * 4;
      const i01 = (y0 * imgW + x1) * 4;
      const i10 = (y1 * imgW + x0) * 4;
      const i11 = (y1 * imgW + x1) * 4;
      const dstIdx = dstRow + dx * 4;

      for (let c = 0; c < 4; c++) {
        const top = rgba[i00 + c] * invFx + rgba[i01 + c] * fx;
        const bot = rgba[i10 + c] * invFx + rgba[i11 + c] * fx;
        out[dstIdx + c] = Math.round(top * invFy + bot * fy);
      }
    }
  }

  return { data: out, width: outW, height: outH };
}
