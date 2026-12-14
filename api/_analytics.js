// Shared Analytics Store & Aggregator for /api/track and /api/admin
// Persistence priority:
//  1) Upstash / Vercel KV REST API (if KV_REST_API_URL or UPSTASH_REDIS_REST_URL set)
//  2) GitHub Contents API on dedicated no-deploy branch `analytics-data` (uses existing GITHUB_TOKEN!)
//  3) In-memory fallback (for warm lambda if no storage token configured)

const DEFAULT_REPO = "reklamanoobtan-ui/ngjamer";
const ANALYTICS_BRANCH = "analytics-data";
const ANALYTICS_FILE = "analytics.json";
const MAX_DAYS = 400;
const MAX_VISITORS_PER_DAY = 5000;
const MAX_KEYS_PER_BUCKET = 120;

let memStore = { version: 1, updatedAt: null, days: {} };

export function getAnalyticsConfig() {
  return {
    githubToken: (process.env.GITHUB_TOKEN || "").trim(),
    githubRepo: (process.env.GITHUB_REPO || DEFAULT_REPO).trim(),
    kvUrl: (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").trim(),
    kvToken: (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "").trim(),
  };
}

export function tbilisiDateStr(date = new Date()) {
  // Georgia Standard Time is UTC+4 (no DST)
  const t = new Date(date.getTime() + 4 * 60 * 60 * 1000);
  return t.toISOString().slice(0, 10);
}

function emptyDay() {
  return {
    visits: 0,
    visitors: [],
    servers: { hub: 0, ng: 0, shinauri: 0 },
    modes: { ask_bot: 0, browse_folders: 0 },
    ng_tiles: {},
    ng_orgs: {},
    shinauri_tiles: {},
    questions: {},
    items: {},
  };
}

function incBucket(map, key, maxKeys = MAX_KEYS_PER_BUCKET) {
  const k = String(key || "").trim().slice(0, 110);
  if (!k) return;
  if (map[k]) {
    map[k] += 1;
    return;
  }
  const keys = Object.keys(map);
  if (keys.length >= maxKeys) {
    // Drop lowest count key if full
    let minK = keys[0];
    for (const ck of keys) if (map[ck] < map[minK]) minK = ck;
    if (map[minK] <= 1) delete map[minK];
    else return;
  }
  map[k] = 1;
}

function pruneOldDays(store) {
  const keys = Object.keys(store.days || {}).sort();
  if (keys.length > MAX_DAYS) {
    for (const k of keys.slice(0, keys.length - MAX_DAYS)) {
      delete store.days[k];
    }
  }
}

export function applyEventsToStore(store, vid, events) {
  if (!store || typeof store !== "object") store = { version: 1, updatedAt: null, days: {} };
  if (!store.days || typeof store.days !== "object") store.days = {};
  const today = tbilisiDateStr();
  if (!store.days[today]) store.days[today] = emptyDay();
  const day = store.days[today];
  day.servers = day.servers || { hub: 0, ng: 0, shinauri: 0 };
  day.modes = day.modes || { ask_bot: 0, browse_folders: 0 };
  day.ng_tiles = day.ng_tiles || {};
  day.ng_orgs = day.ng_orgs || {};
  day.shinauri_tiles = day.shinauri_tiles || {};
  day.questions = day.questions || {};
  day.items = day.items || {};
  if (!Array.isArray(day.visitors)) day.visitors = [];

  const cleanVid = String(vid || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 28);
  if (cleanVid && day.visitors.length < MAX_VISITORS_PER_DAY && !day.visitors.includes(cleanVid)) {
    day.visitors.push(cleanVid);
  }

  for (const ev of (events || []).slice(0, 30)) {
    if (!ev || typeof ev !== "object") continue;
    const type = String(ev.type || "").trim();
    const srv = ["hub", "ng", "shinauri"].includes(ev.server) ? ev.server : "ng";
    const cat = String(ev.category || "").trim().slice(0, 60);
    const sub = String(ev.sub || "").trim().slice(0, 60);
    const label = String(ev.label || "").trim().slice(0, 100);

    if (type === "visit") {
      day.visits = (day.visits || 0) + 1;
      day.servers[srv] = (day.servers[srv] || 0) + 1;
    } else if (type === "ask_bot" || type === "preset_click" || type === "followup_ask") {
      day.modes.ask_bot = (day.modes.ask_bot || 0) + 1;
      if (label) incBucket(day.questions, `${srv}::${label}`);
    } else if (type === "tile_click") {
      day.modes.browse_folders = (day.modes.browse_folders || 0) + 1;
      if (srv === "ng" && cat) incBucket(day.ng_tiles, cat);
      if (srv === "shinauri" && cat) incBucket(day.shinauri_tiles, cat);
    } else if (type === "suborg_click") {
      day.modes.browse_folders = (day.modes.browse_folders || 0) + 1;
      if (srv === "ng" && sub) incBucket(day.ng_orgs, sub);
    } else if (type === "item_click") {
      day.modes.browse_folders = (day.modes.browse_folders || 0) + 1;
      if (label) incBucket(day.items, `${srv}::${label}`);
    }
  }

  pruneOldDays(store);
  store.updatedAt = new Date().toISOString();
  return store;
}

// --- Storage Backend 1: KV / Upstash REST ---
async function kvRead(cfg) {
  const r = await fetch(`${cfg.kvUrl.replace(/\/$/, "")}/get/ng_analytics_v1`, {
    headers: { Authorization: `Bearer ${cfg.kvToken}` },
  });
  if (!r.ok) return null;
  const j = await r.json();
  if (!j || !j.result) return { version: 1, updatedAt: null, days: {} };
  return typeof j.result === "string" ? JSON.parse(j.result) : j.result;
}

async function kvWrite(cfg, store) {
  await fetch(`${cfg.kvUrl.replace(/\/$/, "")}/set/ng_analytics_v1`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.kvToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(JSON.stringify(store)),
  });
}

