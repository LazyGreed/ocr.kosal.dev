import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_CACHE_NAME,
  CORE_APP_SHELL_ASSETS,
  CORE_RUNTIME_ASSETS,
  MODEL_CACHE_NAME,
  getOfflineStatus,
  provisionOfflineBundle,
} from "../../../src/offline/cacheManager.ts";

class MemoryCache implements Cache {
  private readonly store = new Map<string, Response>();

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.pathname : new URL(request.url, "http://localhost").pathname;
    const hit = this.store.get(key);
    return hit ? hit.clone() : undefined;
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.pathname : new URL(request.url, "http://localhost").pathname;
    this.store.set(key, response.clone());
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.pathname : new URL(request.url, "http://localhost").pathname;
    return this.store.delete(key);
  }

  async keys(): Promise<readonly Request[]> {
    return Array.from(this.store.keys()).map(
      (k) => new Request(`http://localhost${k}`)
    );
  }

  async add(): Promise<void> {
    throw new Error("not implemented");
  }
  async addAll(): Promise<void> {
    throw new Error("not implemented");
  }
  async matchAll(): Promise<readonly Response[]> {
    return [];
  }
}

class MemoryCacheStorage implements CacheStorage {
  readonly map = new Map<string, MemoryCache>();

  async open(cacheName: string): Promise<Cache> {
    let cache = this.map.get(cacheName);
    if (!cache) {
      cache = new MemoryCache();
      this.map.set(cacheName, cache);
    }
    return cache;
  }

  async has(cacheName: string): Promise<boolean> {
    return this.map.has(cacheName);
  }

  async delete(cacheName: string): Promise<boolean> {
    return this.map.delete(cacheName);
  }

  async keys(): Promise<string[]> {
    return Array.from(this.map.keys());
  }

  async match(
    request: RequestInfo | URL,
    options?: MultiCacheQueryOptions
  ): Promise<Response | undefined> {
    if (options?.cacheName) {
      return this.map.get(options.cacheName)?.match(request);
    }
    for (const cache of this.map.values()) {
      const hit = await cache.match(request);
      if (hit) return hit;
    }
    return undefined;
  }
}

