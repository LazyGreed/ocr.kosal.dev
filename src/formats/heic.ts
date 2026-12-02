import {
  assertValidPixelBudget,
  clampDimensions,
  compositeOverWhite,
  createDocumentId,
  createWhiteCanvas,
  MAX_RASTER_SIDE,
  releaseCanvas,
  toExactArrayBuffer,
} from "./rgba.ts";
import {
  DecodedFrame,
  FrameRequestOptions,
  LoadedDocument,
  UnsupportedVariantError,
} from "./types.ts";

export interface HeifImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  has_alpha_channel(): boolean;
  is_premultiplied_alpha(): boolean;
  display(
    imageData: HeifImageDataLike,
    callback: (result: HeifImageDataLike | null) => void
  ): void;
  free(): void;
}

export interface HeifDecoder {
  decode(bytes: Uint8Array): HeifImage[];
}

export interface HeifModule {
  HeifDecoder: new () => HeifDecoder;
}

type HeifFactory = (options?: Record<string, unknown>) => HeifModule;

const HEIC_BUNDLE_URL = "/runtime/heic/libheif-bundle.mjs";
let heifModulePromise: Promise<HeifModule> | null = null;

function isNodeRuntime(): boolean {
  return (
    typeof process !== "undefined" &&
    typeof process.versions === "object" &&
    typeof process.versions?.node === "string"
  );
}

async function loadHeifModule(): Promise<HeifModule> {
  if (!heifModulePromise) {
    heifModulePromise = (async () => {
      try {
        if (isNodeRuntime()) {
          const pkgName = "libheif-js/wasm-bundle";
          const mod = (await import(/* @vite-ignore */ pkgName)) as
            | HeifModule
            | { default?: HeifModule | HeifFactory };
          if ("HeifDecoder" in mod) {
            return mod;
          }
          if (typeof mod.default === "function") {
            return (mod.default as HeifFactory)();
          }
          if (mod.default && "HeifDecoder" in mod.default) {
            return mod.default;
          }
        }

        const mod = (await import(/* @vite-ignore */ HEIC_BUNDLE_URL)) as {
          default: HeifFactory;
        };
        return mod.default();
      } catch (err) {
        heifModulePromise = null;
        throw new UnsupportedVariantError(
          `Failed to load local HEIC WASM decoder: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    })();
  }
  return heifModulePromise;
}

async function tryDecodeNativeHeic(
  bytes: Uint8Array,
  name: string,
  mimeType: string
): Promise<LoadedDocument | null> {
  if (
    typeof createImageBitmap !== "function" ||
    typeof document === "undefined" ||
    isNodeRuntime()
  ) {
    return null;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    const blob = new Blob([toExactArrayBuffer(bytes)], {
      type: mimeType || "image/heic",
    });
    bitmap = await createImageBitmap(blob);
  } catch {
    return null;
  }

  const naturalWidth = bitmap.width;
  const naturalHeight = bitmap.height;
  try {
    assertValidPixelBudget(naturalWidth, naturalHeight, "HEIC image");
  } catch (err) {
    bitmap.close();
    throw err;
  }
  const capturedBitmap = bitmap;
  let disposed = false;

  return {
    id: createDocumentId(),
    name,
    mimeType: mimeType || "image/heic",
    format: "heic",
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
          `HEIC frame index ${index} out of bounds (pageCount=1).`
        );
      }
      const target = clampDimensions(
        naturalWidth,
        naturalHeight,
        MAX_RASTER_SIDE,
        options?.scale ?? 1
      );
      const { canvas, ctx } = createWhiteCanvas(target.width, target.height);
      try {
        ctx.drawImage(capturedBitmap, 0, 0, target.width, target.height);
        const imageData = ctx.getImageData(0, 0, target.width, target.height);
        return {
          width: target.width,
          height: target.height,
          rgba: imageData.data,
          label: "HEIC",
          frameIndex: 0,
        };
      } finally {
        releaseCanvas(canvas);
      }
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        capturedBitmap.close();
      }
    },
  };
}

export async function decodeHeicDocument(
  bytes: Uint8Array,
  name: string,
  mimeType = "image/heic"
): Promise<LoadedDocument> {
  const nativeDoc = await tryDecodeNativeHeic(bytes, name, mimeType);
  if (nativeDoc) {
    return nativeDoc;
  }

  const heif = await loadHeifModule();
  const decoder = new heif.HeifDecoder();
  let images: HeifImage[];

  try {
    images = decoder.decode(bytes);
  } catch (err) {
    throw new UnsupportedVariantError(
      `HEIC container "${name}" could not be parsed (${
        err instanceof Error ? err.message : String(err)
      }).`
    );
  }

  if (!images || images.length === 0) {
    throw new UnsupportedVariantError(
      `Unsupported HEIC/HEIF variant or corrupt container in "${name}" (for example 10-bit/HDR or unsupported codec).`
    );
  }

  const pageCount = images.length;
  let disposed = false;

  return {
    id: createDocumentId(),
    name,
    mimeType: mimeType || "image/heic",
    format: "heic",
    pageCount,
    isAnimatedOrMultiPage: pageCount > 1,
    defaultMode: "document",
    async getFrame(
      index: number,
      _options?: FrameRequestOptions
    ): Promise<DecodedFrame> {
      if (disposed) {
        throw new Error("Document has been disposed.");
      }
      if (!Number.isInteger(index) || index < 0 || index >= pageCount) {
        throw new RangeError(
          `HEIC page index ${index} out of bounds (pageCount=${pageCount}).`
        );
      }

      const image = images[index];
      const width = image.get_width();
      const height = image.get_height();
      assertValidPixelBudget(width, height, `HEIC image ${index + 1}`);

      const buffer = new Uint8ClampedArray(width * height * 4);
      await new Promise<void>((resolve, reject) => {
        image.display({ data: buffer, width, height }, (result) => {
          if (!result) {
            reject(
              new UnsupportedVariantError(
                `HEIC frame ${index + 1} in "${name}" failed to decode (likely unsupported 10-bit, HDR, or codec variant).`
              )
            );
            return;
          }
          resolve();
        });
      });

      const rgba = image.has_alpha_channel()
        ? compositeOverWhite(buffer, image.is_premultiplied_alpha())
        : compositeOverWhite(buffer, false);

      return {
        width,
        height,
        rgba,
        label: pageCount > 1 ? `Image ${index + 1} / ${pageCount}` : "HEIC",
        frameIndex: index,
      };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        for (const image of images) {
          try {
            image.free();
          } catch {
            // Ignore double-free during cleanup
          }
        }
        images = [];
      }
    },
  };
}
