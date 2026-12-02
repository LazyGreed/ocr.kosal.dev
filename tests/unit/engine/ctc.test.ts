import { describe, expect, it } from "vitest";
import {
  CTC_BLANK_ID,
  CTC_OFFSET,
  CTC_PAD_ID,
  computeCer,
  computeGraphemeCer,
  decodeGreedyCtc,
  mergeOverlappingTileTexts,
} from "../../../src/engine/decoding/ctc";

describe("CTC decoding, overlap merging, and CER", () => {
  it("exposes expected CTC constants and decodes with collapse + <unk> stripping + full-frame confidence", () => {
    expect(CTC_BLANK_ID).toBe(0);
    expect(CTC_PAD_ID).toBe(1);
    expect(CTC_OFFSET).toBe(2);

    const idToToken = ["<unk>", "A", "B", "C"];
    const numClasses = 6; // 0: blank, 1: pad, 2: <unk>, 3: A, 4: B, 5: C
    const numFrames = 7;
    // Frames: [A, A, blank, A, <unk>, B, C(padded tail)]
    const seq = [3, 3, 0, 3, 2, 4, 5];
    const logits = new Float32Array(numFrames * numClasses);
    for (let t = 0; t < numFrames; t++) {
      logits[t * numClasses + seq[t]] = 4.0;
    }

    // validFrames = 6 excludes frame 6 ('C') from decoded text,
    // while confidence averages over ALL numFrames = 7 frames.
    const decoded = decodeGreedyCtc(logits, numFrames, numClasses, 6, idToToken);
    expect(decoded.text).toBe("AAB");

    const expectedMaxSoftmax = Math.exp(4) / (Math.exp(4) + (numClasses - 1));
    expect(decoded.confidence).toBeCloseTo(expectedMaxSoftmax, 5);
  });

  it("merges overlapping tile texts matching Python _merge_with_text_overlap", () => {
    expect(mergeOverlappingTileTexts([])).toBe("");
    expect(mergeOverlappingTileTexts(["Hello"])).toBe("Hello");
    expect(
      mergeOverlappingTileTexts(["BANK STATEMENT REF #1234", "REF #1234 AMOUNT $99"])
    ).toBe("BANK STATEMENT REF #1234 AMOUNT $99");

    // Seam noise prefix before overlap should be dropped
    expect(mergeOverlappingTileTexts(["ABCDEFGH", "iiiEFGHIJKL"])).toBe("ABCDEFGHIJKL");

    // Real non-noise prefix before overlap should be preserved before overlap
    expect(mergeOverlappingTileTexts(["ABCDEF", "XYZDEFGHI"])).toBe("ABCXYZDEFGHI");

    // No overlap -> concatenate
    expect(mergeOverlappingTileTexts(["ABC", "DEF"])).toBe("ABCDEF");
  });

  it("computes codepoint CER and Khmer grapheme-cluster CER", () => {
    expect(computeCer("hello", "hello")).toBe(0);
    expect(computeCer("hello", "helo")).toBeCloseTo(0.2, 6);
    expect(computeGraphemeCer("hello", "hello")).toBe(0);

    // Khmer cluster "ស្ត្រី" is 1 grapheme cluster (6 codepoints)
    const ref = "ស្ត្រី";
    const hyp = "ក្ត្រី";
    expect(computeCer(ref, hyp)).toBeCloseTo(1 / 6, 5);
    expect(computeGraphemeCer(ref, hyp)).toBe(1);
  });
});
