import type { BBox, DetectedLine } from "../types";
import { bboxToQuad } from "../preprocessing/rectify";

function computeMedian(values: number[]): number {
  if (values.length === 0) return 20.0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Sort bounding boxes into top-to-bottom, left-to-right reading order.
 * Exact port of `sort_boxes_reading_order` from `detector_backends.py`.
 */
export function sortItemsReadingOrder<T>(
  items: readonly T[],
  getBBox: (item: T) => BBox
): T[] {
  if (items.length === 0) return [];

  const withBox = items.map((item) => ({ item, box: getBBox(item) }));
  withBox.sort((a, b) => {
    const cyA = a.box.y + a.box.h / 2;
    const cyB = b.box.y + b.box.h / 2;
    return cyA - cyB;
  });

  const heights = withBox.map((e) => e.box.h).filter((h) => h > 0);
  const medianH = computeMedian(heights);
  const yTolerance = Math.max(4.0, medianH * 0.7);

  const lines: Array<Array<{ item: T; box: BBox }>> = [];
  let currentLine: Array<{ item: T; box: BBox }> = [withBox[0]];

  for (let i = 1; i < withBox.length; i++) {
    const entry = withBox[i];
    let cySum = 0;
    for (const member of currentLine) {
      cySum += member.box.y + member.box.h / 2;
    }
    const avgCenterY = cySum / currentLine.length;
    const centerY = entry.box.y + entry.box.h / 2;

    if (Math.abs(centerY - avgCenterY) <= yTolerance) {
      currentLine.push(entry);
    } else {
      lines.push(currentLine);
      currentLine = [entry];
    }
  }
  lines.push(currentLine);

  const flattened: T[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.box.x - b.box.x);
    for (const entry of line) {
      flattened.push(entry.item);
    }
  }
  return flattened;
}

export function sortBoxesReadingOrder(boxes: readonly BBox[]): BBox[] {
  return sortItemsReadingOrder(boxes, (b) => b);
}

export function sortLinesReadingOrder(lines: readonly DetectedLine[]): DetectedLine[] {
  return sortItemsReadingOrder(lines, (l) => l.bbox);
}

/**
 * Absorb nested/contained fragment boxes (e.g. stray inner glyph/subscript
 * contours strictly inside a larger headline box) into their containing parent.
 */
function absorbNestedFragmentLines(lines: readonly DetectedLine[]): DetectedLine[] {
  if (lines.length <= 1) return [...lines];

  const entries = lines
    .map((line, index) => {
      const { x, y, w, h } = line.bbox;
      return {
        line,
        index,
        orig: line.bbox,
        area: Math.max(0, w) * Math.max(0, h),
        x0: x,
        y0: y,
        x1: x + w,
        y1: y + h,
        score: line.score,
        merged: false,
        absorbed: false,
      };
    })
    .sort((a, b) => b.area - a.area || a.index - b.index);

  for (let c = 0; c < entries.length; c++) {
    const child = entries[c];
    if (child.area <= 0) continue;

    let bestParent: (typeof entries)[number] | null = null;
    let bestInterArea = -1;

    for (let p = 0; p < c; p++) {
      const parent = entries[p];
      if (parent.absorbed) continue;
      if (child.area >= 0.35 * parent.area) continue;

      const ix0 = Math.max(parent.orig.x, child.orig.x);
      const iy0 = Math.max(parent.orig.y, child.orig.y);
      const ix1 = Math.min(parent.orig.x + parent.orig.w, child.orig.x + child.orig.w);
      const iy1 = Math.min(parent.orig.y + parent.orig.h, child.orig.y + child.orig.h);
      if (ix1 <= ix0 || iy1 <= iy0) continue;

      const interArea = (ix1 - ix0) * (iy1 - iy0);
      if (interArea < 0.75 * child.area) continue;

      if (interArea > bestInterArea) {
        bestParent = parent;
        bestInterArea = interArea;
      }
    }

    if (bestParent) {
      bestParent.x0 = Math.min(bestParent.x0, child.x0);
      bestParent.y0 = Math.min(bestParent.y0, child.y0);
      bestParent.x1 = Math.max(bestParent.x1, child.x1);
      bestParent.y1 = Math.max(bestParent.y1, child.y1);
      bestParent.score = Math.max(bestParent.score, child.score);
      bestParent.merged = true;
      child.absorbed = true;
    }
  }

  return entries
    .filter((entry) => !entry.absorbed)
    .map((entry) => {
      if (!entry.merged) return entry.line;
      const bbox: BBox = {
        x: entry.x0,
        y: entry.y0,
        w: entry.x1 - entry.x0,
        h: entry.y1 - entry.y0,
      };
      return {
        ...entry.line,
        bbox,
        quad: bboxToQuad(bbox),
        score: entry.score,
      };
    });
}

