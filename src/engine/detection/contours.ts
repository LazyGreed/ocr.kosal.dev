import * as ClipperNs from "clipper-lib";
import type * as ClipperTypes from "clipper-lib";
import type { BBox, DetectedLine, Point } from "../types";
import { bboxToQuad } from "../preprocessing/rectify";

const ClipperLib: typeof ClipperTypes =
  (ClipperNs as unknown as { default?: typeof ClipperTypes }).default ??
  (ClipperNs as unknown as typeof ClipperTypes);

export interface ContourExtractionOptions {
  thresh?: number;
  boxThresh?: number;
  minSize?: number;
  unclipRatio?: number;
  padXFrac?: number;
  padYFrac?: number;
}

// 8-connected clockwise offsets in image coordinates (x right, y down):
// 0:E, 1:SE, 2:S, 3:SW, 4:W, 5:NW, 6:N, 7:NE
const DX = [1, 1, 0, -1, -1, -1, 0, 1] as const;
const DY = [0, 1, 1, 1, 0, -1, -1, -1] as const;

function directionIndex(fromX: number, fromY: number, toX: number, toY: number): number {
  const dx = toX - fromX;
  const dy = toY - fromY;
  for (let d = 0; d < 8; d++) {
    if (DX[d] === dx && DY[d] === dy) return d;
  }
  return 0;
}

function simplifyCollinear(points: Point[]): Point[] {
  if (points.length <= 2) return points;
  const simplified: Point[] = [];
  const n = points.length;

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const dx1 = Math.sign(curr.x - prev.x);
    const dy1 = Math.sign(curr.y - prev.y);
    const dx2 = Math.sign(next.x - curr.x);
    const dy2 = Math.sign(next.y - curr.y);

    if (dx1 === dx2 && dy1 === dy2) {
      continue;
    }
    simplified.push(curr);
  }

  return simplified.length >= 1 ? simplified : [points[0]];
}

/**
 * Extract outer contours from a binary probability map using Suzuki-Abe (1985)
 * border following with `CHAIN_APPROX_SIMPLE` collinear compression.
 */
export function findOuterContours(
  probMap: Float32Array,
  width: number,
  height: number,
  thresh = 0.3
): Point[][] {
  if (width <= 0 || height <= 0) return [];

  const pw = width + 2;
  const ph = height + 2;
  const grid = new Int32Array(pw * ph);

  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    const dstRow = (y + 1) * pw + 1;
    for (let x = 0; x < width; x++) {
      if (probMap[srcRow + x] > thresh) {
        grid[dstRow + x] = 1;
      }
    }
  }

  let nbd = 1;
  const contours: Point[][] = [];

  for (let y = 1; y <= height; y++) {
    for (let x = 1; x <= width; x++) {
      const idx = y * pw + x;
      const val = grid[idx];
      if (val === 0) continue;

      let isOuter = false;
      let startBgX = 0;
      let startBgY = 0;

      if (val === 1 && grid[idx - 1] === 0) {
        isOuter = true;
        nbd += 1;
        startBgX = x - 1;
        startBgY = y;
      } else if (val >= 1 && grid[idx + 1] === 0) {
        isOuter = false;
        nbd += 1;
        startBgX = x + 1;
        startBgY = y;
      } else {
        continue;
      }

      // Step 3.1: Search clockwise from startBg for first non-zero neighbor
      const d0 = directionIndex(x, y, startBgX, startBgY);
      let firstX = -1;
      let firstY = -1;
      for (let k = 0; k < 8; k++) {
        const d = (d0 + k) & 7;
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (grid[ny * pw + nx] !== 0) {
          firstX = nx;
          firstY = ny;
          break;
        }
      }

      if (firstX < 0) {
        // Isolated single pixel
        grid[idx] = -nbd;
        if (isOuter) {
          contours.push([{ x: x - 1, y: y - 1 }]);
        }
        continue;
      }

      const traced: Point[] = [];
      let prevX = firstX;
      let prevY = firstY;
      let currX = x;
      let currY = y;

      const maxSteps = pw * ph * 4;
      for (let step = 0; step < maxSteps; step++) {
        traced.push({ x: currX - 1, y: currY - 1 });

        const dStart = directionIndex(currX, currY, prevX, prevY);
        let nextX = -1;
        let nextY = -1;
        let eastCheckedZero = false;

        // Step 3.3: Search counterclockwise starting just after dStart
        for (let k = 1; k <= 8; k++) {
          const d = (dStart - k + 8) & 7;
          const nx = currX + DX[d];
          const ny = currY + DY[d];
          const nVal = grid[ny * pw + nx];
          if (d === 0 && nVal === 0) {
            eastCheckedZero = true;
          }
          if (nVal !== 0) {
            nextX = nx;
            nextY = ny;
            break;
          }
        }

        // Step 3.4: Mark border label
        const currIdx = currY * pw + currX;
        if (eastCheckedZero) {
          grid[currIdx] = -nbd;
        } else if (grid[currIdx] === 1) {
          grid[currIdx] = nbd;
        }

        if (nextX < 0) break;
        if (nextX === x && nextY === y && currX === firstX && currY === firstY) {
          break;
        }

        prevX = currX;
        prevY = currY;
        currX = nextX;
        currY = nextY;
      }

      if (isOuter && traced.length > 0) {
        contours.push(simplifyCollinear(traced));
      }
    }
  }

  return contours;
}

