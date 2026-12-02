import type { BBox, DetectedLine } from "../types";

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
