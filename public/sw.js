const APP_CACHE = "ocr-kosal-app-v1";
const MODEL_CACHE = "ocr-kosal-models-v1";

const CORE_SHELL_URLS = ["/", "/index.html", "/favicon.svg"];

const APP_PATH_PREFIXES = ["/assets/", "/runtime/", "/fonts/"];

function isCacheableAppPath(pathname) {
  if (CORE_SHELL_URLS.includes(pathname)) {
    return true;
  }
  return APP_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isModelPath(pathname) {
  return pathname.startsWith("/models/");
}

async function matchActiveCache(request) {
  const modelMatch = await caches.match(request, {
    cacheName: MODEL_CACHE,
    ignoreVary: true,
  });
  if (modelMatch) return modelMatch;
  return caches.match(request, {
    cacheName: APP_CACHE,
    ignoreVary: true,
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      await Promise.all(
        CORE_SHELL_URLS.map(async (url) => {
          try {
            const response = await fetch(url, { cache: "no-store" });
            if (response.ok) {
              await cache.put(url, response);
            }
          } catch {
            // Allow install to finish even if an individual asset fails temporarily
          }
        })
      );
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.map((name) => {
          if (name === APP_CACHE || name === MODEL_CACHE) {
            return Promise.resolve(false);
          }
          if (name.startsWith("ocr-kosal-")) {
            return caches.delete(name);
          }
          return Promise.resolve(false);
        })
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly same-origin HTTP(S) only; never cache blob:/data: or external URLs
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  const pathname = url.pathname;
  const cacheableApp = isCacheableAppPath(pathname);
  const modelRoute = isModelPath(pathname);

  if (!cacheableApp && !modelRoute) {
    if (request.mode === "navigate") {
      event.respondWith(
        (async () => {
          try {
            return await fetch(request);
          } catch {
            const cachedRoot =
              (await caches.match("/", { cacheName: APP_CACHE })) ||
              (await caches.match("/index.html", { cacheName: APP_CACHE }));
            return (
              cachedRoot ||
              new Response("Offline", {
                status: 503,
                statusText: "Service Unavailable",
              })
            );
          }
        })()
      );
    }
    return;
  }

  const bypassCache = request.cache === "no-store";
  event.respondWith(
    (async () => {
      if (!bypassCache) {
        const cached = await matchActiveCache(request);
        if (cached) {
          return cached;
        }
      }

      try {
        const networkResponse = await fetch(request);
        // Never populate MODEL_CACHE on unverified passive fetch; models are SHA-256 verified via cacheManager
        if (cacheableApp && networkResponse.ok && networkResponse.type === "basic") {
          const cache = await caches.open(APP_CACHE);
          await cache.put(request, networkResponse.clone());
        }
        return networkResponse;
      } catch (err) {
        if (request.mode === "navigate") {
          const fallback =
            (await caches.match("/", { cacheName: APP_CACHE })) ||
            (await caches.match("/index.html", { cacheName: APP_CACHE }));
          if (fallback) return fallback;
        }
        throw err;
      }
    })()
  );
});

async function collectCacheStatus() {
  const appCache = await caches.open(APP_CACHE);
  const modelCache = await caches.open(MODEL_CACHE);
  const [appKeys, modelKeys] = await Promise.all([
    appCache.keys(),
    modelCache.keys(),
  ]);
  return {
    appCache: APP_CACHE,
    modelCache: MODEL_CACHE,
    appEntries: appKeys.map((req) => new URL(req.url).pathname),
    modelEntries: modelKeys.map((req) => new URL(req.url).pathname),
  };
}

function replyToMessage(event, payload) {
  if (event.ports && event.ports[0]) {
    event.ports[0].postMessage(payload);
  } else if (event.source && typeof event.source.postMessage === "function") {
    event.source.postMessage(payload);
  }
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
    return;
  }

  if (data.type === "CACHE_STATUS") {
    event.waitUntil(
      collectCacheStatus().then((status) => {
        replyToMessage(event, { type: "CACHE_STATUS", ...status });
      })
    );
    return;
  }

  if (data.type === "PROVISION_OFFLINE") {
    event.waitUntil(
      (async () => {
        const urls = Array.isArray(data.urls)
          ? data.urls.filter(
              (u) => typeof u === "string" && u.startsWith("/") && !u.startsWith("//")
            )
          : CORE_SHELL_URLS;
        const appCache = await caches.open(APP_CACHE);
        const failed = [];
        for (const u of urls) {
          if (isModelPath(u)) continue;
          try {
            const res = await fetch(u, { cache: "no-store" });
            if (res.ok) {
              await appCache.put(u, res);
            } else {
              failed.push(u);
            }
          } catch {
            failed.push(u);
          }
        }
        const status = await collectCacheStatus();
        replyToMessage(event, {
          type: "PROVISION_OFFLINE",
          ok: failed.length === 0,
          failed,
          ...status,
        });
      })()
    );
  }
});
