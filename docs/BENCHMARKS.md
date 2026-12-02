# Benchmarks

Measured against the production `dist/` build served via `vite preview` in headless Playwright Chromium. All timings, heap snapshots, and asset sizes below were recorded directly by `scripts/benchmark.mjs`.

## Environment

- **Timestamp**: 2026-12-02T05:48:01.355Z
- **Host OS / Arch**: linux (x64)
- **CPU**: 12th Gen Intel(R) Core(TM) i5-12450HX (12 logical cores, ORT capped <= 8)
- **Browser**: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/153.0.0.0 Safari/537.36
- **Cross-Origin Isolated (`COOP`/`COEP`)**: true
- **WebGPU in Headless Linux Chromium**: NOT AVAILABLE in headless Linux Chromium (requestAdapter returned null)

## Production Bundle & Asset Sizes (`dist/`)

| Artifact Group | Size | Notes |
| :--- | ---: | :--- |
| Initial App JS (`assets/index-*.js`) | 1289.2 KiB | Main React workbench bundle |
| Initial App CSS (`assets/index-*.css`) | 29.1 KiB | Tailwind v4 compiled styles |
| OCR Worker JS (`assets/ocr.worker-*.js`) | 526.3 KiB | Loaded lazily on OCR initialization |
| Self-Hosted Fonts (`fonts/`) | 463.0 KiB | Instrument Sans, Instrument Serif, IBM Plex Mono, Noto Sans Khmer |
| ONNX Runtime WASM (`runtime/ort/`) | 86.99 MiB | Self-hosted `ort-wasm-simd-threaded*.{mjs,wasm}` |
| PDF.js Runtime (`runtime/pdfjs/`) | 3.10 MiB | Worker, CMaps, and standard fonts |
| HEIC WASM Runtime (`runtime/heic/`) | 3.49 MiB | Dynamically loaded `libheif.wasm` + JS wrapper |
| `models/detector.onnx` | 2.32 MiB | DBNet line detector (Apache-2.0) |
| `models/rec_v6.onnx` | 4.43 MiB | FTC V6 recognizer (local-only, excluded from git/public deploy) |
| `models/vocab_v3.json` + meta/manifest | 13.7 KiB | Vocabulary (509 tokens) + manifest |
| **Total `dist/` on disk** | **130.76 MiB** | Includes local `rec_v6.onnx` and Vite-emitted `assets/ort-*.wasm` (28.15 MiB) |
| **Public deploy `dist/` (without `rec_v6.onnx`)** | **126.33 MiB** | Size when restricted `rec_v6.onnx` is excluded |

## Cold Initialization vs Warm Session Reuse (`numThreads = 4`)

| Run Phase | Init (ms) | Detect (ms) | Recognize (ms) | End-to-End (ms) | Max Main-Thread rAF Delta (ms) | JS Heap Used |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold first run (`khmer-page.png`, 20 lines) | 1656.8 | 516.7 | 349.7 | 873.6 | 33.3 | 18.36 MiB |
| Warm session reuse (`khmer-page.png`, 20 lines) | 0.0 | 253.4 | 263.0 | 529.5 | 16.7 | 21.17 MiB |
| Warm session reuse (`khmer-dense.png`, 32 lines) | 0.0 | 291.0 | 384.5 | 688.5 | 16.7 | 63.61 MiB |

## Thread Scaling Sweep (WASM FP32, Warm Sessions)

| Threads | Cold Init (ms) | `khmer-page` Detect (ms) | `khmer-page` Rec (ms) | `khmer-page` ms/line | `khmer-page` lines/s | `khmer-page` E2E (ms) | `khmer-dense` Detect (ms) | `khmer-dense` Rec (ms) | `khmer-dense` ms/line | `khmer-dense` lines/s | `khmer-dense` E2E (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1432.8 | 359.4 | 321.7 | 16.1 | 62.2 | 693.9 | 346.3 | 514.7 | 16.1 | 62.2 | 875.0 |
| 2 | 1723.8 | 236.8 | 244.4 | 12.2 | 81.8 | 493.4 | 240.5 | 426.7 | 13.3 | 75.0 | 682.7 |
| 4 | 1656.8 | 253.4 | 263.0 | 13.1 | 76.0 | 529.5 | 291.0 | 384.5 | 12.0 | 83.2 | 688.5 |
| 8 | 1758.6 | 228.4 | 281.9 | 14.1 | 70.9 | 523.7 | 249.8 | 467.2 | 14.6 | 68.5 | 731.9 |

## Desktop vs 4x CPU-Throttled Mobile (`numThreads = 4`, Warm Session)

| Profile | `khmer-page` Detect (ms) | `khmer-page` Rec (ms) | `khmer-page` E2E (ms) | `khmer-dense` Detect (ms) | `khmer-dense` Rec (ms) | `khmer-dense` E2E (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop (1x CPU) | 253.4 | 263.0 | 529.5 | 291.0 | 384.5 | 688.5 |
| Mobile 4x CPU Throttle (375x812) | 205.6 | 267.2 | 498.5 | 372.4 | 497.7 | 893.3 |

## Notes

- `performance.memory` values reflect main-thread JS heap under Chromium `--enable-precise-memory-info` (WASM linear memory inside the dedicated Worker is outside `usedJSHeapSize`).
- Max main-thread `requestAnimationFrame` delta measures UI responsiveness while OCR runs in the dedicated Web Worker.
- Browser engine matrix verified locally: Chromium (Playwright `chromium-1243` / Chrome 153 and system `/usr/bin/chromium` / Chrome 158). Playwright Firefox and WebKit patched builds were not installed in this environment, and system `/usr/bin/firefox` is incompatible with Playwright's Juggler protocol.
