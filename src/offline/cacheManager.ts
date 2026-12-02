export const APP_CACHE_NAME = "ocr-kosal-app-v1";
export const MODEL_CACHE_NAME = "ocr-kosal-models-v1";
export const MODEL_CACHE_PREFIX = "ocr-kosal-models-";
export const APP_CACHE_PREFIX = "ocr-kosal-app-";

export const CORE_APP_SHELL_ASSETS = ["/", "/index.html", "/favicon.svg"];

export const CORE_RUNTIME_ASSETS = [
  "/runtime/ort/ort-wasm-simd-threaded.mjs",
  "/runtime/ort/ort-wasm-simd-threaded.wasm",
  "/runtime/ort/ort-wasm-simd-threaded.jsep.mjs",
  "/runtime/ort/ort-wasm-simd-threaded.jsep.wasm",
  "/runtime/pdfjs/pdf.worker.min.mjs",
  "/runtime/heic/libheif-bundle.mjs",
  "/runtime/heic/libheif.wasm",
];

export const DEFAULT_MODEL_URLS = [
  "/models/manifest.json",
  "/models/detector.onnx",
  "/models/rec_v6.onnx",
  "/models/vocab_v3.json",
  "/models/rec_v6_meta.json",
];

export interface ModelArtifactManifestEntry {
  file: string;
  url: string;
  bytes: number;
  sha256: string;
  redistributable?: boolean;
  license?: string;
}

export interface ModelManifest {
  schema_version: number;
  bundle_version: string;
  artifacts: Record<string, ModelArtifactManifestEntry>;
}

export interface FontsManifest {
  families: Array<{
    family: string;
    license?: string;
    faces: Array<{
      url: string;
    }>;
  }>;
}

export interface OfflineStatus {
  supported: boolean;
  registered: boolean;
  offlineReady: boolean;
  cachedAssets: string[];
  totalAssets: number;
  missingAssets: string[];
  bundleVersion: string | null;
  recWeightsAvailable: boolean;
  error?: string;
}

export interface OfflineProvisionProgress {
  completed: number;
  total: number;
  currentAsset: string;
}

export interface OfflineProvisionResult extends OfflineStatus {
  verifiedSha256: Record<string, string>;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export async function verifySha256(
  buffer: ArrayBuffer,
  expectedHex: string
): Promise<{ valid: boolean; actualHex: string }> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Web Crypto subtle.digest is required for SHA-256 verification.");
  }
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const actualHex = bytesToHex(new Uint8Array(digest));
  return {
    valid: actualHex.toLowerCase() === expectedHex.trim().toLowerCase(),
    actualHex,
  };
}

function isSameOriginAssetPath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;
  return true;
}

/**
 * Extracts same-origin asset references (built JS/CSS chunks, icons, etc.)
 * from HTML markup while rejecting any external or protocol-relative URLs.
 */
export function discoverAppShellAssets(htmlText: string): string[] {
  const discovered = new Set<string>();
  const attrRe = /(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(htmlText)) !== null) {
    const raw = (match[1] ?? match[2] ?? "").trim();
    if (!isSameOriginAssetPath(raw)) continue;
    const cleanPath = raw.split("#")[0].split("?")[0];
    if (
      cleanPath.startsWith("/assets/") ||
      cleanPath.endsWith(".js") ||
      cleanPath.endsWith(".mjs") ||
      cleanPath.endsWith(".css") ||
      cleanPath.endsWith(".svg")
    ) {
      discovered.add(cleanPath);
    }
  }

  if (
    typeof performance !== "undefined" &&
    typeof performance.getEntriesByType === "function" &&
    typeof location !== "undefined"
  ) {
    const entries = performance.getEntriesByType("resource");
    for (const entry of entries) {
      try {
        const parsed = new URL(entry.name);
        if (
          parsed.origin === location.origin &&
          parsed.pathname.startsWith("/assets/")
        ) {
          discovered.add(parsed.pathname);
        }
      } catch {
        // Ignore malformed resource URLs
      }
    }
  }

  return Array.from(discovered);
}

function contentTypeForUrl(url: string): string {
  if (url.endsWith(".json")) return "application/json; charset=utf-8";
  if (url.endsWith(".mjs") || url.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }
  if (url.endsWith(".wasm")) return "application/wasm";
  if (url.endsWith(".woff2")) return "font/woff2";
  if (url.endsWith(".svg")) return "image/svg+xml";
  if (url.endsWith(".css")) return "text/css; charset=utf-8";
  if (url.endsWith(".html") || url === "/") return "text/html; charset=utf-8";
  return "application/octet-stream";
}

async function isServiceWorkerRegistered(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return Boolean(reg);
  } catch {
    return false;
  }
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
  });
  return registration;
}

