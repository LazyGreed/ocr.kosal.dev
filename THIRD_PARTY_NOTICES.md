# Third-Party Notices and Licensing

This document records the licensing status of all upstream code, models, fonts,
and runtime libraries used by `ocr.kosal.dev`.

## Models and OCR Engine Components

| Component | Source | License | Redistribution Status |
| :--- | :--- | :--- | :--- |
| `fintech-ocr` inference architecture | `https://github.com/LazyGreed/fintech-ocr` | Apache-2.0 | Code ported under Apache-2.0 |
| `detector.onnx` (DBNet line detector) | `mrrtmob/kiri-ocr` (Copyright 2026 Blizzer), bundled via `fintech-ocr` | Apache-2.0 | Redistributable (`sha256: 69d10a2f151e0561e7e6c948ff0207a5fb84789fa6a4591d1d08138e3d82f1f9`) |
| `khnormal` Khmer character normalizer | `https://github.com/sillsdev/khmer-character-specification` (Copyright 2021-2024 SIL Global) | MIT | Redistributable (`src/engine/decoding/khnormal.ts`) |
| FTC V6 recognizer weights (`rec_v6.onnx`) | Local export from `fintech-ocr/models/rec/v6/model.safetensors` | Unverified redistribution rights | **Excluded from git and public deployment** until training font and text-corpus redistribution rights are verified (`sha256: 284da32e50b923b18286efe2c72cee6b6423a99e793a005fa7f4896179edb9a6`) |

## Self-Hosted Fonts (`public/fonts/`)

| Package | Copyright / Authors | License | Local License File |
| :--- | :--- | :--- | :--- |
| `@fontsource/instrument-sans` | Copyright 2022 The Instrument Sans Project Authors | SIL OFL-1.1 | `public/fonts/instrument-sans/LICENSE` |
| `@fontsource/instrument-serif` | Copyright 2022 The Instrument Serif Project Authors | SIL OFL-1.1 | `public/fonts/instrument-serif/LICENSE` |
| `@fontsource/ibm-plex-mono` | Copyright 2017 IBM Corp. | SIL OFL-1.1 | `public/fonts/ibm-plex-mono/LICENSE` |
| `@fontsource/noto-sans-khmer` | Copyright 2022 The Noto Project Authors | SIL OFL-1.1 | `public/fonts/noto-sans-khmer/LICENSE` |

## Runtime Libraries and Application Dependencies

| Package | Version | License | Notes |
| :--- | :--- | :--- | :--- |
| `onnxruntime-web` | 1.31.1 | MIT | Self-hosted WASM/MJS runtime under `public/runtime/ort/` |
| `pdfjs-dist` | 6.5.438 | Apache-2.0 | Self-hosted worker, CMaps, and standard fonts under `public/runtime/pdfjs/`; notice at `public/runtime/pdfjs/LICENSE` |
| `libheif-js` | 1.23.5 | LGPL-3.0 | Dynamically loaded WASM runtime under `public/runtime/heic/` (`libheif-bundle.mjs`, `libheif.wasm`) with full license text at `public/runtime/heic/LICENSE` |
| `utif2` | 4.1.0 | MIT | TIFF / multi-page TIFF decoder |
| `gifuct-js` | 2.1.2 | MIT | GIF / animated frame decoder |
| `clipper-lib` | 6.4.2 | BSL-1.0 | Polygon offset (`Vatti` unclipping) for DBNet post-processing |
| `react` / `react-dom` | 19.3.1 | MIT | UI runtime |
| `motion` | 14.14.0 | MIT | UI animation primitives (respects `prefers-reduced-motion`) |
| `lucide-react` | 1.84.0 | ISC | UI icons |
