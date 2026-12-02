export type SupportedFormat =
  | "jpeg"
  | "png"
  | "webp"
  | "bmp"
  | "gif"
  | "svg"
  | "avif"
  | "tiff"
  | "heic"
  | "pdf";

export interface DecodedFrame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  label: string;
  frameIndex: number;
}

export interface FrameRequestOptions {
  scale?: number;
}

export interface LoadedDocument {
  id: string;
  name: string;
  mimeType: string;
  format: SupportedFormat;
  pageCount: number;
  isAnimatedOrMultiPage: boolean;
  defaultMode: "document" | "line-only";
  getFrame(index: number, options?: FrameRequestOptions): Promise<DecodedFrame>;
  dispose(): void;
}

export type PasswordErrorCode = "PASSWORD_REQUIRED" | "INCORRECT_PASSWORD";

export class PasswordRequiredError extends Error {
  readonly code: PasswordErrorCode;

  constructor(code: PasswordErrorCode, message?: string) {
    super(
      message ??
        (code === "PASSWORD_REQUIRED"
          ? "This PDF requires a password to open."
          : "The PDF password you entered is incorrect.")
    );
    this.name = "PasswordRequiredError";
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class UnsupportedVariantError extends Error {
  readonly code = "UNSUPPORTED_VARIANT" as const;

  constructor(message: string) {
    super(message);
    this.name = "UnsupportedVariantError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class MalformedDocumentError extends Error {
  readonly code = "MALFORMED_DOCUMENT" as const;

  constructor(message: string) {
    super(message);
    this.name = "MalformedDocumentError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Parses a 1-based page range string such as "1, 3-5, 8" into sorted unique
 * 0-based page indices validated against `maxPages`.
 */
export function parsePageRange(input: string, maxPages: number): number[] {
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error(`Invalid maximum page count: ${maxPages}.`);
  }

  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Page range cannot be empty. Example: 1, 3-5, 8");
  }

  const indices = new Set<number>();
  const parts = trimmed.split(",");

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) {
      throw new Error(
        `Invalid page range "${input}": empty segment around comma.`
      );
    }

    const singleMatch = /^(\d+)$/.exec(part);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
      if (page < 1 || page > maxPages) {
        throw new Error(
          `Page ${page} is out of range (document has ${maxPages} page${maxPages === 1 ? "" : "s"}).`
        );
      }
      indices.add(page - 1);
      continue;
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < 1 || start > maxPages || end > maxPages) {
        throw new Error(
          `Page range "${part}" is out of bounds (valid pages: 1-${maxPages}).`
        );
      }
      if (start > end) {
        throw new Error(
          `Invalid page range "${part}": start page ${start} is greater than end page ${end}.`
        );
      }
      for (let page = start; page <= end; page++) {
        indices.add(page - 1);
      }
      continue;
    }

    throw new Error(
      `Invalid page range token "${part}". Use page numbers or ranges like "1, 3-5, 8".`
    );
  }

  return Array.from(indices).sort((a, b) => a - b);
}
