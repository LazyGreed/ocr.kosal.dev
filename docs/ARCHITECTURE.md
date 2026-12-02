# Architecture

`ocr.kosal.dev` is a client-side Khmer and English OCR workbench built with React, TypeScript, Vite, Web Workers, and ONNX Runtime Web. All document decoding, line detection, recognition, editing, and export execute strictly inside the browser.

## 1. End-to-End Pipeline

1. **Format Decoding (`src/formats/`)**
   - `loader.ts` routes files by MIME type and header signature (`PNG`, `JPEG`, `WebP`, `BMP`, `AVIF`, `GIF`, `TIFF`, `SVG`, `HEIC`, `PDF`).
   - Animated GIF (`gif.ts` via `gifuct-js`) and multi-page TIFF (`tiff.ts` via `utif2`) expose every frame/page explicitly rather than silently dropping frames.
   - Untrusted SVG (`svg.ts`) is parsed via `DOMParser`, stripped of dangerous tags (`script`, `foreignObject`, `iframe`, animation/handler tags), `on*` event attributes, external `href`/`src` URLs, and unsafe CSS `url(...)`/`@import` directives before rasterizing onto a white canvas.
   - HEIC/HEIF (`heic.ts`) attempts native `createImageBitmap` decoding first and falls back to the dynamically loaded local `libheif-js` WASM runtime (`/runtime/heic/libheif-bundle.mjs`).
   - PDF (`pdf.ts` via `pdfjs-dist`) runs locally using self-hosted `/runtime/pdfjs/pdf.worker.min.mjs`, CMaps, and standard fonts with `useSystemFonts: false` and explicit password handling (`PasswordRequiredError`).

2. **Web Worker Isolation (`src/workers/`)**
   - `ocrClient.ts` transfers RGBA `ArrayBuffer` frames to `ocr.worker.ts` using zero-copy `Transferable` ownership transfer.
   - `ocr.worker.ts` initializes `OcrSessionManager`, executes detection and line recognition off the UI thread, streams `OcrProgressEvent` updates per line, and honors cooperative job cancellation (`cancel` message + `AbortSignal`).

3. **DBNet Line Detection (`src/engine/detection/`)**
   - `detector.ts` composites RGBA over white, resizes the longest side to at most `960` px (snapped to multiples of 32), normalizes with ImageNet RGB mean/std, and runs `detector.onnx`.
   - `contours.ts` applies `0.3` probability thresholding, Moore-neighbor contour tracing, `0.5` box-score filtering, and `clipper-lib` polygon unclipping (`unclipRatio = 3.0`) scaled back to original page pixel coordinates.
   - `order.ts` sorts detected boxes into top-to-bottom, left-to-right reading order using `yOverlapThreshold = 0.5`.

4. **FTC V6 Recognition (`src/engine/preprocessing/`, `src/engine/recognition/`, `src/engine/decoding/`)**
   - `rectify.ts` crops or perspective-warps each quad (`rotateQuad` / `warpPerspectiveRgba`) without extra padding distortion.
   - `image.ts` converts RGBA -> RGB over white -> ITU-R BT.601 grayscale, runs Otsu polarity check (`ensureLightBackground`) to invert light-on-dark crops, resizes to height `64` using Pillow-equivalent separable bilinear resampling (`resizePilBilinearGray`), and normalizes `(pixel / 255 - 0.5) / 0.5`.
   - Crops wider than `4096` px are split into overlapping tiles (`25%` overlap) and merged with `mergeTileTokenStreams` (`stride = 4`).
   - `ctc.ts` runs greedy CTC argmax decoding (`blankId = 0`, `padId = 1`, `ctcOffset = 2`) against `vocab_v3.json` (`509` tokens, `511` classes), computes uncalibrated mean max-softmax confidence, and applies `khnormal` (`src/engine/decoding/khnormal.ts`) Khmer Unicode character-order normalization.

5. **Coordinate Spaces & Interactive Editing (`src/workspace/`, `src/components/`)**
   - Stored line `quad` and `bbox` coordinates always stay in original unrotated page pixel space `(0..width, 0..height)`.
   - `DocumentCanvas.tsx` maps page rotation (`0`, `90`, `180`, `270`) and zoom scale dynamically on the SVG overlay, allowing corner vertex dragging, new line drawing, and single-line re-recognition (`recognizeLine`).
   - `store.ts` maintains a 100-entry undo/redo history (`UPDATE_LINE_TEXT`, `COMMIT_LINE_QUAD`, `ADD_LINE`, `DELETE_LINE`, `MOVE_LINE`, `REPLACE_RECOGNIZED_LINE`).

## 2. Model & Manifest Contracts (`public/models/manifest.json`)

- `detector.onnx`: DBNet (`input: "x"`, `[1, 3, H, W]` RGB float32; `output: "sigmoid_0.tmp_0"`, `[1, 1, H, W]`). SHA-256 verified before session creation.
- `rec_v6.onnx`: FTC V6 Conv-SE CTC (`input: "images"`, `[1, 1, 64, width]` float32; `output: "logits"`, `[1, width // 4, 511]`). SHA-256 verified against `manifest.json` (or flagged as custom override when side-loaded locally).
- `vocab_v3.json`: 509-entry token index map (`ctc_offset: 2`).

## 3. Runtime & Offline Cache (`src/offline/`, `public/sw.js`)

- Under Cross-Origin Isolation (`COOP: same-origin`, `COEP: require-corp`), `configureOrtEnv` enables WASM SIMD and caps `ort.env.wasm.numThreads` at `min(hardwareConcurrency, 8)` (falling back to `1` thread when unisolated).
- When `preferredProvider === "webgpu"`, `OcrSessionManager` probes `navigator.gpu.requestAdapter()` and runs an inference smoke test; any failure cleanly disposes the WebGPU session and falls back to WASM FP32.
- `cacheManager.ts` + `public/sw.js` stage the app shell, built JS/CSS chunks (including the OCR worker bundle), self-hosted fonts, ORT/PDF.js/HEIC runtimes, and SHA-256-verified model artifacts in temporary caches before atomically promoting them to `ocr-kosal-app-v1` and `ocr-kosal-models-v1`.
