import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decodeGifDocument } from "../../../src/formats/gif.ts";
import { decodeHeicDocument } from "../../../src/formats/heic.ts";
import { decodeTiffDocument } from "../../../src/formats/tiff.ts";
import { UnsupportedVariantError } from "../../../src/formats/types.ts";

const FIXTURES_DIR = path.resolve(process.cwd(), "tests/fixtures/generated");

function buffersDiffer(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return true;
  }
  return false;
}

describe("GIF decoder", () => {
  it("decodes animated.gif into 3 distinct composited frames", async () => {
    const bytes = new Uint8Array(
      fs.readFileSync(path.join(FIXTURES_DIR, "animated.gif"))
    );
    const doc = await decodeGifDocument(bytes, "animated.gif");

    expect(doc.format).toBe("gif");
    expect(doc.pageCount).toBe(3);
    expect(doc.isAnimatedOrMultiPage).toBe(true);

    const f0 = await doc.getFrame(0);
    const f1 = await doc.getFrame(1);
    const f2 = await doc.getFrame(2);

    expect(f0.width).toBeGreaterThan(0);
    expect(f0.height).toBeGreaterThan(0);
    expect(f0.rgba.length).toBe(f0.width * f0.height * 4);
    expect(f1.width).toBe(f0.width);
    expect(f1.height).toBe(f0.height);
    expect(f2.width).toBe(f0.width);
    expect(f2.height).toBe(f0.height);

    expect(buffersDiffer(f0.rgba, f1.rgba)).toBe(true);
    expect(buffersDiffer(f1.rgba, f2.rgba)).toBe(true);
    expect(buffersDiffer(f0.rgba, f2.rgba)).toBe(true);

    // Seeking backwards re-renders deterministically
    const f0Again = await doc.getFrame(0);
    expect(buffersDiffer(f0.rgba, f0Again.rgba)).toBe(false);

    await expect(doc.getFrame(3)).rejects.toThrow(RangeError);
    doc.dispose();
  });

  it("decodes single-frame sample.gif", async () => {
    const bytes = new Uint8Array(
      fs.readFileSync(path.join(FIXTURES_DIR, "sample.gif"))
    );
    const doc = await decodeGifDocument(bytes, "sample.gif");
    expect(doc.pageCount).toBe(1);
    expect(doc.isAnimatedOrMultiPage).toBe(false);
    const frame = await doc.getFrame(0);
    expect(frame.rgba.length).toBe(frame.width * frame.height * 4);
    doc.dispose();
  });
});

describe("TIFF decoder", () => {
  it("decodes sample.tiff single-page TIFF", async () => {
    const bytes = new Uint8Array(
      fs.readFileSync(path.join(FIXTURES_DIR, "sample.tiff"))
    );
    const doc = await decodeTiffDocument(bytes, "sample.tiff");

    expect(doc.format).toBe("tiff");
    expect(doc.pageCount).toBe(1);
    expect(doc.isAnimatedOrMultiPage).toBe(false);

    const frame = await doc.getFrame(0);
    expect(frame.width).toBeGreaterThan(0);
    expect(frame.height).toBeGreaterThan(0);
    expect(frame.rgba.length).toBe(frame.width * frame.height * 4);
    doc.dispose();
  });

  it("decodes multipage.tiff lazily into 2 distinct pages", async () => {
    const bytes = new Uint8Array(
      fs.readFileSync(path.join(FIXTURES_DIR, "multipage.tiff"))
    );
    const doc = await decodeTiffDocument(bytes, "multipage.tiff");

    expect(doc.format).toBe("tiff");
    expect(doc.pageCount).toBe(2);
    expect(doc.isAnimatedOrMultiPage).toBe(true);

    const p0 = await doc.getFrame(0);
    const p1 = await doc.getFrame(1);

    expect(p0.width).toBeGreaterThan(0);
    expect(p0.height).toBeGreaterThan(0);
    expect(p0.rgba.length).toBe(p0.width * p0.height * 4);
    expect(p1.width).toBeGreaterThan(0);
    expect(p1.height).toBeGreaterThan(0);
    expect(p1.rgba.length).toBe(p1.width * p1.height * 4);
    expect(buffersDiffer(p0.rgba, p1.rgba)).toBe(true);

    await expect(doc.getFrame(2)).rejects.toThrow(RangeError);
    doc.dispose();
  });

  it("rejects TIFFs exceeding the 64M pixel guard without allocating", async () => {
    // Minimal little-endian TIFF header + single IFD claiming width=20000, height=20000 (400M px)
    const buf = new ArrayBuffer(64);
    const view = new DataView(buf);
    view.setUint16(0, 0x4949, false); // 'II'
    view.setUint16(2, 42, true);
    view.setUint32(4, 8, true); // IFD at offset 8
    view.setUint16(8, 2, true); // 2 entries
    // Tag 256 (ImageWidth) = 20000
    view.setUint16(10, 256, true);
    view.setUint16(12, 4, true); // LONG
    view.setUint32(14, 1, true);
    view.setUint32(18, 20000, true);
    // Tag 257 (ImageLength) = 20000
    view.setUint16(22, 257, true);
    view.setUint16(24, 4, true); // LONG
    view.setUint32(26, 1, true);
    view.setUint32(30, 20000, true);
    // Next IFD offset = 0
    view.setUint32(34, 0, true);

    await expect(
      decodeTiffDocument(new Uint8Array(buf), "huge.tiff")
    ).rejects.toThrow(UnsupportedVariantError);
  });
});

describe("HEIC decoder", () => {
  it("decodes sample.heic via local libheif WASM fallback", async () => {
    const bytes = new Uint8Array(
      fs.readFileSync(path.join(FIXTURES_DIR, "sample.heic"))
    );
    const doc = await decodeHeicDocument(bytes, "sample.heic");

    expect(doc.format).toBe("heic");
    expect(doc.pageCount).toBe(1);

    const frame = await doc.getFrame(0);
    expect(frame.width).toBe(385);
    expect(frame.height).toBe(72);
    expect(frame.rgba.length).toBe(385 * 72 * 4);
    doc.dispose();
  });

  it("throws UnsupportedVariantError on corrupt or unsupported HEIC payloads", async () => {
    const bad = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    await expect(decodeHeicDocument(bad, "bad.heic")).rejects.toThrow(
      UnsupportedVariantError
    );
  });
});
