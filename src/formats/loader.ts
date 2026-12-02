import { decodeGifDocument } from "./gif.ts";
import { decodeHeicDocument } from "./heic.ts";
import { decodePdfDocument } from "./pdf.ts";
import {
  assertValidPixelBudget,
  clampDimensions,
  createDocumentId,
  createWhiteCanvas,
  MAX_RASTER_SIDE,
  releaseCanvas,
  toExactArrayBuffer,
} from "./rgba.ts";
import { decodeSvgDocument } from "./svg.ts";
import { decodeTiffDocument } from "./tiff.ts";
import {
  DecodedFrame,
  FrameRequestOptions,
  LoadedDocument,
  MalformedDocumentError,
  SupportedFormat,
  UnsupportedVariantError,
} from "./types.ts";

export type DocumentInputSource =
  | File
  | Blob
  | {
      bytes: Uint8Array;
      name: string;
      mimeType?: string;
    };

export interface LoadDocumentOptions {
  password?: string;
}

const MIME_MAP: Record<SupportedFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  bmp: "image/bmp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  tiff: "image/tiff",
  heic: "image/heic",
  pdf: "application/pdf",
};

const AVIF_BRANDS = new Set(["avif", "avis"]);
const HEIC_BRANDS = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function startsWithAscii(
  bytes: Uint8Array,
  offset: number,
  expected: string
): boolean {
  if (bytes.length < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (bytes[offset + i] !== expected.charCodeAt(i)) return false;
  }
  return true;
}

function detectIsoBmffFormat(
  bytes: Uint8Array,
  mimeType?: string,
  fileName?: string
): SupportedFormat | null {
  if (bytes.length < 12 || !startsWithAscii(bytes, 4, "ftyp")) {
    return null;
  }

  const boxSize = Math.min(readUint32BE(bytes, 0), bytes.length);
  const majorBrand = readFourCC(bytes, 8);
  const brands: string[] = [majorBrand];

  for (let offset = 16; offset + 4 <= boxSize && offset < 256; offset += 4) {
    brands.push(readFourCC(bytes, offset));
  }

  if (AVIF_BRANDS.has(majorBrand)) return "avif";
  if (brands.some((b) => AVIF_BRANDS.has(b))) {
    // Some AVIF files carry mif1 as compatible brand alongside avif/avis
    return "avif";
  }

  if (HEIC_BRANDS.has(majorBrand)) {
    if (majorBrand === "mif1") {
      const lowerMime = (mimeType ?? "").toLowerCase();
      const lowerName = (fileName ?? "").toLowerCase();
      if (lowerMime.includes("avif") || lowerName.endsWith(".avif")) {
        return "avif";
      }
    }
    return "heic";
  }

  if (brands.some((b) => HEIC_BRANDS.has(b))) {
    return "heic";
  }

  return null;
}

function looksLikeSvg(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 2048);
  if (sampleLen < 4) return false;
  let text = new TextDecoder("utf-8", { fatal: false }).decode(
    bytes.subarray(0, sampleLen)
  );
  // Strip UTF-8 BOM and leading whitespace
  text = text.replace(/^\uFEFF/, "").trimStart();

  // Strip XML declaration, DOCTYPE, and leading XML comments before <svg
  for (let i = 0; i < 6; i++) {
    if (text.startsWith("<?xml")) {
      const end = text.indexOf("?>");
      if (end === -1) break;
      text = text.slice(end + 2).trimStart();
    } else if (text.startsWith("<!--")) {
      const end = text.indexOf("-->");
      if (end === -1) break;
      text = text.slice(end + 3).trimStart();
    } else if (/^<!DOCTYPE\b/i.test(text)) {
      const end = text.indexOf(">");
      if (end === -1) break;
      text = text.slice(end + 1).trimStart();
    } else {
      break;
    }
  }

  return /^<svg(?:\s|>|\/|:)/i.test(text);
}

/**
 * Inspects magic bytes (with narrow disambiguation hints from MIME/extension)
 * to identify supported image and document formats.
 */
export function detectFormatFromBytes(
  bytes: Uint8Array,
  mimeType?: string,
  fileName?: string
): SupportedFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }

  if (
    bytes.length >= 6 &&
    (startsWithAscii(bytes, 0, "GIF87a") || startsWithAscii(bytes, 0, "GIF89a"))
  ) {
    return "gif";
  }

  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "bmp";
  }

  if (
    bytes.length >= 12 &&
    startsWithAscii(bytes, 0, "RIFF") &&
    startsWithAscii(bytes, 8, "WEBP")
  ) {
    return "webp";
  }

  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0x49 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x2a &&
      bytes[3] === 0x00) ||
      (bytes[0] === 0x4d &&
        bytes[1] === 0x4d &&
        bytes[2] === 0x00 &&
        bytes[3] === 0x2a))
  ) {
    return "tiff";
  }

  // PDF header usually starts at byte 0, occasionally after leading whitespace/BOM
  if (startsWithAscii(bytes, 0, "%PDF-")) {
    return "pdf";
  }
  const pdfScanLimit = Math.min(bytes.length - 5, 1024);
  for (let i = 1; i <= pdfScanLimit; i++) {
    if (startsWithAscii(bytes, i, "%PDF-")) {
      return "pdf";
    }
  }

  const bmffFormat = detectIsoBmffFormat(bytes, mimeType, fileName);
  if (bmffFormat) {
    return bmffFormat;
  }

  if (looksLikeSvg(bytes)) {
    return "svg";
  }

  return null;
}

