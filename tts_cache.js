// Shared Jamer.live TTS Audio Cache + Static Pre-Generated Overview Loader
// - Layer 1: Pre-generated static MP3s (assets/overviews/*.mp3) -> instant playback on first visit
// - Layer 2: Persistent Browser Cache API (jamer-tts-v1) with 7-day smart LRU/TTL eviction:
//            frequently played clips refresh their timestamp & stay cached; unused clips >7 days auto-evict.
// - Layer 3: GET /api/tts (Vercel Global Edge CDN cached for 30 days) with POST fallback for >450 chars.
(function (global) {
  "use strict";

  const CACHE_NAME = "jamer-tts-v1";
  const META_KEY = "jamer_tts_cache_meta_v1";
  const TTL_MS = 7 * 24 * 60 * 60 * 1000; // 1 week (7 days)
  const MAX_ITEMS = 180;
  const MAX_MEM_ITEMS = 60;

  const memBlobs = new Map(); // key -> Blob
  let writesSincePrune = 0;

  function normText(str) {
    return String(str || "").replace(/\s+/g, " ").trim();
  }

  // Fast, deterministic 64-bit-ish hex key (two 32-bit FNV-1a passes)
  function hashKey(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= c + (i & 255);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0"));
  }

  function makeCacheId(text, voice, rate) {
    const v = voice || "ka-GE-GiorgiNeural";
    const r = rate || "+0%";
    return `${v}|${r}|${hashKey(normText(text))}`;
  }

  function makeCacheUrl(id) {
    const origin = (global.location && /^https?:/.test(global.location.protocol))
      ? global.location.origin
      : "https://jamer.live";
    return `${origin}/__jamer_tts_cache__/${encodeURIComponent(id)}.mp3`;
  }

  function loadMeta() {
    try {
      const raw = global.localStorage.getItem(META_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return (parsed && typeof parsed === "object") ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveMeta(meta) {
    try {
      global.localStorage.setItem(META_KEY, JSON.stringify(meta));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function touchMeta(id) {
    const meta = loadMeta();
    meta[id] = Date.now();
    saveMeta(meta);
  }

  function memGet(id) {
    if (!memBlobs.has(id)) return null;
    const blob = memBlobs.get(id);
    // Refresh LRU order in memory
    memBlobs.delete(id);
    memBlobs.set(id, blob);
    return blob;
  }

  function memSet(id, blob) {
    if (memBlobs.has(id)) memBlobs.delete(id);
    memBlobs.set(id, blob);
    while (memBlobs.size > MAX_MEM_ITEMS) {
      const oldest = memBlobs.keys().next().value;
      memBlobs.delete(oldest);
    }
  }

  function hasCacheApi() {
    return typeof global.caches !== "undefined" &&
      global.location &&
      /^https?:/.test(global.location.protocol);
  }

  function lookupStaticUrl(text, voice, rate) {
    const map = global.JAMER_TTS_STATIC;
    if (!map) return null;
    const v = voice || "ka-GE-GiorgiNeural";
    const r = rate || "+0%";
    if (v !== "ka-GE-GiorgiNeural" || r !== "+0%") return null;
    const norm = normText(text);
    return map[norm] || null;
  }

  // Prune entries unused for >7 days (rarely used -> deleted; frequently used -> kept!)
  async function pruneStaleCache() {
    if (!hasCacheApi()) return;
    try {
      const cache = await global.caches.open(CACHE_NAME);
      const meta = loadMeta();
      const now = Date.now();
      const reqs = await cache.keys();
      const kept = [];

      for (const req of reqs) {
        const m = req.url.match(/\/__jamer_tts_cache__\/(.+?)\.mp3$/);
        if (!m) continue;
        const id = decodeURIComponent(m[1]);
        const lastUsed = Number(meta[id] || 0);
        if (!lastUsed || (now - lastUsed) > TTL_MS) {
          await cache.delete(req);
          delete meta[id];
          memBlobs.delete(id);
        } else {
          kept.push({ id, req, lastUsed });
        }
      }

      // Enforce safe max item count (evict oldest-unused first)
      if (kept.length > MAX_ITEMS) {
        kept.sort((a, b) => a.lastUsed - b.lastUsed);
        const toDrop = kept.slice(0, kept.length - MAX_ITEMS);
        for (const item of toDrop) {
          await cache.delete(item.req);
          delete meta[item.id];
          memBlobs.delete(item.id);
        }
      }

      // Clean orphan metadata entries
      const keptIds = new Set(kept.slice(Math.max(0, kept.length - MAX_ITEMS)).map((x) => x.id));
      for (const k of Object.keys(meta)) {
        if (!keptIds.has(k) && (now - Number(meta[k] || 0)) > TTL_MS) {
          delete meta[k];
        }
      }
      saveMeta(meta);
    } catch (_) {
      // Never break playback on cache maintenance errors
    }
  }

  async function readFromPersistentCache(id) {
    if (!hasCacheApi()) return null;
    try {
      const meta = loadMeta();
      const lastUsed = Number(meta[id] || 0);
      const cache = await global.caches.open(CACHE_NAME);
      const url = makeCacheUrl(id);
      const matched = await cache.match(url);
      if (!matched) return null;

      // If unused for more than 7 days, treat as expired and remove
      if (lastUsed && (Date.now() - lastUsed) > TTL_MS) {
        cache.delete(url).catch(() => {});
        delete meta[id];
        saveMeta(meta);
        return null;
      }

      const blob = await matched.blob();
      if (!blob || blob.size < 200) {
        cache.delete(url).catch(() => {});
        return null;
      }
      // Refresh timestamp on every play -> frequently used clips stay cached!
      touchMeta(id);
      return blob;
    } catch (_) {
      return null;
    }
  }

  async function writeToPersistentCache(id, blob) {
    if (!hasCacheApi() || !blob || blob.size < 200) return;
    try {
      const cache = await global.caches.open(CACHE_NAME);
      const resp = new Response(blob, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "public, max-age=604800"
        }
      });
      await cache.put(makeCacheUrl(id), resp);
      touchMeta(id);
      writesSincePrune++;
      if (writesSincePrune >= 8) {
        writesSincePrune = 0;
        pruneStaleCache();
      }
    } catch (_) {
      // Ignore quota / private mode errors
    }
  }

  async function fetchAudioBlobUrl(text, voice, rate, signal) {
    const cleanText = normText(text);
    const v = voice || "ka-GE-GiorgiNeural";
    const r = rate || "+0%";
    const id = makeCacheId(cleanText, v, r);

    // 1. Instant RAM hit (0ms)
    const memHit = memGet(id);
    if (memHit) {
      touchMeta(id);
      return URL.createObjectURL(memHit);
    }

    // 2. Persistent 7-day Browser Cache API hit (~1-3ms)
    const diskHit = await readFromPersistentCache(id);
    if (diskHit) {
      memSet(id, diskHit);
      return URL.createObjectURL(diskHit);
    }

    // 3. Network fetch (Static pre-generated MP3 first, else GET /api/tts CDN-cached)
    const timeoutCtrl = new AbortController();
    const timer = setTimeout(() => timeoutCtrl.abort(), 16000);
    const onParentAbort = () => timeoutCtrl.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        throw new Error("Aborted");
      }
      signal.addEventListener("abort", onParentAbort, { once: true });
    }

    try {
      const staticUrl = lookupStaticUrl(cleanText, v, r);
      let res = null;

      if (staticUrl) {
        try {
          const sRes = await fetch(staticUrl, { signal: timeoutCtrl.signal });
          if (sRes.ok) res = sRes;
        } catch (err) {
          if (timeoutCtrl.signal.aborted) throw err;
        }
      }

      if (!res) {
        if (cleanText.length <= 450) {
          const qs = new URLSearchParams({ text: cleanText, voice: v, rate: r }).toString();
          res = await fetch(`/api/tts?${qs}`, {
            method: "GET",
            signal: timeoutCtrl.signal
          });
        } else {
          res = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: cleanText, voice: v, rate: r }),
            signal: timeoutCtrl.signal
          });
        }
      }

      if (!res.ok) throw new Error("TTS HTTP " + res.status);
      const blob = await res.blob();
      if (!blob || blob.size < 100) throw new Error("Empty TTS audio");

      memSet(id, blob);
      writeToPersistentCache(id, blob);
      return URL.createObjectURL(blob);
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onParentAbort);
    }
  }

  // Quietly prune >7-day unused clips shortly after page load
  if (typeof global.setTimeout === "function") {
    global.setTimeout(() => { pruneStaleCache(); }, 2500);
  }

  global.JamerTTSCache = {
    CACHE_NAME,
    TTL_MS,
    lookupStaticUrl,
    fetchAudioBlobUrl,
    pruneStaleCache
  };
})(window);
