# Architecture

`ocr.kosal.dev` is a client-side Khmer and English OCR workbench built with React 19, TypeScript, Vite 8, Web Workers, and ONNX Runtime Web. All document decoding, line detection, recognition, interactive editing, and export execute strictly inside the browser.

## 1. End-to-End Pipeline

```mermaid
flowchart LR
  A["Input (File / Camera / Paste / PDF)"] --> B["Format Decoder"]
  B --> C["Web Worker (Transferable RGBA)"]
  C --> D["DBNet Detector"]
  D --> E["Contour Unclip + Merge & Pad"]
  E --> F["Crop / Homography Rectify"]
  F --> G["V6 Grayscale + Otsu + Tile"]
  G --> H["FTC V6 ONNX"]
  H --> I["Greedy CTC + khnormal"]
  I --> J["Workspace Overlay & Export"]
```

In **Cropped Line** (`line-only`) mode, the worker bypasses DBNet detection and routes the decoded RGBA image directly to `recognizeCrop` (`V6 Grayscale + Otsu + Tile`).

## 2. Project Modules

| Directory / File | Responsibility | Key Symbols |
| :--- | :--- | :--- |
| `src/formats/` | Magic-byte sniffing, pixel budgets (`64 MP` / `MAX_RASTER_SIDE = 8192`), and decoders for raster, GIF, TIFF, SVG, HEIC, and PDF | `loadDocument`, `detectFormatFromBytes`, `decodePdfDocument`, `decodeSvgDocument`, `decodeHeicDocument` |
| `src/workers/` | Off-main-thread execution, zero-copy `Transferable` RGBA buffers, streaming progress, and cooperative cancellation | `OcrClient`, `ocr.worker.ts` |
| `src/engine/detection/` | DBNet tensor inference, Suzuki-Abe contour tracing, Vatti polygon unclipping, orphan/nested merge, and reading-order sort | `detectLines`, `postprocessDbNetProbMap`, `mergeOrphanMarkLines`, `applyProportionalPadding`, `sortLinesReadingOrder` |
| `src/engine/preprocessing/` | ImageNet normalization, BT.601 grayscale, Otsu polarity inversion, Pillow-equivalent bilinear resize, tiling, and quad rectification | `buildDetectorTensor`, `prepareV6Tiles`, `extractLineCrop`, `rotateQuad` |
| `src/engine/recognition/` | Line crop / rectified quad inference and tile loop | `recognizeCrop`, `recognizeQuad`, `OcrCancelledError` |
| `src/engine/decoding/` | Greedy CTC argmax decoding, overlap seam merging, and Khmer Unicode reordering | `decodeGreedyCtc`, `mergeOverlappingTileTexts`, `normalizeKhmer` |
| `src/engine/runtime/` | Manifest parsing, SHA-256 verification, optional local `.onnx` override, ORT WASM/WebGPU setup, and smoke-tested fallback | `fetchManifest`, `loadRecognizerModel`, `configureOrtEnv`, `OcrSessionManager` |
| `src/workspace/` | Immutable workspace reducer with 100-entry undo/redo history, frame preview URL cache, and export adapter | `workspaceReducer`, `FramePreviewCache`, `buildDocumentExportInput` |
| `src/components/` | Split workbench UI, 8-handle SVG line editor, camera capture dialog, accessible select menus, and modal workflows | `DocumentCanvas`, `ResultsPanel`, `CameraDialog`, `ArchivalSelect`, `PageRangeDialog`, `PasswordDialog` |
| `src/export/` | UTF-8 plain text and schema `1.0.0` JSON serialization with uncalibrated confidence flags | `serializeToTxt`, `serializeToJson`, `triggerFileDownload` |
| `src/offline/` & `public/sw.js` | Staged Cache Storage provisioning, SHA-256 verification, and atomic cache promotion | `provisionOfflineBundle`, `getOfflineStatus`, `clearOfflineCaches` |

## 3. Stage Details

### Format Decoding (`src/formats/`)

