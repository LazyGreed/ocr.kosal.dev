<div align="center">

<img
  src="public/favicon.svg"
  alt="OCR. monogram"
  width="56"
  height="56"
/>

# OCR.

Private, client-side Khmer and English browser OCR powered by DBNet and FTC V6.

![React 19](https://img.shields.io/badge/React-19-485BFF?style=flat-square&logo=react&logoColor=F7F7F2)
![TypeScript](https://img.shields.io/badge/TypeScript-7.0-17191B?style=flat-square&logo=typescript&logoColor=F7F7F2)
![Vite 8](https://img.shields.io/badge/Vite-8.4-485BFF?style=flat-square&logo=vite&logoColor=F7F7F2)
![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4.3-17191B?style=flat-square&logo=tailwindcss&logoColor=F7F7F2)
![ONNX Runtime Web](https://img.shields.io/badge/ONNX_Runtime_Web-1.31-485BFF?style=flat-square&logo=onnx&logoColor=F7F7F2)
[![CI](https://img.shields.io/github/actions/workflow/status/LazyGreed/ocr.kosal.dev/ci.yml?branch=main&style=flat-square&label=CI&color=17191B&logo=githubactions&logoColor=F7F7F2)](https://github.com/LazyGreed/ocr.kosal.dev/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-485BFF?style=flat-square)](LICENSE)

[Quick Start](#quick-start) · [Pipeline](#pipeline) · [Detector Profiles](#detector-profiles) · [Supported Formats](#supported-formats) · [Design System](#design-system) · [Verification](#verification) · [Documentation](#documentation)

</div>

## Overview

`ocr.kosal.dev` is a client-side Khmer and English OCR workbench built as a sibling application to [kosal.dev](https://kosal.dev). Format decoding, DBNet line detection, `FTC V6` Conv-SE CTC recognition, `khnormal` Unicode normalization, editing, and export run strictly inside your browser with zero server uploads.

It supports both **Full Page** mode (`document`: DBNet line detection followed by `FTC V6` per-line recognition) and **Cropped Line** mode (`line-only`: direct `FTC V6` recognition on single-line crops, including overlong `> 4096` px tiling and dark-background Otsu inversion). Inference executes in a dedicated Web Worker on WASM FP32 (multi-threaded via `SharedArrayBuffer` under `COOP`/`COEP`) or WebGPU with automatic WASM fallback, and all model, font, and runtime assets can be provisioned into Cache Storage for offline use.

## Pipeline

```mermaid
flowchart LR
  A["Input (File / Camera / Paste / PDF)"] --> B["Format Decoder"]
  B --> C["DBNet Detector"]
  C --> D["Merge & Pad"]
  D --> E["Crop / Rectify"]
  E --> F["V6 Preprocess"]
  F --> G["FTC V6 ONNX"]
  G --> H["Greedy CTC + khnormal"]
  H --> I["Editable Workspace & Export"]
```

In **Cropped Line** mode, the pipeline skips `DBNet Detector` and `Merge & Pad` and sends the decoded line crop directly to `V6 Preprocess`.

## Detector Profiles

Four `DETECTOR_PRESETS` are defined in [`src/engine/types.ts`](src/engine/types.ts). Selecting a different preset in **Full Page** mode after a page has already run automatically re-runs detection and recognition with the updated parameters (`overridePreset` in [`src/App.tsx`](src/App.tsx)).

| Preset ID | UI Label | `maxSide` | `thresh` / `boxThresh` | `unclipRatio` | `padXFrac` / `padYFrac` | `mergeOrphanMarks` | When to Use |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: | :--- |
| `ftc-standard` | FTC Standard | 960 | `0.30` / `0.50` | `3.0` | `0` / `0` | `false` | Exact parity with upstream `fintech-ocr` defaults |
| `khmer-coeng-safe` | Khmer Coeng Safe | 960 | `0.28` / `0.48` | `3.4` | `0.45` / `0.28` | `true` | Khmer lines with stacked coeng subscripts, vowel marks, or nested fragments |
| `high-res-dense` | High-Res Small Print | 1600 | `0.24` / `0.42` | `3.0` | `0.18` / `0.14` | `true` | High-resolution scans, dense tables, and small print |
| `tight-split` | Tight Line Split | 960 | `0.36` / `0.56` | `2.0` | `0` / `0` | `false` | Closely stacked lines that merge together under standard unclip |

## Supported Formats

Format detection inspects magic bytes and container brands in [`src/formats/loader.ts`](src/formats/loader.ts) before dispatching to the format-specific decoder:

| Format | Decoder Path | Capabilities & Isolation |
| :--- | :--- | :--- |
| `PNG` / `JPEG` / `WebP` / `BMP` / `AVIF` | [`src/formats/loader.ts`](src/formats/loader.ts) | Native `createImageBitmap` / `<img>` rasterization composited over white within a 64 MP pixel budget |
| `GIF` | [`src/formats/gif.ts`](src/formats/gif.ts) | Full-frame compositing via `gifuct-js` with an explicit frame switcher |
| `TIFF` | [`src/formats/tiff.ts`](src/formats/tiff.ts) | Multi-page IFD decoding via `utif2` with per-page navigation and batch recognition |
| `SVG` | [`src/formats/svg.ts`](src/formats/svg.ts) | Parsed via `DOMParser`; strips `<script>`, `<foreignObject>`, `<iframe>`, SMIL, `on*` handlers, external URLs, and unsafe CSS before white-canvas rasterization |
| `HEIC` / `HEIF` | [`src/formats/heic.ts`](src/formats/heic.ts) | Attempts native `createImageBitmap` first, then falls back to self-hosted `libheif-js` WASM (`/runtime/heic/libheif-bundle.mjs`) |
| `PDF` | [`src/formats/pdf.ts`](src/formats/pdf.ts) | Local `pdfjs-dist` worker (`/runtime/pdfjs/pdf.worker.min.mjs`) with CMaps, standard fonts (`useSystemFonts: false`), page range picker, and in-memory password unlock |
| `Live Camera` | [`src/components/CameraDialog.tsx`](src/components/CameraDialog.tsx) | On-demand `getUserMedia` preview (rear/front toggle) plus mobile file-picker (`capture="environment"`) fallback; tracks stop immediately on capture, dismiss, Escape, or unmount |

## Interactive Workbench & Export

- **8-Handle Line Box Editor**: [`DocumentCanvas.tsx`](src/components/DocumentCanvas.tsx) overlays detected quads on the zoomed or rotated (`0°`/`90°`/`180°`/`270°`) page with 8 straight-line rectangular resize handles (`nw`, `n`, `ne`, `e`, `se`, `s`, `sw`, `w`), drag-to-move, live `W×H px` readout, and `Add Line` drawing mode.
- **Keyboard-Accessible Selectors**: [`ArchivalSelect.tsx`](src/components/ArchivalSelect.tsx) provides WAI-ARIA listbox controls (`ArrowUp`/`ArrowDown`/`Home`/`End`/`Enter`/`Escape`/`Tab`) for execution provider and detector profile switching while honoring `prefers-reduced-motion`.
- **Line Editing & History**: Supports inline Khmer and English text editing, single-line re-recognition (`Re-run Line`), line reordering, deletion, and 100-step Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`) in [`src/workspace/store.ts`](src/workspace/store.ts).
- **UTF-8 TXT & Schema v1.0.0 JSON Export**: [`src/export/serializers.ts`](src/export/serializers.ts) exports plain UTF-8 `.txt` and structured `.ocr.json` (`schemaVersion: "1.0.0"`) containing model SHA-256 provenance, `originalText` vs edited `text`, polygon coordinates, and `confidenceUncalibrated: true` (reported confidence is raw mean max-softmax frame probability, not a calibrated accuracy metric).
- **Offline Provisioning**: `Download for Offline Use` in [`src/offline/cacheManager.ts`](src/offline/cacheManager.ts) stages the app shell, built worker chunks, fonts, runtimes, and SHA-256-verified models into Cache Storage (`ocr-kosal-app-v1`, `ocr-kosal-models-v1`) served by [`public/sw.js`](public/sw.js), with optional local `.onnx` override support.

## Project Structure

```text
.
├── .github/
│   └── workflows/ci.yml
├── docs/
│   ├── ARCHITECTURE.md
│   ├── BENCHMARKS.md
│   ├── DEPLOYMENT.md
│   └── PRIVACY.md
├── public/
│   ├── fonts/               # Self-hosted Instrument Sans/Serif, IBM Plex Mono, Noto Sans Khmer
│   ├── models/              # detector.onnx, rec_v6.onnx, vocab_v3.json, rec_v6_meta.json, manifest.json
│   ├── runtime/             # Self-hosted ort/, pdfjs/, and heic/ WASM/MJS runtimes
│   ├── _headers
│   ├── _redirects
│   ├── favicon.svg
│   └── sw.js
├── scripts/
│   ├── export-models/       # PyTorch/safetensors -> ONNX export and parity fixture generators
│   ├── benchmark.mjs
│   ├── check-no-restricted-weights.mjs
│   └── provision-assets.mjs
├── src/
│   ├── components/          # DocumentCanvas, ResultsPanel, CameraDialog, ArchivalSelect, dialogs
│   ├── engine/              # detection/, preprocessing/, recognition/, decoding/, runtime/
│   ├── export/              # UTF-8 .txt and schema v1.0.0 .ocr.json serializers
│   ├── formats/             # Format sniffing and PNG/JPEG/WebP/BMP/AVIF/GIF/TIFF/SVG/HEIC/PDF decoders
│   ├── offline/             # Cache Storage staging and SHA-256 verification
│   ├── styles/              # Tailwind v4 theme tokens and self-hosted @font-face rules
│   ├── workers/             # Dedicated OCR Web Worker and main-thread client bridge
│   └── workspace/           # Reducer store (100-step undo/redo) and export adapter
├── tests/
│   ├── e2e/                 # Playwright Chromium specs (formats, parity, responsive-a11y, security-offline, workspace)
│   ├── fixtures/            # Synthetic and real Khmer/English parity test assets
│   └── unit/                # Vitest unit and Node ONNX parity suites
├── LICENSE
├── THIRD_PARTY_NOTICES.md
├── index.html
├── package.json
├── tsconfig.json
├── vercel.json
└── vite.config.ts
```

## Quick Start

Prerequisites: Node.js 22+ and `pnpm`. Model artifacts (`public/models/detector.onnx`, `public/models/rec_v6.onnx`), self-hosted fonts, and WASM runtimes are tracked in the repository, so local setup requires no external downloads.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Optional asset refresh and upstream model re-export:

```bash
# Refresh self-hosted fonts and ORT / PDF.js / HEIC runtimes into public/
node scripts/provision-assets.mjs

# Re-export FTC V6 ONNX weights and manifest from upstream fintech-ocr
python3 scripts/export-models/export_models.py
```

## Verification

```bash
# TypeScript typecheck
pnpm lint

# Unit & Node ONNX parity tests
OMP_NUM_THREADS=4 pnpm vitest run

# Verify no raw training checkpoints (*.safetensors, *.pt, *.pth, *.ckpt) are tracked
node scripts/check-no-restricted-weights.mjs

# Production build into dist/
pnpm build

# Browser E2E suite (Playwright Chromium against vite preview)
pnpm test:e2e

# Browser benchmark suite (regenerates docs/BENCHMARKS.md from measured runs)
node scripts/benchmark.mjs
```

## Design System

The interface shares the `kosal.dev` archival palette calibrated for WCAG AA contrast. Typography uses `Instrument Sans` for UI and headings, `Instrument Serif` for editorial accents, `IBM Plex Mono` for indices, coordinates, and controls, and `Noto Sans Khmer` for Khmer script rendering. All four font families are self-hosted in `public/fonts/`.

| Token | Hex | Role | Verified Contrast (WCAG AA) |
| :--- | :--- | :--- | :--- |
| Paper | `#F7F7F2` | Primary page background | Base surface |
| Paper Alt | `#EFEFE8` | Toolbars, dialogs, and canvas wells | Secondary surface |
| Ink | `#17191B` | Primary body text, headings, and active controls | `16.40:1` on Paper |
| Cobalt | `#485BFF` | Selected line boxes, handles, and focus outlines | `4.64:1` on Paper |
| Deep Cobalt | `#3548D5` | Links, status tags, and labels on `#EFEFE8` surfaces | `5.98:1` on Paper Alt, `6.43:1` on Paper |
| Graphite | `#656A67` | Secondary captions, counts, and metadata | `5.13:1` on Paper |
| Rules | `#DCDDD5` | Hairline borders and structural dividers | Structural grid only |

## Documentation

- [Architecture Guide](docs/ARCHITECTURE.md): End-to-end pipeline diagram, module layout, DBNet/FTC V6 preprocessing and decoding contracts, coordinate spaces, and Worker/Cache lifecycle.
- [Privacy & Security](docs/PRIVACY.md): Zero-egress guarantees, ephemeral memory lifecycle, `COOP`/`COEP`/CSP/camera headers, SVG sanitization, and SHA-256 verification.
- [Benchmarks](docs/BENCHMARKS.md): Production `dist/` bundle sizes, cold vs warm timings, thread-scaling sweep, and 4x CPU-throttled mobile numbers measured in headless Chromium.
- [Deployment Guide](docs/DEPLOYMENT.md): Vercel (`vercel.json`) and Cloudflare Pages (`public/_headers`, `public/_redirects`) configuration, header checks, and 404 preservation.
- [Third-Party Notices](THIRD_PARTY_NOTICES.md): Attributions and license status for models, fonts, and runtime dependencies.

## Licensing

Application source code, `public/models/detector.onnx`, and `public/models/rec_v6.onnx` are licensed under Apache-2.0. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for full license terms and third-party attributions (`fintech-ocr`, `kiri-ocr`, `khnormal`, `@fontsource/*`, `onnxruntime-web`, `pdfjs-dist`, `libheif-js`). Upstream model research lives in [LazyGreed/fintech-ocr](https://github.com/LazyGreed/fintech-ocr), and the companion portfolio workbench lives at [kosal.dev](https://kosal.dev).
