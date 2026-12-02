# Privacy and Security Architecture

`ocr.kosal.dev` is designed so user documents never leave the browser.

## 1. Zero Network Egress for User Content

- All format decoding, PDF rendering, line detection, and text recognition run locally in the browser main thread and dedicated Web Worker.
- No telemetry, analytics, crash-reporting beacons, or remote inference APIs exist in the codebase.
- All fonts (`@fontsource/*`), ONNX Runtime WASM/MJS binaries (`/runtime/ort/`), PDF.js worker/CMaps/standard fonts (`/runtime/pdfjs/`), and `libheif` WASM binaries (`/runtime/heic/`) are self-hosted on the same origin.
- Browser E2E verification (`tests/e2e/security-offline.spec.ts`) intercepts all requests and asserts zero outbound requests to non-local origins and zero `POST`/`PUT`/beacon requests during OCR.

## 2. Ephemeral Memory Lifecycle

- Uploaded or pasted files are decoded into in-memory `Uint8ClampedArray` / `Uint8Array` buffers and ephemeral `blob:` preview URLs.
- Decoded frames, OCR line states, and PDF passwords are never persisted to `localStorage`, `sessionStorage`, `IndexedDB`, or cookies.
- PDF passwords exist only inside React component state (`PasswordDialog`) and the active `pdfjs-dist` worker instance, and are cleared on dismiss, unlock, or `Clear`.
- Clicking `Clear`, removing a document tab, or closing/unloading the tab disposes document decoders (`pdfDoc.cleanup()`, `loadingTask.destroy()`, `HeifImage.free()`, `ImageBitmap.close()`), revokes all `blob:` object URLs (`FramePreviewCache.revokeAll()`), and terminates/releases ONNX sessions on unmount.

## 3. Security Headers (`public/_headers` & `vite.config.ts`)

Every response sets strict isolation and sandboxing headers:

- `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (enabling `SharedArrayBuffer` for multi-threaded ORT WASM while isolating cross-origin memory).
- `Cross-Origin-Resource-Policy: same-origin`.
- `Content-Security-Policy`:
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: geolocation=(), microphone=(), payment=(), usb=()`.

## 4. Untrusted File Handling

- **SVG Sanitization (`src/formats/svg.ts`)**: Rejects malformed XML, removes `<script>`, `<foreignObject>`, `<iframe>`, `<frame>`, `<object>`, `<embed>`, `<link>`, `<meta>`, `<base>`, and SMIL animation elements, strips all `on*` event handler attributes, blocks external `href`/`src` URLs (allowing only safe `#fragment` refs and base64 raster `data:image/...` URIs), and sanitizes `<style>` / `style` / CSS `url(...)` values before rasterizing.
- **Pixel Budgets (`src/formats/rgba.ts`)**: Enforces bounded image dimensions and pixel counts before allocating RGBA buffers for raster images, GIF frames, TIFF IFDs, and HEIC images.
- **Model Integrity**: Downloaded model and vocabulary artifacts are SHA-256 verified against `public/models/manifest.json` using Web Crypto `crypto.subtle.digest` both before inference and before atomic Cache Storage promotion.
