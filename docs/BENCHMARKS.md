# Benchmarks

Measured against the production `dist/` build served via `vite preview` in headless Playwright Chromium. All timings, heap snapshots, and asset sizes below were recorded directly by `scripts/benchmark.mjs`.

## Environment

- **Timestamp**: 2026-12-02T07:58:24.124Z
- **Host OS / Arch**: linux (x64)
- **CPU**: 12th Gen Intel(R) Core(TM) i5-12450HX (12 logical cores, ORT capped <= 8)
- **Browser**: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36
- **Cross-Origin Isolated (`COOP`/`COEP`)**: true
- **WebGPU in Headless Linux Chromium**: NOT AVAILABLE in headless Linux Chromium (requestAdapter returned null)

## Production Bundle & Asset Sizes (`dist/`)

| Artifact Group | Size | Notes |
| :--- | ---: | :--- |
| Initial App JS (`assets/index-*.js`) | 1446.7 KiB | Main React workbench bundle |
| Initial App CSS (`assets/index-*.css`) | 32.7 KiB | Tailwind v4 compiled styles |
| OCR Worker JS (`assets/ocr.worker-*.js`) | 529.0 KiB | Loaded lazily on OCR initialization |
| Self-Hosted Fonts (`fonts/`) | 463.0 KiB | Instrument Sans, Instrument Serif, IBM Plex Mono, Noto Sans Khmer |
| ONNX Runtime WASM (`runtime/ort/`) | 86.99 MiB | Self-hosted `ort-wasm-simd-threaded*.{mjs,wasm}` |
| PDF.js Runtime (`runtime/pdfjs/`) | 3.10 MiB | Worker, CMaps, and standard fonts |
| HEIC WASM Runtime (`runtime/heic/`) | 3.49 MiB | Dynamically loaded `libheif.wasm` + JS wrapper |
| `models/detector.onnx` | 2.32 MiB | DBNet line detector (Apache-2.0) |
| `models/rec_v6.onnx` | 4.43 MiB | FTC V6 recognizer (Apache-2.0, bundled in `public/models/`) |
| `models/vocab_v3.json` + meta/manifest | 13.7 KiB | Vocabulary (509 tokens) + manifest |
| **Total `dist/` on disk** | **130.92 MiB** | Includes `rec_v6.onnx` and Vite-emitted `assets/ort-*.wasm` (28.15 MiB) |

## Cold Initialization vs Warm Session Reuse (`numThreads = 4`)

| Run Phase | Init (ms) | Detect (ms) | Recognize (ms) | End-to-End (ms) | Max Main-Thread rAF Delta (ms) | JS Heap Used |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold first run (`khmer-page.png`, 20 lines) | 1321.1 | 416.8 | 361.7 | 787.7 | 33.3 | 32.54 MiB |
| Warm session reuse (`khmer-page.png`, 20 lines) | 0.0 | 156.4 | 181.1 | 347.8 | 16.7 | 36.84 MiB |
| Warm session reuse (`khmer-dense.png`, 32 lines) | 0.0 | 147.4 | 275.6 | 431.8 | 33.3 | 45.39 MiB |

## Thread Scaling Sweep (WASM FP32, Warm Sessions)

| Threads | Cold Init (ms) | `khmer-page` Detect (ms) | `khmer-page` Rec (ms) | `khmer-page` ms/line | `khmer-page` lines/s | `khmer-page` E2E (ms) | `khmer-dense` Detect (ms) | `khmer-dense` Rec (ms) | `khmer-dense` ms/line | `khmer-dense` lines/s | `khmer-dense` E2E (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1819.1 | 363.6 | 316.5 | 15.8 | 63.2 | 689.5 | 351.2 | 539.3 | 16.9 | 59.3 | 898.8 |
| 2 | 1286.5 | 179.9 | 180.1 | 9.0 | 111.1 | 371.0 | 183.7 | 299.8 | 9.4 | 106.7 | 493.8 |
| 4 | 1321.1 | 156.4 | 181.1 | 9.1 | 110.4 | 347.8 | 147.4 | 275.6 | 8.6 | 116.1 | 431.8 |
| 8 | 1444.6 | 161.8 | 187.8 | 9.4 | 106.5 | 359.7 | 159.8 | 348.3 | 10.9 | 91.9 | 519.4 |

## Desktop vs 4x CPU-Throttled Mobile (`numThreads = 4`, Warm Session)

| Profile | `khmer-page` Detect (ms) | `khmer-page` Rec (ms) | `khmer-page` E2E (ms) | `khmer-dense` Detect (ms) | `khmer-dense` Rec (ms) | `khmer-dense` E2E (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop (1x CPU) | 156.4 | 181.1 | 347.8 | 147.4 | 275.6 | 431.8 |
| Mobile 4x CPU Throttle (375x812) | 192.7 | 282.0 | 491.4 | 133.5 | 379.3 | 530.0 |

## Notes

- `performance.memory` values reflect main-thread JS heap under Chromium `--enable-precise-memory-info` (WASM linear memory inside the dedicated Worker is outside `usedJSHeapSize`).
- Max main-thread `requestAnimationFrame` delta measures UI responsiveness while OCR runs in the dedicated Web Worker.
- Browser engine matrix verified locally: Chromium (Playwright `chromium-1243` / Chrome 153 and system `/usr/bin/chromium` / Chrome 158). Playwright Firefox and WebKit patched builds were not installed in this environment, and system `/usr/bin/firefox` is incompatible with Playwright's Juggler protocol.