/**
 * Merge small isolated mark boxes (e.g. detached Khmer coeng subscripts) and
 * nested fragment boxes into their nearest qualifying parent line before sorting
 * in reading order.
 */
export function mergeOrphanMarkLines(lines: readonly DetectedLine[]): DetectedLine[] {
  const deduped = absorbNestedFragmentLines(lines);
  if (deduped.length <= 1) {
    return sortLinesReadingOrder(deduped);
  }

  const heights = deduped.map((l) => l.bbox.h).filter((h) => h > 0);
  const medianH = computeMedian(heights);
  const heightThreshold = 0.52 * medianH;

  const parents: Array<{
    line: DetectedLine;
    orig: BBox;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    score: number;
    merged: boolean;
  }> = [];
  const orphans: DetectedLine[] = [];

  for (const line of deduped) {
    if (line.bbox.h > heightThreshold) {
      const { x, y, w, h } = line.bbox;
      parents.push({
        line,
        orig: line.bbox,
        x0: x,
        y0: y,
        x1: x + w,
        y1: y + h,
        score: line.score,
        merged: false,
      });
    } else {
      orphans.push(line);
    }
  }

  if (parents.length === 0 || orphans.length === 0) {
    return sortLinesReadingOrder(deduped);
  }

  const unmergedOrphans: DetectedLine[] = [];

  for (const orphan of orphans) {
    const ob = orphan.bbox;
    const ox0 = ob.x;
    const oy0 = ob.y;
    const ox1 = ob.x + ob.w;
    const oy1 = ob.y + ob.h;
    const orphanCenterX = ob.x + ob.w / 2;

    let bestParent: (typeof parents)[number] | null = null;
    let bestVGap = Infinity;
    let bestHOverlap = -1;

    for (const parent of parents) {
      const pb = parent.orig;
      if (ob.w > 0.45 * pb.w) continue;

      const px0 = pb.x;
      const py0 = pb.y;
      const px1 = pb.x + pb.w;
      const py1 = pb.y + pb.h;

      const hOverlap = Math.max(0, Math.min(px1, ox1) - Math.max(px0, ox0));
      const horizMatch =
        hOverlap >= 0.5 * ob.w ||
        (orphanCenterX >= px0 - 4 && orphanCenterX <= px1 + 4);
      if (!horizMatch) continue;

      const vGap = Math.max(0, Math.max(py0, oy0) - Math.min(py1, oy1));
      if (vGap > Math.max(8, 0.5 * pb.h)) continue;

      if (vGap < bestVGap || (vGap === bestVGap && hOverlap > bestHOverlap)) {
        bestParent = parent;
        bestVGap = vGap;
        bestHOverlap = hOverlap;
      }
    }

    if (bestParent) {
      bestParent.x0 = Math.min(bestParent.x0, ox0);
      bestParent.y0 = Math.min(bestParent.y0, oy0);
      bestParent.x1 = Math.max(bestParent.x1, ox1);
      bestParent.y1 = Math.max(bestParent.y1, oy1);
      bestParent.score = Math.max(bestParent.score, orphan.score);
      bestParent.merged = true;
    } else {
      unmergedOrphans.push(orphan);
    }
  }

  const mergedLines: DetectedLine[] = parents.map((parent) => {
    if (!parent.merged) return parent.line;
    const bbox: BBox = {
      x: parent.x0,
      y: parent.y0,
      w: parent.x1 - parent.x0,
      h: parent.y1 - parent.y0,
    };
    return {
      ...parent.line,
      bbox,
      quad: bboxToQuad(bbox),
      score: parent.score,
    };
  });

  return sortLinesReadingOrder([...mergedLines, ...unmergedOrphans]);
}
