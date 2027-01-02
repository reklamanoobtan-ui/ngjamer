// Shared Analytics Store & Aggregator for /api/track and /api/admin
// Persistence priority:
//  1) Upstash / Vercel KV REST API (if KV_REST_API_URL or UPSTASH_REDIS_REST_URL set)
//  2) GitHub Contents API on dedicated no-deploy branch `analytics-data` (uses existing GITHUB_TOKEN!)
//  3) In-memory fallback (for warm lambda if no storage token configured)

const DEFAULT_REPO = "reklamanoobtan-ui/ngjamer";
const ANALYTICS_BRANCH = "analytics-data";
const ANALYTICS_FILE = "analytics.json";
const HOT_ANSWERS_FILE = "hot_answers.json";
const CHAT_LOGS_FILE = "chat_logs.json";
const CHAT_LOG_TTL_MS = 24 * 60 * 60 * 1000; // 24-hour retention
const MAX_CHAT_SESSIONS = 200;
const MAX_CHAT_TURNS_PER_SESSION = 30;
const HOT_CLUSTER_THRESHOLD = 5; // >= 5 questions in last 7 days -> auto-create prepared fast answer
const MAX_HOT_CLUSTERS = 5;      // keep top 5 hottest active prepared answers; prune if < 5 in 7 days
const MAX_DAYS = 400;
const MAX_VISITORS_PER_DAY = 5000;
const MAX_KEYS_PER_BUCKET = 150;

let memStore = { version: 1, updatedAt: null, days: {} };
let memHotStore = { version: 1, updatedAt: null, items: {}, prunedCount: 0, lastPrunedIds: [] };
let memChatLogsStore = { version: 1, updatedAt: null, sessions: {} };
let memHotFetchedAt = 0;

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
  const k = String(key || "").trim().slice(0, 230);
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
    const label = String(ev.label || "").trim().slice(0, 220);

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
  const hasQuestionEvent = (events || []).some((e) => e && (e.type === "ask_bot" || e.type === "followup_ask" || e.type === "preset_click"));
  if (cfg.kvUrl && cfg.kvToken) {
    const cur = (await kvRead(cfg)) || { version: 1, updatedAt: null, days: {} };
    const next = applyEventsToStore(cur, vid, events);
    await kvWrite(cfg, next);
    memStore = next;
    if (hasQuestionEvent) await syncHotAnswersStore(next, cfg).catch(() => {});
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
        if (hasQuestionEvent) await syncHotAnswersStore(next, cfg).catch(() => {});
        return { ok: true, backend: "github-branch" };
      }
      if (putRes.status !== 409 && putRes.status !== 422) {
        throw new Error(`GitHub analytics write HTTP ${putRes.status}`);
      }
    }
    return { ok: false, backend: "github-branch", error: "conflict" };
  }
  memStore = applyEventsToStore(memStore, vid, events);
  if (hasQuestionEvent) await syncHotAnswersStore(memStore, cfg).catch(() => {});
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

// =========================================================================
// Intelligent 7-Day Question Clustering & Auto-Prepared Hot Answers Engine
// =========================================================================

export function cleanClusterQuery(raw) {
  let s = String(raw || "").toLowerCase().replace(/₾/g, "ლ").replace(/\s+/g, " ").trim();
  if (!s) return "";
  s = s.replace(/სისიხლ/g, "სისხლ");
  s = s.replace(/samrtlis/g, "samartlis");
  s = s.replace(/ბუხრებ|ბუხლებ/g, "მუხლებ");
  s = s.replace(/არარეგალურ|არა\s+რეგალურ|არ\s+რეგალურ/g, "არალეგალურ");
  s = s.replace(/იცენზე|იცენზია|იცენზი/g, "ლიცენზია");
  s = s.replace(/იარაღებიე/g, "იარაღები");
  s = s.replace(/დავიძირე|დავიძი(?=\s|$)/g, "დავიჭირე");
  s = s.replace(/გენისპექც/g, "გენინსპექც");
  if (/(კრიმინალ|ქურდ|ტიპ|კაც|პოლიც|მანქან|გამტაც|მძარცვ|მუხლ|ჩავსვ|დავაკავ|რა ვქნ)/.test(s)) {
    s = s.replace(/დავიჯერე/g, "დავიჭირე");
  }
  return s;
}

