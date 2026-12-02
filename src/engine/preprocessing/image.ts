/**
 * Image preprocessing primitives for DBNet line detection and v6 CTC recognition.
 */

export const DETECTOR_MAX_SIDE = 960;
export const DETECTOR_MEAN: readonly [number, number, number] = [0.485, 0.456, 0.406];
export const DETECTOR_STD: readonly [number, number, number] = [0.229, 0.224, 0.225];

export const V6_IMG_HEIGHT = 64;
export const V6_DEFAULT_MAX_TILE_WIDTH = 4096;
export const V6_TILE_OVERLAP_RATIO = 0.25;

export interface DetectorTensor {
  data: Float32Array;
  width: number;
  height: number;
  origWidth: number;
  origHeight: number;
}

export interface RecognitionTile {
  data: Float32Array;
  width: number;
  contentWidth: number;
  offsetX: number;
}

export interface PreparedV6Tiles {
  tiles: RecognitionTile[];
  scaledWidth: number;
}

/**
 * Composite an RGBA image over solid white `#FFFFFF` and return packed RGB bytes.
 */
export function rgbaToRgbWhiteComposite(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const pixelCount = width * height;
  const rgb = new Uint8Array(pixelCount * 3);
  for (let i = 0, src = 0, dst = 0; i < pixelCount; i++, src += 4, dst += 3) {
    const a = rgba[src + 3];
    if (a === 255) {
      rgb[dst] = rgba[src];
      rgb[dst + 1] = rgba[src + 1];
      rgb[dst + 2] = rgba[src + 2];
    } else if (a === 0) {
      rgb[dst] = 255;
      rgb[dst + 1] = 255;
      rgb[dst + 2] = 255;
    } else {
      const invA = 255 - a;
      rgb[dst] = Math.round((rgba[src] * a + 255 * invA) / 255);
      rgb[dst + 1] = Math.round((rgba[src + 1] * a + 255 * invA) / 255);
      rgb[dst + 2] = Math.round((rgba[src + 2] * a + 255 * invA) / 255);
    }
  }
  return rgb;
}

/**
 * Convert packed RGB bytes to ITU-R BT.601 grayscale matching Pillow `Image.convert("L")`
 * (`(R * 19595 + G * 38470 + B * 7471 + 0x8000) >> 16`).
 */
export function rgbToGrayscaleItu601(
  rgb: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const pixelCount = width * height;
  const gray = new Uint8Array(pixelCount);
  for (let i = 0, src = 0; i < pixelCount; i++, src += 3) {
    gray[i] =
      (rgb[src] * 19595 + rgb[src + 1] * 38470 + rgb[src + 2] * 7471 + 0x8000) >> 16;
  }
  return gray;
}

/**
 * Invert grayscale image if Otsu thresholding indicates dark background / light text.
 * Matches `cv2.threshold(..., cv2.THRESH_BINARY + cv2.THRESH_OTSU)` and
 * `fintech_ocr.recognition.image_normalization.ensure_light_background`.
 */
export function ensureLightBackground(
  gray: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const total = width * height;
  if (total <= 0) return gray;

  const hist = new Int32Array(256);
  let totalSum = 0;
  for (let i = 0; i < total; i++) {
    const v = gray[i];
    hist[v] += 1;
    totalSum += v;
  }

  let w0 = 0;
  let sum0 = 0;
  let maxSigma = -1;
  let threshold = 0;

  for (let t = 0; t < 256; t++) {
    w0 += hist[t];
    if (w0 === 0) continue;
    const w1 = total - w0;
    if (w1 === 0) break;
    sum0 += t * hist[t];
    const mu0 = sum0 / w0;
    const mu1 = (totalSum - sum0) / w1;
    const diff = mu0 - mu1;
    const sigma = w0 * w1 * diff * diff;
    if (sigma > maxSigma) {
      maxSigma = sigma;
      threshold = t;
    }
  }

  let whiteCount = 0;
  for (let i = 0; i < total; i++) {
    if (gray[i] > threshold) whiteCount += 1;
  }
  const binaryMean = (whiteCount * 255) / total;
  if (binaryMean >= 127) {
    return gray;
  }

  const inverted = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    inverted[i] = 255 - gray[i];
  }
  return inverted;
}

interface BilinearPlan {
  idx0: Int32Array;
  idx1: Int32Array;
  frac: Float32Array;
}

function buildBilinearPlan(srcSize: number, dstSize: number): BilinearPlan {
  const idx0 = new Int32Array(dstSize);
  const idx1 = new Int32Array(dstSize);
  const frac = new Float32Array(dstSize);
  const scale = srcSize / dstSize;

  for (let dst = 0; dst < dstSize; dst++) {
    const srcCoord = (dst + 0.5) * scale - 0.5;
    if (srcCoord <= 0) {
      idx0[dst] = 0;
      idx1[dst] = 0;
      frac[dst] = 0;
    } else if (srcCoord >= srcSize - 1) {
      idx0[dst] = srcSize - 1;
      idx1[dst] = srcSize - 1;
      frac[dst] = 0;
    } else {
      const i0 = Math.floor(srcCoord);
      idx0[dst] = i0;
      idx1[dst] = i0 + 1;
      frac[dst] = srcCoord - i0;
    }
  }
  return { idx0, idx1, frac };
}

