import * as pdfjsLib from "pdfjs-dist";
import { createDocumentId, createWhiteCanvas, releaseCanvas } from "./rgba.ts";
import {
  DecodedFrame,
  FrameRequestOptions,
  LoadedDocument,
  MalformedDocumentError,
  PasswordRequiredError,
} from "./types.ts";

const PDF_WORKER_SRC = "/runtime/pdfjs/pdf.worker.min.mjs";
const PDF_CMAP_URL = "/runtime/pdfjs/cmaps/";
const PDF_STANDARD_FONTS_URL = "/runtime/pdfjs/standard_fonts/";
const DEFAULT_PDF_SCALE = 2.0;
const MAX_PDF_RENDER_SIDE = 3200;

pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;

export interface PdfDecodeOptions {
  password?: string;
  mimeType?: string;
}

function isPasswordException(
  err: unknown
): err is { name: string; code?: number; message?: string } {
  if (err instanceof pdfjsLib.PasswordException) {
    return true;
  }
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: unknown }).name === "PasswordException"
  );
}

export async function decodePdfDocument(
  bytes: Uint8Array,
  name: string,
  options?: PdfDecodeOptions
): Promise<LoadedDocument> {
  // Copy bytes so pdf.js worker transfer cannot detach the caller's Uint8Array
  const dataCopy = new Uint8Array(bytes.byteLength);
  dataCopy.set(bytes);

  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    cMapUrl: PDF_CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: PDF_STANDARD_FONTS_URL,
    useSystemFonts: false,
    password: options?.password,
  });

  let pdfDoc: pdfjsLib.PDFDocumentProxy;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    void loadingTask.destroy().catch(() => undefined);
    if (isPasswordException(err)) {
      const code =
        err.code === pdfjsLib.PasswordResponses.NEED_PASSWORD || err.code === 1
          ? "PASSWORD_REQUIRED"
          : "INCORRECT_PASSWORD";
      throw new PasswordRequiredError(code);
    }
    throw new MalformedDocumentError(
      `Failed to open PDF "${name}": ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const pageCount = pdfDoc.numPages;
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    await loadingTask.destroy().catch(() => undefined);
    throw new MalformedDocumentError(`PDF "${name}" contains no pages.`);
  }

  let disposed = false;

  return {
    id: createDocumentId(),
    name,
    mimeType: options?.mimeType || "application/pdf",
    format: "pdf",
    pageCount,
    isAnimatedOrMultiPage: pageCount > 1,
    defaultMode: "document",
    async getFrame(
      index: number,
      frameOptions?: FrameRequestOptions
    ): Promise<DecodedFrame> {
      if (disposed) {
        throw new Error("Document has been disposed.");
      }
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(
          `PDF page index ${index} out of bounds (pageCount=${pageCount}).`
        );
      }

      const page = await pdfDoc.getPage(index + 1);
      try {
        const requestedScale =
          frameOptions?.scale &&
          Number.isFinite(frameOptions.scale) &&
          frameOptions.scale > 0
            ? frameOptions.scale
            : DEFAULT_PDF_SCALE;

        const baseViewport = page.getViewport({ scale: 1.0 });
        const maxBaseSide = Math.max(
          baseViewport.width,
          baseViewport.height,
          1
        );
        const clampedScale = Math.min(
          requestedScale,
          MAX_PDF_RENDER_SIDE / maxBaseSide
        );

        const viewport = page.getViewport({ scale: clampedScale });
        const width = Math.max(1, Math.round(viewport.width));
        const height = Math.max(1, Math.round(viewport.height));

        const { canvas, ctx } = createWhiteCanvas(width, height);
        try {
          await page.render({
            canvas,
            viewport,
            background: "#ffffff",
          }).promise;
          const imageData = ctx.getImageData(0, 0, width, height);
          return {
            width,
            height,
            rgba: imageData.data,
            label: pageCount > 1 ? `Page ${index + 1} / ${pageCount}` : "Page 1",
            frameIndex: index,
          };
        } finally {
          releaseCanvas(canvas);
        }
      } catch (err) {
        if (
          err instanceof MalformedDocumentError ||
          err instanceof PasswordRequiredError
        ) {
          throw err;
        }
        throw new MalformedDocumentError(
          `Failed to render PDF page ${index + 1} of "${name}": ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      } finally {
        page.cleanup();
      }
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        void pdfDoc.cleanup().catch(() => undefined);
        void loadingTask.destroy().catch(() => undefined);
      }
    },
  };
}