const TOPIC_CLUSTERS = [
  {
    id: "ng_police_articles",
    server: "ng",
    title: "🚓 პოლიციის მუხლები და დაკავება",
    test: (q) =>
      /(დავიჭირე|დავაკავ|როგორ დავაკავო|მარტო მუხლ|რომელი მუხლ|რა მუხლ|ჩავსვა|მესროლ|მესროდ|პოლიციელი ვარ|გამტაცებელი დავიჭირე|ქურდი|არალეგალურ.*იარაღ|არ დამემორჩ|წინააღმდეგობ|ქრთამი)/.test(q) &&
      !/(ტენკოდ|ten-კოდ|10-კოდ|მირანდ)/.test(q),
    prepared: {
      summary: "🚓 პოლიციის მთავარი მუხლები და ციხის ვადები (სსკ მუხ. 1: 1 წელი = 5 რეალური წუთი):",
      shortSummary: "მთავარი მუხლები: სსკ 348 (პოლიციელზე სროლა: 35–45 წთ + იარაღის ამოღება), სსკ 263 (უკანონო იარაღი: 10–25 წთ), სსკ 289 (მანქანის გატაცება: 10–25 წთ + პრავა 7/14 დღე), სსკ 187 (იარაღით ძარცვა: 15–40 წთ), სსკ 185 (ქურდობა: 10–25 წთ), სსკ 342 (წინააღმდეგობა: 10–20 წთ), ასკ 185 (დაუმორჩილებლობა: $3,000 ან 10–20 წთ), ასკ 122.2 (მანქანით გაქცევა: $10,000 + 30 წთ).",
      bullets: [
        "🔫 პოლიციელზე სროლა: სსკ 348 — 7–9 წელი (35–45 წთ) + იარაღის ამოღება და ლიცენზიის გაუქმება; უკანონო იარაღზე დამატებით სსკ 263 (10–25 წთ; ჯამური მაქსიმუმი 45 წთ).",
        "🚗 მანქანის გატაცება: სსკ 289 — 2–3 წელი (10–15 წთ) + პრავა 7 დღე; ჯგუფურად/ძალადობით 3–5 წელი (15–25 წთ) + 14 დღე.",
        "💰 ქურდობა / ძარცვა / ყაჩაღობა: სსკ 185 ქურდობა (10–25 წთ), სსკ 186 ძარცვა (10–30 წთ), სსკ 187 იარაღით ყაჩაღობა (15–40 წთ), სსკ 162 სახლში შეჭრა (10–15 წთ).",
        "🚫 დაუმორჩილებლობა: ასკ 185 უარი საბუთზე/გადმოსვლაზე ($3,000 ან 10–20 წთ), ასკ 122.2 მანქანით გაქცევა ($10,000 + 30 წთ), სსკ 342 ფიზიკური წინააღმდეგობა (10–20 წთ).",
        "📋 დაკავების წესი: ბოდიკამერა ჩართული → ბორკილები + მუხლის თქმა → მირანდა → ჩხრეკა → განყოფილება (მაქს. 60 წთ)."
      ],
      speech: "პოლიციის მთავარი მუხლები დაკავებისას: პოლიციელზე სროლაზეა სსკ 348 — 35-დან 45 წუთამდე და იარაღის ამოღება; უკანონო იარაღზე — სსკ 263; მანქანის გატაცებაზე — სსკ 289, 10-დან 25 წუთამდე; ქურდობაზე — 185, იარაღით ყაჩაღობაზე — 187; დაუმორჩილებლობაზე — ასკ 185, მანქანით გაქცევაზე — ასკ 122 წერტილი 2, ფიზიკურ წინააღმდეგობაზე კი სსკ 342. აუცილებლად ჩართე ბოდიკამერა და წაუკითხე მირანდა."
    }
  },
  {
    id: "ng_criminal_code",
    server: "ng",
    title: "📘 სისხლის სამართლის კოდექსი (სსკ)",
    test: (q) => /(^|\s)(სსკ|ssk)(\s|$)|სისხლის სამართ|sisxlis samartl|კოდექსი რა|კოდექსი მინდა|სსკ და ასკ/.test(q),
    prepared: {
      summary: "📘 სსკ (სისხლის სამართლის კოდექსი) არის მძიმე დანაშაულებისა და ციხის ვადების მთავარი წიგნი NG Georgia-ზე.",
      shortSummary: "სსკ = მძიმე დანაშაულების კოდექსი. 1 წელი = 5 წუთი ციხე; მაქსიმუმი 6 წელი (30 წთ), განსაკუთრებით მძიმეზე 9 წელი (45 წთ). სრული სსკ საიტზეა: ⚖️ კონსტიტუცია & კოდექსები.",
      bullets: [
        "1 წელი პატიმრობა = 5 რეალური წუთი (სსკ მუხ. 1); მაქსიმუმი ჩვეულებრივზე 30 წთ (6 წელი), განსაკუთრებით მძიმეზე — 45 წთ (9 წელი).",
        "მსუბუქ დარღვევებზე (უარი საბუთზე, გინება, საგზაო) მუშაობს ასკ; მძიმეზე (სროლა, ძარცვა, გატაცება, უკანონო იარაღი) — სსკ.",
        "რამდენიმე მუხლისას (სსკ მუხ. 70) ერთ ეპიზოდში მძიმე სასჯელი შთანთქავს მსუბუქს და ლიმიტს (30/45 წთ) არ აჭარბებს."
      ],
      speech: "სისხლის სამართლის კოდექსი, ანუ სსკ, არის მძიმე დანაშაულებისა და ციხის ვადების კოდექსი. ერთი წელი უდრის ხუთ რეალურ წუთს, ჩვეულებრივი მაქსიმუმი 30 წუთია, განსაკუთრებით მძიმე დანაშაულზე კი 45 წუთი."
    }
  },
  {
    id: "ng_miranda",
    server: "ng",
    title: "📢 მირანდას წესი და უფლებები",
    test: (q) => /(მირანდ|mirand|დუმილის უფლებ|ადვოკატ.*დაკავ)/.test(q),
    prepared: {
      summary: "📢 მირანდას ზუსტი ტექსტი: „თქვენ გაქვთ დუმილის უფლება. ყველაფერი, რასაც იტყვით, შეიძლება გამოყენებულ იქნას თქვენს წინააღმდეგ. თქვენ გაქვთ უფლება, გყავდეთ ადვოკატი. თუ არ გაქვთ ადვოკატის აყვანის საშუალება, სურვილის შემთხვევაში, სახელმწიფო დაგინიშნავთ მას უფასოდ.“",
      shortSummary: "„თქვენ გაქვთ დუმილის უფლება. ყველაფერი, რასაც იტყვით, შეიძლება გამოყენებულ იქნას თქვენს წინააღმდეგ. თქვენ გაქვთ უფლება, გყავდეთ ადვოკატი. თუ არ გაქვთ ადვოკატის აყვანის საშუალება, სურვილის შემთხვევაში, სახელმწიფო დაგინიშნავთ მას უფასოდ.“",
      bullets: [
        "იკითხება დაკავებისას პირველ არსებით კითხვამდე (საპროცესო კოდექსი, მუხ. 15).",
        "დაკავებულს ასევე აქვს 1 სატელეფონო ზარის უფლება 3 წუთამდე."
      ],
      speech: "თქვენ გაქვთ დუმილის უფლება. ყველაფერი, რასაც იტყვით, შეიძლება გამოყენებულ იქნას თქვენს წინააღმდეგ. თქვენ გაქვთ უფლება, გყავდეთ ადვოკატი. თუ არ გაქვთ ადვოკატის აყვანის საშუალება, სურვილის შემთხვევაში, სახელმწიფო დაგინიშნავთ მას უფასოდ."
    }
  },
  {
    id: "ng_tencodes",
    server: "ng",
    title: "📻 პოლიციის / სპს / არმიის ტენ-კოდები",
    test: (q) => /(ტენკოდ|ტენ-კოდ|ტენ კოდ|ten-კოდ|10-კოდ|tencode|code 0|code 4|code red|10-4|10-20|10-34|10-90|რადიოკოდ)/.test(q),
    prepared: {
      summary: "📻 პოლიციის ten-კოდები: Code 0 — ცეცხლის ქვეშ ვარ; Code 4 — რიგზეა; Code Red — კრიტიკული განგაში; 10-4 მიღებულია, 10-15 დაკავებულია, 10-20 ადგილმდებარეობა, 10-34 დახმარება, 10-90 ბანკის ძარცვა.",
      shortSummary: "Code 0 ცეცხლის ქვეშ | Code 4 რიგზეა | Code Red განგაში | 10-4 მიღებულია | 10-15 დაკავებულია | 10-20 ლოკაცია | 10-34 დახმარება | 10-90 ბანკი | 5-1/5-2/5-3 პატრული | 4-1/4-2 შესვენება.",
      bullets: [
        "განგაში: Code 0 (ცეცხლის ქვეშ), Code 4 (ყველაფერი რიგზეა), Code Red (კრიტიკული საგანგებო).",
        "ათობითი: 10-0 უარყოფილია, 10-4 მიღებულია, 10-9 გაიმეორეთ, 10-15 დაკავებულია, 10-20 ლოკაცია, 10-23 მივედით, 10-34 დახმარება, 10-90 ბანკის ძარცვა.",
        "პატრული და შესვენება: 5-1 გასვლა, 5-2 სტაბილურია, 5-3 დაბრუნება; 4-1 შესვენებაზე, 4-2 დაბრუნდა. სპს-ს აქვს ცალკე კოდები 0–5 (სპს-ის ten-კოდები)."
      ],
      speech: "პოლიციის მთავარი ტენ-კოდები: კოდ ნოლი — ცეცხლის ქვეშ ვარ, კოდ ოთხი — ყველაფერი რიგზეა, კოდ რედი — კრიტიკული განგაში; 10-4 მიღებულია, 10-15 დაკავებულია, 10-20 ადგილმდებარეობა, 10-34 სასწრაფო დახმარება, 10-90 ბანკის ძარცვა."
    }
  },
  {
    id: "ng_traffic_road",
    server: "ng",
    title: "🚦 ტრაფიკ-სტოპი და საგზაო წესები",
    test: (q) => /(ტრაფიკ|გამაჩერ|საგზაო|პრავა|მართვის მოწმ|ღვედ|ევაკუატ|გადმოვიდ)/.test(q),
    prepared: {
      summary: "🚦 ტრაფიკ-სტოპზე პოლიციელის ნებართვის გარეშე მანქანიდან არ გადახვიდე — ჩააქრე ძრავა და სალონში დარჩი.",
      shortSummary: "ტრაფიკ-სტოპი: 3 მოთხოვნა / 10-წმ ინტერვალი; გაქცევაზე — ასკ 122.2 ($10,000 + 30 წთ + 48 სთ პრავა).",
      bullets: [
        "მოქმედებს 3 მოთხოვნისა და 10-წამიანი ინტერვალის წესი (საგზაო კოდექსი).",
        "გაქცევაზე — ასკ 122.2: ჯარიმა $10,000 + 30 წუთი + მართვის მოწმობის 48 საათით ჩამორთმევა."
      ],
      speech: "ტრაფიკ-სტოპზე ჩააქრე ძრავა და პოლიციელის ბრძანების გარეშე მანქანიდან არ გადმოხვიდე. გაქცევაზე ჯარიმა ათი ათასია, 30 წუთი პატიმრობა და 48 საათით პრავის ჩამორთმევა."
    }
  },
  {
    id: "ng_crime_robbery",
    server: "ng",
    title: "🏴 ძარცვა, გატაცება და კრაიმი",
    test: (q) => /(ძარცვ|გაძარცვ|გატაცებ|მძევ|ბანდ|მაფი|კრაიმ|დრესკოდ|გეტო|ოჯახ|ბანკის|აირდროპ|airdrop)/.test(q),
    prepared: {
      summary: "🏴 კრაიმისა და ძარცვის მთავარი წესები NG-ზე: მინიმუმ 2 მძარცველი (გატაცებაზე 4), 70% ფრაქციის ფერი და სსდ/მუშაკების გაძარცვის აკრძალვა.",
      shortSummary: "ძარცვა: მინ. 2 კაცი; გატაცება: მინ. 4 კაცი; დრეს-კოდი 70% + ნიღაბი; მედიკოსების/საბაზისო მუშაკების ძარცვა აკრძალულია.",
      bullets: [
        "ძარცვაზე მინიმუმ 2 კაცი (გატაცებაზე 4), აუცილებელია 70% ფრაქციის ფერი და ნიღაბი.",
        "სასწრაფოს (სსდ), მექანიკოსების, მეხანძრეების და სხვა საბაზისო მუშაკების ძარცვა/გატაცება კატეგორიულად აკრძალულია."
      ],
      speech: "ძარცვაზე მინიმუმ ორი კაცია საჭირო, გატაცებაზე ოთხი, აუცილებელია 70 პროცენტი ფრაქციის ფერი. სასწრაფოსა და საბაზისო მუშაკების გაძარცვა კატეგორიულად აკრძალულია."
    }
  },
  {
    id: "ng_rp_rules",
    server: "ng",
    title: "📜 RP წესები და სანქციები (DM / PG / MG / ზონები)",
    test: (q) => /(dm|დმ|რდმ|rdm|vdm|ვდმ|pg|პგ|mg|მგ|rk|რკ|nlr|ნლრ|nonrp|ნონრპ|combat|კომბატ|ლივ|ქრაშ|გრინზონ|green zone|red zone|ბოტის ანალიზ|საჩივ)/.test(q),
    prepared: {
      summary: "📜 ძირითადი RP წესები: უმიზეზო სროლა (DM) — GunBan 30–360 წთ; Combat Log — Demorgan 120–480 წთ; RK/NLR — სიკვდილის შემდეგ 15 წუთი დაბრუნება აკრძალულია.",
      shortSummary: "DM: GunBan 30–360 წთ | Combat Log: Demorgan 120–480 წთ | MG: Mute 30–120 წთ | RK/NLR: 15 წთ | Green Zone-ში კრაიმი აკრძალულია.",
      bullets: [
        "DM / MDM: უბრალო კამათი მკვლელობის მიზეზი არ არის (GunBan 30–360 წთ; MDM 120–720 წთ).",
        "Combat Log (თამაშიდან გასვლა RP-ის დროს): Demorgan 120–480 წთ.",
        "MG (Discord/OOC ინფორმაციის გამოყენება): Mute 30–120 წთ; RK/NLR: სიკვდილიდან 15 წთ."
      ],
      speech: "მთავარი RP სანქციებია: უმიზეზო სროლაზე, ანუ DM-ზე 30-დან 360 წუთამდე განბანია; თამაშიდან გასვლაზე 120-დან 480 წუთამდე დემორგანი; სიკვდილის შემდეგ 15 წუთი ადგილზე დაბრუნება აკრძალულია."
    }
  },
  {
    id: "ng_guard_army",
    server: "ng",
    title: "🛡️ ეროვნული გვარდია და FZ",
    test: (q) => /(გვარდი|არმი|ჯარ|სანგ|sang|fz|ფზ|ზანკუდო|სბმ|ფიც|პოსტ|შვებულებ)/.test(q),
    prepared: {
      summary: "🛡️ ეროვნული გვარდია: შესვლისას სამხედრო ბილეთი არ გჭირდება, სბმ 3–7 დღეა, მინიმალური სამსახური 7 დღე; FZ-ზე თავდასხმა მხოლოდ სამშაბათი/ხუთშაბათი/შაბათი.",
      shortSummary: "გვარდია: სბმ 3–7 დღე, ფიცამდე უფლებები არაა, დაკავებული გადაეცემა 15 წუთში; FZ დღეები: სამშ/ხუთშ/შაბ.",
      bullets: [
        "სბმ გრძელდება 3–7 დღე; ფიცის დადებამდე კურსანტს სამხედრო უფლებები არ აქვს.",
        "დაკავებული პირი გვარდიამ 15 წუთში უნდა გადასცეს პოლიციას/სუს/სსს-ს."
      ],
      speech: "ეროვნულ გვარდიაში სბმ 3-დან 7 დღემდეა, ფიცის დადებამდე კურსანტს უფლებები არ აქვს, დაკავებული კი 15 წუთში უნდა გადაეცეს პოლიციას."
    }
  },
  {
    id: "ng_agencies",
    server: "ng",
    title: "🏛️ უწყებები (სუს / სსს / გენინსპექცია / სპს / სსდ / მთავრობა)",
    test: (q) => /(სუს|სსს|გენინსპექც|სპს|სსდ|მედიკ|სასწრაფ|მთავრობ|პროკურორ|სასამართლ|ხელშეუხებ|იმუნიტეტ|ng news|ეთერ)/.test(q),
    prepared: {
      summary: "🏛️ NG-ის სახელმწიფო უწყებები: სუს (უსაფრთხოება), სსს (გენინსპექცია/საგამოძიებო — დამოუკიდებელი გამოძიება), სპს (ციხე/ბადრაგი), სსდ (სასწრაფო), პროკურატურა, სასამართლო და მთავრობა.",
      shortSummary: "სსს (გენინსპექცია) იძიებს სამსახურებრივ დანაშაულებს; სუს — სახელმწიფო უსაფრთხოება; სპს — ციხე; სსდ — მედიცინა.",
      bullets: [
        "სსს (სპეციალური საგამოძიებო სამსახური / გენინსპექცია) იძიებს ძალოვნებისა და მოხელეების სამსახურებრივ დარღვევებს.",
        "ხელშეუხებელი პირების საკანში მოთავსება აკრძალულია — მიჰყავთ სსს-ში ან კაპიტოლიუმში."
      ],
      speech: "სპეციალური საგამოძიებო სამსახური, ანუ სსს და გენინსპექცია, იძიებს სახელმწიფო მოხელეებისა და ძალოვნების სამსახურებრივ დარღვევებს."
    }
  },
  {
    id: "sh_classes_upgrade",
    server: "shinauri",
    title: "⚒️ Shinauri — კლასები, სამჭედლო და რუნები",
    test: (q) => /(კლას|რაინდ|დუელისტ|ტანკ|მცველ|მშვილდ|მკურნალ|ბაფერ|სამჭედლ|აპგრეიდ|ელიას|რუნ|პიტი|ესენცი)/.test(q),
    prepared: {
      summary: "⚒️ Shinauri: კლასების არჩევა /class-ით (უფასოა 1-ლი, შეცვლა 100k + 3 დღე CD); რუნები /elias-ით +10 დონიდან (მაქს. რუნა = დონე - 9).",
      shortSummary: "/class (15+15+15) | /elias რუნები +10-დან (დონე - 9) | სამჭედლო Pity 20 ესენცია.",
      bullets: [
        "6 გამოქვეყნებული კლასი: რაინდი, დუელისტი, მცველი (Tank), მშვილდოსანი, მკურნალი 2.0, მხარდამჭერი (Buffer).",
        "რუნის ტევადობა: ნივთის დონეს მინუს 9 (+10 → 1 რუნა, +15 → 6 რუნა)."
      ],
      speech: "შინაურზე კლასს ირჩევ /class ბრძანებით, რუნებს კი ელიასთან +10 დონიდან — ტევადობა უდრის ნივთის დონეს მინუს 9."
    }
  },
  {
    id: "sh_bosses_server",
    server: "shinauri",
    title: "🐉 Shinauri — ბოსები, IP და წესები",
    test: (q) => /(shinauri|აიპი|ip|pojav|პოჯავ|ტელეფონ|დრაკონ|კალდორ|kaldor|ჩონჩხ|ზომბ|ჩეთ|გრიფ)/.test(q),
    prepared: {
      summary: "🐉 Shinauri IP: Shinauri.online (Java 1.20.4, ტელეფონით PojavLauncher); 4 მთავარი ბოსი: Ender Dragon, Kaldor, King Skeleton, King of Zombies.",
      shortSummary: "IP: Shinauri.online (1.20.4) | ტელეფონი: PojavLauncher | ბოსები: Dragon, Kaldor, Skeleton, Zombie.",
      bullets: [
        "IP: Shinauri.online | ვერსია: Java 1.20.4 (დაშვებულია OptiFine/Sodium, აკრძალულია X-Ray/ჩეთები).",
        "ბოსები: Ender Dragon (End), Boss Kaldor (დაწყევლილი სასახლე), King Skeleton და King of Zombies."
      ],
      speech: "შინაურის აიპი არის shinauri წერტილი online, ვერსია Java 1.20.4. სერვერზე ოთხი მთავარი ბოსია: ენდერ დრაკონი, კალდორი, ჩონჩხების მეფე და ზომბების მეფე."
    }
  }
];

