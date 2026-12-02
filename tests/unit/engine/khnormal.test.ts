import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  cleanLabelText,
  isLabelClean,
  khnormal,
  normalizeKhmer,
} from "../../../src/engine/decoding/khnormal";

interface KhnormalVector {
  input: string;
  khnormal: string;
  normalize: string;
}

const goldenPath = path.resolve(process.cwd(), "tests/fixtures/parity-golden.json");
const golden = JSON.parse(fs.readFileSync(goldenPath, "utf8")) as {
  khnormal_vectors: KhnormalVector[];
};

describe("khnormal & cleanLabelText", () => {
  it("matches all 17 golden vectors from parity-golden.json", () => {
    expect(golden.khnormal_vectors).toHaveLength(17);
    for (const vec of golden.khnormal_vectors) {
      expect(khnormal(vec.input)).toBe(vec.khnormal);
      expect(normalizeKhmer(vec.input)).toBe(vec.normalize);
    }
  });

  it("strips invisible format characters and collapses non-ASCII spaces", () => {
    expect(cleanLabelText("  ភាសា\u200bខ្មែរ  ")).toBe("  ភាសាខ្មែរ  ");
    expect(cleanLabelText("\u200d\u200c\ufeff\u00adHello\t\n  World\u3000")).toBe(
      "Hello World"
    );
    expect(cleanLabelText("plain   ascii   spaces")).toBe("plain   ascii   spaces");
    expect(isLabelClean("clean text  ok")).toBe(true);
    expect(isLabelClean("dirty\u200btext")).toBe(false);
    expect(isLabelClean("\u00a0leading nbsp")).toBe(false);
  });

  it("handles coeng reordering, strong/weak shifter rules, and Middle Khmer xhm", () => {
    // Coeng ro swapped after another coeng
    expect(khnormal("\u179f\u17d2\u179a\u17d2\u178f")).toBe("\u179f\u17d2\u178f\u17d2\u179a");
    // Coeng da -> coeng ta
    expect(khnormal("\u1798\u17d2\u178a\u17b6\u1799")).toBe("\u1798\u17d2\u178f\u17b6\u1799");
    // Strong base + u before above vowel -> triisap
    expect(khnormal("\u1780\u17bb\u17b7")).toBe("\u1780\u17ca\u17b7");
    // Weak base + u before above vowel -> muusikatoan
    expect(khnormal("\u1794\u17bb\u17b7")).toBe("\u1794\u17c9\u17b7");
    // oe + aa -> au + ii
    expect(khnormal("\u1780\u17be\u17b6")).toBe("\u1780\u17c4\u17b8");
    // xhm Middle Khmer final coeng preservation
    expect(khnormal("\u1780\u17b6\u17d2\u179a", "xhm")).toBe(
      "\u1780\u17d2\u179a\u17b6\u200d"
    );
  });
});