/**
 * Resize a 1-channel uint8 grayscale buffer matching `cv2.INTER_LINEAR`.
 */
export function resizeBilinearGray(
  gray: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  if (srcW === dstW && srcH === dstH) {
    return gray.slice();
  }
  const out = new Uint8Array(dstW * dstH);
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return out;

  const planX = buildBilinearPlan(srcW, dstW);
  const planY = buildBilinearPlan(srcH, dstH);

  for (let dy = 0; dy < dstH; dy++) {
    const y0Row = planY.idx0[dy] * srcW;
    const y1Row = planY.idx1[dy] * srcW;
    const fy = planY.frac[dy];
    const invFy = 1 - fy;
    const dstRow = dy * dstW;

    for (let dx = 0; dx < dstW; dx++) {
      const x0 = planX.idx0[dx];
      const x1 = planX.idx1[dx];
      const fx = planX.frac[dx];
      const invFx = 1 - fx;

      const top = gray[y0Row + x0] * invFx + gray[y0Row + x1] * fx;
      const bot = gray[y1Row + x0] * invFx + gray[y1Row + x1] * fx;
      out[dstRow + dx] = Math.round(top * invFy + bot * fy);
    }
  }
  return out;
}

/**
 * Resize a 1-channel uint8 grayscale buffer matching Pillow's `Image.Resampling.BILINEAR`
 * (separable tent filter with support radius `max(1.0, srcSize / dstSize)`).
 * Equal to `cv2.INTER_LINEAR` when upscaling (`dst >= src`), anti-aliased when downscaling.
 */
export function resizePilBilinearGray(
  gray: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  if (srcW === dstW && srcH === dstH) {
    return gray.slice();
  }
  const out = new Uint8Array(dstW * dstH);
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return out;

  const buildWeights = (srcSize: number, dstSize: number) => {
    const scale = srcSize / dstSize;
    const support = scale > 1.0 ? scale : 1.0;
    const invSupport = 1.0 / support;
    const starts = new Int32Array(dstSize);
    const counts = new Int32Array(dstSize);
    const weightsList: Float32Array[] = new Array(dstSize);

    for (let dst = 0; dst < dstSize; dst++) {
      const center = (dst + 0.5) * scale;
      let xmin = Math.floor(center - support + 0.5);
      if (xmin < 0) xmin = 0;
      let xmax = Math.floor(center + support + 0.5);
      if (xmax > srcSize) xmax = srcSize;
      const count = Math.max(0, xmax - xmin);
      starts[dst] = xmin;
      counts[dst] = count;

      const wArr = new Float32Array(count);
      let sum = 0;
      for (let i = 0; i < count; i++) {
        const dist = Math.abs((xmin + i + 0.5 - center) * invSupport);
        const w = dist < 1.0 ? 1.0 - dist : 0.0;
        wArr[i] = w;
        sum += w;
      }
      if (sum > 0) {
        const invSum = 1.0 / sum;
        for (let i = 0; i < count; i++) wArr[i] *= invSum;
      }
      weightsList[dst] = wArr;
    }
    return { starts, counts, weightsList };
  };

  const planX = buildWeights(srcW, dstW);
  const planY = buildWeights(srcH, dstH);

  // Horizontal pass into float32 buffer [srcH, dstW]
  const horiz = new Float32Array(srcH * dstW);
  for (let y = 0; y < srcH; y++) {
    const srcRow = y * srcW;
    const dstRow = y * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const start = planX.starts[dx];
      const count = planX.counts[dx];
      const wArr = planX.weightsList[dx];
      let acc = 0;
      for (let i = 0; i < count; i++) {
        acc += gray[srcRow + start + i] * wArr[i];
      }
      horiz[dstRow + dx] = acc;
    }
  }

  // Vertical pass into uint8 buffer [dstH, dstW]
  for (let dy = 0; dy < dstH; dy++) {
    const start = planY.starts[dy];
    const count = planY.counts[dy];
    const wArr = planY.weightsList[dy];
    const dstRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      let acc = 0;
      for (let i = 0; i < count; i++) {
        acc += horiz[(start + i) * dstW + dx] * wArr[i];
      }
      const rounded = Math.round(acc);
      out[dstRow + dx] = rounded < 0 ? 0 : rounded > 255 ? 255 : rounded;
    }
  }

  return out;
}

/**
 * Resize a 3-channel RGB uint8 buffer matching `cv2.INTER_LINEAR`.
 */