/** Shoelace polygon area matching `cv2.contourArea`. */
export function contourArea(contour: readonly Point[]): number {
  const n = contour.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p1 = contour[i];
    const p2 = contour[(i + 1) % n];
    sum += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(sum) * 0.5;
}

/** Closed polygon perimeter matching `cv2.arcLength(contour, True)`. */
export function contourPerimeter(contour: readonly Point[]): number {
  const n = contour.length;
  if (n < 2) return 0;
  let len = 0;
  for (let i = 0; i < n; i++) {
    const p1 = contour[i];
    const p2 = contour[(i + 1) % n];
    len += Math.hypot(p2.x - p1.x, p2.y - p1.y);
  }
  return len;
}

function drawBresenhamLine(
  mask: Uint8Array,
  maskW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  let cx = x0;
  let cy = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  for (;;) {
    mask[cy * maskW + cx] = 1;
    if (cx === x1 && cy === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
}

/**
 * Compute mean probability inside the scanline-filled polygon mask
 * (including boundary edges, matching `cv2.drawContours(..., -1)` + `cv2.mean`).
 */
export function computeContourMeanScore(
  contour: readonly Point[],
  xMin: number,
  yMin: number,
  boxW: number,
  boxH: number,
  probMap: Float32Array,
  probW: number
): number {
  const maskW = boxW + 1;
  const maskH = boxH + 1;
  const mask = new Uint8Array(maskW * maskH);
  const n = contour.length;

  for (let i = 0; i < n; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % n];
    drawBresenhamLine(
      mask,
      maskW,
      a.x - xMin,
      a.y - yMin,
      b.x - xMin,
      b.y - yMin
    );
  }

  const intersections: number[] = [];
  for (let y = 0; y < maskH; y++) {
    intersections.length = 0;
    const gy = y + yMin;
    for (let i = 0; i < n; i++) {
      const p1 = contour[i];
      const p2 = contour[(i + 1) % n];
      const y1 = p1.y;
      const y2 = p2.y;
      if ((y1 <= gy && y2 > gy) || (y2 <= gy && y1 > gy)) {
        const xInt = p1.x + ((gy - y1) * (p2.x - p1.x)) / (y2 - y1);
        intersections.push(xInt - xMin);
      }
    }
    if (intersections.length >= 2) {
      intersections.sort((a, b) => a - b);
      const rowOffset = y * maskW;
      for (let k = 0; k + 1 < intersections.length; k += 2) {
        const xStart = Math.max(0, Math.ceil(intersections[k]));
        const xEnd = Math.min(boxW, Math.floor(intersections[k + 1]));
        for (let x = xStart; x <= xEnd; x++) {
          mask[rowOffset + x] = 1;
        }
      }
    }
  }

  let sum = 0;
  let count = 0;
  for (let y = 0; y < maskH; y++) {
    const maskRow = y * maskW;
    const probRow = (yMin + y) * probW + xMin;
    for (let x = 0; x < maskW; x++) {
      if (mask[maskRow + x] !== 0) {
        sum += probMap[probRow + x];
        count += 1;
      }
    }
  }

  return count > 0 ? sum / count : 0;
}

/**
 * Expand a resized-space contour using DBNet Vatti clipping (`d = area * ratio / perimeter`)
 * via `clipper-lib` and clamp to `[0, origW] x [0, origH]`.
 */
export function unclipContourToBBox(
  contour: readonly Point[],
  unclipRatio: number,
  scaleW: number,
  scaleH: number,
  origW: number,
  origH: number
): BBox | null {
  const areaResized = contourArea(contour);
  const perimeterResized = contourPerimeter(contour);
  if (perimeterResized <= 0) return null;

  const area = areaResized * scaleW * scaleH;
  const perimeter = perimeterResized * ((scaleW + scaleH) / 2.0);
  const distance = (area * unclipRatio) / perimeter;
  if (!Number.isFinite(distance) || distance <= 0) return null;

  const path: ClipperTypes.Path = contour.map((p) => ({
    X: Math.round(p.x * scaleW),
    Y: Math.round(p.y * scaleH),
  }));

  const co = new ClipperLib.ClipperOffset();
  co.AddPath(path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const solution: ClipperTypes.Paths = [];
  co.Execute(solution, distance);

  if (!solution || solution.length === 0 || solution[0].length === 0) {
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of solution[0]) {
    if (pt.X < minX) minX = pt.X;
    if (pt.Y < minY) minY = pt.Y;
    if (pt.X > maxX) maxX = pt.X;
    if (pt.Y > maxY) maxY = pt.Y;
  }

  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(origW, Math.ceil(maxX));
  const y1 = Math.min(origH, Math.ceil(maxY));

  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const MAX_PAD_X = 32;
export const MAX_PAD_Y = 18;

function padBBox(
  bbox: BBox,
  origW: number,
  origH: number,
  padXFrac: number,
  padYFrac: number
): BBox {
  if (padXFrac <= 0 && padYFrac <= 0) return bbox;
  const px =
    padXFrac > 0 ? Math.min(MAX_PAD_X, Math.round(bbox.h * padXFrac)) : 0;
  const py =
    padYFrac > 0 ? Math.min(MAX_PAD_Y, Math.round(bbox.h * padYFrac)) : 0;
  const x0 = Math.max(0, bbox.x - px);
  const y0 = Math.max(0, bbox.y - py);
  const x1 = Math.min(origW, bbox.x + bbox.w + px);
  const y1 = Math.min(origH, bbox.y + bbox.h + py);
  if (x1 > x0 && y1 > y0) {
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  return bbox;
}

/**
 * Expand detected line boxes proportionally to line height (capped at
 * `MAX_PAD_X` / `MAX_PAD_Y`) and clamp to `[0, origW] x [0, origH]`.
 */
export function applyProportionalPadding(
  lines: readonly DetectedLine[],
  origW: number,
  origH: number,
  padXFrac: number,
  padYFrac: number
): DetectedLine[] {
  if (padXFrac <= 0 && padYFrac <= 0) return [...lines];
  return lines.map((line) => {
    const padded = padBBox(line.bbox, origW, origH, padXFrac, padYFrac);
    if (padded === line.bbox) return line;
    return {
      ...line,
      bbox: padded,
      quad: bboxToQuad(padded),
    };
  });
}

/**
 * Postprocess a DBNet probability map `[probH, probW]` into unclipped `DetectedLine`s
 * in original image space.
 */
export function postprocessDbNetProbMap(
  probMap: Float32Array,
  probW: number,
  probH: number,
  origW: number,
  origH: number,
  options: ContourExtractionOptions = {}
): DetectedLine[] {
  const thresh = options.thresh ?? 0.3;
  const boxThresh = options.boxThresh ?? 0.5;
  const minSize = options.minSize ?? 3;
  const unclipRatio = options.unclipRatio ?? 3.0;
  const padXFrac = options.padXFrac ?? 0;
  const padYFrac = options.padYFrac ?? 0;

  const contours = findOuterContours(probMap, probW, probH, thresh);
  const scaleW = origW / probW;
  const scaleH = origH / probH;

  const detected: DetectedLine[] = [];
  let idx = 0;

  for (const contour of contours) {
    let xMin = Infinity;
    let yMin = Infinity;
    let xMax = -Infinity;
    let yMax = -Infinity;
    for (const pt of contour) {
      if (pt.x < xMin) xMin = pt.x;
      if (pt.y < yMin) yMin = pt.y;
      if (pt.x > xMax) xMax = pt.x;
      if (pt.y > yMax) yMax = pt.y;
    }

    const boxW = xMax - xMin;
    const boxH = yMax - yMin;
    if (Math.min(boxW, boxH) < minSize) {
      continue;
    }

    const score = computeContourMeanScore(
      contour,
      xMin,
      yMin,
      boxW,
      boxH,
      probMap,
      probW
    );
    if (score < boxThresh) {
      continue;
    }

    const bbox = unclipContourToBBox(
      contour,
      unclipRatio,
      scaleW,
      scaleH,
      origW,
      origH
    );
    if (!bbox) continue;

    const finalBBox =
      padXFrac > 0 || padYFrac > 0
        ? padBBox(bbox, origW, origH, padXFrac, padYFrac)
        : bbox;

    detected.push({
      id: `line-${idx++}`,
      bbox: finalBBox,
      quad: bboxToQuad(finalBBox),
      score,
    });
  }

  return detected;
}