export function classifyQuestionCluster(server, rawQuestion) {
  const srv = server === "shinauri" ? "shinauri" : "ng";
  const q = cleanClusterQuery(rawQuestion);
  if (!q) return null;
  for (const c of TOPIC_CLUSTERS) {
    if (c.server !== srv) continue;
    if (c.test(q)) return c;
  }
  return null;
}

export function computeQuestionClusters(daysObj, serverFilter = "all", hotStore = null) {
  const weekCut = daysBetweenCutoff(7);
  const weekAgg = aggregateDays(daysObj, weekCut);
  const allAgg = aggregateDays(daysObj, null);
  const prefix = serverFilter === "ng" || serverFilter === "shinauri" ? serverFilter : null;

  const map = new Map();
  function ensureCluster(meta) {
    if (!map.has(meta.id)) {
      map.set(meta.id, {
        id: meta.id,
        title: meta.title,
        server: meta.server,
        weeklyCount: 0,
        totalCount: 0,
        questionsMap: new Map(),
        preparedTemplate: meta.prepared || null,
      });
    }
    return map.get(meta.id);
  }

  // Count weekly questions (last 7 days — drives the 5+ threshold & 7-day auto-prune!)
  for (const [rawKey, cnt] of Object.entries(weekAgg.questions || {})) {
    if (prefix && !rawKey.startsWith(prefix + "::")) continue;
    const sep = rawKey.indexOf("::");
    const srv = sep !== -1 ? rawKey.slice(0, sep) : "ng";
    const qText = sep !== -1 ? rawKey.slice(sep + 2) : rawKey;
    const cl = classifyQuestionCluster(srv, qText);
    if (!cl) continue;
    const entry = ensureCluster(cl);
    entry.weeklyCount += Number(cnt || 0);
    const prev = entry.questionsMap.get(qText) || { text: qText, weeklyCount: 0, totalCount: 0 };
    prev.weeklyCount += Number(cnt || 0);
    entry.questionsMap.set(qText, prev);
  }

  // Count all-time totals for display
  for (const [rawKey, cnt] of Object.entries(allAgg.questions || {})) {
    if (prefix && !rawKey.startsWith(prefix + "::")) continue;
    const sep = rawKey.indexOf("::");
    const srv = sep !== -1 ? rawKey.slice(0, sep) : "ng";
    const qText = sep !== -1 ? rawKey.slice(sep + 2) : rawKey;
    const cl = classifyQuestionCluster(srv, qText);
    if (!cl) continue;
    const entry = ensureCluster(cl);
    entry.totalCount += Number(cnt || 0);
    const prev = entry.questionsMap.get(qText) || { text: qText, weeklyCount: 0, totalCount: 0 };
    prev.totalCount += Number(cnt || 0);
    entry.questionsMap.set(qText, prev);
  }

  const hotItems = (hotStore && hotStore.items) || {};
  const list = [];
  for (const entry of map.values()) {
    const questions = Array.from(entry.questionsMap.values()).sort(
      (a, b) => (b.weeklyCount - a.weeklyCount) || (b.totalCount - a.totalCount)
    );
    // Group when >= 2 questions (or total count >= 2)
    if (questions.length < 2 && entry.weeklyCount < 2 && entry.totalCount < 2) continue;
    const activePrepared = hotItems[entry.id] || null;
    list.push({
      id: entry.id,
      title: entry.title,
      server: entry.server,
      weeklyCount: entry.weeklyCount,
      totalCount: entry.totalCount,
      questionVariants: questions.length,
      isHot: entry.weeklyCount >= HOT_CLUSTER_THRESHOLD,
      hasPreparedAnswer: Boolean(activePrepared),
      preparedAnswer: activePrepared || (entry.weeklyCount >= HOT_CLUSTER_THRESHOLD ? entry.preparedTemplate : null),
      questions: questions.slice(0, 25),
    });
  }

  list.sort((a, b) => (b.weeklyCount - a.weeklyCount) || (b.totalCount - a.totalCount));
  return list;
}

