/**
 * Khmer character-order normalisation and label-text cleanup.
 *
 * Core logic from:
 *   https://github.com/sillsdev/khmer-character-specification/blob/master/python/scripts/khnormal
 * Copyright (c) 2021-2024, SIL Global. Licensed under MIT.
 *
 * Ported from upstream fintech-ocr:
 *   - fintech_ocr/recognition/khnormal.py
 *   - fintech_ocr/shared/label_text.py
 */

export const enum Cats {
  Other = 0,
  Base = 1,
  Robat = 2,
  Coeng = 3,
  Shift = 4,
  Z = 5,
  VPre = 6,
  VB = 7,
  VA = 8,
  VPost = 9,
  MS = 10,
  MF = 11,
  ZFCoeng = 12,
}

function repeatCat(cat: Cats, count: number): Cats[] {
  return Array.from({ length: count }, () => cat);
}

const CATEGORIES: readonly Cats[] = [
  ...repeatCat(Cats.Base, 35), // 1780-17A2
  ...repeatCat(Cats.Other, 2), // 17A3-17A4
  ...repeatCat(Cats.Base, 15), // 17A5-17B3
  ...repeatCat(Cats.Other, 2), // 17B4-17B5
  Cats.VPost, // 17B6
  ...repeatCat(Cats.VA, 4), // 17B7-17BA
  ...repeatCat(Cats.VB, 3), // 17BB-17BD
  ...repeatCat(Cats.VPre, 8), // 17BE-17C5
  Cats.MS, // 17C6
  ...repeatCat(Cats.MF, 2), // 17C7-17C8
  ...repeatCat(Cats.Shift, 2), // 17C9-17CA
  Cats.MS, // 17CB
  Cats.Robat, // 17CC
  ...repeatCat(Cats.MS, 5), // 17CD-17D1
  Cats.Coeng, // 17D2
  Cats.MS, // 17D3
  ...repeatCat(Cats.Other, 9), // 17D4-17DC
  Cats.MS, // 17DD
];

function stripVerbose(pattern: string): string {
  return pattern.replace(/#[^\n]*/g, "").replace(/\s+/g, "");
}

function buildKhres(): Record<string, string> {
  let khres: Record<string, string> = {
    B: "[\u1780-\u17a2\u17a5-\u17b3\u25cc]",
    NonRo: "[\u1780-\u1799\u179b-\u17a2\u17a5-\u17b3]",
    NonBA: "[\u1780-\u1793\u1795-\u17a2\u17a5-\u17b3]",
    S1: "[\u1780-\u1783\u1785-\u1788\u178a-\u178d\u178f-\u1792\u1795-\u1797\u179e-\u17a0\u17a2]",
    S2: "[\u1784\u1780\u178e\u1793\u1794\u1798-\u179d\u17a1\u17a3-\u17b3]",
    VA: "(?:[\u17b7-\u17ba\u17be\u17bf\u17dd]|\u17b6\u17c6)",
    VAX: "(?:[\u17c1-\u17c5]?{VA})",
    VAS: "(?:{VA}|[\u17c1-\u17c3]?\u17d0)",
    VASX: "(?:{VAX}|[\u17c1-\u17c3]?\u17d0)",
    VB: "(?:[\u17c1-\u17c3]?[\u17bb-\u17bd])",
    STRONG: stripVerbose(`
      {S1}\u17cc?                 # series 1 robat?
      (?:\u17d2{NonBA}            # nonba coengs
         (?:\u17d2{NonBA})?)?
      | {NonBA}\u17cc?            # nonba robat?
      (?:  \u17d2{S1}             # series 1 coeng
           (?:\u17d2{NonBA})?     #   + any nonba coeng
         | \u17d2{NonBA}\u17d2{S1} # nonba coeng + series 1 coeng
      )
    `),
    NSTRONG: stripVerbose(`
      (?:{S2}\u17cc?(?:\u17d2{S2}(?:\u17d2{S2})?)? # Series 2 + series 2 coengs
         |\u1794\u17cc?(?:{COENG}(?:{COENG})?)?    # or ba with any coeng
         |{B}\u17cc?(?:\u17d2{NonRo}\u17d2\u1794   # or ba coeng
                      |\u17d2\u1794(?:\u17d2{B})))
    `),
    COENG: "(?:(?:\u17d2{NonRo})?\u17d2{B})",
    FCOENG: "(?:\u200d(?:\u17d2{NonRo})+)",
    SHIFT: stripVerbose(`
      (?:  (?<={STRONG}) \u17ca\u200c (?={VA})     # strong + triisap held up
         | (?<={NSTRONG})\u17c9\u200c (?={VAS})    # weak + muusikatoan held up
         | [\u17c9\u17ca]                          # any shifter
      )
    `),
    SHIFTX: stripVerbose(`
      (?:(?<={STRONG}) \u17ca\u200c (?={VAX})      # strong + triisap held up
        | (?<={NSTRONG})\u17c9\u200c (?={VASX})    # weak + muusikatoan held up
        | [\u17c9\u17ca]                           # any shifter
      )
    `),
    V: "[\u17b6-\u17c5]?",
    VX:
      "(?:\u17c1[\u17bc\u17bd]?[\u17b7\u17b9\u17ba]?|" +
      "[\u17c2\u17c3]?[\u17bc\u17bd]?[\u17b7-\u17ba]\u17b6|" +
      "[\u17c2\u17c3]?[\u17bb-\u17bd]?\u17b6|\u17be[\u17bc\u17bd]?\u17b6?|" +
      "[\u17c1-\u17c5]?\u17bb(?![\u17d0\u17dd])|" +
      "[\u17bf\u17c0]|[\u17c2-\u17c5]?[\u17bc\u17bd]?[\u17b7-\u17ba]?)",
    MS: stripVerbose(`
      (?:(?:  [\u17c6\u17cb\u17cd-\u17cf\u17d1\u17d3]   # follows anything
             | (?<!\u17bb) [\u17d0\u17dd])               # not after -u
         [\u17c6\u17cb\u17cd-\u17d1\u17d3\u17dd]?        # And an optional second
      )
    `),
    MSX: stripVerbose(`
      (?:(?:  [\u17c6\u17cb\u17cd-\u17cf\u17d1\u17d3]   # follows anything
             | (?<!\u17bb [\u17b6\u17c4\u17c5]?)         # blocking -u sequence
             [\u17d0\u17dd])                             # for these modifiers
         [\u17c6\u17cb\u17cd-\u17d1\u17d3\u17dd]?        # And an optional second
      )
    `),
  };

  for (let i = 0; i < 3; i++) {
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(khres)) {
      next[k] = v.replace(/\{([A-Z0-9]+)\}/g, (match, key: string) =>
        key in khres ? khres[key] : match
      );
    }
    khres = next;
  }
  return khres;
}