async function readJsonFromCacheOrNetwork<T>(
  url: string,
  preferNetwork: boolean
): Promise<T | null> {
  if (!preferNetwork && typeof caches !== "undefined") {
    try {
      const cached = await caches.match(url);
      if (cached && cached.ok) {
        return (await cached.json()) as T;
      }
    } catch {
      // Fallback to network
    }
  }

  if (typeof fetch === "function") {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        return (await res.json()) as T;
      }
    } catch {
      // Fallback to cache if network fails
    }
  }

  if (preferNetwork && typeof caches !== "undefined") {
    try {
      const cached = await caches.match(url);
      if (cached && cached.ok) {
        return (await cached.json()) as T;
      }
    } catch {
      // Ignore
    }
  }

  return null;
}

async function readTextFromCacheOrNetwork(
  url: string,
  preferNetwork: boolean
): Promise<string | null> {
  if (!preferNetwork && typeof caches !== "undefined") {
    try {
      const cached = await caches.match(url);
      if (cached && cached.ok) {
        return await cached.text();
      }
    } catch {
      // Fallback to network
    }
  }

  if (typeof fetch === "function") {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        return await res.text();
      }
    } catch {
      // Fallback to cache if network fails
    }
  }

  if (preferNetwork && typeof caches !== "undefined") {
    try {
      const cached = await caches.match(url);
      if (cached && cached.ok) {
        return await cached.text();
      }
    } catch {
      // Ignore
    }
  }

  return null;
}

function discoverBundleChunkAssets(jsText: string): string[] {
  const discovered = new Set<string>();
  const chunkRe = /["'`]\/?(assets\/[A-Za-z0-9_.-]+\.(?:js|mjs|css))["'`]/g;
  let match: RegExpExecArray | null;
  while ((match = chunkRe.exec(jsText)) !== null) {
    discovered.add(`/${match[1]}`);
  }
  return Array.from(discovered);
}

async function collectRequiredAssetList(preferNetwork: boolean): Promise<{
  appAndRuntimeUrls: string[];
  fontUrls: string[];
  modelUrls: string[];
  manifest: ModelManifest | null;
}> {
  const manifest = await readJsonFromCacheOrNetwork<ModelManifest>(
    "/models/manifest.json",
    preferNetwork
  );
  const fontsManifest = await readJsonFromCacheOrNetwork<FontsManifest>(
    "/fonts/fonts.json",
    preferNetwork
  );

  const appSet = new Set<string>([
    ...CORE_APP_SHELL_ASSETS,
    ...CORE_RUNTIME_ASSETS,
  ]);

  const htmlText =
    (await readTextFromCacheOrNetwork("/index.html", preferNetwork)) ??
    (await readTextFromCacheOrNetwork("/", preferNetwork));
  if (htmlText) {
    for (const asset of discoverAppShellAssets(htmlText)) {
      appSet.add(asset);
    }
  }

  // Recursively discover built worker and split JS/CSS chunks referenced by /assets/*.js
  const scannedScripts = new Set<string>();
  const pendingScripts = Array.from(appSet).filter(
    (u) => u.startsWith("/assets/") && (u.endsWith(".js") || u.endsWith(".mjs"))
  );
  while (pendingScripts.length > 0) {
    const scriptUrl = pendingScripts.shift()!;
    if (scannedScripts.has(scriptUrl)) continue;
    scannedScripts.add(scriptUrl);
    const scriptText = await readTextFromCacheOrNetwork(scriptUrl, preferNetwork);
    if (!scriptText) continue;
    for (const chunkAsset of discoverBundleChunkAssets(scriptText)) {
      if (!appSet.has(chunkAsset)) {
        appSet.add(chunkAsset);
        if (chunkAsset.endsWith(".js") || chunkAsset.endsWith(".mjs")) {
          pendingScripts.push(chunkAsset);
        }
      }
    }
  }

  const fontSet = new Set<string>(["/fonts/fonts.json"]);
  if (fontsManifest?.families) {
    for (const family of fontsManifest.families) {
      for (const face of family.faces) {
        if (isSameOriginAssetPath(face.url)) {
          fontSet.add(face.url);
        }
      }
    }
  }

  const modelSet = new Set<string>(["/models/manifest.json"]);
  if (manifest?.artifacts) {
    for (const entry of Object.values(manifest.artifacts)) {
      if (entry?.url && isSameOriginAssetPath(entry.url)) {
        modelSet.add(entry.url);
      }
    }
  } else {
    for (const fallbackUrl of DEFAULT_MODEL_URLS) {
      modelSet.add(fallbackUrl);
    }
  }

  return {
    appAndRuntimeUrls: Array.from(appSet),
    fontUrls: Array.from(fontSet),
    modelUrls: Array.from(modelSet),
    manifest,
  };
}

async function copyCacheEntries(
  sourceCache: Cache,
  targetCache: Cache,
  urls: string[]
): Promise<void> {
  for (const url of urls) {
    const match = await sourceCache.match(url);
    if (match) {
      await targetCache.put(url, match.clone());
    }
  }
}

async function pruneUnusedEntries(
  cache: Cache,
  keepUrls: string[]
): Promise<void> {
  if (typeof cache.keys !== "function") return;
  const keepSet = new Set(keepUrls);
  const keys = await cache.keys();
  await Promise.all(
    keys.map((req) => {
      try {
        const pathname = new URL(req.url, "http://localhost").pathname;
        if (!keepSet.has(pathname)) {
          return cache.delete(req);
        }
      } catch {
        // Ignore unparseable URL
      }
      return Promise.resolve(false);
    })
  );
}

async function deleteStaleCaches(
  prefix: string,
  keepCacheName: string
): Promise<void> {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix) && name !== keepCacheName)
      .map((name) => caches.delete(name))
  );
}

