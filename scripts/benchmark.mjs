#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const DOCS_BENCHMARKS = path.join(ROOT, "docs", "BENCHMARKS.md");
const PORT = 4174;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function resolveChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const defaultExe = chromium.executablePath();
  if (fs.existsSync(defaultExe)) return undefined;

  const cacheDir = path.join(os.homedir(), ".cache", "ms-playwright");
  if (fs.existsSync(cacheDir)) {
    const candidates = fs
      .readdirSync(cacheDir)
      .filter((name) => name.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const dir of candidates) {
      const exe = path.join(cacheDir, dir, "chrome-linux64", "chrome");
      if (fs.existsSync(exe)) return exe;
    }
  }
  if (fs.existsSync("/usr/bin/chromium")) return "/usr/bin/chromium";
  return undefined;
}

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push({ path: full, bytes: fs.statSync(full).size });
    }
  }
  return out;
}

function sumBytes(files) {
  return files.reduce((acc, f) => acc + f.bytes, 0);
}

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatKiB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function measureDistAssets() {
  const all = walkFiles(DIST_DIR);
  const rel = (f) => path.relative(DIST_DIR, f.path).replace(/\\/g, "/");

  const appJs = all.filter((f) => /^assets\/index-.*\.js$/.test(rel(f)));
  const appCss = all.filter((f) => /^assets\/index-.*\.css$/.test(rel(f)));
  const workerJs = all.filter((f) => /^assets\/ocr\.worker-.*\.js$/.test(rel(f)));
  const bundledOrtWasm = all.filter((f) => /^assets\/ort-.*\.wasm$/.test(rel(f)));
  const fonts = all.filter((f) => rel(f).startsWith("fonts/"));
  const ortRuntime = all.filter((f) => rel(f).startsWith("runtime/ort/"));
  const pdfjsRuntime = all.filter((f) => rel(f).startsWith("runtime/pdfjs/"));
  const heicRuntime = all.filter((f) => rel(f).startsWith("runtime/heic/"));

  const fileSize = (subpath) => {
    const p = path.join(DIST_DIR, subpath);
    return fs.existsSync(p) ? fs.statSync(p).size : 0;
  };

  const totalBytes = sumBytes(all);
  const recBytes = fileSize("models/rec_v6.onnx");

  return {
    totalDistBytes: totalBytes,
    totalDistWithoutRestrictedRecBytes: totalBytes - recBytes,
    initialAppJsBytes: sumBytes(appJs),
    initialAppCssBytes: sumBytes(appCss),
    workerJsBytes: sumBytes(workerJs),
    viteBundledOrtWasmBytes: sumBytes(bundledOrtWasm),
    fontsBytes: sumBytes(fonts),
    ortRuntimeBytes: sumBytes(ortRuntime),
    pdfjsRuntimeBytes: sumBytes(pdfjsRuntime),
    heicRuntimeBytes: sumBytes(heicRuntime),
    models: {
      detectorBytes: fileSize("models/detector.onnx"),
      recV6Bytes: recBytes,
      vocabV3Bytes: fileSize("models/vocab_v3.json"),
      recV6MetaBytes: fileSize("models/rec_v6_meta.json"),
      manifestBytes: fileSize("models/manifest.json"),
    },
  };
}