// --- Persistent `hot_answers.json` on `analytics-data` branch (auto-create >=5/week, auto-prune <5/week, max top 5) ---
async function ghReadFileWithSha(cfg, filename) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const r = await fetch(`${base}/contents/${filename}?ref=${ANALYTICS_BRANCH}`, {
    headers: ghHeaders(cfg),
  });
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw new Error(`GitHub ${filename} read HTTP ${r.status}`);
  const j = await r.json();
  const text = Buffer.from(j.content || "", "base64").toString("utf8");
  return { data: JSON.parse(text), sha: j.sha };
}

async function ghWriteFileWithSha(cfg, filename, data, sha, message) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const body = {
    message,
    content: Buffer.from(JSON.stringify(data, null, 2) + "\n", "utf8").toString("base64"),
    branch: ANALYTICS_BRANCH,
  };
  if (sha) body.sha = sha;
  return fetch(`${base}/contents/${filename}`, {
    method: "PUT",
    headers: ghHeaders(cfg),
    body: JSON.stringify(body),
  });
}

export async function readHotAnswersStore(cfg = getAnalyticsConfig(), forceFresh = false) {
  const now = Date.now();
  if (!forceFresh && memHotFetchedAt && (now - memHotFetchedAt) < 120000) {
    return memHotStore;
  }
  if (cfg.githubToken) {
    try {
      const { data } = await ghReadFileWithSha(cfg, HOT_ANSWERS_FILE);
      if (data && typeof data === "object") {
        memHotStore = data;
        memHotFetchedAt = now;
        return memHotStore;
      }
    } catch {
      // Fallback to memory
    }
  }
  return memHotStore;
}

