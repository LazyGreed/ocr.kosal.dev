import { normalizeKhmer } from "./khnormal";

export const CTC_BLANK_ID = 0;
export const CTC_PAD_ID = 1;
export const CTC_OFFSET = 2;

const DEFAULT_MIN_TEXT_OVERLAP_CHARS = 3;
const DEFAULT_TEXT_OVERLAP_SCAN_CHARS = 256;

export interface CtcDecodeResult {
  text: string;
  /**
   * Uncalibrated confidence score computed as the mean across all `numFrames`
   * frames of `max(softmax(logits[t]))` (matching upstream
   * `decoding_numpy.py:155-161`). Not calibrated to empirical error rate.
   */
  confidence: number;
}

/**
 * Decode a greedy CTC sequence from flat row-major float32 logits `[numFrames, numClasses]`.
 *
 * - Token collapse and decoding run over frames `0 .. validFrames - 1`.
 * - Confidence is computed as `mean(max(softmax(logits[t])))` over ALL `numFrames`
 *   frames (`0 .. numFrames - 1`), matching upstream `decoding_numpy.py:155-161`.
 *   Note: this confidence value is **uncalibrated**.
 */
export function decodeGreedyCtc(
  logits: Float32Array,
  numFrames: number,
  numClasses: number,
  validFrames: number,
  idToToken: readonly string[]
): CtcDecodeResult {
  if (numFrames <= 0 || numClasses <= 0 || logits.length < numFrames * numClasses) {
    return { text: "", confidence: 0 };
  }

  const usedFrames = Math.max(0, Math.min(numFrames, Math.trunc(validFrames)));
  const chars: string[] = [];
  let prevId = -1;
  let probSum = 0;

  for (let t = 0; t < numFrames; t++) {
    const rowOffset = t * numClasses;
    let bestId = 0;
    let bestVal = logits[rowOffset];
    for (let c = 1; c < numClasses; c++) {
      const v = logits[rowOffset + c];
      if (v > bestVal) {
        bestVal = v;
        bestId = c;
      }
    }

    if (t < usedFrames) {
      if (bestId !== prevId) {
        prevId = bestId;
        if (bestId >= CTC_OFFSET) {
          const rawId = bestId - CTC_OFFSET;
          if (rawId < idToToken.length) {
            const token = idToToken[rawId];
            if (token && token !== "<unk>") {
              chars.push(token);
            }
          }
        }
      }
    }

    // max(softmax(row)) = 1 / sum_c exp(row[c] - max(row))
    let denom = 0;
    for (let c = 0; c < numClasses; c++) {
      denom += Math.exp(logits[rowOffset + c] - bestVal);
    }
    probSum += denom > 0 && Number.isFinite(denom) ? 1 / denom : 0;
  }

  const text = normalizeKhmer(chars.join(""));
  const confidence = probSum / numFrames;
  return { text, confidence };
}

interface MatchingBlock {
  a: number;
  b: number;
  size: number;
}

/**
 * Exact Ratcliff/Obershelp `difflib.SequenceMatcher(..., autojunk=False).get_matching_blocks()`
 * port for character-sequence tile seam merging.
 */
function getMatchingBlocks(a: string, b: string): MatchingBlock[] {
  const b2j = new Map<string, number[]>();
  for (let j = 0; j < b.length; j++) {
    const ch = b[j];
    const list = b2j.get(ch);
    if (list) {
      list.push(j);
    } else {
      b2j.set(ch, [j]);
    }
  }

  function findLongestMatch(
    alo: number,
    ahi: number,
    blo: number,
    bhi: number
  ): MatchingBlock {
    let besti = alo;
    let bestj = blo;
    let bestsize = 0;
    let j2len = new Map<number, number>();

    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map<number, number>();
      const indices = b2j.get(a[i]);
      if (indices) {
        for (const j of indices) {
          if (j < blo) continue;
          if (j >= bhi) break;
          const k = (j2len.get(j - 1) ?? 0) + 1;
          newj2len.set(j, k);
          if (k > bestsize) {
            besti = i - k + 1;
            bestj = j - k + 1;
            bestsize = k;
          }
        }
      }
      j2len = newj2len;
    }

    return { a: besti, b: bestj, size: bestsize };
  }

  const queue: Array<[number, number, number, number]> = [[0, a.length, 0, b.length]];
  const blocks: MatchingBlock[] = [];

  while (queue.length > 0) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const { a: i, b: j, size: k } = findLongestMatch(alo, ahi, blo, bhi);
    if (k > 0) {
      blocks.push({ a: i, b: j, size: k });
      if (alo < i && blo < j) {
        queue.push([alo, i, blo, j]);
      }
      if (i + k < ahi && j + k < bhi) {
        queue.push([i + k, ahi, j + k, bhi]);
      }
    }
  }

  blocks.sort((lhs, rhs) => lhs.a - rhs.a || lhs.b - rhs.b);

  const nonAdjacent: MatchingBlock[] = [];
  let i1 = 0;
  let j1 = 0;
  let k1 = 0;
  for (const { a: i2, b: j2, size: k2 } of blocks) {
    if (i1 + k1 === i2 && j1 + k1 === j2) {
      k1 += k2;
    } else {
      if (k1 > 0) {
        nonAdjacent.push({ a: i1, b: j1, size: k1 });
      }
      i1 = i2;
      j1 = j2;
      k1 = k2;
    }
  }
  if (k1 > 0) {
    nonAdjacent.push({ a: i1, b: j1, size: k1 });
  }
  nonAdjacent.push({ a: a.length, b: b.length, size: 0 });
  return nonAdjacent;
}