// --- Storage Backend 2: GitHub `analytics-data` branch (no-deploy) ---
function ghHeaders(cfg) {
  return {
    Authorization: `Bearer ${cfg.githubToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "ng-analytics",
  };
}

async function ghEnsureBranch(cfg) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const headers = ghHeaders(cfg);
  const check = await fetch(`${base}/git/ref/heads/${ANALYTICS_BRANCH}`, { headers });
  if (check.ok) return true;
  if (check.status !== 404) return false;

  // Create orphan branch with vercel.json (deploymentEnabled: false) + analytics.json
  const vJson = JSON.stringify({ git: { deploymentEnabled: { [ANALYTICS_BRANCH]: false } } }, null, 2) + "\n";
  const aJson = JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), days: {} }, null, 2) + "\n";

  const b1 = await (await fetch(`${base}/git/blobs`, { method: "POST", headers, body: JSON.stringify({ content: vJson, encoding: "utf-8" }) })).json();
  const b2 = await (await fetch(`${base}/git/blobs`, { method: "POST", headers, body: JSON.stringify({ content: aJson, encoding: "utf-8" }) })).json();
  const tree = await (await fetch(`${base}/git/trees`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      tree: [
        { path: "vercel.json", mode: "100644", type: "blob", sha: b1.sha },
        { path: ANALYTICS_FILE, mode: "100644", type: "blob", sha: b2.sha },
      ],
    }),
  })).json();
  const commit = await (await fetch(`${base}/git/commits`, {
    method: "POST",
    headers,
    body: JSON.stringify({ message: "Initialize analytics-data store (no-deploy)", tree: tree.sha, parents: [] }),
  })).json();
  const ref = await fetch(`${base}/git/refs`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ref: `refs/heads/${ANALYTICS_BRANCH}`, sha: commit.sha }),
  });
  return ref.ok || ref.status === 422;
}

async function ghReadWithSha(cfg) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const r = await fetch(`${base}/contents/${ANALYTICS_FILE}?ref=${ANALYTICS_BRANCH}`, {
    headers: ghHeaders(cfg),
  });
  if (r.status === 404) return { store: { version: 1, updatedAt: null, days: {} }, sha: null };
  if (!r.ok) throw new Error(`GitHub analytics read HTTP ${r.status}`);
  const j = await r.json();
  const text = Buffer.from(j.content || "", "base64").toString("utf8");
  return { store: JSON.parse(text), sha: j.sha };
}

async function ghWriteWithSha(cfg, store, sha, message) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const body = {
    message,
    content: Buffer.from(JSON.stringify(store), "utf8").toString("base64"),
    branch: ANALYTICS_BRANCH,
  };
  if (sha) body.sha = sha;
  return fetch(`${base}/contents/${ANALYTICS_FILE}`, {
    method: "PUT",
    headers: ghHeaders(cfg),
    body: JSON.stringify(body),
  });
}

export async function readAnalyticsStore(cfg = getAnalyticsConfig()) {
  if (cfg.kvUrl && cfg.kvToken) {
    try {
      const s = await kvRead(cfg);
      if (s) return { store: s, backend: "kv" };
    } catch {
      // Fallback
    }
  }
  if (cfg.githubToken) {
    try {
      const { store } = await ghReadWithSha(cfg);
      memStore = store;
      return { store, backend: "github-branch" };
    } catch {
      // Fallback
    }
  }
  return { store: memStore, backend: "memory" };
}

export async function recordAnalyticsBatch(vid, events, cfg = getAnalyticsConfig()) {
  if (cfg.kvUrl && cfg.kvToken) {
    const cur = (await kvRead(cfg)) || { version: 1, updatedAt: null, days: {} };
    const next = applyEventsToStore(cur, vid, events);
    await kvWrite(cfg, next);
    memStore = next;
    return { ok: true, backend: "kv" };
  }
  if (cfg.githubToken) {
    await ghEnsureBranch(cfg);
    for (let attempt = 0; attempt < 3; attempt++) {
      const { store, sha } = await ghReadWithSha(cfg);
      const next = applyEventsToStore(store, vid, events);
      const putRes = await ghWriteWithSha(cfg, next, sha, `analytics: ${tbilisiDateStr()}`);
      if (putRes.ok) {
        memStore = next;
        return { ok: true, backend: "github-branch" };
      }
      if (putRes.status !== 409 && putRes.status !== 422) {
        throw new Error(`GitHub analytics write HTTP ${putRes.status}`);
      }
    }
    return { ok: false, backend: "github-branch", error: "conflict" };
  }
  memStore = applyEventsToStore(memStore, vid, events);
  return { ok: true, backend: "memory" };
}

export async function resetAnalyticsStore(cfg = getAnalyticsConfig()) {
  const empty = { version: 1, updatedAt: new Date().toISOString(), days: {} };
  memStore = empty;
  if (cfg.kvUrl && cfg.kvToken) {
    await kvWrite(cfg, empty);
    return { ok: true, backend: "kv" };
  }
  if (cfg.githubToken) {
    await ghEnsureBranch(cfg);
    const { sha } = await ghReadWithSha(cfg);
    await ghWriteWithSha(cfg, empty, sha, "analytics: reset by admin");
    return { ok: true, backend: "github-branch" };
  }
  return { ok: true, backend: "memory" };
}

function daysBetweenCutoff(nDays) {
  const now = new Date();
  const cut = new Date(now.getTime() - (nDays - 1) * 24 * 60 * 60 * 1000);
  return tbilisiDateStr(cut);
}

function aggregateDays(daysObj, minDateStr) {
  let visits = 0;
  const uniq = new Set();
  const servers = { hub: 0, ng: 0, shinauri: 0 };
  const modes = { ask_bot: 0, browse_folders: 0 };
  const ngTiles = {};
  const ngOrgs = {};
  const shinauriTiles = {};
  const questions = {};
  const items = {};

  for (const [dateStr, d] of Object.entries(daysObj || {})) {
    if (minDateStr && dateStr < minDateStr) continue;
    visits += Number(d.visits || 0);
    for (const v of d.visitors || []) uniq.add(v);
    for (const k of ["hub", "ng", "shinauri"]) servers[k] += Number((d.servers && d.servers[k]) || 0);
    modes.ask_bot += Number((d.modes && d.modes.ask_bot) || 0);
    modes.browse_folders += Number((d.modes && d.modes.browse_folders) || 0);
    for (const [k, v] of Object.entries(d.ng_tiles || {})) ngTiles[k] = (ngTiles[k] || 0) + Number(v || 0);
    for (const [k, v] of Object.entries(d.ng_orgs || {})) ngOrgs[k] = (ngOrgs[k] || 0) + Number(v || 0);
    for (const [k, v] of Object.entries(d.shinauri_tiles || {})) shinauriTiles[k] = (shinauriTiles[k] || 0) + Number(v || 0);
    for (const [k, v] of Object.entries(d.questions || {})) questions[k] = (questions[k] || 0) + Number(v || 0);
    for (const [k, v] of Object.entries(d.items || {})) items[k] = (items[k] || 0) + Number(v || 0);
  }
  return { visits, uniqueVisitors: uniq.size, servers, modes, ngTiles, ngOrgs, shinauriTiles, questions, items };
}

function sortEntries(map, limit = 15, serverPrefix = null) {
  return Object.entries(map || {})
    .filter(([k]) => !serverPrefix || k.startsWith(serverPrefix + "::"))
    .map(([k, count]) => {
      const sep = k.indexOf("::");
      return sep !== -1
        ? { server: k.slice(0, sep), key: k.slice(sep + 2), count }
        : { key: k, count };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function buildAnalyticsReport(store, period = "month", serverFilter = "all") {
  const daysObj = (store && store.days) || {};
  const todayStr = tbilisiDateStr();
  const periods = {
    day: aggregateDays(daysObj, todayStr),
    week: aggregateDays(daysObj, daysBetweenCutoff(7)),
    month: aggregateDays(daysObj, daysBetweenCutoff(30)),
    year: aggregateDays(daysObj, daysBetweenCutoff(365)),
    all: aggregateDays(daysObj, null),
  };

  const active = periods[period] || periods.month;
  const prefix = serverFilter === "ng" || serverFilter === "shinauri" ? serverFilter : null;

  // Last 14 days trend series
  const dailySeries = [];
  const now = new Date();
  for (let i = 13; i >= 0; i--) {
    const dt = tbilisiDateStr(new Date(now.getTime() - i * 24 * 60 * 60 * 1000));
    const d = daysObj[dt] || {};
    dailySeries.push({
      date: dt,
      visits: Number(d.visits || 0),
      uniqueVisitors: Array.isArray(d.visitors) ? d.visitors.length : 0,
      askBot: Number((d.modes && d.modes.ask_bot) || 0),
      browseFolders: Number((d.modes && d.modes.browse_folders) || 0),
    });
  }

  return {
    today: todayStr,
    updatedAt: store?.updatedAt || null,
    summary: {
      day: { visits: periods.day.visits, uniqueVisitors: periods.day.uniqueVisitors },
      week: { visits: periods.week.visits, uniqueVisitors: periods.week.uniqueVisitors },
      month: { visits: periods.month.visits, uniqueVisitors: periods.month.uniqueVisitors },
      year: { visits: periods.year.visits, uniqueVisitors: periods.year.uniqueVisitors },
      all: { visits: periods.all.visits, uniqueVisitors: periods.all.uniqueVisitors },
    },
    period,
    serverFilter,
    servers: active.servers,
    modes: active.modes,
    ngTiles: sortEntries(active.ngTiles, 12),
    ngOrgs: sortEntries(active.ngOrgs, 15),
    shinauriTiles: sortEntries(active.shinauriTiles, 12),
    topQuestions: sortEntries(active.questions, 20, prefix),
    topItems: sortEntries(active.items, 20, prefix),
    dailySeries,
  };
}