async function decodeRasterViaImageElement(
  blob: Blob,
  format: SupportedFormat,
  scale: number
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = "async";
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          new MalformedDocumentError(
            `Browser failed to decode ${format.toUpperCase()} image.`
          )
        );
      el.src = url;
    });

    const naturalWidth = img.naturalWidth;
    const naturalHeight = img.naturalHeight;
    assertValidPixelBudget(naturalWidth, naturalHeight, `${format.toUpperCase()} image`);
    const target = clampDimensions(naturalWidth, naturalHeight, MAX_RASTER_SIDE, scale);
    const { canvas, ctx } = createWhiteCanvas(target.width, target.height);
    try {
      ctx.drawImage(img, 0, 0, target.width, target.height);
      const imageData = ctx.getImageData(0, 0, target.width, target.height);
      return {
        width: target.width,
        height: target.height,
        rgba: imageData.data,
      };
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function decodeNativeRasterDocument(
  bytes: Uint8Array,
  name: string,
  mimeType: string,
  format: "jpeg" | "png" | "webp" | "bmp" | "avif"
): Promise<LoadedDocument> {
  const effectiveMime = mimeType || MIME_MAP[format];
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: effectiveMime });

  let bitmap: ImageBitmap | null = null;
  let naturalWidth = 0;
  let naturalHeight = 0;

  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(blob);
      naturalWidth = bitmap.width;
      naturalHeight = bitmap.height;
      assertValidPixelBudget(
        naturalWidth,
        naturalHeight,
        `${format.toUpperCase()} image`
      );
    } catch (err) {
      if (err instanceof UnsupportedVariantError) {
        bitmap?.close();
        throw err;
      }
      bitmap?.close();
      bitmap = null;
    }
  }

  let disposed = false;

  return {
    id: createDocumentId(),
    name,
    mimeType: effectiveMime,
    format,
    pageCount: 1,
    isAnimatedOrMultiPage: false,
    defaultMode: "document",
    async getFrame(
      index: number,
      options?: FrameRequestOptions
    ): Promise<DecodedFrame> {
      if (disposed) {
        throw new Error("Document has been disposed.");
      }
      if (index !== 0) {
        throw new RangeError(
          `Image frame index ${index} out of bounds (pageCount=1).`
        );
      }
      const scale = options?.scale ?? 1;

      if (bitmap) {
        const target = clampDimensions(
          naturalWidth,
          naturalHeight,
          MAX_RASTER_SIDE,
          scale
        );
        const { canvas, ctx } = createWhiteCanvas(target.width, target.height);
        try {
          ctx.drawImage(bitmap, 0, 0, target.width, target.height);
          const imageData = ctx.getImageData(0, 0, target.width, target.height);
          return {
            width: target.width,
            height: target.height,
            rgba: imageData.data,
            label: format.toUpperCase(),
            frameIndex: 0,
          };
        } finally {
          releaseCanvas(canvas);
        }
      }

      const fallback = await decodeRasterViaImageElement(blob, format, scale);
      return {
        ...fallback,
        label: format.toUpperCase(),
        frameIndex: 0,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        bitmap?.close();
        bitmap = null;
      }
    },
  };
}

export async function loadDocument(
  source: DocumentInputSource,
  options?: LoadDocumentOptions
): Promise<LoadedDocument> {
  let bytes: Uint8Array;
  let name: string;
  let mimeType: string;

  if (source instanceof Blob) {
    bytes = new Uint8Array(await source.arrayBuffer());
    name = "name" in source && typeof source.name === "string" ? source.name : "document";
    mimeType = source.type || "";
  } else {
    bytes = source.bytes;
    name = source.name;
    mimeType = source.mimeType ?? "";
  }

  const format = detectFormatFromBytes(bytes, mimeType, name);
  if (!format) {
    throw new UnsupportedVariantError(
      `Unsupported or unrecognized file format for "${name}".`
    );
  }

  const resolvedMime = mimeType || MIME_MAP[format];

  switch (format) {
    case "svg":
      return decodeSvgDocument(bytes, name, resolvedMime);
    case "gif":
      return decodeGifDocument(bytes, name, resolvedMime);
    case "tiff":
      return decodeTiffDocument(bytes, name, resolvedMime);
    case "heic":
      return decodeHeicDocument(bytes, name, resolvedMime);
    case "pdf":
      return decodePdfDocument(bytes, name, {
        password: options?.password,
        mimeType: resolvedMime,
      });
    case "jpeg":
    case "png":
    case "webp":
    case "bmp":
    case "avif":
      return decodeNativeRasterDocument(bytes, name, resolvedMime, format);
  }
}

export function extractFilesFromClipboard(
  clipboardData: DataTransfer | null | undefined
): File[] {
  if (!clipboardData) return [];

  const extracted: File[] = [];
  if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) extracted.push(file);
      }
    }
  }

  if (extracted.length > 0) {
    return extracted;
  }

  if (clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i++) {
      const file = clipboardData.files[i];
      if (file) extracted.push(file);
    }
  }

  return extracted;
}