export function resizeBilinearRgb(
  rgb: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  if (srcW === dstW && srcH === dstH) {
    return rgb.slice();
  }
  const out = new Uint8Array(dstW * dstH * 3);
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return out;

  const planX = buildBilinearPlan(srcW, dstW);
  const planY = buildBilinearPlan(srcH, dstH);

  for (let dy = 0; dy < dstH; dy++) {
    const y0Row = planY.idx0[dy] * srcW * 3;
    const y1Row = planY.idx1[dy] * srcW * 3;
    const fy = planY.frac[dy];
    const invFy = 1 - fy;
    const dstRow = dy * dstW * 3;

    for (let dx = 0; dx < dstW; dx++) {
      const x0 = planX.idx0[dx] * 3;
      const x1 = planX.idx1[dx] * 3;
      const fx = planX.frac[dx];
      const invFx = 1 - fx;
      const dstIdx = dstRow + dx * 3;

      for (let c = 0; c < 3; c++) {
        const top = rgb[y0Row + x0 + c] * invFx + rgb[y0Row + x1 + c] * fx;
        const bot = rgb[y1Row + x0 + c] * invFx + rgb[y1Row + x1 + c] * fx;
        out[dstIdx + c] = Math.round(top * invFy + bot * fy);
      }
    }
  }
  return out;
}

/**
 * Build the NCHW `[1, 3, newH, newW]` float32 tensor for the DBNet line detector.
 */
export function buildDetectorTensor(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  maxSide = DETECTOR_MAX_SIDE
): DetectorTensor {
  const effectiveMaxSide = Number.isFinite(maxSide)
    ? Math.min(2048, Math.max(256, Math.round(maxSide)))
    : DETECTOR_MAX_SIDE;
  const rgb = rgbaToRgbWhiteComposite(rgba, width, height);
  const scale = Math.min(effectiveMaxSide / Math.max(width, height), 1.0);
  const newH = Math.max(32, Math.round((height * scale) / 32) * 32);
  const newW = Math.max(32, Math.round((width * scale) / 32) * 32);
  const resized = resizeBilinearRgb(rgb, width, height, newW, newH);

  const planeSize = newH * newW;
  const data = new Float32Array(3 * planeSize);
  const [m0, m1, m2] = DETECTOR_MEAN;
  const [s0, s1, s2] = DETECTOR_STD;
  const inv255 = 1 / 255;

  for (let i = 0, src = 0; i < planeSize; i++, src += 3) {
    data[i] = (resized[src] * inv255 - m0) / s0;
    data[planeSize + i] = (resized[src + 1] * inv255 - m1) / s1;
    data[2 * planeSize + i] = (resized[src + 2] * inv255 - m2) / s2;
  }

  return {
    data,
    width: newW,
    height: newH,
    origWidth: width,
    origHeight: height,
  };
}

/**
 * Preprocess a cropped line RGBA image into normalized `[1, 1, 64, tileW]` tiles
 * for `rec_v6.onnx`. Zero-pads right edge in normalized space when `fixedWidth`
 * is specified.
 */
export function prepareV6Tiles(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  maxTileWidth = V6_DEFAULT_MAX_TILE_WIDTH,
  fixedWidth?: number
): PreparedV6Tiles {
  if (width <= 0 || height <= 0) {
    return { tiles: [], scaledWidth: 0 };
  }

  const rgb = rgbaToRgbWhiteComposite(rgba, width, height);
  const gray = rgbToGrayscaleItu601(rgb, width, height);
  const lightGray = ensureLightBackground(gray, width, height);

  const nw = Math.max(1, Math.round(width * (V6_IMG_HEIGHT / height)));
  const resized = resizePilBilinearGray(lightGray, width, height, nw, V6_IMG_HEIGHT);

  const tileCap = Math.max(1, Math.trunc(fixedWidth ?? maxTileWidth));
  const inv1275 = 1 / 127.5;

  if (nw <= tileCap) {
    const tensorW = fixedWidth !== undefined ? tileCap : nw;
    const data = new Float32Array(V6_IMG_HEIGHT * tensorW);
    for (let y = 0; y < V6_IMG_HEIGHT; y++) {
      const srcRow = y * nw;
      const dstRow = y * tensorW;
      for (let x = 0; x < nw; x++) {
        // (pixel / 255 - 0.5) / 0.5 === pixel / 127.5 - 1
        data[dstRow + x] = resized[srcRow + x] * inv1275 - 1.0;
      }
    }
    return {
      tiles: [
        {
          data,
          width: tensorW,
          contentWidth: nw,
          offsetX: 0,
        },
      ],
      scaledWidth: nw,
    };
  }

  const overlap =
    tileCap <= 1
      ? 0
      : Math.min(Math.max(1, Math.round(tileCap * V6_TILE_OVERLAP_RATIO)), tileCap - 1);
  const stride = Math.max(1, tileCap - overlap);

  const offsets: number[] = [];
  let curr = 0;
  while (curr + tileCap < nw) {
    offsets.push(curr);
    curr += stride;
  }
  offsets.push(nw - tileCap);

  const tiles: RecognitionTile[] = offsets.map((offsetX) => {
    const data = new Float32Array(V6_IMG_HEIGHT * tileCap);
    for (let y = 0; y < V6_IMG_HEIGHT; y++) {
      const srcRow = y * nw + offsetX;
      const dstRow = y * tileCap;
      for (let x = 0; x < tileCap; x++) {
        data[dstRow + x] = resized[srcRow + x] * inv1275 - 1.0;
      }
    }
    return {
      data,
      width: tileCap,
      contentWidth: tileCap,
      offsetX,
    };
  });

  return { tiles, scaledWidth: nw };
}