function looksLikeSeamNoise(prefix: string): boolean {
  if (!prefix) return false;
  const uniqueChars = new Set(prefix).size;
  return uniqueChars <= Math.max(2, Math.floor(prefix.length / 3));
}

function mergeTwoTileTexts(baseText: string, nextText: string): string {
  if (!baseText) return nextText;
  if (!nextText) return baseText;

  const tail = baseText.slice(-DEFAULT_TEXT_OVERLAP_SCAN_CHARS);
  const head = nextText.slice(0, DEFAULT_TEXT_OVERLAP_SCAN_CHARS);
  const blocks = getMatchingBlocks(tail, head);

  let bestSize = 0;
  let bestB = head.length;
  for (const block of blocks) {
    if (block.size < DEFAULT_MIN_TEXT_OVERLAP_CHARS) continue;
    if (block.a + block.size !== tail.length) continue;
    if (block.size > bestSize || (block.size === bestSize && block.b < bestB)) {
      bestSize = block.size;
      bestB = block.b;
    }
  }

  if (bestSize === 0) {
    return baseText + nextText;
  }

  const prefix = head.slice(0, bestB);
  if (bestB > 0 && looksLikeSeamNoise(prefix)) {
    return baseText + nextText.slice(bestB + bestSize);
  }
  return baseText.slice(0, baseText.length - bestSize) + prefix + nextText.slice(bestB);
}

/**
 * Merge overlapping recognizer tile strings into one continuous line string.
 * Exact port of `_merge_with_text_overlap` from `runtime_helpers.py`.
 */
export function mergeOverlappingTileTexts(texts: readonly string[]): string {
  if (texts.length === 0) return "";
  let merged = texts[0];
  for (let i = 1; i < texts.length; i++) {
    merged = mergeTwoTileTexts(merged, texts[i]);
  }
  return merged;
}

function levenshteinDistance<T>(a: readonly T[], b: readonly T[]): number {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;

  // Keep shorter dimension as column array
  const [src, dst] = n >= m ? [a, b] : [b, a];
  const sLen = src.length;
  const dLen = dst.length;

  let prev = new Int32Array(dLen + 1);
  let curr = new Int32Array(dLen + 1);
  for (let j = 0; j <= dLen; j++) prev[j] = j;

  for (let i = 1; i <= sLen; i++) {
    curr[0] = i;
    const sc = src[i - 1];
    for (let j = 1; j <= dLen; j++) {
      const cost = sc === dst[j - 1] ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[dLen];
}

/**
 * Character Error Rate (codepoint-level Levenshtein distance / max(1, refLen)).
 */
export function computeCer(ref: string, hyp: string): number {
  const refUnits = Array.from(ref);
  const hypUnits = Array.from(hyp);
  if (refUnits.length === 0 && hypUnits.length === 0) return 0;
  return levenshteinDistance(refUnits, hypUnits) / Math.max(1, refUnits.length);
}

const KHMER_GRAPHEME_SEGMENTER =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("km", { granularity: "grapheme" })
    : null;

/**
 * Grapheme-cluster Error Rate using `Intl.Segmenter('km', { granularity: 'grapheme' })`.
 */
export function computeGraphemeCer(ref: string, hyp: string): number {
  const segment = (s: string): string[] => {
    if (!KHMER_GRAPHEME_SEGMENTER) return Array.from(s);
    const out: string[] = [];
    for (const part of KHMER_GRAPHEME_SEGMENTER.segment(s)) {
      out.push(part.segment);
    }
    return out;
  };
  const refUnits = segment(ref);
  const hypUnits = segment(hyp);
  if (refUnits.length === 0 && hypUnits.length === 0) return 0;
  return levenshteinDistance(refUnits, hypUnits) / Math.max(1, refUnits.length);
}