export async function syncHotAnswersStore(store, cfg = getAnalyticsConfig()) {
  const daysObj = (store && store.days) || {};
  let existing = { version: 1, updatedAt: null, items: {}, prunedCount: 0, lastPrunedIds: [] };
  let sha = null;
  if (cfg.githubToken) {
    try {
      await ghEnsureBranch(cfg);
      const res = await ghReadFileWithSha(cfg, HOT_ANSWERS_FILE);
      if (res.data && typeof res.data === "object") existing = res.data;
      sha = res.sha;
    } catch {
      existing = memHotStore;
    }
  } else {
    existing = memHotStore;
  }

  const prevItems = (existing && existing.items && typeof existing.items === "object") ? existing.items : {};
  const clusters = computeQuestionClusters(daysObj, "all", existing);

  // Qualifying clusters: weeklyCount >= 5 in the last 7 days, capped to Top 5 hottest!
  const qualifying = clusters
    .filter((c) => c.weeklyCount >= HOT_CLUSTER_THRESHOLD)
    .slice(0, MAX_HOT_CLUSTERS);
  const qualifyingIds = new Set(qualifying.map((c) => c.id));

  const nextItems = {};
  const createdIds = [];
  const prunedIds = [];
  let changed = false;

  // 1) Auto-prune any existing prepared file whose 7-day demand dropped below 5 (or fell outside Top 5)
  for (const oldId of Object.keys(prevItems)) {
    if (!qualifyingIds.has(oldId)) {
      prunedIds.push(oldId);
      changed = true;
    }
  }

  // 2) Keep or Auto-create prepared fast answer for every qualifying cluster (5+ in 7 days)
  const nowIso = new Date().toISOString();
  for (const c of qualifying) {
    const meta = TOPIC_CLUSTERS.find((t) => t.id === c.id);
    const tpl = meta && meta.prepared ? meta.prepared : null;
    if (!tpl) continue;
    const prev = prevItems[c.id];
    if (!prev) {
      createdIds.push(c.id);
      changed = true;
    } else if (prev.weeklyCount !== c.weeklyCount) {
      changed = true;
    }
    nextItems[c.id] = {
      id: c.id,
      title: c.title,
      server: c.server,
      weeklyCount: c.weeklyCount,
      totalCount: c.totalCount,
      summary: (prev && prev.customSummary) || tpl.summary,
      shortSummary: (prev && prev.customShortSummary) || tpl.shortSummary || tpl.summary,
      bullets: (prev && Array.isArray(prev.customBullets) && prev.customBullets.length) ? prev.customBullets : tpl.bullets,
      speech: (prev && prev.customSpeech) || tpl.speech,
      sampleQuestions: c.questions.slice(0, 6).map((q) => q.text),
      createdAt: (prev && prev.createdAt) || nowIso,
      updatedAt: nowIso,
    };
  }

  const nextStore = {
    version: 1,
    thresholdPerWeek: HOT_CLUSTER_THRESHOLD,
    maxActiveFiles: MAX_HOT_CLUSTERS,
    updatedAt: changed ? nowIso : (existing.updatedAt || nowIso),
    items: nextItems,
    prunedCount: Number(existing.prunedCount || 0) + prunedIds.length,
    lastPrunedIds: prunedIds.length ? prunedIds : (existing.lastPrunedIds || []),
  };

  memHotStore = nextStore;
  memHotFetchedAt = Date.now();

  if (changed && cfg.githubToken) {
    try {
      const msg = `hot-answers sync: +${createdIds.length} -${prunedIds.length} (active: ${Object.keys(nextItems).length})`;
      await ghWriteFileWithSha(cfg, HOT_ANSWERS_FILE, nextStore, sha, msg);
    } catch {
      // Non-fatal; memory store still updated
    }
  }

  return { hotStore: nextStore, createdIds, prunedIds, changed };
}