async function startPreviewServer() {
  const viteBin = path.join(ROOT, "node_modules", ".bin", "vite");
  const proc = spawn(viteBin, ["preview", "--port", String(PORT), "--host", "127.0.0.1"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(BASE_URL);
      if (res.ok) return proc;
    } catch {
      // Wait for server
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill("SIGTERM");
  throw new Error(`vite preview failed to start on ${BASE_URL}`);
}

async function runSinglePageMeasurement(page, fixtureRelPath, { measureRaf = true } = {}) {
  // Install rAF monitor inside page
  if (measureRaf) {
    await page.evaluate(() => {
      const win = window;
      win.__benchRafActive = true;
      win.__benchRafDeltas = [];
      let last = performance.now();
      const tick = (now) => {
        win.__benchRafDeltas.push(now - last);
        last = now;
        if (win.__benchRafActive) {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    });
  }

  const input = page.locator('input[aria-label="Choose files for OCR"]');
  await input.setInputFiles(path.join(ROOT, fixtureRelPath));
  await page.locator('button:visible:has-text("Recognize Page")').first().waitFor({
    state: "visible",
    timeout: 30_000,
  });

  await page.evaluate(() => {
    performance.clearMarks();
    performance.clearMeasures();
  });

  await page.locator('button:visible:has-text("Recognize Page")').first().click();
  await page
    .locator("span.uppercase:visible", { hasText: /^completed$/i })
    .first()
    .waitFor({ state: "visible", timeout: 90_000 });

  const metrics = await page.evaluate(() => {
    const win = window;
    win.__benchRafActive = false;
    const deltas = Array.isArray(win.__benchRafDeltas) ? win.__benchRafDeltas : [];
    const maxRafDeltaMs = deltas.length > 0 ? Math.max(...deltas) : null;

    const lastDuration = (name) => {
      const entries = performance.getEntriesByName(name, "measure");
      return entries.length > 0 ? entries[entries.length - 1].duration : 0;
    };

    const list = Array.from(
      document.querySelectorAll('ol[aria-label="Recognized text lines"]')
    ).find((el) => el.offsetParent !== null);
    const lineCount = list ? list.querySelectorAll("textarea").length : 0;

    const perfMem = performance.memory
      ? {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
        }
      : null;

    return {
      initMs: lastDuration("ocr:init"),
      detectMs: lastDuration("ocr:detect"),
      recognizeMs: lastDuration("ocr:recognize"),
      endToEndMs: lastDuration("ocr:page"),
      lineCount,
      maxRafDeltaMs,
      perfMem,
    };
  });

  const throughputLinesPerSec =
    metrics.recognizeMs > 0
      ? (metrics.lineCount / metrics.recognizeMs) * 1000
      : 0;

  return {
    ...metrics,
    perLineRecMs:
      metrics.lineCount > 0 ? metrics.recognizeMs / metrics.lineCount : 0,
    throughputLinesPerSec,
  };
}

async function clearWorkspace(page) {
  await page.locator('button:visible:has-text("Clear")').first().click();
  await page.locator('input[aria-label="Choose files for OCR"]').waitFor({
    state: "attached",
    timeout: 15_000,
  });
}

async function benchmarkThreadConfiguration(browser, threads, { cpuThrottleRate = 1, viewport } = {}) {
  const context = await browser.newContext(viewport ? { viewport } : {});
  const page = await context.newPage();
  let cdp = null;
  if (cpuThrottleRate > 1) {
    cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottleRate });
  }

  await page.goto(`${BASE_URL}/?threads=${threads}`, { waitUntil: "networkidle" });

  // Cold init + khmer-page.png
  const coldPage = await runSinglePageMeasurement(page, "tests/fixtures/real/khmer-page.png");
  await clearWorkspace(page);

  // Warm reuse khmer-page.png
  const warmPage = await runSinglePageMeasurement(page, "tests/fixtures/real/khmer-page.png");
  await clearWorkspace(page);

  // Warm khmer-dense.png
  const warmDense = await runSinglePageMeasurement(page, "tests/fixtures/real/khmer-dense.png");
  await clearWorkspace(page);

  if (cdp) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  }
  await context.close();

  return {
    threads,
    cpuThrottleRate,
    coldKhmerPage: coldPage,
    warmKhmerPage: warmPage,
    warmKhmerDense: warmDense,
  };
}

function renderMarkdown(report) {
  const a = report.assets;
  const rowsThread = report.threadSweep
    .map(
      (t) =>
        `| ${t.threads} | ${t.coldKhmerPage.initMs.toFixed(1)} | ${t.warmKhmerPage.detectMs.toFixed(1)} | ${t.warmKhmerPage.recognizeMs.toFixed(1)} | ${t.warmKhmerPage.perLineRecMs.toFixed(1)} | ${t.warmKhmerPage.throughputLinesPerSec.toFixed(1)} | ${t.warmKhmerPage.endToEndMs.toFixed(1)} | ${t.warmKhmerDense.detectMs.toFixed(1)} | ${t.warmKhmerDense.recognizeMs.toFixed(1)} | ${t.warmKhmerDense.perLineRecMs.toFixed(1)} | ${t.warmKhmerDense.throughputLinesPerSec.toFixed(1)} | ${t.warmKhmerDense.endToEndMs.toFixed(1)} |`
    )
    .join("\n");

  const t4 = report.threadSweep.find((t) => t.threads === 4) ?? report.threadSweep[0];
  const mob = report.mobileThrottled4x;

  return `# Benchmarks

Measured against the production \`dist/\` build served via \`vite preview\` in headless Playwright Chromium. All timings, heap snapshots, and asset sizes below were recorded directly by \`scripts/benchmark.mjs\`.

## Environment

- **Timestamp**: ${report.timestamp}
- **Host OS / Arch**: ${report.environment.platform} (${report.environment.arch})
- **CPU**: ${report.environment.cpuModel} (${report.environment.cpuCores} logical cores, ORT capped <= 8)
- **Browser**: ${report.environment.browserUserAgent}
- **Cross-Origin Isolated (\`COOP\`/\`COEP\`)**: ${report.environment.crossOriginIsolated}
- **WebGPU in Headless Linux Chromium**: ${report.environment.webgpuStatus}

## Production Bundle & Asset Sizes (\`dist/\`)

| Artifact Group | Size | Notes |
| :--- | ---: | :--- |
| Initial App JS (\`assets/index-*.js\`) | ${formatKiB(a.initialAppJsBytes)} | Main React workbench bundle |
| Initial App CSS (\`assets/index-*.css\`) | ${formatKiB(a.initialAppCssBytes)} | Tailwind v4 compiled styles |
| OCR Worker JS (\`assets/ocr.worker-*.js\`) | ${formatKiB(a.workerJsBytes)} | Loaded lazily on OCR initialization |
| Self-Hosted Fonts (\`fonts/\`) | ${formatKiB(a.fontsBytes)} | Instrument Sans, Instrument Serif, IBM Plex Mono, Noto Sans Khmer |
| ONNX Runtime WASM (\`runtime/ort/\`) | ${formatMiB(a.ortRuntimeBytes)} | Self-hosted \`ort-wasm-simd-threaded*.{mjs,wasm}\` |
| PDF.js Runtime (\`runtime/pdfjs/\`) | ${formatMiB(a.pdfjsRuntimeBytes)} | Worker, CMaps, and standard fonts |
| HEIC WASM Runtime (\`runtime/heic/\`) | ${formatMiB(a.heicRuntimeBytes)} | Dynamically loaded \`libheif.wasm\` + JS wrapper |
| \`models/detector.onnx\` | ${formatMiB(a.models.detectorBytes)} | DBNet line detector (Apache-2.0) |
| \`models/rec_v6.onnx\` | ${formatMiB(a.models.recV6Bytes)} | FTC V6 recognizer (local-only, excluded from git/public deploy) |
| \`models/vocab_v3.json\` + meta/manifest | ${formatKiB(a.models.vocabV3Bytes + a.models.recV6MetaBytes + a.models.manifestBytes)} | Vocabulary (509 tokens) + manifest |
| **Total \`dist/\` on disk** | **${formatMiB(a.totalDistBytes)}** | Includes local \`rec_v6.onnx\` and Vite-emitted \`assets/ort-*.wasm\` (${formatMiB(a.viteBundledOrtWasmBytes)}) |
| **Public deploy \`dist/\` (without \`rec_v6.onnx\`)** | **${formatMiB(a.totalDistWithoutRestrictedRecBytes)}** | Size when restricted \`rec_v6.onnx\` is excluded |

## Cold Initialization vs Warm Session Reuse (\`numThreads = ${t4.threads}\`)

| Run Phase | Init (ms) | Detect (ms) | Recognize (ms) | End-to-End (ms) | Max Main-Thread rAF Delta (ms) | JS Heap Used |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold first run (\`khmer-page.png\`, 20 lines) | ${t4.coldKhmerPage.initMs.toFixed(1)} | ${t4.coldKhmerPage.detectMs.toFixed(1)} | ${t4.coldKhmerPage.recognizeMs.toFixed(1)} | ${t4.coldKhmerPage.endToEndMs.toFixed(1)} | ${t4.coldKhmerPage.maxRafDeltaMs !== null ? t4.coldKhmerPage.maxRafDeltaMs.toFixed(1) : "N/A"} | ${t4.coldKhmerPage.perfMem ? formatMiB(t4.coldKhmerPage.perfMem.usedJSHeapSize) : "N/A"} |
| Warm session reuse (\`khmer-page.png\`, 20 lines) | ${t4.warmKhmerPage.initMs.toFixed(1)} | ${t4.warmKhmerPage.detectMs.toFixed(1)} | ${t4.warmKhmerPage.recognizeMs.toFixed(1)} | ${t4.warmKhmerPage.endToEndMs.toFixed(1)} | ${t4.warmKhmerPage.maxRafDeltaMs !== null ? t4.warmKhmerPage.maxRafDeltaMs.toFixed(1) : "N/A"} | ${t4.warmKhmerPage.perfMem ? formatMiB(t4.warmKhmerPage.perfMem.usedJSHeapSize) : "N/A"} |
| Warm session reuse (\`khmer-dense.png\`, 32 lines) | ${t4.warmKhmerDense.initMs.toFixed(1)} | ${t4.warmKhmerDense.detectMs.toFixed(1)} | ${t4.warmKhmerDense.recognizeMs.toFixed(1)} | ${t4.warmKhmerDense.endToEndMs.toFixed(1)} | ${t4.warmKhmerDense.maxRafDeltaMs !== null ? t4.warmKhmerDense.maxRafDeltaMs.toFixed(1) : "N/A"} | ${t4.warmKhmerDense.perfMem ? formatMiB(t4.warmKhmerDense.perfMem.usedJSHeapSize) : "N/A"} |

## Thread Scaling Sweep (WASM FP32, Warm Sessions)

| Threads | Cold Init (ms) | \`khmer-page\` Detect (ms) | \`khmer-page\` Rec (ms) | \`khmer-page\` ms/line | \`khmer-page\` lines/s | \`khmer-page\` E2E (ms) | \`khmer-dense\` Detect (ms) | \`khmer-dense\` Rec (ms) | \`khmer-dense\` ms/line | \`khmer-dense\` lines/s | \`khmer-dense\` E2E (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${rowsThread}

## Desktop vs 4x CPU-Throttled Mobile (\`numThreads = 4\`, Warm Session)

| Profile | \`khmer-page\` Detect (ms) | \`khmer-page\` Rec (ms) | \`khmer-page\` E2E (ms) | \`khmer-dense\` Detect (ms) | \`khmer-dense\` Rec (ms) | \`khmer-dense\` E2E (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop (1x CPU) | ${t4.warmKhmerPage.detectMs.toFixed(1)} | ${t4.warmKhmerPage.recognizeMs.toFixed(1)} | ${t4.warmKhmerPage.endToEndMs.toFixed(1)} | ${t4.warmKhmerDense.detectMs.toFixed(1)} | ${t4.warmKhmerDense.recognizeMs.toFixed(1)} | ${t4.warmKhmerDense.endToEndMs.toFixed(1)} |
| Mobile 4x CPU Throttle (375x812) | ${mob.warmKhmerPage.detectMs.toFixed(1)} | ${mob.warmKhmerPage.recognizeMs.toFixed(1)} | ${mob.warmKhmerPage.endToEndMs.toFixed(1)} | ${mob.warmKhmerDense.detectMs.toFixed(1)} | ${mob.warmKhmerDense.recognizeMs.toFixed(1)} | ${mob.warmKhmerDense.endToEndMs.toFixed(1)} |

## Notes

- \`performance.memory\` values reflect main-thread JS heap under Chromium \`--enable-precise-memory-info\` (WASM linear memory inside the dedicated Worker is outside \`usedJSHeapSize\`).
- Max main-thread \`requestAnimationFrame\` delta measures UI responsiveness while OCR runs in the dedicated Web Worker.
- Browser engine matrix verified locally: Chromium (Playwright \`chromium-1243\` / Chrome 153 and system \`/usr/bin/chromium\` / Chrome 158). Playwright Firefox and WebKit patched builds were not installed in this environment, and system \`/usr/bin/firefox\` is incompatible with Playwright's Juggler protocol.
`;
}

async function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error("dist/ does not exist. Run `pnpm build` first.");
  }

  const assets = measureDistAssets();
  const server = await startPreviewServer();
  const executablePath = resolveChromiumExecutable();

  let browser;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--enable-precise-memory-info"],
    });

    // Probe environment & WebGPU
    const probeCtx = await browser.newContext();
    const probePage = await probeCtx.newPage();
    await probePage.goto(BASE_URL, { waitUntil: "networkidle" });
    const envProbe = await probePage.evaluate(async () => {
      let webgpuStatus = "NOT AVAILABLE in headless Linux Chromium";
      const navGpu = navigator.gpu;
      if (navGpu && typeof navGpu.requestAdapter === "function") {
        try {
          const adapter = await navGpu.requestAdapter();
          webgpuStatus = adapter
            ? "Available (adapter acquired)"
            : "NOT AVAILABLE in headless Linux Chromium (requestAdapter returned null)";
        } catch (err) {
          webgpuStatus = `NOT AVAILABLE (${err instanceof Error ? err.message : String(err)})`;
        }
      }
      return {
        userAgent: navigator.userAgent,
        crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
        webgpuStatus,
      };
    });
    await probeCtx.close();

    const cpus = os.cpus();
    const threadSweep = [];
    for (const threads of [1, 2, 4, 8]) {
      console.error(`[bench] Running WASM FP32 benchmark with numThreads=${threads}...`);
      threadSweep.push(await benchmarkThreadConfiguration(browser, threads));
    }

    console.error("[bench] Running 4x CPU-throttled mobile benchmark (numThreads=4)...");
    const mobileThrottled4x = await benchmarkThreadConfiguration(browser, 4, {
      cpuThrottleRate: 4,
      viewport: { width: 375, height: 812 },
    });

    const report = {
      timestamp: new Date().toISOString(),
      environment: {
        platform: os.platform(),
        arch: os.arch(),
        cpuModel: cpus[0]?.model ?? "unknown",
        cpuCores: cpus.length,
        browserUserAgent: envProbe.userAgent,
        crossOriginIsolated: envProbe.crossOriginIsolated,
        webgpuStatus: envProbe.webgpuStatus,
      },
      assets,
      threadSweep,
      mobileThrottled4x,
    };

    const markdown = renderMarkdown(report);
    fs.mkdirSync(path.dirname(DOCS_BENCHMARKS), { recursive: true });
    fs.writeFileSync(DOCS_BENCHMARKS, markdown, "utf8");

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser?.close().catch(() => undefined);
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