/**
 * Inspects Cache Storage directly to report verified offline availability.
 */
export async function getOfflineStatus(): Promise<OfflineStatus> {
  const registered = await isServiceWorkerRegistered();

  if (typeof caches === "undefined") {
    return {
      supported: false,
      registered,
      offlineReady: false,
      cachedAssets: [],
      totalAssets: 0,
      missingAssets: [],
      bundleVersion: null,
      recWeightsAvailable: false,
    };
  }

  const { appAndRuntimeUrls, fontUrls, modelUrls, manifest } =
    await collectRequiredAssetList(false);

  const allRequired = Array.from(
    new Set([...appAndRuntimeUrls, ...fontUrls, ...modelUrls])
  );

  const cachedAssets: string[] = [];
  const missingAssets: string[] = [];

  for (const url of allRequired) {
    const match = await caches.match(url);
    if (match) {
      cachedAssets.push(url);
    } else {
      missingAssets.push(url);
    }
  }

  const recWeightsAvailable = cachedAssets.includes("/models/rec_v6.onnx");
  const offlineReady =
    allRequired.length > 0 &&
    missingAssets.length === 0 &&
    recWeightsAvailable;

  return {
    supported: true,
    registered,
    offlineReady,
    cachedAssets,
    totalAssets: allRequired.length,
    missingAssets,
    bundleVersion: manifest?.bundle_version ?? null,
    recWeightsAvailable,
  };
}

function isOptionalRestrictedModelArtifact(
  artifact: ModelArtifactManifestEntry
): boolean {
  return (
    artifact.redistributable === false ||
    artifact.url === "/models/rec_v6.onnx" ||
    artifact.file === "rec_v6.onnx"
  );
}

/**
 * Downloads app shell, runtime WASM/MJS, fonts, and model artifacts into
 * staging caches, SHA-256 verifies model artifacts against manifest.json
 * BEFORE atomically promoting to the active caches and removing stale caches.
 */