export function matchHotPreparedAnswer(question, hotStore, server = "ng") {
  const items = hotStore && hotStore.items;
  if (!items || !Object.keys(items).length) return null;
  const qClean = cleanClusterQuery(question);
  if (!qClean) return null;
  // If user explicitly asks for deep explanation or specific unusual case, let full AI handle it
  if (/(დეტალურ|მეტი განმარტ|რატომ|უფრო დაწვრილ|სასამართლო როგორ)/.test(qClean)) return null;
  const cl = classifyQuestionCluster(server, qClean);
  if (!cl || !items[cl.id]) return null;
  const entry = items[cl.id];
  const wantsShortOnly = /(მარტო მუხლ|მხოლოდ მუხლ|მოკლედ მუხლ|მარტო ვადა|მარტო სასჯელ)/.test(qClean);
  if (wantsShortOnly && entry.shortSummary) {
    return {
      ...entry,
      summary: entry.shortSummary,
      bullets: [],
      speech: entry.shortSummary,
      shortMode: true,
    };
  }
  return entry;
}

export function buildAnalyticsReport(store, period = "month", serverFilter = "all", hotStore = null) {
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

  const questionClusters = computeQuestionClusters(daysObj, serverFilter, hotStore);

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
    topQuestions: sortEntries(active.questions, 25, prefix),
    topItems: sortEntries(active.items, 20, prefix),
    questionClusters,
    hotAnswersMeta: {
      thresholdPerWeek: HOT_CLUSTER_THRESHOLD,
      maxActiveFiles: MAX_HOT_CLUSTERS,
      activeCount: hotStore && hotStore.items ? Object.keys(hotStore.items).length : 0,
      prunedCount: Number((hotStore && hotStore.prunedCount) || 0),
      lastPrunedIds: (hotStore && hotStore.lastPrunedIds) || [],
    },
    dailySeries,
  };
}