- `loader.ts` inspects magic bytes and container brands (`PNG`, `JPEG`, `WebP`, `BMP`, `AVIF`, `GIF`, `TIFF`, `SVG`, `HEIC`, `PDF`) before dispatching to the format decoder.
- Animated GIF (`gif.ts` via `gifuct-js`) and multi-page TIFF (`tiff.ts` via `utif2`) expose every frame/page explicitly rather than silently dropping frames.
- Untrusted SVG (`svg.ts`) is parsed via `DOMParser`, stripped of dangerous elements (`script`, `foreignObject`, `iframe`, `frame`, `object`, `embed`, `applet`, `link`, `meta`, `base`, SMIL animation/handler tags), `on*` attributes, external `href`/`src` URLs, and unsafe CSS `url(...)`/`@import` directives before rasterizing onto a white canvas.
- HEIC/HEIF (`heic.ts`) attempts native `createImageBitmap` decoding first and falls back to the dynamically loaded local `libheif-js` WASM runtime (`/runtime/heic/libheif-bundle.mjs`).
- PDF (`pdf.ts` via `pdfjs-dist`) runs locally using self-hosted `/runtime/pdfjs/pdf.worker.min.mjs`, CMaps, and standard fonts with `useSystemFonts: false` and explicit password handling (`PasswordRequiredError`).

### Web Worker Isolation (`src/workers/`)

- `ocrClient.ts` transfers RGBA `ArrayBuffer` frames to `ocr.worker.ts` using zero-copy `Transferable` ownership transfer.
- `ocr.worker.ts` initializes `OcrSessionManager`, executes detection and line recognition off the UI thread, streams `OcrProgressEvent` updates per line, and honors cooperative job cancellation (`cancel` message + `AbortSignal`).

### DBNet Line Detection & Profiles (`src/engine/detection/`, `src/engine/types.ts`)

- `detector.ts` composites RGBA over white, resizes the longest side up to `maxSide` (snapped to multiples of 32, clamped to `[256, 2048]`), normalizes with ImageNet RGB mean/std (`[0.485, 0.456, 0.406]` / `[0.229, 0.224, 0.225]`), and runs `detector.onnx`.
- `contours.ts` extracts outer contours from the probability map via `findOuterContours` using Suzuki-Abe (1985) border following with `CHAIN_APPROX_SIMPLE` collinear compression, computes scanline-filled polygon mean scores (`computeContourMeanScore`), filters by `minSize` and `boxThresh`, and expands polygons via `clipper-lib` (`unclipContourToBBox`) scaled back to original image pixel coordinates.
- `order.ts` runs on unpadded DBNet boxes before proportional padding:
  - When `mergeOrphanMarks` is enabled, `mergeOrphanMarkLines` first calls `absorbNestedFragmentLines` to fold contained inner fragments (`child.area < 0.35 * parent.area` with `>= 75%` intersection overlap) into their parent box, then merges detached small marks (`h <= 0.52 * medianH`, width `<= 0.45 * parent.w`, vertical gap `<= max(8, 0.5 * parent.h)`) into the nearest qualifying parent line.
  - `sortLinesReadingOrder` clusters lines by center-Y using `yTolerance = Math.max(4.0, medianH * 0.7)` and sorts left-to-right within each row.
- After ordering and optional merging, `applyProportionalPadding` expands boxes by `round(bbox.h * padXFrac)` horizontally (capped at `MAX_PAD_X = 32` px) and `round(bbox.h * padYFrac)` vertically (capped at `MAX_PAD_Y = 18` px), clamped to page bounds.
- `DETECTOR_PRESETS` defines four named profiles (`ftc-standard`, `khmer-coeng-safe`, `high-res-dense`, `tight-split`). In `App.tsx`, changing the preset on an already-processed page in Full-Page mode triggers an automatic re-run using `overridePreset`.

### FTC V6 Recognition & Decoding (`src/engine/preprocessing/`, `src/engine/recognition/`, `src/engine/decoding/`)

