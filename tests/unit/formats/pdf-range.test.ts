import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectFormatFromBytes,
  extractFilesFromClipboard,
} from "../../../src/formats/loader.ts";
import {
  parsePageRange,
  type SupportedFormat,
} from "../../../src/formats/types.ts";

const FIXTURES_DIR = path.resolve(process.cwd(), "tests/fixtures/generated");

describe("parsePageRange", () => {
  it("parses single pages, ranges, whitespace, and deduplicates into sorted 0-based indices", () => {
    expect(parsePageRange("1, 3-5, 8", 10)).toEqual([0, 2, 3, 4, 7]);
    expect(parsePageRange("5, 2-4, 3, 1", 6)).toEqual([0, 1, 2, 3, 4]);
    expect(parsePageRange("1", 1)).toEqual([0]);
  });

  it("throws helpful errors for out-of-bounds or invalid ranges", () => {
    expect(() => parsePageRange("", 5)).toThrow(/empty/i);
    expect(() => parsePageRange("   ", 5)).toThrow(/empty/i);
    expect(() => parsePageRange("0", 5)).toThrow(/out of range/i);
    expect(() => parsePageRange("6", 5)).toThrow(/out of range/i);
    expect(() => parsePageRange("2-7", 5)).toThrow(/out of bounds/i);
    expect(() => parsePageRange("5-3", 5)).toThrow(/greater than/i);
    expect(() => parsePageRange("1,,3", 5)).toThrow(/empty segment/i);
    expect(() => parsePageRange("1, abc", 5)).toThrow(/Invalid page range token/i);
    expect(() => parsePageRange("1-", 5)).toThrow(/Invalid page range token/i);
    expect(() => parsePageRange("1", 0)).toThrow(/Invalid maximum page count/i);
  });
});

describe("detectFormatFromBytes", () => {
  const cases: Array<[string, SupportedFormat]> = [
    ["sample.jpg", "jpeg"],
    ["sample.png", "png"],
    ["sample.webp", "webp"],
    ["sample.bmp", "bmp"],
    ["sample.gif", "gif"],
    ["sample.svg", "svg"],
    ["sample.avif", "avif"],
    ["sample.tiff", "tiff"],
    ["sample.heic", "heic"],
    ["digital.pdf", "pdf"],
    ["scanned.pdf", "pdf"],
    ["encrypted.pdf", "pdf"],
    ["malformed.pdf", "pdf"],
  ];

  it.each(cases)(
    "detects %s via magic bytes as %s",
    (fileName, expectedFormat) => {
      const bytes = new Uint8Array(
        fs.readFileSync(path.join(FIXTURES_DIR, fileName))
      );
      expect(detectFormatFromBytes(bytes)).toBe(expectedFormat);
    }
  );

  it("ignores misleading file extension when magic bytes are unambiguous", () => {
    const pngBytes = new Uint8Array(
      fs.readFileSync(path.join(FIXTURES_DIR, "sample.png"))
    );
    expect(detectFormatFromBytes(pngBytes, "image/jpeg", "fake.jpg")).toBe(
      "png"
    );
  });

  it("returns null for unrecognized binary bytes", () => {
    const unknown = new Uint8Array([0x00, 0x11, 0x22, 0x33, 0x44, 0x55]);
    expect(detectFormatFromBytes(unknown, "image/png", "lies.png")).toBeNull();
  });
});

describe("extractFilesFromClipboard", () => {
  it("extracts image files from clipboard items or files fallback", () => {
    const file = new File([new Uint8Array([1, 2, 3])], "pasted.png", {
      type: "image/png",
    });

    const withItems = {
      items: [
        { kind: "string", getAsFile: () => null },
        { kind: "file", getAsFile: () => file },
      ],
      files: [],
    } as unknown as DataTransfer;
    expect(extractFilesFromClipboard(withItems)).toEqual([file]);

    const withFilesOnly = {
      items: [],
      files: [file],
    } as unknown as DataTransfer;
    expect(extractFilesFromClipboard(withFilesOnly)).toEqual([file]);

    expect(extractFilesFromClipboard(null)).toEqual([]);
  });
});