// =========================================================================
// 24-Hour Chat Session Logs (stored by unique CHAT-XXXXXX ID for AI review)
// =========================================================================
const CHAT_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateChatId() {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CHAT_ID_ALPHABET[Math.floor(Math.random() * CHAT_ID_ALPHABET.length)];
  }
  return `CHAT-${code}`;
}

export function normalizeChatId(raw) {
  const s = String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (!s) return "";
  if (/^CHAT-[A-Z0-9]{4,12}$/.test(s)) return s;
  if (/^[A-Z0-9]{4,12}$/.test(s)) return `CHAT-${s}`;
  return "";
}

function pruneChatLogsStore(store) {
  if (!store || typeof store !== "object") store = { version: 1, updatedAt: null, sessions: {} };
  if (!store.sessions || typeof store.sessions !== "object") store.sessions = {};
  const cutoff = Date.now() - CHAT_LOG_TTL_MS;
  const kept = [];
  for (const [id, sess] of Object.entries(store.sessions)) {
    if (!sess || typeof sess !== "object") continue;
    const updMs = Date.parse(sess.updatedAt || sess.createdAt || "");
    if (!Number.isFinite(updMs) || updMs < cutoff) continue;
    kept.push([id, sess, updMs]);
  }
  kept.sort((a, b) => b[2] - a[2]);
  const nextSessions = {};
  for (const [id, sess] of kept.slice(0, MAX_CHAT_SESSIONS)) {
    nextSessions[id] = sess;
  }
  return { version: 1, updatedAt: store.updatedAt || new Date().toISOString(), sessions: nextSessions };
}