const KHRES = buildKhres();

const RE_STRONG_U = new RegExp(
  `((?:${KHRES.STRONG})[\u17c1-\u17c5]?)\u17bb(?=${KHRES.VA}|\u17d0)`,
  "g"
);
const RE_NSTRONG_U = new RegExp(
  `((?:${KHRES.NSTRONG})[\u17c1-\u17c5]?)\u17bb(?=${KHRES.VA}|\u17d0)`,
  "g"
);

// Label cleanup regexes (from fintech_ocr/shared/label_text.py)
const INVISIBLE_RE =
  /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
const OTHER_SPACE =
  "\\t\\n\\v\\f\\r\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const SPACE_RUN_RE = new RegExp(
  `(?<! ) *[${OTHER_SPACE}][ ${OTHER_SPACE}]*`,
  "g"
);

/**
 * Strip invisible format marks (ZWSP, ZWNJ, ZWJ, bidi marks, BOM, soft hyphen)
 * and collapse non-ASCII / control whitespace runs, trimming edge runs.
 * Preserves plain ASCII spaces untouched.
 */
export function cleanLabelText(text: string): string {
  let cleaned = text;
  if (/[^\x00-\x7f]/.test(cleaned)) {
    cleaned = cleaned.replace(INVISIBLE_RE, "");
  }
  return cleaned.replace(SPACE_RUN_RE, (match, offset: number, source: string) =>
    offset === 0 || offset + match.length === source.length ? "" : " "
  );
}

export function isLabelClean(text: string): boolean {
  return cleanLabelText(text) === text;
}

function charCat(ch: string): Cats {
  const o = ch.codePointAt(0) ?? 0;
  if (o >= 0x1780 && o <= 0x17dd) {
    return CATEGORIES[o - 0x1780];
  }
  if (o === 0x200c) return Cats.Z;
  if (o === 0x200d) return Cats.ZFCoeng;
  return Cats.Other;
}