async function sha256OfBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("Offline cache verification and status", () => {
  let cacheStorage: MemoryCacheStorage;

  beforeEach(() => {
    cacheStorage = new MemoryCacheStorage();
    vi.stubGlobal("caches", cacheStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function setupFixtureServer(opts?: {
    rec404?: boolean;
    detector404?: boolean;
    corruptDetector?: boolean;
  }): Promise<void> {
    const detectorBytes = new TextEncoder().encode("detector-onnx-bytes");
    const recBytes = new TextEncoder().encode("rec-v6-onnx-bytes");
    const vocabBytes = new TextEncoder().encode('{"0":"a"}');
    const metaBytes = new TextEncoder().encode('{"version":6}');

    const manifest = {
      schema_version: 1,
      bundle_version: "2026.12.02-v6",
      artifacts: {
        detector: {
          file: "detector.onnx",
          url: "/models/detector.onnx",
          bytes: detectorBytes.byteLength,
          sha256: await sha256OfBytes(detectorBytes),
        },
        rec_v6: {
          file: "rec_v6.onnx",
          url: "/models/rec_v6.onnx",
          bytes: recBytes.byteLength,
          sha256: await sha256OfBytes(recBytes),
        },
        vocab_v3: {
          file: "vocab_v3.json",
          url: "/models/vocab_v3.json",
          bytes: vocabBytes.byteLength,
          sha256: await sha256OfBytes(vocabBytes),
        },
        rec_v6_meta: {
          file: "rec_v6_meta.json",
          url: "/models/rec_v6_meta.json",
          bytes: metaBytes.byteLength,
          sha256: await sha256OfBytes(metaBytes),
        },
      },
    };

    const fontsManifest = {
      families: [
        {
          family: "Noto Sans Khmer",
          faces: [
            {
              url: "/fonts/noto-sans-khmer/noto-sans-khmer-khmer-400-normal.woff2",
            },
          ],
        },
      ],
    };

    const html = `<!doctype html><html><head><script type="module" src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/index-abc.css"></head></html>`;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/models/manifest.json") {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url === "/fonts/fonts.json") {
        return new Response(JSON.stringify(fontsManifest), { status: 200 });
      }
      if (url === "/" || url === "/index.html") {
        return new Response(html, { status: 200 });
      }
      if (url === "/models/detector.onnx") {
        if (opts?.detector404) {
          return new Response("Not Found", { status: 404 });
        }
        const body = opts?.corruptDetector
          ? new TextEncoder().encode("tampered-detector")
          : detectorBytes;
        return new Response(body, { status: 200 });
      }
      if (url === "/models/rec_v6.onnx") {
        if (opts?.rec404) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response(recBytes, { status: 200 });
      }
      if (url === "/models/vocab_v3.json") {
        return new Response(vocabBytes, { status: 200 });
      }
      if (url === "/models/rec_v6_meta.json") {
        return new Response(metaBytes, { status: 200 });
      }
      return new Response("ok", { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
  }

  it("atomically verifies SHA-256 of every model and promotes active caches when complete", async () => {
    await setupFixtureServer();

    const result = await provisionOfflineBundle();

    expect(result.supported).toBe(true);
    expect(result.offlineReady).toBe(true);
    expect(result.recWeightsAvailable).toBe(true);
    expect(result.bundleVersion).toBe("2026.12.02-v6");
    expect(result.missingAssets).toEqual([]);
    expect(result.error).toBeUndefined();

    // Staging caches are cleaned up after atomic swap
    const keys = await cacheStorage.keys();
    expect(keys.sort()).toEqual([APP_CACHE_NAME, MODEL_CACHE_NAME].sort());

    // Discovered chunk assets and runtime/fonts are all verified in Cache Storage
    expect(result.cachedAssets).toContain("/assets/index-abc.js");
    expect(result.cachedAssets).toContain("/assets/index-abc.css");
    for (const asset of [...CORE_APP_SHELL_ASSETS, ...CORE_RUNTIME_ASSETS]) {
      expect(result.cachedAssets).toContain(asset);
    }

    const status = await getOfflineStatus();
    expect(status.offlineReady).toBe(true);
    expect(status.recWeightsAvailable).toBe(true);
  });

  it("commits verified redistributable model artifacts while keeping recWeightsAvailable=false and offlineReady=false when rec_v6.onnx returns 404", async () => {
    await setupFixtureServer({ rec404: true });

    const result = await provisionOfflineBundle();

    expect(result.offlineReady).toBe(false);
    expect(result.recWeightsAvailable).toBe(false);
    expect(result.missingAssets).toContain("/models/rec_v6.onnx");
    expect(result.error).toContain("/models/rec_v6.onnx");

    // Redistributable model artifacts are still committed and verified
    expect(await cacheStorage.has(MODEL_CACHE_NAME)).toBe(true);
    for (const url of [
      "/models/manifest.json",
      "/models/detector.onnx",
      "/models/vocab_v3.json",
      "/models/rec_v6_meta.json",
    ]) {
      const hit = await cacheStorage.match(url, { cacheName: MODEL_CACHE_NAME });
      expect(hit).toBeDefined();
    }
    expect(
      await cacheStorage.match("/models/rec_v6.onnx", {
        cacheName: MODEL_CACHE_NAME,
      })
    ).toBeUndefined();

    const status = await getOfflineStatus();
    expect(status.offlineReady).toBe(false);
    expect(status.recWeightsAvailable).toBe(false);
    expect(status.missingAssets).toEqual(["/models/rec_v6.onnx"]);
  });

  it("aborts atomic model cache swap when a redistributable model artifact returns 404", async () => {
    await setupFixtureServer({ detector404: true });

    const result = await provisionOfflineBundle();

    expect(result.offlineReady).toBe(false);
    expect(result.missingAssets).toContain("/models/detector.onnx");
    expect(result.error).toContain("/models/detector.onnx");
    expect(await cacheStorage.has(MODEL_CACHE_NAME)).toBe(false);
  });

  it("aborts atomic model cache swap on SHA-256 mismatch and preserves existing active cache", async () => {
    // First provision a valid bundle
    await setupFixtureServer();
    const initial = await provisionOfflineBundle();
    expect(initial.offlineReady).toBe(true);

    // Now simulate a corrupt detector.onnx download
    await setupFixtureServer({ corruptDetector: true });
    const failed = await provisionOfflineBundle();

    expect(failed.offlineReady).toBe(false);
    expect(failed.missingAssets).toContain("/models/detector.onnx");
    expect(failed.error).toMatch(/SHA-256 mismatch/i);

    // Previous active model cache remains intact
    const cachedDetector = await cacheStorage.match("/models/detector.onnx", {
      cacheName: MODEL_CACHE_NAME,
    });
    expect(cachedDetector).toBeDefined();
    expect(await cachedDetector?.text()).toBe("detector-onnx-bytes");
  });

  it("getOfflineStatus reports offlineReady=false when any required asset is missing from Cache Storage", async () => {
    await setupFixtureServer();
    await provisionOfflineBundle();

    // Remove one required runtime asset from app cache
    const appCache = await cacheStorage.open(APP_CACHE_NAME);
    await appCache.delete("/runtime/pdfjs/pdf.worker.min.mjs");

    const status = await getOfflineStatus();
    expect(status.offlineReady).toBe(false);
    expect(status.missingAssets).toContain(
      "/runtime/pdfjs/pdf.worker.min.mjs"
    );
  });
});