async function kvReadChatLogs(cfg) {
  const r = await fetch(`${cfg.kvUrl.replace(/\/$/, "")}/get/ng_chat_logs_v1`, {
    headers: { Authorization: `Bearer ${cfg.kvToken}` },
  });
  if (!r.ok) return null;
  const j = await r.json();
  if (!j || !j.result) return { version: 1, updatedAt: null, sessions: {} };
  return typeof j.result === "string" ? JSON.parse(j.result) : j.result;
}

async function kvWriteChatLogs(cfg, store) {
  await fetch(`${cfg.kvUrl.replace(/\/$/, "")}/set/ng_chat_logs_v1`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.kvToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(JSON.stringify(store)),
  });
}

async function ghReadChatLogsWithSha(cfg) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const r = await fetch(`${base}/contents/${CHAT_LOGS_FILE}?ref=${ANALYTICS_BRANCH}`, {
    headers: ghHeaders(cfg),
  });
  if (r.status === 404) return { store: { version: 1, updatedAt: null, sessions: {} }, sha: null };
  if (!r.ok) throw new Error(`GitHub chat_logs read HTTP ${r.status}`);
  const j = await r.json();
  const text = Buffer.from(j.content || "", "base64").toString("utf8");
  return { store: JSON.parse(text), sha: j.sha };
}

async function ghWriteChatLogsWithSha(cfg, store, sha, message) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const body = {
    message,
    content: Buffer.from(JSON.stringify(store), "utf8").toString("base64"),
    branch: ANALYTICS_BRANCH,
  };
  if (sha) body.sha = sha;
  return fetch(`${base}/contents/${CHAT_LOGS_FILE}`, {
    method: "PUT",
    headers: ghHeaders(cfg),
    body: JSON.stringify(body),
  });
}

function applyChatTurn(store, chatId, turn) {
  const cleaned = pruneChatLogsStore(store);
  const nowIso = new Date().toISOString();
  const existing = cleaned.sessions[chatId] || {
    id: chatId,
    createdAt: nowIso,
    updatedAt: nowIso,
    turns: [],
  };
  const turns = Array.isArray(existing.turns) ? existing.turns.slice(-(MAX_CHAT_TURNS_PER_SESSION - 1)) : [];
  turns.push({
    ts: nowIso,
    q: String(turn.q || "").trim().slice(0, 600),
    summary: String(turn.summary || "").trim().slice(0, 1200),
    bullets: Array.isArray(turn.bullets) ? turn.bullets.slice(0, 8).map((b) => String(b || "").slice(0, 320)) : [],
    model: String(turn.model || "").slice(0, 80),
    taught: Boolean(turn.taught),
    docTitle: String(turn.docTitle || "").slice(0, 140),
    links: Array.isArray(turn.links) ? turn.links.slice(0, 4).map((l) => String(l || "").slice(0, 160)) : [],
  });
  cleaned.sessions[chatId] = {
    id: chatId,
    createdAt: existing.createdAt || nowIso,
    updatedAt: nowIso,
    turns,
  };
  cleaned.updatedAt = nowIso;
  return pruneChatLogsStore(cleaned);
}

export async function readChatLogsStore(cfg = getAnalyticsConfig()) {
  if (cfg.kvUrl && cfg.kvToken) {
    try {
      const s = await kvReadChatLogs(cfg);
      if (s) {
        const pruned = pruneChatLogsStore(s);
        memChatLogsStore = pruned;
        return { store: pruned, backend: "kv" };
      }
    } catch {}
  }
  if (cfg.githubToken) {
    try {
      const { store } = await ghReadChatLogsWithSha(cfg);
      const pruned = pruneChatLogsStore(store);
      memChatLogsStore = pruned;
      return { store: pruned, backend: "github-branch" };
    } catch {}
  }
  memChatLogsStore = pruneChatLogsStore(memChatLogsStore);
  return { store: memChatLogsStore, backend: "memory" };
}

export async function getChatLogById(rawId, cfg = getAnalyticsConfig()) {
  const id = normalizeChatId(rawId);
  if (!id) return null;
  const { store } = await readChatLogsStore(cfg);
  return (store.sessions && store.sessions[id]) || null;
}

export async function appendChatLogTurn(rawId, turn, cfg = getAnalyticsConfig()) {
  const chatId = normalizeChatId(rawId) || generateChatId();
  if (!turn || !String(turn.q || "").trim()) return { ok: false, chatId };
  if (cfg.kvUrl && cfg.kvToken) {
    try {
      const cur = (await kvReadChatLogs(cfg)) || { version: 1, updatedAt: null, sessions: {} };
      const next = applyChatTurn(cur, chatId, turn);
      await kvWriteChatLogs(cfg, next);
      memChatLogsStore = next;
      return { ok: true, chatId, backend: "kv" };
    } catch {}
  }
  if (cfg.githubToken) {
    try {
      await ghEnsureBranch(cfg);
      for (let attempt = 0; attempt < 3; attempt++) {
        const { store, sha } = await ghReadChatLogsWithSha(cfg);
        const next = applyChatTurn(store, chatId, turn);
        const putRes = await ghWriteChatLogsWithSha(cfg, next, sha, `chatlog: ${chatId}`);
        if (putRes.ok) {
          memChatLogsStore = next;
          return { ok: true, chatId, backend: "github-branch" };
        }
        if (putRes.status !== 409 && putRes.status !== 422) break;
      }
    } catch {}
  }
  memChatLogsStore = applyChatTurn(memChatLogsStore, chatId, turn);
  return { ok: true, chatId, backend: "memory" };
}