- `rectify.ts` slices axis-aligned quads directly with zero padding/resampling, and uses a 4-point DLT homography (`extractLineCrop`) with bilinear sampling when a quad is rotated or skewed.
- `image.ts` composites RGBA over white (`rgbaToRgbWhiteComposite`), converts to ITU-R BT.601 grayscale (`rgbToGrayscaleItu601`), applies an Otsu polarity check (`ensureLightBackground`) to invert light-on-dark crops, resizes to height `64` (`V6_IMG_HEIGHT`) using Pillow-equivalent separable bilinear resampling (`resizePilBilinearGray`), and normalizes via `pixel / 127.5 - 1.0`.
- Crops wider than `4096` px (`V6_DEFAULT_MAX_TILE_WIDTH`) are split into overlapping tiles with `25%` overlap (`V6_TILE_OVERLAP_RATIO = 0.25`) and merged with `mergeOverlappingTileTexts` (`ctc.ts`, Ratcliff/Obershelp `SequenceMatcher` seam alignment).
- `decodeGreedyCtc` runs greedy CTC argmax decoding (`blankId = 0`, `padId = 1`, `ctcOffset = 2`, `downsampleStride = 4`) against `vocab_v3.json` (`509` tokens, `511` classes), computes uncalibrated mean max-softmax frame confidence across all output frames, and applies `normalizeKhmer` (`src/engine/decoding/khnormal.ts`) for Khmer Unicode character-order normalization.

### Interactive Workspace & Controls (`src/workspace/`, `src/components/`)

- Stored line `quad` and `bbox` coordinates stay in original unrotated page pixel space `(0..width, 0..height)`.
- `DocumentCanvas.tsx` transforms pages and overlays dynamically across `0°`, `90°`, `180°`, and `270°` views. Selected boxes display an 8-handle straight-line rectangular resizer (`nw`, `n`, `ne`, `e`, `se`, `s`, `sw`, `w`) plus polygon body drag-to-move, live `W×H px` dimensions in the canvas footer, `Add Line` box drawing, and single-line re-recognition (`recognizeLine`).
- `CameraDialog.tsx` captures local frames on explicit user action via `navigator.mediaDevices.getUserMedia` (rear/front toggle) with a mobile file-picker (`capture="environment"`) fallback, stopping all `MediaStreamTrack`s on capture, dismiss, Escape, or unmount.
- `ArchivalSelect.tsx` implements a keyboard-navigable WAI-ARIA listbox (`ArrowUp`/`ArrowDown`/`Home`/`End`/`Enter`/`Escape`/`Tab`) with reduced-motion support for runtime provider and detector profile selection.
- `store.ts` maintains a 100-entry (`MAX_HISTORY_ENTRIES = 100`) undo/redo history covering `UPDATE_LINE_TEXT`, `COMMIT_LINE_QUAD`, `ADD_LINE`, `DELETE_LINE`, `MOVE_LINE`, and `REPLACE_RECOGNIZED_LINE`.

## 4. Model & Manifest Contracts (`public/models/manifest.json`)

- `detector.onnx` (`Apache-2.0`): DBNet (`input: "x"`, `[1, 3, H, W]` RGB float32; `output: "sigmoid_0.tmp_0"`, `[1, 1, H, W]`). SHA-256 verified before session creation.
- `rec_v6.onnx` (`Apache-2.0`): FTC V6 Conv-SE CTC (`input: "images"`, `[1, 1, 64, width]` float32; `output: "logits"`, `[1, width // 4, 511]`). Bundled in `public/models/` and SHA-256 verified against `manifest.json`, with optional local `.onnx` side-loading (`loadRecognizerModel` in `manifest.ts`) that flags SHA-256 mismatches as custom overrides.
- `vocab_v3.json`: 509-entry token index map (`ctc_offset: 2`, `511` CTC classes).

## 5. Runtime & Offline Cache (`src/offline/`, `public/sw.js`)

- Under Cross-Origin Isolation (`COOP: same-origin`, `COEP: require-corp`), `configureOrtEnv` enables WASM SIMD and caps `ort.env.wasm.numThreads` at `min(hardwareConcurrency, 8)` (falling back to `1` thread when unisolated).
- When `preferredProvider === "webgpu"`, `OcrSessionManager` probes `navigator.gpu.requestAdapter()` and runs dummy detector/recognizer smoke inferences (`smokeTestDetector`, `smokeTestRecognizer`); any failure disposes the WebGPU session and falls back to WASM FP32.
- `cacheManager.ts` + `public/sw.js` stage the app shell, recursively discovered `/assets/*.js` worker/split chunks, self-hosted fonts, ORT/PDF.js/HEIC runtimes, and SHA-256-verified model artifacts in temporary caches before atomically promoting them to `ocr-kosal-app-v1` and `ocr-kosal-models-v1`.
