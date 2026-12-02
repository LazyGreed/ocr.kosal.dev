import UTIF, { type IFD } from "utif2";
import {
  assertValidPixelBudget,
  compositeOverWhite,
  createDocumentId,
  toExactArrayBuffer,
} from "./rgba.ts";
import {
  DecodedFrame,
  FrameRequestOptions,
  LoadedDocument,
  MalformedDocumentError,
} from "./types.ts";

function readDimensionTag(tag: IFD[string]): number {
  if (Array.isArray(tag) && typeof tag[0] === "number") {
    return tag[0];
  }
  return 0;
}

export async function decodeTiffDocument(
  bytes: Uint8Array,
  name: string,
  mimeType = "image/tiff"
): Promise<LoadedDocument> {
  const buffer = toExactArrayBuffer(bytes);
  let ifds: IFD[];

  try {
    ifds = UTIF.decode(buffer);
  } catch (err) {
    throw new MalformedDocumentError(
      `Failed to parse TIFF "${name}": ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const imageIfds = ifds.filter(
    (ifd) => readDimensionTag(ifd["t256"]) > 0 && readDimensionTag(ifd["t257"]) > 0
  );

  if (imageIfds.length === 0) {
    throw new MalformedDocumentError(`TIFF "${name}" contains no decodable pages.`);
  }

  for (let i = 0; i < imageIfds.length; i++) {
    const width = readDimensionTag(imageIfds[i]["t256"]);
    const height = readDimensionTag(imageIfds[i]["t257"]);
    assertValidPixelBudget(width, height, `TIFF page ${i + 1}`);
  }

  const pageCount = imageIfds.length;
  let disposed = false;

  return {
    id: createDocumentId(),
    name,
    mimeType,
    format: "tiff",
    pageCount,
    isAnimatedOrMultiPage: pageCount > 1,
    defaultMode: "document",
    async getFrame(index: number, _options?: FrameRequestOptions): Promise<DecodedFrame> {
      if (disposed) {
        throw new Error("Document has been disposed.");
      }
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(
          `TIFF page index ${index} out of bounds (pageCount=${pageCount}).`
        );
      }

      const ifd = imageIfds[index];
      const expectedWidth = readDimensionTag(ifd["t256"]);
      const expectedHeight = readDimensionTag(ifd["t257"]);
      assertValidPixelBudget(expectedWidth, expectedHeight, `TIFF page ${index + 1}`);

      try {
        UTIF.decodeImage(buffer, ifd);
        const rawRgba = UTIF.toRGBA8(ifd);
        const rgba = compositeOverWhite(rawRgba);
        const width = ifd.width || expectedWidth;
        const height = ifd.height || expectedHeight;
        return {
          width,
          height,
          rgba,
          label: pageCount > 1 ? `Page ${index + 1} / ${pageCount}` : "Page 1",
          frameIndex: index,
        };
      } catch (err) {
        throw new MalformedDocumentError(
          `Failed to decode TIFF page ${index + 1} of "${name}": ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    },
    dispose() {
      disposed = true;
    },
  };
}
