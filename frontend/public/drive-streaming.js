(() => {
  const MEDIA_CACHE = "pontoview-media-v1";
  const MIME_PREFIX = "application/x-pontoview-drive-ticket";
  const nativeFetch = window.fetch.bind(window);
  const nativeOpen = window.caches?.open?.bind(window.caches);
  const nativeCreateObjectURL = URL.createObjectURL.bind(URL);
  const nativeRevokeObjectURL = URL.revokeObjectURL.bind(URL);
  const ticketUrls = new Map();
  const activeStreamUrls = new Set();
  const autoplayTimers = new WeakMap();
  const nativeVideoStreams = new Map();
  let nativeBridgePatched = false;

  function currentNativeStream(cacheKey) {
    const stream = nativeVideoStreams.get(cacheKey);
    if (!stream || stream.expiresAt <= Date.now()) {
      nativeVideoStreams.delete(cacheKey);
      return "";
    }
    return stream.url;
  }

  function rememberNativeStream(cacheKey, streamUrl) {
    // A ticket is valid for 15 minutes from issuance, not from each cache hit.
    // Decode only its expiry for local eviction; the server verifies the signature.
    try {
      const ticket = new URL(streamUrl).searchParams.get("ticket");
      const payload = ticket?.split(".")[0];
      if (!payload) return;
      const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
      const expiry = Number(JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))).exp);
      if (Number.isFinite(expiry) && expiry > Date.now() + 30_000) {
        nativeVideoStreams.set(cacheKey, { url: String(streamUrl), expiresAt: expiry - 30_000 });
      }
    } catch {}
  }

  // Android local-first playback used to wait for the complete MP4 download before
  // exposing a playable URL. Keep the local cache behavior, but expose the signed
  // stream URL immediately while the native bridge warms that cache in background.
  function patchNativeBridge() {
    if (nativeBridgePatched || !window.PontoViewNative) return nativeBridgePatched;
    const bridge = window.PontoViewNative;

    try {
      const hasCachedVideo = bridge.hasCachedVideo.bind(bridge);
      const getLocalVideoUrl = bridge.getLocalVideoUrl.bind(bridge);
      const preloadVideo = bridge.preloadVideo.bind(bridge);
      const stopVideo = bridge.stopVideo?.bind(bridge);

      const proxy = new Proxy(bridge, {
        get(target, prop) {
          if (prop === "hasCachedVideo") {
            return (session, cacheKey) => {
              try {
                if (hasCachedVideo(session, cacheKey)) return true;
              } catch {}
              return Boolean(currentNativeStream(cacheKey));
            };
          }

          if (prop === "getLocalVideoUrl") {
            return (session, cacheKey) => {
              try {
                const localUrl = getLocalVideoUrl(session, cacheKey);
                if (localUrl) return localUrl;
              } catch {}
              return currentNativeStream(cacheKey);
            };
          }

          if (prop === "preloadVideo") {
            return (session, streamUrl, cacheKey) => {
              if (streamUrl && cacheKey) rememberNativeStream(cacheKey, streamUrl);
              try {
                preloadVideo(session, streamUrl, cacheKey);
              } catch {}
            };
          }

          if (prop === "stopVideo" && stopVideo) {
            return (...args) => stopVideo(...args);
          }

          const value = target[prop];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      window.PontoViewNative = proxy;
      nativeBridgePatched = true;
      return true;
    } catch {
      return false;
    }
  }

  patchNativeBridge();
  window.addEventListener("pontoview-native-ready", patchNativeBridge);
  let nativePatchAttempts = 0;
  const nativePatchTimer = window.setInterval(() => {
    nativePatchAttempts += 1;
    if (patchNativeBridge() || nativePatchAttempts >= 40) window.clearInterval(nativePatchTimer);
  }, 250);

  // Keep successfully downloaded Drive assets in Cache Storage.
  // Streaming ticket placeholders are never persisted (see patched cache.put below).

  // Retire the previous Service Worker bridge. Native <video> Range requests are
  // more reliable on Smart TVs, Chromium kiosks and Android WebViews.
  if ("serviceWorker" in navigator) {
    void navigator.serviceWorker.getRegistrations().then((registrations) =>
      Promise.all(
        registrations
          .filter((registration) => {
            const candidates = [registration.active, registration.waiting, registration.installing].filter(Boolean);
            return candidates.some((worker) => worker.scriptURL.includes("/drive-stream-worker.js"));
          })
          .map((registration) => registration.unregister()),
      ),
    ).catch(() => {});
  }

  function requestUrl(input) {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.toString();
    return input?.url || "";
  }

  function isDriveMediaRequest(url) {
    return /\/functions\/v1\/drive-media(?:$|[?#])/.test(url) || /\/drive-media(?:$|[?#])/.test(url);
  }

  function requestHeaders(input, init) {
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers || {}).forEach((value, key) => headers.set(key, value));
    return headers;
  }

  function isDriveVideo(video) {
    if (!(video instanceof HTMLVideoElement)) return false;
    const src = String(video.currentSrc || video.src || "");
    return /\/functions\/v1\/drive-media\?ticket=/.test(src);
  }

  async function ensureDriveVideoPlaying(video, allowMutedFallback = true) {
    if (!video.isConnected || !isDriveVideo(video) || video.ended) return;

    try {
      await video.play();
      return;
    } catch {
      if (!allowMutedFallback) return;
    }

    // Browsers and TV WebViews commonly block unattended autoplay with sound.
    // Signage must keep moving, so retry muted only when the audible attempt fails.
    video.muted = true;
    video.defaultMuted = true;
    try {
      await video.play();
    } catch {
      // A later loadeddata/canplay/visibility event will retry.
    }
  }

  function scheduleAutoplay(video, delay = 0, mutedFallback = true) {
    const previous = autoplayTimers.get(video);
    if (previous) window.clearTimeout(previous);

    const timer = window.setTimeout(() => {
      autoplayTimers.delete(video);
      void ensureDriveVideoPlaying(video, mutedFallback);
    }, delay);
    autoplayTimers.set(video, timer);
  }

  function handleDriveVideoReady(event) {
    const video = event.target;
    if (!isDriveVideo(video)) return;
    scheduleAutoplay(video, 0, true);
    window.setTimeout(() => {
      if (isDriveVideo(video) && video.paused && !video.ended) {
        scheduleAutoplay(video, 0, true);
      }
    }, 900);
  }

  for (const eventName of ["loadedmetadata", "loadeddata", "canplay"]) {
    document.addEventListener(eventName, handleDriveVideoReady, true);
  }

  // Some embedded Chromium/Android TV engines load the first frame and then
  // leave the element paused without surfacing an error. Recover automatically.
  document.addEventListener("pause", (event) => {
    const video = event.target;
    if (!video.isConnected || !isDriveVideo(video) || video.ended || video.readyState < 2) return;
    scheduleAutoplay(video, 250, true);
  }, true);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    for (const video of document.querySelectorAll("video")) {
      if (isDriveVideo(video) && video.paused && !video.ended) {
        scheduleAutoplay(video, 0, true);
      }
    }
  });

  if (nativeOpen) {
    window.caches.open = async function patchedOpen(name) {
      const cache = await nativeOpen(name);
      if (name !== MEDIA_CACHE) return cache;
      return new Proxy(cache, {
        get(target, prop) {
          if (prop === "put") {
            return async (request, response) => {
              if (response?.headers?.get?.("X-PontoView-Stream-Ticket") === "1") return;
              return target.put(request, response);
            };
          }
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    };
  }

  window.fetch = async function patchedFetch(input, init) {
    const url = requestUrl(input);
    const method = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!isDriveMediaRequest(url) || method !== "POST") return nativeFetch(input, init);

    try {
      const originalBody = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      const mediaId = String(originalBody?.mediaId || "");
      if (!mediaId || originalBody?.action === "ticket" || originalBody?.action === "cache") return nativeFetch(input, init);

      const headers = requestHeaders(input, init);
      const ticketResponse = await nativeFetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ mediaId, action: "ticket" }),
        cache: "no-store",
      });

      if (!ticketResponse.ok) return nativeFetch(input, init);
      const ticket = await ticketResponse.json();

      // Images keep the simple transient Blob path, but the PontoView cache is
      // disabled above. Videos use a native URL so the media engine owns Range.
      if (!String(ticket?.mimeType || "").toLowerCase().startsWith("video/") || !ticket?.streamUrl) {
        return nativeFetch(input, init);
      }

      const key = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      ticketUrls.set(key, String(ticket.streamUrl));

      return new Response("PontoView native Drive stream", {
        status: 200,
        headers: {
          "Content-Type": `${MIME_PREFIX}; key=${key}`,
          "Cache-Control": "no-store",
          "X-PontoView-Stream-Ticket": "1",
        },
      });
    } catch {
      return nativeFetch(input, init);
    }
  };

  URL.createObjectURL = function patchedCreateObjectURL(value) {
    if (value instanceof Blob && value.type.startsWith(MIME_PREFIX)) {
      const match = value.type.match(/key=([^;\s]+)/i);
      const key = match?.[1];
      const streamUrl = key ? ticketUrls.get(key) : null;
      if (streamUrl) {
        ticketUrls.delete(key);
        activeStreamUrls.add(streamUrl);
        return streamUrl;
      }
    }
    return nativeCreateObjectURL(value);
  };

  URL.revokeObjectURL = function patchedRevokeObjectURL(value) {
    if (typeof value === "string" && activeStreamUrls.has(value)) {
      activeStreamUrls.delete(value);
      return;
    }
    nativeRevokeObjectURL(value);
  };
})();
