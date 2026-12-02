# Deployment Guide

`ocr.kosal.dev` is a static single-page application built with Vite. Vercel (`vercel.json`) is the primary deployment target; Cloudflare Pages (`public/_headers`, `public/_redirects`) is also documented below with its static asset size constraints.

## 1. Licensing Gate Pre-Deploy Checklist

Before publishing or deploying to a public hosting environment, verify every item below:

- [x] **Recognizer weights (`rec_v6.onnx`) clearance**: Cleared by the model author for redistribution under `Apache-2.0` (trained on open fonts and public data without citation requirement) and bundled in `public/models/rec_v6.onnx`.
- [ ] **No raw training checkpoints in build output**: Confirm `*.safetensors`, `*.pt`, `*.pth`, and `*.ckpt` files are **NOT** tracked in git or included in `dist/` (enforced by `.gitignore` and `node scripts/check-no-restricted-weights.mjs`).
- [ ] **Optional custom `.onnx` side-loading verified**: The UI keeps the optional local `.onnx` override capability as a power-user feature (and falls back cleanly to local `.onnx` side-loading if a custom deployment omits `/models/rec_v6.onnx` with HTTP 404).
- [ ] **LGPL-3.0 compliance for `libheif-js`**: Confirm `dist/runtime/heic/LICENSE` and `THIRD_PARTY_NOTICES.md` remain bundled alongside `dist/runtime/heic/libheif.wasm` and `libheif-bundle.mjs`.
- [ ] **Clean CI & weight check**: `node scripts/check-no-restricted-weights.mjs`, `pnpm lint`, `pnpm build`, and unit tests pass on the commit being deployed.

## 2. Vercel Deployment (Primary)

Vercel configuration is defined in [`vercel.json`](../vercel.json):

- **Framework preset**: `vite`
- **Production branch**: `main`
- **Install command**: `pnpm install --frozen-lockfile`
- **Build command**: `pnpm build`
- **Output directory**: `dist`
- **Custom domain**: `ocr.kosal.dev`

Note: `public/fonts/`, `public/runtime/`, and `public/models/` (`detector.onnx`, `rec_v6.onnx`, `vocab_v3.json`, `rec_v6_meta.json`, and `manifest.json`) are committed in git (and runtime/font assets can be refreshed deterministically via `node scripts/provision-assets.mjs`). Vercel builds from git deploy with `rec_v6.onnx` bundled out of the box, while keeping the custom `.onnx` override capability as an optional power-user feature.

### Headers and 404 Preservation

- `vercel.json` mirrors `public/_headers` with cross-origin isolation (`COOP`, `COEP`, `CORP`), strict `Content-Security-Policy`, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), and `Cache-Control` rules for `/fonts/(.*)`, `/runtime/(.*)`, and `/models/(.*)`.
- `vercel.json` intentionally omits any catch-all `/(.*) -> /index.html` rewrite so missing `/models/*.onnx` or `.wasm` paths return a genuine HTTP 404 instead of serving HTML (preserving clean error handling and optional custom `.onnx` side-loading on custom hosts that omit bundled weights).

## 3. Verifying Security Headers and 404 Behavior

After deployment, verify headers on `https://ocr.kosal.dev/`:

```bash
curl -sI https://ocr.kosal.dev/ | grep -iE 'cross-origin|content-security-policy|x-content-type|x-frame-options'
```

Expected headers:
- `Cross-Origin-Opener-Policy: same-origin`
- `Cross-Origin-Embedder-Policy: require-corp`
- `Cross-Origin-Resource-Policy: same-origin`
- `Content-Security-Policy` restricting `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' blob: data:`, `object-src 'none'`, `frame-ancestors 'none'`
- `Cache-Control: public, max-age=31536000, immutable` on `/fonts/*` and `/runtime/*`
- `Cache-Control: public, max-age=86400, must-revalidate` on `/models/*`

If a custom deployment omits `rec_v6.onnx`, verify missing model paths return HTTP 404 rather than HTML:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://ocr.kosal.dev/models/rec_v6.onnx
```

## 4. Cloudflare Pages (Alternative)

Cloudflare Pages uses `public/_headers` (copied to `dist/_headers`) for security/cache headers and `public/_redirects` (copied to `dist/_redirects`) to keep static 404 responses on missing `.onnx` / `.wasm` assets:

- **Build command**: `pnpm install --frozen-lockfile && pnpm build`
- **Build output directory**: `dist`
- **25 MiB static asset limit**: Cloudflare Pages enforces a 25 MiB per-file limit on static assets in `dist`. `public/runtime/ort/ort-wasm-simd-threaded.wasm` (15 MiB) fits directly, whereas `public/runtime/ort/ort-wasm-simd-threaded.jsep.wasm` (29 MiB) and `public/runtime/ort/ort-wasm-simd-threaded.asyncify.wasm` (28 MiB) exceed 25 MiB and cannot be uploaded directly as static Pages assets. Workarounds are either (1) switching to a WASM-only `onnxruntime-web/wasm` build that omits the JSEP and Asyncify binaries from `dist/runtime/ort/`, or (2) serving the larger `.wasm` binaries from Cloudflare R2 via a same-origin Cloudflare Worker route under `ocr.kosal.dev/runtime/ort/` or `assets/` with COEP/CORP headers intact.