export async function provisionOfflineBundle(
  onProgress?: (progress: OfflineProvisionProgress) => void
): Promise<OfflineProvisionResult> {
  const registered = await isServiceWorkerRegistered();

  if (typeof caches === "undefined") {
    return {
      supported: false,
      registered,
      offlineReady: false,
      cachedAssets: [],
      totalAssets: 0,
      missingAssets: [],
      bundleVersion: null,
      recWeightsAvailable: false,
      verifiedSha256: {},
      error: "Cache Storage API is unavailable in this environment.",
    };
  }

  const manifestRes = await fetch("/models/manifest.json", {
    cache: "no-store",
  });
  if (!manifestRes.ok) {
    return {
      supported: true,
      registered,
      offlineReady: false,
      cachedAssets: [],
      totalAssets: DEFAULT_MODEL_URLS.length,
      missingAssets: [...DEFAULT_MODEL_URLS],
      bundleVersion: null,
      recWeightsAvailable: false,
      verifiedSha256: {},
      error: `Failed to fetch /models/manifest.json (HTTP ${manifestRes.status}).`,
    };
  }

  const manifestBytes = await manifestRes.arrayBuffer();
  const manifest = JSON.parse(
    new TextDecoder("utf-8").decode(manifestBytes)
  ) as ModelManifest;

  const { appAndRuntimeUrls, fontUrls } = await collectRequiredAssetList(true);
  const appAssetUrls = Array.from(new Set([...appAndRuntimeUrls, ...fontUrls]));
  const artifactEntries = Object.values(manifest.artifacts ?? {});

  const totalAssets =
    appAssetUrls.length + 1 + artifactEntries.length;
  let completed = 0;

  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tempAppCacheName = `${APP_CACHE_PREFIX}staging-${nonce}`;
  const tempModelCacheName = `${MODEL_CACHE_PREFIX}staging-${nonce}`;

  const tempAppCache = await caches.open(tempAppCacheName);
  const tempModelCache = await caches.open(tempModelCacheName);

  const failedAppAssets: string[] = [];
  const failedRequiredModelAssets: string[] = [];
  const failedOptionalModelAssets: string[] = [];
  const verifiedModelUrls: string[] = ["/models/manifest.json"];
  const verifiedSha256: Record<string, string> = {};
  const errorMessages: string[] = [];

  try {
    // 1. Download app shell, runtime WASM/MJS, and fonts into staging app cache
    for (const url of appAssetUrls) {
      onProgress?.({ completed, total: totalAssets, currentAsset: url });
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) {
          failedAppAssets.push(url);
          errorMessages.push(`${url} returned HTTP ${res.status}`);
        } else {
          await tempAppCache.put(url, res);
        }
      } catch (err) {
        failedAppAssets.push(url);
        errorMessages.push(
          `${url} failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      completed += 1;
    }

    // 2. Store manifest.json and verify every model artifact SHA-256 in staging model cache
    onProgress?.({
      completed,
      total: totalAssets,
      currentAsset: "/models/manifest.json",
    });
    await tempModelCache.put(
      "/models/manifest.json",
      new Response(manifestBytes, {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      })
    );
    completed += 1;

    for (const artifact of artifactEntries) {
      onProgress?.({
        completed,
        total: totalAssets,
        currentAsset: artifact.url,
      });
      const isOptional = isOptionalRestrictedModelArtifact(artifact);
      try {
        const res = await fetch(artifact.url, { cache: "no-store" });
        if (!res.ok) {
          if (isOptional && res.status === 404) {
            failedOptionalModelAssets.push(artifact.url);
          } else {
            failedRequiredModelAssets.push(artifact.url);
          }
          errorMessages.push(
            `${artifact.url} unavailable (HTTP ${res.status})`
          );
        } else {
          const buffer = await res.arrayBuffer();
          const { valid, actualHex } = await verifySha256(
            buffer,
            artifact.sha256
          );
          if (!valid) {
            failedRequiredModelAssets.push(artifact.url);
            errorMessages.push(
              `SHA-256 mismatch for ${artifact.file}: expected ${artifact.sha256}, got ${actualHex}`
            );
          } else {
            verifiedSha256[artifact.url] = actualHex;
            verifiedModelUrls.push(artifact.url);
            await tempModelCache.put(
              artifact.url,
              new Response(buffer, {
                status: 200,
                headers: {
                  "Content-Type": contentTypeForUrl(artifact.url),
                  "X-OCR-SHA256": actualHex,
                },
              })
            );
          }
        }
      } catch (err) {
        failedRequiredModelAssets.push(artifact.url);
        errorMessages.push(
          `${artifact.url} download failed: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      completed += 1;
    }

    // 3. Atomic swap: promote app cache if all app/runtime/font assets succeeded;
    //    promote model cache if EVERY required redistributable model artifact passed
    //    download and SHA-256 verification (optional rec_v6.onnx may 404 on public hosts).
    if (failedAppAssets.length === 0) {
      const activeAppCache = await caches.open(APP_CACHE_NAME);
      await copyCacheEntries(tempAppCache, activeAppCache, appAssetUrls);
      await pruneUnusedEntries(activeAppCache, appAssetUrls);
      await deleteStaleCaches(APP_CACHE_PREFIX, APP_CACHE_NAME);
    }

    if (failedRequiredModelAssets.length === 0) {
      const activeModelCache = await caches.open(MODEL_CACHE_NAME);
      await copyCacheEntries(tempModelCache, activeModelCache, verifiedModelUrls);
      await pruneUnusedEntries(activeModelCache, verifiedModelUrls);
      await deleteStaleCaches(MODEL_CACHE_PREFIX, MODEL_CACHE_NAME);
    }
  } finally {
    await caches.delete(tempAppCacheName).catch(() => false);
    await caches.delete(tempModelCacheName).catch(() => false);
  }

  const failedModelAssets = [
    ...failedRequiredModelAssets,
    ...failedOptionalModelAssets,
  ];
  const status = await getOfflineStatus();
  const missingUnion = Array.from(
    new Set([
      ...status.missingAssets,
      ...failedAppAssets,
      ...failedModelAssets,
    ])
  );
  const recWeightsAvailable =
    status.recWeightsAvailable && !failedModelAssets.includes("/models/rec_v6.onnx");
  const offlineReady =
    status.offlineReady &&
    failedAppAssets.length === 0 &&
    failedModelAssets.length === 0 &&
    recWeightsAvailable;

  return {
    ...status,
    offlineReady,
    recWeightsAvailable,
    missingAssets: missingUnion,
    verifiedSha256,
    error: errorMessages.length > 0 ? errorMessages.join("; ") : undefined,
  };
}

export async function clearOfflineCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith("ocr-kosal-"))
      .map((name) => caches.delete(name))
  );
}
