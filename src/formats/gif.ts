import { decompressFrames, parseGIF, type ParsedFrame } from "gifuct-js";
import {
  assertValidPixelBudget,
  createDocumentId,
  toExactArrayBuffer,
} from "./rgba.ts";
import {
  DecodedFrame,
  FrameRequestOptions,
  LoadedDocument,
  MalformedDocumentError,
  UnsupportedVariantError,
} from "./types.ts";

function fillWhite(buffer: Uint8ClampedArray): void {
  buffer.fill(255);
}

function clearRectWhite(
  buffer: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  dims: { left: number; top: number; width: number; height: number }
): void {
  const xStart = Math.max(0, dims.left);
  const yStart = Math.max(0, dims.top);
  const xEnd = Math.min(canvasWidth, dims.left + dims.width);
  const yEnd = Math.min(canvasHeight, dims.top + dims.height);

  for (let y = yStart; y < yEnd; y++) {
    let offset = (y * canvasWidth + xStart) * 4;
    for (let x = xStart; x < xEnd; x++) {
      buffer[offset] = 255;
      buffer[offset + 1] = 255;
      buffer[offset + 2] = 255;
      buffer[offset + 3] = 255;
      offset += 4;
    }
  }
}

function blitPatch(
  canvasBuf: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  frame: ParsedFrame
): void {
  const { left, top, width, height } = frame.dims;
  const patch = frame.patch;
  for (let py = 0; py < height; py++) {
    const cy = top + py;
    if (cy < 0 || cy >= canvasHeight) continue;
    for (let px = 0; px < width; px++) {
      const cx = left + px;
      if (cx < 0 || cx >= canvasWidth) continue;
      const srcIdx = (py * width + px) * 4;
      const a = patch[srcIdx + 3];
      if (a === 0) continue;

      const dstIdx = (cy * canvasWidth + cx) * 4;
      if (a === 255) {
        canvasBuf[dstIdx] = patch[srcIdx];
        canvasBuf[dstIdx + 1] = patch[srcIdx + 1];
        canvasBuf[dstIdx + 2] = patch[srcIdx + 2];
        canvasBuf[dstIdx + 3] = 255;
      } else {
        const alpha = a / 255;
        const inv = 1 - alpha;
        canvasBuf[dstIdx] = Math.round(patch[srcIdx] * alpha + canvasBuf[dstIdx] * inv);
        canvasBuf[dstIdx + 1] = Math.round(
          patch[srcIdx + 1] * alpha + canvasBuf[dstIdx + 1] * inv
        );
        canvasBuf[dstIdx + 2] = Math.round(
          patch[srcIdx + 2] * alpha + canvasBuf[dstIdx + 2] * inv
        );
        canvasBuf[dstIdx + 3] = 255;
      }
    }
  }
}

export async function decodeGifDocument(
  bytes: Uint8Array,
  name: string,
  mimeType = "image/gif"
): Promise<LoadedDocument> {
  let width = 0;
  let height = 0;
  let frames: ParsedFrame[];

  try {
    const parsed = parseGIF(toExactArrayBuffer(bytes));
    width = parsed.lsd.width;
    height = parsed.lsd.height;
    assertValidPixelBudget(width, height, "GIF image");
    frames = decompressFrames(parsed, true);
  } catch (err) {
    if (
      err instanceof MalformedDocumentError ||
      err instanceof UnsupportedVariantError
    ) {
      throw err;
    }
    throw new MalformedDocumentError(
      `Failed to decode GIF "${name}": ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!frames || frames.length === 0) {
    throw new MalformedDocumentError(`GIF "${name}" contains no decodable frames.`);
  }

  const pageCount = frames.length;
  const pixelBytes = width * height * 4;
  let canvasBuf = new Uint8ClampedArray(pixelBytes);
  let prevBuf = new Uint8ClampedArray(pixelBytes);
  fillWhite(canvasBuf);
  fillWhite(prevBuf);
  let renderedUpTo = -1;
  let disposed = false;

  const renderFrame = (targetIndex: number): Uint8ClampedArray => {
    if (targetIndex < renderedUpTo) {
      fillWhite(canvasBuf);
      fillWhite(prevBuf);
      renderedUpTo = -1;
    }

    for (let i = renderedUpTo + 1; i <= targetIndex; i++) {
      if (i > 0) {
        const prevFrame = frames[i - 1];
        if (prevFrame.disposalType === 2) {
          clearRectWhite(canvasBuf, width, height, prevFrame.dims);
        } else if (prevFrame.disposalType === 3) {
          canvasBuf.set(prevBuf);
        }
      }

      const currentFrame = frames[i];
      if (currentFrame.disposalType === 3) {
        prevBuf.set(canvasBuf);
      }

      blitPatch(canvasBuf, width, height, currentFrame);
      renderedUpTo = i;
    }

    return new Uint8ClampedArray(canvasBuf);
  };

  return {
    id: createDocumentId(),
    name,
    mimeType,
    format: "gif",
    pageCount,
    isAnimatedOrMultiPage: pageCount > 1,
    defaultMode: "document",
    async getFrame(index: number, _options?: FrameRequestOptions): Promise<DecodedFrame> {
      if (disposed) {
        throw new Error("Document has been disposed.");
      }
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(
          `GIF frame index ${index} out of bounds (pageCount=${pageCount}).`
        );
      }
      const rgba = renderFrame(index);
      return {
        width,
        height,
        rgba,
        label: pageCount > 1 ? `Frame ${index + 1} / ${pageCount}` : "Frame 1",
        frameIndex: index,
      };
    },
    dispose() {
      disposed = true;
      frames = [];
      canvasBuf = new Uint8ClampedArray(0);
      prevBuf = new Uint8ClampedArray(0);
    },
  };
}