function lunar(full: string, g1: string | undefined, g2: string, base: number): string {
  const tens = g1 ? g1.charCodeAt(0) - 0x17e0 : 0;
  const ones = g2.charCodeAt(0) - 0x17e0;
  const v = tens * 10 + ones;
  if (v > 15) return full;
  return String.fromCharCode(v + base);
}

function normalizeSyllable(cluster: string): string {
  let replaces = cluster;
  // 1. Collapse repeated coengs/joiners
  replaces = replaces.replace(/(\u200d?\u17d2)[\u17d2\u200c\u200d]+/g, "$1");
  // 2. oe + aa -> au + ii
  replaces = replaces.replace(/\u17be\u17b6/g, "\u17c4\u17b8");
  // 3. e + (below vowel)? + ii -> oe + (below vowel)?
  replaces = replaces.replace(/\u17c1([\u17bb-\u17bd]?)\u17b8/g, "\u17be$1");
  // 4. e + (below vowel)? + aa -> au + (below vowel)?
  replaces = replaces.replace(/\u17c1([\u17bb-\u17bd]?)\u17b6/g, "\u17c4$1");
  // 5. oe + u -> u + oe
  replaces = replaces.replace(/(\u17be)(\u17bb)/g, "$2$1");
  // 6. Strong base + -u before above-vowel -> triisap
  replaces = replaces.replace(RE_STRONG_U, "$1\u17ca");
  // 7. Weak base + -u before above-vowel -> muusikatoan
  replaces = replaces.replace(RE_NSTRONG_U, "$1\u17c9");
  // 8. coeng-ro followed by another coeng -> swap
  replaces = replaces.replace(/(\u17d2\u179a)(\u17d2[\u1780-\u17b3])/g, "$2$1");
  // 9. coeng-da -> coeng-ta
  replaces = replaces.replace(/(\u17d2)\u178a/g, "$1\u178f");
  // 10. Lunar waxing/waning ligatures (U+19E0..U+19FF)
  replaces = replaces.replace(
    /(\u17e1?)([\u17e0-\u17e9])\u17d2\u17d4/g,
    (full, g1: string, g2: string) => lunar(full, g1, g2, 0x19e0)
  );
  // 11. Lunar waning ligatures
  replaces = replaces.replace(
    /\u17d4\u17d2(\u17e1?)([\u17e0-\u17e9])/g,
    (full, g1: string, g2: string) => lunar(full, g1, g2, 0x19f0)
  );
  // 12. khan + coeng + khan -> U+19F0
  replaces = replaces.replace(/\u17d4\u17d2\u17d4/g, "\u19f0");
  return replaces;
}

/**
 * Return Khmer-normalised string without fixing or marking errors.
 * Exact port of SIL Global's `khnormal`.
 */
export function khnormal(txt: string, lang = "km"): string {
  let input = txt;
  if (lang === "xhm") {
    input = input.replace(/([\u17b6-\u17c5]\u17d2)/g, "\u200d$1");
  }

  const chars = Array.from(input);
  const charcats: Cats[] = chars.map(charCat);

  for (let i = 1; i < charcats.length; i++) {
    if (
      (chars[i - 1] === "\u200d" || chars[i - 1] === "\u17d2") &&
      (charcats[i] === Cats.Base || charcats[i] === Cats.Coeng)
    ) {
      charcats[i] = charcats[i - 1];
    }
  }

  let i = 0;
  const res: string[] = [];
  while (i < charcats.length) {
    if (charcats[i] !== Cats.Base) {
      res.push(chars[i]);
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < charcats.length && charcats[j] > Cats.Base) {
      j += 1;
    }
    const indices: number[] = [];
    for (let k = i; k < j; k++) indices.push(k);
    indices.sort((a, b) => charcats[a] - charcats[b] || a - b);

    let cluster = "";
    for (const idx of indices) {
      cluster += chars[idx];
    }
    res.push(normalizeSyllable(cluster));
    i = j;
  }

  return res.join("");
}

function needsKhmerReordering(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code >= 0x1780 && code <= 0x17dd) || code === 0x200c || code === 0x200d) {
      return true;
    }
  }
  return false;
}

/**
 * Clean label text, apply NFKC normalization, then Khmer canonical reordering.
 * Matches `fintech_ocr.recognition.khnormal.normalize` 1:1.
 */
export function normalizeKhmer(text: string): string {
  const cleaned = cleanLabelText(text);
  const normalized = cleaned.normalize("NFKC");
  if (!needsKhmerReordering(normalized)) {
    return normalized;
  }
  return khnormal(normalized);
}
