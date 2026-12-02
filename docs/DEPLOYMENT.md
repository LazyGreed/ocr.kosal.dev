# Deployment Guide

`ocr.kosal.dev` is a static single-page application built with Vite. Vercel (`vercel.json`) is the primary deployment target; Cloudflare Pages (`public/_headers`, `public/_redirects`) is also documented below with its static asset size constraints.

## 1. Licensing Gate Pre-Deploy Checklist

Before publishing or deploying to a public hosting environment, verify every item below:

- [ ] **Recognizer weights (`rec_v6.onnx`) clearance**: `rec_v6.onnx` is currently excluded from git via `.gitignore` and enforced by `node scripts/check-no-restricted-weights.mjs` because training font and text-corpus redistribution rights have not yet been cleared.
- [ ] **No restricted weights in build output**: Confirm `dist/models/rec_v6.onnx` and any `*.safetensors` / `*.pt` / `*.pth` / `*.ckpt` files are **NOT** included in a public deployment unless redistribution rights are explicitly cleared and documented in `THIRD_PARTY_NOTICES.md`.
- [ ] **Side-loading behavior verified**: When `/models/rec_v6.onnx` is absent (returns HTTP 404), the UI detects `MODEL_NOT_FOUND` and displays the local `.onnx` side-loading control so authorized users can load their own `rec_v6.onnx` locally in-browser without hosting restricted weights publicly.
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

Note: `public/fonts/`, `public/runtime/`, and `public/models/detector.onnx`, `vocab_v3.json`, `rec_v6_meta.json`, and `manifest.json` are committed or provisioned deterministically via `node scripts/provision-assets.mjs`. Because `public/models/rec_v6.onnx` is gitignored, Vercel builds from git will deploy without `rec_v6.onnx` until weights are cleared for public distribution.

### Headers and 404 Preservation

- `vercel.json` mirrors `public/_headers` with cross-origin isolation (`COOP`, `COEP`, `CORP`), strict `Content-Security-Policy`, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), and `Cache-Control` rules for `/fonts/(.*)`, `/runtime/(.*)`, and `/models/(.*)`.
- `vercel.json` intentionally omits any catch-all `/(.*) -> /index.html` rewrite so missing `/models/rec_v6.onnx` returns a genuine HTTP 404 (triggering `MODEL_NOT_FOUND` and in-browser `.onnx` side-loading instead of serving HTML).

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

When `rec_v6.onnx` is omitted from public hosting, verify it returns HTTP 404 rather than HTML:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://ocr.kosal.dev/models/rec_v6.onnx
```

## 4. Cloudflare Pages (Alternative)

Cloudflare Pages uses `public/_headers` (copied to `dist/_headers`) for security/cache headers and `public/_redirects` (copied to `dist/_redirects`) to keep static 404 responses on missing `.onnx` / `.wasm` assets:

- **Build command**: `pnpm install --frozen-lockfile && pnpm build`
- **Build output directory**: `dist`
- **25 MiB static asset limit**: Cloudflare Pages enforces a 25 MiB per-file limit on static assets in `dist`. `public/runtime/ort/ort-wasm-simd-threaded.wasm` (15 MiB) fits directly, whereas `public/runtime/ort/ort-wasm-simd-threaded.jsep.wasm` (29 MiB) and `public/runtime/ort/ort-wasm-simd-threaded.asyncify.wasm` (28 MiB) exceed 25 MiB and cannot be uploaded directly as static Pages assets. Workarounds are either (1) switching to a WASM-only `onnxruntime-web/wasm` build that omits the JSEP and Asyncify binaries from `dist/runtime/ort/`, or (2) serving the larger `.wasm` binaries from Cloudflare R2 via a same-origin Cloudflare Worker route under `ocr.kosal.dev/runtime/ort/` or `assets/` with COEP/CORP headers intact.
