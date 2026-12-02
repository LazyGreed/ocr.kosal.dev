# ocr.kosal.dev

Private, client-side Khmer and English OCR web workbench powered by DBNet line detection, the `FTC V6` Conv-SE CTC recognizer, and ONNX Runtime Web. Everything runs inside your browser with zero server uploads.

## Features

- **Full-Page & Cropped-Line Modes**: DBNet line detection + `FTC V6` recognition in Full Page mode, or direct `FTC V6` line recognition in Cropped Line mode (including overlong > 4096 px tiling and dark-background inversion).
- **Khmer Unicode Normalization**: Ports `khnormal` character reordering and cleans stray zero-width joiner artifacts.
- **Broad Local Format Support**: `PNG`, `JPEG`, `WebP`, `BMP`, `GIF` (with explicit multi-frame switcher), `AVIF`, `TIFF` (multi-page switcher), `SVG` (DOM-sanitized), `HEIC`/`HEIF` (self-hosted `libheif` WASM), and `PDF` (local `pdfjs-dist` rendering, multi-page batch/range selection, and in-memory password unlock).
- **Interactive Review & Export**: Synchronized polygon overlay, corner vertex dragging + single-line re-recognition, custom line box drawing, line reordering, 100-step Undo/Redo, clipboard copy, and UTF-8 `.txt` / schema v1.0.0 `.ocr.json` export.
- **Offline Ready**: Explicit Cache Storage provisioning (`Download for Offline Use`) with Service Worker serving and SHA-256 verification of all model artifacts against `public/models/manifest.json`.
- **Zero Egress & Strict Isolation**: Self-hosted fonts and runtimes, `COOP`/`COEP`/`CORP` cross-origin isolation, strict CSP, and automatic WebGPU-to-WASM FP32 fallback.

## Licensing Gate Notice

- Application code (`ocr.kosal.dev` and `fintech-ocr` inference ports), `detector.onnx` (`kiri-ocr`), and `rec_v6.onnx` (`FTC V6`, trained on open fonts and public data without citation requirement) are distributed under **Apache-2.0**.
- Raw upstream checkpoints (`*.safetensors`, `*.pt`, `*.pth`, `*.ckpt`) stay excluded from git and deployment via `.gitignore` and `scripts/check-no-restricted-weights.mjs`.
- `public/models/rec_v6.onnx` is bundled in the repository for out-of-the-box browser inference, while optional local `.onnx` side-loading remains available in-browser for custom recognizer weights.

## Local Setup

Prerequisites: Node.js 22+, `pnpm`, and (for local model export) the upstream `fintech-ocr` repository and Python environment.

```bash
# 1. Install JS dependencies
pnpm install

# 2. Provision self-hosted fonts and ORT / PDF.js / HEIC runtimes into public/
node scripts/provision-assets.mjs

# 3. Export local FTC V6 ONNX weights and manifest (requires local checkpoint)
python3 scripts/export-models/export_models.py

# 4. Run development server
pnpm dev
```

## Verification Commands

```bash
# Licensing gate check (must pass before any commit/deploy)
node scripts/check-no-restricted-weights.mjs

# TypeScript typecheck
pnpm lint

# Unit & Node ONNX parity suite
OMP_NUM_THREADS=4 pnpm vitest run

# Production build
pnpm build

# Browser E2E suite (Playwright Chromium against vite preview)
pnpm test:e2e

# Browser benchmark suite (writes docs/BENCHMARKS.md from measured runs)
node scripts/benchmark.mjs
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Privacy & Security](docs/PRIVACY.md)
- [Benchmarks](docs/BENCHMARKS.md)
- [Deployment (Vercel / Cloudflare Pages)](docs/DEPLOYMENT.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
- [License (Apache-2.0)](LICENSE)
