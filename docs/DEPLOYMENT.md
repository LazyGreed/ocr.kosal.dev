# Deployment Guide (Cloudflare Pages)

`ocr.kosal.dev` is a static single-page application built with Vite and deployed to Cloudflare Pages with custom headers (`public/_headers`) and SPA fallback routing (`public/_redirects`).

## 1. Licensing Gate Pre-Deploy Checklist

Before publishing or deploying to a public Cloudflare Pages environment, verify every item below:

- [ ] **Recognizer weights (`rec_v6.onnx`) clearance**: `rec_v6.onnx` is currently excluded from git via `.gitignore` and enforced by `node scripts/check-no-restricted-weights.mjs` because training font and text-corpus redistribution rights have not yet been cleared.
- [ ] **No restricted weights in build output**: Confirm `dist/models/rec_v6.onnx` and any `*.safetensors` / `*.pt` / `*.pth` / `*.ckpt` files are **NOT** included in a public deployment unless redistribution rights are explicitly cleared and documented in `THIRD_PARTY_NOTICES.md`.
- [ ] **Side-loading behavior verified**: When `/models/rec_v6.onnx` is absent (returns HTTP 404), the UI detects `MODEL_NOT_FOUND` and displays the local `.onnx` side-loading control so authorized users can load their own `rec_v6.onnx` locally in-browser without hosting restricted weights publicly.
- [ ] **LGPL-3.0 compliance for `libheif-js`**: Confirm `dist/runtime/heic/LICENSE` and `THIRD_PARTY_NOTICES.md` remain bundled alongside `dist/runtime/heic/libheif.wasm` and `libheif-bundle.mjs`.
- [ ] **Clean CI & weight check**: `node scripts/check-no-restricted-weights.mjs`, `pnpm lint`, `pnpm build`, and unit tests pass on the commit being deployed.

## 2. Cloudflare Pages Build Settings

- **Production branch**: `main`
- **Build command**:
  ```bash
  pnpm install --frozen-lockfile && pnpm build
  ```
- **Build output directory**: `dist`
- **Custom domain**: `ocr.kosal.dev`

Note: `public/fonts/`, `public/runtime/`, and `public/models/detector.onnx`, `vocab_v3.json`, `rec_v6_meta.json`, and `manifest.json` are committed or provisioned deterministically via `node scripts/provision-assets.mjs`. Because `public/models/rec_v6.onnx` is gitignored, Cloudflare Pages builds from git will deploy without `rec_v6.onnx` until weights are cleared for public distribution.

## 3. Verifying Security Headers (`public/_headers`)

Cloudflare Pages applies `public/_headers` to `dist/_headers` automatically. After deployment, verify headers on `https://ocr.kosal.dev/`:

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

## 4. Cloudflare Pages 25 MiB Static Asset Limit

Cloudflare Pages enforces a 25 MiB per-file limit on static assets in `dist`:

- `public/runtime/ort/ort-wasm-simd-threaded.wasm` is 15 MiB and fits within Cloudflare Pages' 25 MiB per-file limit directly.
- `public/runtime/ort/ort-wasm-simd-threaded.jsep.wasm` (29 MiB) and `public/runtime/ort/ort-wasm-simd-threaded.asyncify.wasm` (28 MiB) exceed Cloudflare Pages' 25 MiB per-file limit and cannot be uploaded directly as static Pages assets.

For public Cloudflare Pages deployment, use one of two approaches:

1. **WASM-only runtime**: Switch to a WASM-only `onnxruntime-web/wasm` build and omit the JSEP and Asyncify binaries from `dist/runtime/ort/`.
2. **Same-origin R2 + Worker routing**: Serve the larger `.wasm` binaries from Cloudflare R2 via a same-origin Cloudflare Worker route under `ocr.kosal.dev/runtime/ort/` or `assets/`, keeping COEP/CORP headers intact.
