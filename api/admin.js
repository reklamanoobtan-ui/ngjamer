// Vercel Serverless Function: /api/admin (+ /paneloba.html via vercel.json rewrite)
// Strictly IP-gated (89.232.6.13 default) + HMAC-SHA256 HttpOnly cookie authenticated Admin API.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { readAnalyticsStore, buildAnalyticsReport, resetAnalyticsStore, syncHotAnswersStore, readChatLogsStore, getChatLogById, normalizeChatId } from "./_analytics.js";
import {
  BUILTIN_SERVERS,
  generateIntakeKey,
  hashIntakeKey,
  buildIntakePrompt,
  readIntakeStore,
  mutateIntakeStore,
  trimStoreLimits,
} from "./_intake.js";
import {
  getDiscordAuthConfig,
  verifyDiscordSession,
  readDiscordUsersStore,
  mutateDiscordUsersStore,
  findDiscordUserById,
  publicDiscordUser,
  normalizeDiscordRole,
  VALID_DISCORD_ROLES,
} from "./_discord_users.js";

const COOKIE_NAME = "ng_admin_sess";
const DEFAULT_ALLOWED_IPS = "89.232.6.13,89.232.6.108,89.232.6.45,89.232.6.*";
const DEFAULT_REPO = "reklamanoobtan-ui/ngjamer";
const DEFAULT_BRANCH = "main";

const HEADING_PATTERNS = [
  /^(მუხლი\s+\d+(?:\.\d+)?\.?.*)$/,
  /^(კარი\s+[IVXLC\d]+\.?.*)$/i,
  /^(თავი\s+[IVXLC\d]+\.?.*)$/i,
  /^(\d+(?:\.\d+){1,2}\.?\s+\S.*)$/,
  /^(\d+\.\s+[A-ZA-Zა-ჰ][^\n]{2,110})$/,
];

function getConfig() {
  const user = process.env.ADMIN_USER || "unoobi";
  const pass = process.env.ADMIN_PASS || "Unoobi123!";
  const secret =
    process.env.ADMIN_SECRET ||
    crypto.createHash("sha256").update(`${user}::${pass}::ng_paneloba_v1`).digest("hex");
  const allowedIps = (process.env.ADMIN_ALLOWED_IPS || DEFAULT_ALLOWED_IPS)
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const githubToken = (process.env.GITHUB_TOKEN || "").trim();
  const githubRepo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();
  const githubBranch = (process.env.GITHUB_BRANCH || DEFAULT_BRANCH).trim();
  return { user, pass, secret, allowedIps, githubToken, githubRepo, githubBranch };
}

function hashPassword(pass) {
  return crypto.createHash("sha256").update(`ng_salt_v1::${String(pass || "")}`).digest("hex");
}

function roleRank(role) {
  return { moderator: 1, leader: 2, admin: 3 }[role] || 0;
}

function canTeach(role) { return roleRank(role) >= 1; }
function canPublishDirect(role) { return roleRank(role) >= 2; } // leader/admin
function canManageUsers(role) { return role === "admin"; }

async function loadUsersStore(cfg, req) {
  const raw = await readRepoText("admin_users.json", cfg, req);
  let store = { version: 1, users: [] };
  if (raw) {
    try { const p = JSON.parse(raw); if (p && Array.isArray(p.users)) store = p; } catch {}
  }
  // Bootstrap default admin from env if missing
  const hasAdmin = store.users.some((u) => String(u.username).toLowerCase() === String(cfg.user).toLowerCase());
  if (!hasAdmin) {
    store.users.unshift({
      id: "u_admin_default",
      username: cfg.user,
      passwordHash: hashPassword(cfg.pass),
      role: "admin",
      allowedIps: Array.isArray(cfg.allowedIps) ? cfg.allowedIps.filter(Boolean) : [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: "system",
      note: "bootstrap-from-env",
    });
  }
  return store;
}

async function saveUsersStore(store, cfg, message = "Admin: update users") {
  await githubCommitFiles({ "admin_users.json": JSON.stringify(store, null, 2) + "\n" }, message, cfg);
}

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    allowedIps: Array.isArray(u.allowedIps) ? u.allowedIps : [],
    createdAt: u.createdAt || "",
    updatedAt: u.updatedAt || "",
    createdBy: u.createdBy || "",
  };
}

function findUser(store, username) {
  const n = String(username || "").trim().toLowerCase();
  return store.users.find((u) => String(u.username || "").toLowerCase() === n) || null;
}

function normalizeIp(raw) {
  let ip = String(raw || "").split(",")[0].trim();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  return ip;
}

function isPrivateOrEmptyIp(ip) {
  if (!ip) return true;
  if (ip === "127.0.0.1" || ip === "::1" || ip === "localhost" || ip === "unknown") return true;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip)) return true;
  return false;
}

function extractClientIp(req) {
  const candidates = [
    req.headers["x-vercel-forwarded-for"],
    req.headers["cf-connecting-ip"],
    req.headers["x-real-ip"],
    req.headers["x-forwarded-for"],
    req.socket?.remoteAddress,
  ];
  let fallback = "";
  for (const raw of candidates) {
    if (!raw) continue;
    for (const part of String(raw).split(",")) {
      const ip = normalizeIp(part);
      if (!ip) continue;
      if (!fallback) fallback = ip;
      if (!isPrivateOrEmptyIp(ip)) return ip;
    }
  }
  return fallback;
}

function ipMatchesAllowed(ip, allowedList) {
  const cleanIp = normalizeIp(ip);
  if (!cleanIp || !Array.isArray(allowedList)) return false;
  for (const rawPattern of allowedList) {
    const pat = String(rawPattern || "").trim();
    if (!pat) continue;
    if (pat === "*") return true;
    if (pat.endsWith(".*")) {
      const prefix = pat.slice(0, -1); // e.g. "89.232.6."
      if (cleanIp.startsWith(prefix)) return true;
    } else if (pat.endsWith("/24")) {
      const parts = pat.slice(0, -3).split(".");
      if (parts.length === 4 && cleanIp.startsWith(parts.slice(0, 3).join(".") + ".")) return true;
    } else if (normalizeIp(pat) === cleanIp) {
      return true;
    }
  }
  return false;
}

function isIpAllowed(req, cfg) {
  const ip = extractClientIp(req);
  // Soft gate: always return the IP. Per-user IP binding is enforced at login/session level.
  // Keep legacy env allowlist only as informational.
  const isVercel = Boolean(process.env.VERCEL || req.headers["x-vercel-id"]);
  const sockIp = normalizeIp(req.socket?.remoteAddress || "");
  const localBypass = !isVercel && process.env.ADMIN_STRICT_IP !== "1" && (sockIp === "127.0.0.1" || sockIp === "::1");
  const envAllowed = ipMatchesAllowed(ip, cfg.allowedIps) || localBypass;
  return { ok: true, ip, envAllowed };
}

function shaDigest(val) {
  return crypto.createHash("sha256").update(String(val || "")).digest();
}

function timingSafeStrEq(a, b) {
  return crypto.timingSafeEqual(shaDigest(a), shaDigest(b));
}

function signSession(user, ip, secret, extra = {}) {
  const payload = Buffer.from(
    JSON.stringify({ u: user, ip, uid: extra.uid || "", role: extra.role || "admin", exp: Date.now() + 24 * 60 * 60 * 1000 })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function verifySession(req, ip, cfg) {
  const cookies = parseCookies(req);
  const tok = cookies[COOKIE_NAME];
  if (!tok || !tok.includes(".")) return null;
  const [payload, sig] = tok.split(".", 2);
  const expected = crypto.createHmac("sha256", cfg.secret).update(payload).digest("base64url");
  if (!timingSafeStrEq(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data || !data.u || data.exp < Date.now()) return null;
    if (data.ip !== ip) return null;
    return data;
  } catch {
    return null;
  }
}

async function authenticateUser(cfg, req, username, password, ip) {
  const store = await loadUsersStore(cfg, req);
  const user = findUser(store, username);
  if (!user) return { ok: false, error: "მომხმარებელი ან პაროლი არასწორია" };
  const passHash = hashPassword(password);
  if (!timingSafeStrEq(passHash, String(user.passwordHash || ""))) {
    return { ok: false, error: "მომხმარებელი ან პაროლი არასწორია" };
  }
  const ips = Array.isArray(user.allowedIps) ? user.allowedIps.filter(Boolean) : [];
  if (ips.length === 0) {
    // First login: bind this IP automatically
    user.allowedIps = [ip];
    user.updatedAt = new Date().toISOString();
    user.lastIp = ip;
    await saveUsersStore(store, cfg, `Admin: bind IP for ${user.username}`);
    return { ok: true, user, store, boundIp: ip };
  }
  if (!ipMatchesAllowed(ip, ips)) {
    return { ok: false, error: `ეს ანგარიში დაშვებულია სხვა IP-დან. თქვენი IP: ${ip}`, code: "IP_NOT_ALLOWED" };
  }
  user.lastIp = ip;
  user.lastLoginAt = new Date().toISOString();
  // don't commit on every login to avoid noisy commits; keep in-memory only
  return { ok: true, user, store };
}

function setSessionCookie(res, req, val, maxAgeSec) {
  const isHttps = req.headers["x-forwarded-proto"] === "https" || Boolean(process.env.VERCEL);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(val)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function readBundleText(relPath) {
  const candidates = [
    new URL(`../${relPath}`, import.meta.url),
    path.join(process.cwd(), relPath),
  ];
  for (const p of candidates) {
    try {
      return fs.readFileSync(p, "utf8");
    } catch {
      // Try next
    }
  }
  return null;
}

async function readRepoText(relPath, cfg, req) {
  if (cfg.githubToken) {
    try {
      const apiUrl = `https://api.github.com/repos/${cfg.githubRepo}/contents/${relPath.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(cfg.githubBranch)}`;
      const r = await fetch(apiUrl, {
        headers: {
          Authorization: `Bearer ${cfg.githubToken}`,
          Accept: "application/vnd.github.raw+json",
          "User-Agent": "ng-admin-panel",
        },
      });
      if (r.ok) return await r.text();
    } catch {
      // Fallback to local bundle
    }
  }
  const local = readBundleText(relPath);
  if (local !== null) return local;
  if (req && req.headers?.host && !relPath.startsWith("api/")) {
    try {
      const proto = req.headers["x-forwarded-proto"] || "https";
      const r = await fetch(`${proto}://${req.headers.host}/${relPath}`);
      if (r.ok) return await r.text();
    } catch {
      // Ignore
    }
  }
  return null;
}

async function githubCommitFiles(filesMap, message, cfg) {
  if (!cfg.githubToken) {
    throw new Error("GITHUB_TOKEN არ არის დაყენებული Vercel Environment Variables-ში.");
  }
  const headers = {
    Authorization: `Bearer ${cfg.githubToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "ng-admin-panel",
  };
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;

  const refRes = await fetch(`${base}/git/ref/heads/${encodeURIComponent(cfg.githubBranch)}`, { headers });
  if (!refRes.ok) throw new Error(`GitHub ref შეცდომა (${refRes.status})`);
  const refJson = await refRes.json();
  const baseCommitSha = refJson.object.sha;

  const commitRes = await fetch(`${base}/git/commits/${baseCommitSha}`, { headers });
  if (!commitRes.ok) throw new Error(`GitHub commit შეცდომა (${commitRes.status})`);
  const commitJson = await commitRes.json();
  const baseTreeSha = commitJson.tree.sha;

  const treeItems = [];
  for (const [filePath, content] of Object.entries(filesMap)) {
    const blobRes = await fetch(`${base}/git/blobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ content: String(content), encoding: "utf-8" }),
    });
    if (!blobRes.ok) throw new Error(`GitHub blob შეცდომა (${blobRes.status}) ფაილზე ${filePath}`);
    const blobJson = await blobRes.json();
    treeItems.push({ path: filePath, mode: "100644", type: "blob", sha: blobJson.sha });
  }

  const treeRes = await fetch(`${base}/git/trees`, {
    method: "POST",
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems }),
  });
  if (!treeRes.ok) throw new Error(`GitHub tree შეცდომა (${treeRes.status})`);
  const treeJson = await treeRes.json();

  const newCommitRes = await fetch(`${base}/git/commits`, {
    method: "POST",
    headers,
    body: JSON.stringify({ message, tree: treeJson.sha, parents: [baseCommitSha] }),
  });
  if (!newCommitRes.ok) throw new Error(`GitHub create commit შეცდომა (${newCommitRes.status})`);
  const newCommit = await newCommitRes.json();

  const updateRes = await fetch(`${base}/git/refs/heads/${encodeURIComponent(cfg.githubBranch)}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });
  if (!updateRes.ok) throw new Error(`GitHub push შეცდომა (${updateRes.status})`);
  return newCommit.sha;
}

function evalWindowScript(code) {
  const sandbox = { window: {} };
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox, { timeout: 2000 });
  return sandbox;
}

function parseAdvicePlaybooks(jsText) {
  const sb = evalWindowScript(jsText);
  return Array.isArray(sb.NG_ADVICE_PLAYBOOKS) ? sb.NG_ADVICE_PLAYBOOKS : [];
}

function serializeAdvicePlaybooks(playbooks) {
  const fmtStr = (s) => JSON.stringify(String(s ?? ""));
  const fmtArr = (arr, indent) => {
    if (!arr || !arr.length) return "[]";
    const items = arr.map((x) => `${indent}  ${typeof x === "string" ? fmtStr(x) : JSON.stringify(x)}`);
    return `[\n${items.join(",\n")}\n${indent}]`;
  };
  const blocks = playbooks.map((pb) => {
    const anyG = (pb.anyGroups || []).map((g) => `        ${JSON.stringify(g)}`).join(",\n");
    return [
      "    {",
      `      id: ${fmtStr(pb.id)},`,
      `      role: ${fmtStr(pb.role || "citizen")},`,
      `      roleLabel: ${fmtStr(pb.roleLabel || "👥 მოქალაქე")},`,
      `      icon: ${fmtStr(pb.icon || "🧭")},`,
      `      tag: ${fmtStr(pb.tag || "რჩევა · NG")},`,
      `      title: ${fmtStr(pb.title)},`,
      `      desc: ${fmtStr(pb.desc || "")},`,
      `      anyGroups: [\n${anyG}\n      ],`,
      `      singleTriggers: ${JSON.stringify(pb.singleTriggers || [])},`,
      `      boostDocs: ${fmtArr(pb.boostDocs || [], "      ")},`,
      `      boostHeadings: ${JSON.stringify(pb.boostHeadings || [])},`,
      `      searchQuery: ${fmtStr(pb.searchQuery || pb.title)},`,
      `      summary: ${fmtStr(pb.summary)},`,
      `      bullets: ${fmtArr(pb.bullets || [], "      ")},`,
      `      speech: ${fmtStr(pb.speech || pb.summary)}`,
      "    }",
    ].join("\n");
  });
  return `(function (global) {\n  "use strict";\n\n  const ADVICE_PLAYBOOKS = [\n${blocks.join(",\n")}\n  ];\n\n  global.NG_ADVICE_PLAYBOOKS = ADVICE_PLAYBOOKS;\n})(window);\n`;
}

function updateSimplifiedJs(rawJs, title, summary, bullets) {
  const sb = evalWindowScript(rawJs);
  const byTitle = { ...(sb.NG_SIMPLIFIED_BY_TITLE || {}) };
  if (summary) {
    byTitle[title] = { summary, bullets: bullets || [] };
  } else {
    delete byTitle[title];
  }
  const serialized = JSON.stringify(byTitle, null, 2).replace(/\n/g, "\n  ");
  return rawJs.replace(
    /const SIMPLIFIED_BY_TITLE\s*=\s*\{[\s\S]*?\};/,
    `const SIMPLIFIED_BY_TITLE = ${serialized};`
  );
}

function isHeadingLine(line) {
  const s = String(line || "").trim();
  if (!s || s.length > 160) return false;
  return HEADING_PATTERNS.some((rx) => rx.test(s));
}

function chunkDocumentJs(docId, body, startChunkId) {
  const lines = body.split("\n").map((l) => l.replace(/\s+$/, ""));
  const sections = [];
  let curHeading = "ზოგადი ინფორმაცია";
  let curBuf = [];
  const flush = () => {
    const txt = curBuf.join("\n").trim();
    if (txt) sections.push([curHeading, txt]);
    curBuf = [];
  };
  for (const ln of lines) {
    const s = ln.trim();
    if (isHeadingLine(s)) {
      flush();
      curHeading = s.slice(0, 140);
      curBuf = [s];
    } else {
      curBuf.push(ln);
    }
  }
  flush();
  if (!sections.length && body.trim()) sections.push(["ზოგადი ინფორმაცია", body.trim()]);

  const chunks = [];
  let cid = startChunkId;
  for (const [heading, fullText] of sections) {
    if (fullText.length <= 2400) {
      chunks.push({ id: cid++, docId, heading, text: fullText });
      continue;
    }
    const paras = fullText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let buf = "";
    let part = 1;
    for (const p of paras) {
      if (buf && buf.length + p.length + 2 > 2200) {
        chunks.push({ id: cid++, docId, heading: part === 1 ? heading : `${heading} (ნაწილი ${part})`, text: buf });
        part++;
        buf = p;
      } else {
        buf = buf ? `${buf}\n\n${p}` : p;
      }
    }
    if (buf) chunks.push({ id: cid++, docId, heading: part === 1 ? heading : `${heading} (ნაწილი ${part})`, text: buf });
  }
  return chunks;
}

function stripHeaderFromTxt(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const header = {};
  let body = text;
  if (lines.length >= 3 && lines[0].startsWith("====")) {
    let endIdx = -1;
    for (let i = 1; i < Math.min(25, lines.length); i++) {
      if (lines[i].startsWith("====")) {
        endIdx = i;
        break;
      }
    }
    if (endIdx !== -1) {
      for (const h of lines.slice(1, endIdx)) {
        const idx = h.indexOf(":");
        if (idx !== -1) header[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
      }
      body = lines.slice(endIdx + 1).join("\n").trim();
    }
  }
  return { text, header, body };
}

const DEPLOY_API_URL_DEFAULT = "https://api.deploy.com/api/v1/chat/completions";
const DEPLOY_MODEL = "deepseek-ai/deepseek-v4.1-flash-1214";

function getApiKeysInfo() {
  // Single provider: deploy.com with deepseek-ai/deepseek-v4.1-flash-1214 only.
  const raw = String(process.env.AI_API_KEYS || "").trim();
  if (!raw) return [];
  const seen = new Set();
  const entries = [];
  const pushUnique = (entry) => {
    if (entry && !seen.has(entry)) {
      seen.add(entry);
      entries.push(entry);
    }
  };
  for (const part of raw.split(/[\s,;]+/)) {
    const entry = part.trim();
    if (!entry) continue;
    const segs = entry.split("|");
    if (segs.length >= 3) {
      const url = /api\.deploy\.com/i.test(segs[0]) ? segs[0].trim() : DEPLOY_API_URL_DEFAULT;
      const secret = segs.slice(2).join("|").trim();
      if (secret) pushUnique(`${url}|${DEPLOY_MODEL}|${secret}`);
    } else {
      pushUnique(`${DEPLOY_API_URL_DEFAULT}|${DEPLOY_MODEL}|${entry}`);
    }
  }
  return entries.map((rawEntry, i) => {
    const parts = rawEntry.split("|");
    return { index: i + 1, url: parts[0].trim(), model: parts[1].trim(), raw: rawEntry };
  });
}

async function callAdminAi(messages, opts = {}) {
  const keys = getApiKeysInfo();
  if (!keys.length) throw new Error("AI_API_KEYS არ არის კონფიგურირებული");
  let lastErr = "All keys failed";
  for (const k of keys) {
    const parts = k.raw.split("|");
    const url = parts[0].trim();
    const model = parts[1].trim();
    const secretKey = parts.slice(2).join("|").trim();
    const isDeepSeek = /deepseek/i.test(model);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          max_tokens: Number(opts.maxTokens) || 2000,
          ...(!isDeepSeek ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
      });
      if (!r.ok) {
        lastErr = `Key #${k.index} HTTP ${r.status}`;
        continue;
      }
      const data = await r.json();
      const raw = String(data?.choices?.[0]?.message?.content || "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .replace(/<\/?think>/gi, "")
        .trim();
      if (!raw) {
        lastErr = `Key #${k.index} empty`;
        continue;
      }
      return { raw, model };
    } catch (e) {
      lastErr = e?.message || "request failed";
    }
  }
  throw new Error(lastErr);
}

function stripAnalysisNote(text) {
  const t = String(text || "");
  const marker = "⚠️ ბოტის ანალიზი";
  const idx = t.indexOf(marker);
  const clean = idx >= 0 ? t.slice(0, idx) : t;
  const nl = clean.split(/\r?\n/).map((l) => l.trimEnd()).join("\n").replace(/\n{2,}/g, "\n").trim();
  return nl;
}

function repairTruncatedJson(text) {
  let s = String(text || "").trim();
  if (!s) return s;
  let inStr = false;
  let esc = false;
  const stack = [];
  for (const ch of s) {
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (inStr) { if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") stack.pop();
  }
  if (esc) s = s.slice(0, -1);
  if (inStr) s += '"';
  s = s.replace(/[,\s]+$/, "");
  while (stack.length) s += stack.pop() === "{" ? "}" : "]";
  return s;
}

function parseJsonLoose(raw) {
  const cleaned = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!cleaned) throw new Error("AI-მ ცარიელი პასუხი დააბრუნა");
  const braceAt = cleaned.indexOf("{");
  const bases = braceAt > 0 ? [cleaned.slice(braceAt), cleaned] : [cleaned];
  for (const base of bases) {
    const closeAt = base.lastIndexOf("}");
    const trimmed = closeAt > 0 ? base.slice(0, closeAt + 1) : base;
    for (const cand of [base, trimmed, repairTruncatedJson(base)]) {
      try {
        const obj = JSON.parse(cand);
        if (obj && typeof obj === "object") return obj;
      } catch { /* try the next candidate */ }
    }
  }
  // Last resort: pull the known fields out of broken/truncated JSON.
  const unesc = (v) => String(v).replace(/\\n/g, "\n").replace(/\\"/g, '"');
  const clean = (v) => unesc(v).split(/"\s*,\s*"/)[0].trim();
  const grab = (key) => {
    const re = new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)(?:"|$)');
    const m = cleaned.match(re);
    return m ? clean(m[1]) : "";
  };
  const summary = grab("summary");
  const speech = grab("speech");
  const bulletsBlock = cleaned.match(/"bullets"\s*:\s*\[([\s\S]*?)(?:\]|$)/);
  const bullets = bulletsBlock
    ? Array.from(bulletsBlock[1].matchAll(/"((?:[^"\\]|\\.)*)(?:"|$)/g)).map((m) => clean(m[1])).filter(Boolean).slice(0, 5)
    : [];
  if (summary || bullets.length) return { summary: summary || bullets[0], bullets, speech: speech || summary };
  throw new Error("AI-მ დააბრუნა არასწორი ფორმატი — სცადე ხელახლა");
}

async function resolveDiscordAdminUser(req) {
  const dcCfg = getDiscordAuthConfig(req);
  const dcSess = verifyDiscordSession(req, dcCfg);
  if (!dcSess || !dcSess.did) return null;
  const stored = await findDiscordUserById(dcSess.did, dcCfg);
  if (!stored) return null;
  const role = normalizeDiscordRole(stored.role);
  if (!["moderator", "leader", "admin"].includes(role)) return null;
  return {
    id: `dc_${stored.discordId}`,
    username: stored.globalName || stored.username || stored.discordId,
    discordUsername: stored.username || "",
    discordId: stored.discordId,
    avatarUrl: stored.avatarUrl || "",
    role,
    allowedIps: [],
    authSource: "discord",
  };
}

export default async function handler(req, res) {
  const cfg = getConfig();
  const ipCheck = isIpAllowed(req, cfg);
  const query = req.query || {};
  const view = String(query.view || "");
  const action = String(query.action || "");

  res.setHeader("Cache-Control", "no-store");

  if (!ipCheck.ok || view === "forbidden") {
    if (view === "page" || view === "forbidden") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(403).send(
        `<!DOCTYPE html><html lang="ka"><meta charset="utf-8"><title>403</title><body style="background:#080c12;color:#fca5a5;font-family:sans-serif;padding:40px;text-align:center;"><h1>403 — წვდომა აკრძალულია</h1><p>ადმინ პანელი დაშვებულია მხოლოდ ავტორიზებული IP მისამართიდან.</p><p style="color:#94a3b8;">თქვენი IP: ${ipCheck.ip || "უცნობი"}</p></body></html>`
      );
    }
    return res.status(403).json({ ok: false, error: `წვდომა აკრძალულია IP-დან: ${ipCheck.ip || "უცნობი"}`, ip: ipCheck.ip });
  }

  if (view === "page") {
    const html = readBundleText("api/_panel_ui.html") || "";
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.status(200).send(html);
  }

  res.setHeader("Content-Type", "application/json; charset=utf-8");

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  if (action === "me") {
    const sess = verifySession(req, ipCheck.ip, cfg);
    if (sess) {
      const store = await loadUsersStore(cfg, req);
      const meUser = store.users.find((x) => x.id === sess.uid) || findUser(store, sess.u);
      if (meUser) {
        const ips = Array.isArray(meUser.allowedIps) ? meUser.allowedIps.filter(Boolean) : [];
        if (ips.length && !ipMatchesAllowed(ipCheck.ip, ips)) {
          return res.status(200).json({ ok: true, ip: ipCheck.ip, authenticated: false, user: null, error: "IP არ ემთხვევა" });
        }
        return res.status(200).json({
          ok: true, ip: ipCheck.ip, authenticated: true,
          user: meUser.username, role: meUser.role, uid: meUser.id, authSource: "password",
          userRecord: publicUser(meUser),
        });
      }
    }
    const dcUser = await resolveDiscordAdminUser(req);
    if (dcUser) {
      return res.status(200).json({
        ok: true, ip: ipCheck.ip, authenticated: true,
        user: dcUser.username, role: dcUser.role, uid: dcUser.id, authSource: "discord",
        userRecord: dcUser,
      });
    }
    return res.status(200).json({ ok: true, ip: ipCheck.ip, authenticated: false, user: null });
  }

  if (action === "login") {
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });
    const u = String(body.username || "").trim();
    const p = String(body.password || "");
    const auth = await authenticateUser(cfg, req, u, p, ipCheck.ip);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error, ip: ipCheck.ip, code: auth.code || "AUTH_FAILED" });
    const user = auth.user;
    const token = signSession(user.username, ipCheck.ip, cfg.secret, { uid: user.id, role: user.role });
    setSessionCookie(res, req, token, 86400);
    return res.status(200).json({
      ok: true, ip: ipCheck.ip, authenticated: true,
      user: user.username, role: user.role, uid: user.id,
      boundIp: auth.boundIp || null,
    });
  }

  if (action === "logout") {
    setSessionCookie(res, req, "", 0);
    return res.status(200).json({ ok: true });
  }

  const sess = verifySession(req, ipCheck.ip, cfg);
  const usersStore = await loadUsersStore(cfg, req);
  let currentUser = null;
  if (sess) {
    const found = usersStore.users.find((x) => x.id === sess.uid) || findUser(usersStore, sess.u);
    if (found) {
      const currentIps = Array.isArray(found.allowedIps) ? found.allowedIps.filter(Boolean) : [];
      if (currentIps.length && !ipMatchesAllowed(ipCheck.ip, currentIps)) {
        return res.status(403).json({ ok: false, error: `IP არ არის დაშვებული (${ipCheck.ip})` });
      }
      currentUser = found;
    }
  }
  if (!currentUser) {
    currentUser = await resolveDiscordAdminUser(req);
  }
  if (!currentUser) {
    return res.status(401).json({ ok: false, error: "ავტორიზაცია საჭიროა" });
  }
  const currentRole = currentUser.role || "moderator";

  try {
    // -------- Discord Users & Role Assignment (admin only) --------
    if (action === "list_discord_users") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა მხოლოდ ადმინს აქვს" });
      const dcCfg = getDiscordAuthConfig(req);
      const { store, backend } = await readDiscordUsersStore(dcCfg);
      const items = (store.users || [])
        .map(publicDiscordUser)
        .sort((a, b) => String(b.lastLoginAt || "").localeCompare(String(a.lastLoginAt || "")));
      return res.status(200).json({
        ok: true,
        items,
        backend,
        configured: dcCfg.configured,
        redirectUri: dcCfg.redirectUri,
      });
    }

    if (action === "set_discord_role") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა მხოლოდ ადმინს აქვს" });
      const discordId = String(body.discordId || "").trim();
      const role = String(body.role || "").trim().toLowerCase();
      if (!discordId) return res.status(400).json({ ok: false, error: "discordId აუცილებელია" });
      if (!VALID_DISCORD_ROLES.includes(role)) return res.status(400).json({ ok: false, error: "არასწორი როლი" });
      const dcCfg = getDiscordAuthConfig(req);
      const resMut = await mutateDiscordUsersStore(
        (store) => {
          const target = (store.users || []).find((u) => String(u.discordId) === discordId);
          if (!target) return { abort: true, error: "Discord მომხმარებელი ვერ მოიძებნა" };
          target.role = role;
          target.roleUpdatedAt = new Date().toISOString();
          target.roleUpdatedBy = currentUser.username;
          return { item: publicDiscordUser(target) };
        },
        `Admin: set discord role ${discordId} -> ${role}`,
        dcCfg
      );
      if (resMut.abort || !resMut.ok) {
        return res.status(resMut.abort ? 404 : 500).json({ ok: false, error: resMut.error || "როლის შენახვა ვერ მოხერხდა" });
      }
      return res.status(200).json({ ok: true, item: resMut.item, message: `როლი შეიცვალა: ${resMut.item.roleLabel}` });
    }

    if (action === "delete_discord_user") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა მხოლოდ ადმინს აქვს" });
      const discordId = String(body.discordId || "").trim();
      if (!discordId) return res.status(400).json({ ok: false, error: "discordId აუცილებელია" });
      const dcCfg = getDiscordAuthConfig(req);
      const resMut = await mutateDiscordUsersStore(
        (store) => {
          const idx = (store.users || []).findIndex((u) => String(u.discordId) === discordId);
          if (idx === -1) return { abort: true, error: "Discord მომხმარებელი ვერ მოიძებნა" };
          store.users.splice(idx, 1);
          return {};
        },
        `Admin: delete discord user ${discordId}`,
        dcCfg
      );
      if (resMut.abort || !resMut.ok) {
        return res.status(resMut.abort ? 404 : 500).json({ ok: false, error: resMut.error || "წაშლა ვერ მოხერხდა" });
      }
      return res.status(200).json({ ok: true, message: "Discord მომხმარებელი წაიშალა" });
    }

    // -------- Users (admin only) --------
    if (action === "list_users") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა მხოლოდ ადმინს აქვს" });
      return res.status(200).json({ ok: true, items: usersStore.users.map(publicUser) });
    }

    if (action === "save_user") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა მხოლოდ ადმინს აქვს" });
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const role = String(body.role || "moderator").trim();
      const allowedIps = Array.isArray(body.allowedIps)
        ? body.allowedIps.map((x) => normalizeIp(x)).filter(Boolean)
        : String(body.allowedIps || "").split(/[\s,;]+/).map((x) => normalizeIp(x)).filter(Boolean);
      const userId = String(body.id || "").trim();

      if (!username || username.length < 3) return res.status(400).json({ ok: false, error: "Username მინ. 3 სიმბოლო" });
      if (!["admin", "leader", "moderator"].includes(role)) return res.status(400).json({ ok: false, error: "არასწორი როლი" });

      let target = userId ? usersStore.users.find((x) => x.id === userId) : findUser(usersStore, username);
      if (!target && !password) return res.status(400).json({ ok: false, error: "ახალი მომხმარებლისთვის პაროლი სავალდებულოა" });
      if (!target && findUser(usersStore, username)) return res.status(400).json({ ok: false, error: "ასეთი username უკვე არსებობს" });

      if (target) {
        // Prevent admin from demoting/deleting self accidentally is handled elsewhere; allow updates.
        target.username = username;
        if (password) target.passwordHash = hashPassword(password);
        target.role = role;
        if (body.allowedIps !== undefined) target.allowedIps = allowedIps;
        target.updatedAt = new Date().toISOString();
      } else {
        target = {
          id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          username,
          passwordHash: hashPassword(password),
          role,
          allowedIps, // can be empty => bind on first login
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          createdBy: currentUser.username,
        };
        usersStore.users.unshift(target);
      }
      await saveUsersStore(usersStore, cfg, `Admin: save user ${target.username}`);
      return res.status(200).json({ ok: true, item: publicUser(target), message: "✅ მომხმარებელი შენახულია" });
    }

    if (action === "delete_user") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა მხოლოდ ადმინს აქვს" });
      const id = String(body.id || "");
      if (!id) return res.status(400).json({ ok: false, error: "id აუცილებელია" });
      if (currentUser.id === id) return res.status(400).json({ ok: false, error: "საკუთარი ანგარიშის წაშლა არ შეიძლება" });
      const before = usersStore.users.length;
      usersStore.users = usersStore.users.filter((x) => x.id !== id);
      if (usersStore.users.length === before) return res.status(404).json({ ok: false, error: "მომხმარებელი ვერ მოიძებნა" });
      await saveUsersStore(usersStore, cfg, `Admin: delete user ${id}`);
      return res.status(200).json({ ok: true, message: "🗑️ მომხმარებელი წაშლილია" });
    }

    // -------- Pending moderation --------
    if (action === "list_pending") {
      const [ptRaw, paRaw] = await Promise.all([
        readRepoText("pending_taught.json", cfg, req),
        readRepoText("pending_advice.json", cfg, req),
      ]);
      const pt = ptRaw ? JSON.parse(ptRaw) : { items: [] };
      const pa = paRaw ? JSON.parse(paRaw) : { items: [] };
      const taughtPending = (pt.items || []).filter((x) => !x.status || x.status === "pending");
      const advicePending = (pa.items || []).filter((x) => !x.status || x.status === "pending");
      return res.status(200).json({ ok: true, taught: taughtPending, advice: advicePending });
    }

    if (action === "approve_pending") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "დადასტურება მხოლოდ ადმინს შეუძლია" });
      const kind = String(body.kind || ""); // taught | advice
      const id = String(body.id || "");
      if (!id || !["taught", "advice"].includes(kind)) return res.status(400).json({ ok: false, error: "kind/id არასწორია" });

      if (kind === "taught") {
        const [pendingRaw, liveRaw] = await Promise.all([readRepoText("pending_taught.json", cfg, req), readRepoText("taught_qa.json", cfg, req)]);
        const pendingStore = pendingRaw ? JSON.parse(pendingRaw) : { version: 1, items: [] };
        const liveStore = liveRaw ? JSON.parse(liveRaw) : { version: 1, items: [] };
        const idx = (pendingStore.items || []).findIndex((x) => x.id === id);
        if (idx < 0) return res.status(404).json({ ok: false, error: "pending ვერ მოიძებნა" });
        const item = { ...pendingStore.items[idx] };
        delete item.status; delete item.submittedBy; delete item.submittedAt;
        item.updatedAt = new Date().toISOString();
        const liveIdx = (liveStore.items || []).findIndex((x) => x.id === item.id);
        if (liveIdx >= 0) liveStore.items[liveIdx] = item; else liveStore.items.unshift(item);
        pendingStore.items.splice(idx, 1);
        await githubCommitFiles({
          "taught_qa.json": JSON.stringify(liveStore, null, 2) + "\n",
          "pending_taught.json": JSON.stringify(pendingStore, null, 2) + "\n",
        }, `Admin: approve taught "${String(item.question||'').slice(0,40)}"`, cfg);
        return res.status(200).json({ ok: true, message: "✅ ნასწავლი პასუხი დადასტურდა და გამოქვეყნდა" });
      }

      if (kind === "advice") {
        const [pendingRaw, advRaw] = await Promise.all([readRepoText("pending_advice.json", cfg, req), readRepoText("advice_data.js", cfg, req)]);
        const pendingStore = pendingRaw ? JSON.parse(pendingRaw) : { version: 1, items: [] };
        const idx = (pendingStore.items || []).findIndex((x) => x.id === id);
        if (idx < 0) return res.status(404).json({ ok: false, error: "pending ვერ მოიძებნა" });
        const pb = { ...pendingStore.items[idx] };
        delete pb.status; delete pb.submittedBy; delete pb.submittedAt;
        const items = advRaw ? parseAdvicePlaybooks(advRaw) : [];
        const ex = items.findIndex((x) => x.id === pb.id);
        if (ex >= 0) items[ex] = pb; else items.push(pb);
        pendingStore.items.splice(idx, 1);
        await githubCommitFiles({
          "advice_data.js": buildAdviceJs(items),
          "pending_advice.json": JSON.stringify(pendingStore, null, 2) + "\n",
        }, `Admin: approve advice ${pb.id}`, cfg);
        return res.status(200).json({ ok: true, message: "✅ სიტუაცია დადასტურდა და გამოქვეყნდა" });
      }
    }

    if (action === "reject_pending") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "უარყოფა მხოლოდ ადმინს შეუძლია" });
      const kind = String(body.kind || "");
      const id = String(body.id || "");
      if (!id || !["taught", "advice"].includes(kind)) return res.status(400).json({ ok: false, error: "kind/id არასწორია" });
      const file = kind === "taught" ? "pending_taught.json" : "pending_advice.json";
      const raw = await readRepoText(file, cfg, req);
      const store = raw ? JSON.parse(raw) : { version: 1, items: [] };
      const before = (store.items || []).length;
      store.items = (store.items || []).filter((x) => x.id !== id);
      if (store.items.length === before) return res.status(404).json({ ok: false, error: "pending ვერ მოიძებნა" });
      await githubCommitFiles({ [file]: JSON.stringify(store, null, 2) + "\n" }, `Admin: reject pending ${kind} ${id}`, cfg);
      return res.status(200).json({ ok: true, message: "🗑️ pending ჩანაწერი უარყოფილია" });
    }

    if (action === "analytics") {
      const period = String(query.period || "month");
      const serverFilter = String(query.server || "all");
      const { store, backend } = await readAnalyticsStore();
      const { hotStore } = await syncHotAnswersStore(store);
      const report = buildAnalyticsReport(store, period, serverFilter, hotStore);
      return res.status(200).json({ ok: true, backend, ...report });
    }

    if (action === "reset_analytics") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "განულება მხოლოდ ადმინს შეუძლია" });
      const out = await resetAnalyticsStore();
      return res.status(200).json({ ok: true, backend: out.backend, message: "🧹 სტატისტიკა განულდა" });
    }

    if (action === "list_chat_logs") {
      if (!canTeach(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა არ გაქვს" });
      const { store, backend } = await readChatLogsStore();
      const nowMs = Date.now();
      const ttlMs = 24 * 60 * 60 * 1000;
      const items = Object.values(store.sessions || {})
        .map((s) => {
          const turns = Array.isArray(s.turns) ? s.turns : [];
          const updMs = Date.parse(s.updatedAt || s.createdAt || "") || nowMs;
          const expiresInMin = Math.max(0, Math.round((updMs + ttlMs - nowMs) / 60000));
          return {
            id: s.id,
            createdAt: s.createdAt || "",
            updatedAt: s.updatedAt || "",
            turnsCount: turns.length,
            firstQuestion: turns[0] ? String(turns[0].q || "").slice(0, 120) : "",
            lastQuestion: turns.length ? String(turns[turns.length - 1].q || "").slice(0, 120) : "",
            expiresInMin,
          };
        })
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 60);
      return res.status(200).json({ ok: true, backend, items });
    }

    if (action === "get_chat_log") {
      if (!canTeach(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა არ გაქვს" });
      const rawId = String(query.id || body.id || "").trim();
      const id = normalizeChatId(rawId);
      if (!id) return res.status(400).json({ ok: false, error: "არასწორი ჩათის ID" });
      const session = await getChatLogById(id);
      if (!session) return res.status(404).json({ ok: false, error: `ჩათი ${id} ვერ მოიძებნა (ან 24 საათზე ძველია)` });
      return res.status(200).json({ ok: true, session });
    }

    if (action === "intake_list") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "მხოლოდ ადმინის წვდომა" });
      const { store, backend } = await readIntakeStore();
      const keys = (store.keys || []).map((k) => ({
        id: k.id,
        prefix: k.prefix,
        label: k.label || "",
        game: k.game || "gta5rp",
        updateMode: k.updateMode || "manual_update",
        autoPublish: Boolean(k.autoPublish),
        status: k.status || "active",
        uses: Number(k.uses || 0),
        maxUses: Number(k.maxUses || 3),
        createdAt: k.createdAt || "",
        lastUsedAt: k.lastUsedAt || "",
        lastServerName: k.lastServerName || "",
      }));
      const hiddenSet = new Set(Array.isArray(store.hiddenBuiltins) ? store.hiddenBuiltins : []);
      const builtins = BUILTIN_SERVERS.map((b) => ({
        ...b,
        published: !hiddenSet.has(b.id),
      }));
      return res.status(200).json({
        ok: true,
        backend,
        keys,
        builtins,
        submissions: store.submissions || [],
      });
    }

    if (action === "intake_toggle_builtin") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "მხოლოდ ადმინს შეუძლია" });
      const id = String(body.id || "").trim();
      const op = String(body.op || "toggle").trim();
      const found = BUILTIN_SERVERS.find((b) => b.id === id);
      if (!found) return res.status(404).json({ ok: false, error: "ჩაშენებული სერვერი ვერ მოიძებნა" });
      let nowPublished = true;
      const out = await mutateIntakeStore(
        (store) => {
          const cur = new Set(Array.isArray(store.hiddenBuiltins) ? store.hiddenBuiltins : []);
          if (op === "unpublish") cur.add(id);
          else if (op === "publish") cur.delete(id);
          else {
            if (cur.has(id)) cur.delete(id);
            else cur.add(id);
          }
          store.hiddenBuiltins = Array.from(cur);
          nowPublished = !cur.has(id);
          return { hiddenBuiltins: store.hiddenBuiltins, published: nowPublished };
        },
        `intake: ${op} builtin ${id}`
      );
      if (!out.ok) return res.status(500).json({ ok: false, error: out.error || "შეცდომა" });
      return res.status(200).json({
        ok: true,
        id,
        published: nowPublished,
        message: nowPublished
          ? `🚀 ${found.name} გამოჩნდა საიტზე!`
          : `🙈 ${found.name} დაიმალა საიტიდან`,
      });
    }

    if (action === "intake_create_key") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "მხოლოდ ადმინს შეუძლია გასაღების შექმნა" });
      const game = String(body.game || "gta5rp").toLowerCase() === "minecraft" ? "minecraft" : "gta5rp";
      const updateMode = ["once", "manual_update", "auto_sync"].includes(String(body.updateMode || ""))
        ? String(body.updateMode)
        : "manual_update";
      const sourceType = String(body.sourceType || "folder") === "ftp" ? "ftp" : "folder";
      const autoPublish = Boolean(body.autoPublish);
      const label = String(body.label || "").trim().slice(0, 80) || (game === "minecraft" ? "Minecraft სერვერი" : "GTA 5 RP სერვერი");
      const maxUses = updateMode === "once" ? 3 : 500;
      const rawKey = generateIntakeKey();
      const keyRec = {
        id: `key_${Date.now().toString(36)}`,
        prefix: rawKey.slice(0, 8) + "••••",
        keyHash: hashIntakeKey(rawKey),
        label,
        game,
        updateMode,
        autoPublish,
        status: "active",
        uses: 0,
        maxUses,
        createdBy: currentUser.username,
        createdAt: new Date().toISOString(),
      };
      const out = await mutateIntakeStore(
        (store) => {
          store.keys = [keyRec, ...(store.keys || [])];
          trimStoreLimits(store);
          return { keyRec };
        },
        `intake: create key ${label}`
      );
      if (!out.ok) return res.status(500).json({ ok: false, error: out.error || "შეცდომა" });
      return res.status(200).json({
        ok: true,
        backend: out.backend,
        apiKey: rawKey,
        prompt: buildIntakePrompt(game, rawKey, { updateMode, autoPublish, sourceType }),
        item: {
          id: keyRec.id,
          prefix: keyRec.prefix,
          label: keyRec.label,
          game: keyRec.game,
          updateMode: keyRec.updateMode,
          autoPublish: keyRec.autoPublish,
          status: keyRec.status,
          uses: 0,
          maxUses,
          createdAt: keyRec.createdAt,
        },
        message: "✅ ახალი გასაღები და მზა შაბლონი შეიქმნა!",
      });
    }

    if (action === "intake_revoke_key") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "მხოლოდ ადმინს შეუძლია" });
      const id = String(body.id || "").trim();
      if (!id) return res.status(400).json({ ok: false, error: "id აკლია" });
      const out = await mutateIntakeStore(
        (store) => {
          const rec = (store.keys || []).find((k) => k.id === id);
          if (!rec) return { abort: true, status: 404, error: "გასაღები ვერ მოიძებნა" };
          rec.status = "revoked";
          return {};
        },
        `intake: revoke key ${id}`
      );
      if (out.abort) return res.status(out.status || 400).json({ ok: false, error: out.error });
      return res.status(200).json({ ok: true, message: "🔒 გასაღები გაუქმდა" });
    }

    if (action === "intake_update_submission") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "მხოლოდ ადმინს შეუძლია" });
      const id = String(body.id || "").trim();
      const op = String(body.op || "").trim();
      if (!id) return res.status(400).json({ ok: false, error: "id აკლია" });
      const out = await mutateIntakeStore(
        (store) => {
          const list = store.submissions || [];
          const idx = list.findIndex((s) => s.id === id);
          if (idx === -1) return { abort: true, status: 404, error: "ჩანაწერი ვერ მოიძებნა" };
          const sub = list[idx];
          const nowIso = new Date().toISOString();
          if (op === "delete") {
            list.splice(idx, 1);
          } else if (op === "publish") {
            const src = sub.pendingUpdate || sub;
            sub.published = true;
            sub.status = "published";
            sub.publishedAt = nowIso;
            sub.publishedVersion = Number(src.version || sub.version || 1);
            sub.publishedData = {
              server: src.server || sub.server,
              categories: src.categories || sub.categories || [],
              docs: src.docs || sub.docs || [],
              advice: src.advice || sub.advice || [],
              counts: src.counts || sub.counts || { categories: 0, docs: 0, advice: 0 },
            };
            sub.pendingUpdate = null;
          } else if (op === "unpublish") {
            sub.published = false;
            sub.status = "ready";
          } else if (op === "toggle_auto") {
            sub.autoPublish = !Boolean(sub.autoPublish);
          } else if (op === "discard_update") {
            sub.pendingUpdate = null;
            sub.status = sub.published ? "published" : "ready";
          } else if (op === "added" || op === "ready") {
            sub.status = op;
          } else {
            return { abort: true, status: 400, error: "არასწორი ოპერაცია" };
          }
          store.submissions = list;
          return { sub };
        },
        `intake: ${op} submission ${id}`
      );
      if (out.abort) return res.status(out.status || 400).json({ ok: false, error: out.error });
      const msgs = {
        delete: "🗑️ წაიშალა",
        publish: "🚀 სერვერი გამოქვეყნდა ლაივში!",
        unpublish: "🙈 სერვერი დაიმალა საიტიდან",
        toggle_auto: "⚡ ავტო-განახლების რეჟიმი შეიცვალა",
        discard_update: "↩️ მომლოდინე განახლება გაუქმდა",
      };
      return res.status(200).json({ ok: true, message: msgs[op] || "✅ განახლდა" });
    }

    if (action === "status") {
      const [manRaw, advRaw, taughtRaw, factsRaw, ptRaw, paRaw, rpRaw] = await Promise.all([
        readRepoText("manifest.json", cfg, req),
        readRepoText("advice_data.js", cfg, req),
        readRepoText("taught_qa.json", cfg, req),
        readRepoText("advice_facts.json", cfg, req),
        readRepoText("pending_taught.json", cfg, req),
        readRepoText("pending_advice.json", cfg, req),
        readRepoText("rp_knowledge.json", cfg, req),
      ]);
      const man = manRaw ? JSON.parse(manRaw) : { documents: [] };
      const adv = advRaw ? parseAdvicePlaybooks(advRaw) : [];
      const taught = taughtRaw ? JSON.parse(taughtRaw) : { items: [] };
      const facts = factsRaw ? JSON.parse(factsRaw) : {};
      const pt = ptRaw ? JSON.parse(ptRaw) : { items: [] };
      const pa = paRaw ? JSON.parse(paRaw) : { items: [] };
      const rp = rpRaw ? JSON.parse(rpRaw) : { items: [] };
      const keys = getApiKeysInfo();
      return res.status(200).json({
        ok: true,
        storageMode: cfg.githubToken ? "github" : "readonly",
        githubConfigured: Boolean(cfg.githubToken),
        repo: `${cfg.githubRepo}@${cfg.githubBranch}`,
        allowedIps: cfg.allowedIps,
        currentUser: { username: currentUser.username, role: currentRole, id: currentUser.id },
        providers: keys.map((k) => ({ index: k.index, url: k.url, model: k.model })),
        counts: {
          docs: (man.documents || []).length,
          advice: adv.length,
          taught: (taught.items || []).length,
          rpKnowledge: (rp.items || []).length,
          cache: 0,
          facts: Object.values(facts).reduce((acc, v) => acc + (Array.isArray(v) ? v.length : 0), 0),
          aiKeys: keys.length,
          pendingTaught: (pt.items || []).length,
          pendingAdvice: (pa.items || []).length,
          users: usersStore.users.length,
        },
      });
    }

    if (action === "list_docs") {
      const manRaw = await readRepoText("manifest.json", cfg, req);
      const man = manRaw ? JSON.parse(manRaw) : { documents: [] };
      const docs = man.documents || [];
      const folders = Array.from(new Set(docs.map((d) => String(d.relative_path || "").split("/")[0]).filter(Boolean))).sort();
      return res.status(200).json({ ok: true, items: docs, folders });
    }

    if (action === "get_doc") {
      const id = Number(query.id);
      const [manRaw, simpRaw] = await Promise.all([
        readRepoText("manifest.json", cfg, req),
        readRepoText("simplified_data.js", cfg, req),
      ]);
      const man = manRaw ? JSON.parse(manRaw) : { documents: [] };
      const doc = (man.documents || []).find((d) => Number(d.global_order) === id);
      if (!doc) return res.status(404).json({ ok: false, error: "დოკუმენტი ვერ მოიძებნა" });
      const rawText = (await readRepoText(doc.relative_path, cfg, req)) || "";
      let simplified = null;
      if (simpRaw) {
        const sb = evalWindowScript(simpRaw);
        simplified = (sb.NG_SIMPLIFIED_BY_TITLE && sb.NG_SIMPLIFIED_BY_TITLE[doc.title]) ||
          (sb.NG_SIMPLIFIED_DOCS && sb.NG_SIMPLIFIED_DOCS[id]) ||
          null;
      }
      return res.status(200).json({ ok: true, doc, rawText, simplified });
    }

    if (action === "save_doc") {
      if (!canManageUsers(currentRole)) return res.status(403).json({ ok: false, error: "?????????? ??????????? ?????? ?????? ???????" });
      if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });
      const [manRaw, lawsRaw, simpRaw] = await Promise.all([
        readRepoText("manifest.json", cfg, req),
        readRepoText("laws_data.js", cfg, req),
        readRepoText("simplified_data.js", cfg, req),
      ]);
      const man = JSON.parse(manRaw);
      const prefix = "window.NG_LAWS_DB = ";
      const idx = lawsRaw.indexOf(prefix);
      const lawsDb = JSON.parse(lawsRaw.slice(idx + prefix.length).trim().replace(/;$/, ""));

      const rawText = String(body.rawText || "").replace(/\r\n/g, "\n");
      const { header, body: docBody } = stripHeaderFromTxt(rawText);
      let docId = body.id ? Number(body.id) : null;
      let docMeta = docId ? man.documents.find((d) => Number(d.global_order) === docId) : null;

      if (!docMeta) {
        docId = Math.max(0, ...man.documents.map((d) => Number(d.global_order))) + 1;
        const title = header["სათაური"] || String(body.title || "").trim();
        const folder = String(body.folder || "09_სხვა").replace(/[^0-9A-Za-z_\u10A0-\u10FF-]/g, "");
        const slug = title.replace(/[^\w\u10A0-\u10FF]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || `doc_${docId}`;
        const relPath = `${folder}/${String(docId).padStart(2, "0")}_${slug}.txt`;
        docMeta = {
          global_order: docId,
          source_section: header["წყარო განყოფილება"] || "/rules",
          source_index: docId,
          category: header["კატეგორია"] || folder.replace(/^\d{2}_/, "").replace(/_/g, " "),
          subcategory: null,
          title,
          url: header["ბმული"] || `https://ge-gta.com${header["წყარო განყოფილება"] || "/rules"}`,
          href: header["წყარო განყოფილება"] || "/rules",
          article_count_label: "",
          relative_path: relPath,
          lines: rawText.split("\n").length,
          chars: rawText.length,
          utf8_bytes: Buffer.byteLength(rawText, "utf8"),
          sha256: crypto.createHash("sha256").update(rawText, "utf8").digest("hex"),
        };
        man.documents.push(docMeta);
      } else {
        if (header["სათაური"]) docMeta.title = header["სათაური"];
        docMeta.lines = rawText.split("\n").length;
        docMeta.chars = rawText.length;
        docMeta.utf8_bytes = Buffer.byteLength(rawText, "utf8");
        docMeta.sha256 = crypto.createHash("sha256").update(rawText, "utf8").digest("hex");
      }

      man.total_documents = man.documents.length;
      man.laws_count = man.documents.filter((d) => d.source_section === "/laws").length;
      man.rules_count = man.documents.filter((d) => d.source_section !== "/laws").length;

      const docEntryIdx = lawsDb.docs.findIndex((d) => Number(d.id) === docId);
      const newDocObj = {
        id: docId,
        category: docMeta.category,
        subcategory: docMeta.subcategory,
        source_section: docMeta.source_section,
        title: docMeta.title,
        url: docMeta.url,
        article_count_label: docMeta.article_count_label,
        chars: docMeta.chars,
        lines: docMeta.lines,
        body: docBody,
      };
      if (docEntryIdx >= 0) lawsDb.docs[docEntryIdx] = newDocObj;
      else lawsDb.docs.push(newDocObj);

      const otherChunks = lawsDb.chunks.filter((c) => Number(c.docId) !== docId);
      const nextCid = otherChunks.reduce((m, c) => Math.max(m, Number(c.id || 0)), 0) + 1;
      lawsDb.chunks = [...otherChunks, ...chunkDocumentJs(docId, docBody, nextCid)];

      const files = {
        [docMeta.relative_path]: rawText,
        "manifest.json": JSON.stringify(man, null, 2) + "\n",
        "laws_data.js": `window.NG_LAWS_DB = ${JSON.stringify(lawsDb)};\n`,
      };
      if (simpRaw && (body.summary || (Array.isArray(body.bullets) && body.bullets.length))) {
        files["simplified_data.js"] = updateSimplifiedJs(simpRaw, docMeta.title, body.summary, body.bullets);
      }

      await githubCommitFiles(files, `Admin: update rule #${docId} (${docMeta.title})`, cfg);
      return res.status(200).json({ ok: true, docId, message: `✅ #${docId} შენახულია და GitHub/Vercel-ზე გაიგზავნა!` });
    }

    if (action === "list_advice") {
      const advRaw = await readRepoText("advice_data.js", cfg, req);
      return res.status(200).json({ ok: true, items: advRaw ? parseAdvicePlaybooks(advRaw) : [] });
    }

    if (action === "save_advice") {
      if (!canTeach(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა არ გაქვს" });
      const pb = { ...body };
      pb.id = String(pb.id || `advice_${Date.now()}`).trim();
      if (canPublishDirect(currentRole)) {
        const advRaw = await readRepoText("advice_data.js", cfg, req);
        const items = advRaw ? parseAdvicePlaybooks(advRaw) : [];
        const idx = items.findIndex((x) => x.id === pb.id);
        if (idx >= 0) items[idx] = pb;
        else items.push(pb);
        await githubCommitFiles({ "advice_data.js": serializeAdvicePlaybooks(items) }, `Admin: save advice playbook ${pb.id}`, cfg);
        return res.status(200).json({ ok: true, published: true, message: `✅ სიტუაცია ${pb.id} გამოქვეყნდა` });
      } else {
        const raw = await readRepoText("pending_advice.json", cfg, req);
        const store = raw ? JSON.parse(raw) : { version: 1, items: [] };
        pb.status = "pending";
        pb.submittedBy = currentUser.username;
        pb.submittedAt = new Date().toISOString();
        const idx = (store.items || []).findIndex((x) => x.id === pb.id);
        if (idx >= 0) store.items[idx] = pb; else store.items.unshift(pb);
        await githubCommitFiles({ "pending_advice.json": JSON.stringify(store, null, 2) + "\n" }, `Pending advice by ${currentUser.username}: ${pb.id}`, cfg);
        return res.status(200).json({ ok: true, pending: true, message: "⏳ სიტუაცია გაგზავნილია ადმინის დასადასტურებლად" });
      }
    }

    if (action === "delete_advice") {
      if (!canPublishDirect(currentRole)) return res.status(403).json({ ok: false, error: "წაშლა მხოლოდ ლიდერს/ადმინს შეუძლია" });
      const advRaw = await readRepoText("advice_data.js", cfg, req);
      const items = (advRaw ? parseAdvicePlaybooks(advRaw) : []).filter((x) => x.id !== body.id);
      await githubCommitFiles({ "advice_data.js": serializeAdvicePlaybooks(items) }, `Admin: delete advice ${body.id}`, cfg);
      return res.status(200).json({ ok: true, message: `🗑️ წაშლილია (${body.id})` });
    }

    if (action === "list_taught") {
      const raw = await readRepoText("taught_qa.json", cfg, req);
      const data = raw ? JSON.parse(raw) : { version: 1, items: [] };
      let pending = [];
      try {
        const pr = await readRepoText("pending_taught.json", cfg, req);
        const pd = pr ? JSON.parse(pr) : { items: [] };
        pending = pd.items || [];
      } catch {}
      return res.status(200).json({ ok: true, items: data.items || [], cache: [], pending, role: currentRole });
    }

    if (action === "save_taught") {
      if (!canTeach(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა არ გაქვს" });
      const item = {
        id: body.id || `qa_${Date.now()}`,
        ctxId: body.ctxId || "global",
        question: String(body.question || "").trim(),
        aliases: Array.isArray(body.aliases) ? body.aliases : [],
        docTitle: String(body.docTitle || "").trim(),
        summary: stripAnalysisNote(body.summary),
        bullets: Array.isArray(body.bullets) ? body.bullets : [],
        speech: stripAnalysisNote(body.speech || body.summary || ""),
        updatedAt: new Date().toISOString(),
      };
      if (!item.question || !item.summary) return res.status(400).json({ ok: false, error: "კითხვა და პასუხი სავალდებულოა" });

      if (canPublishDirect(currentRole)) {
        const raw = await readRepoText("taught_qa.json", cfg, req);
        const store = raw ? JSON.parse(raw) : { version: 1, items: [] };
        const idx = store.items.findIndex((x) => x.id === item.id);
        if (idx >= 0) store.items[idx] = item;
        else store.items.unshift(item);
        await githubCommitFiles(
          { "taught_qa.json": JSON.stringify(store, null, 2) + "\n" },
          `Admin: teach Q&A "${item.question.slice(0, 48)}"`,
          cfg
        );
        return res.status(200).json({ ok: true, published: true, item, message: "✅ ნასწავლი პასუხი გამოქვეყნდა" });
      } else {
        const raw = await readRepoText("pending_taught.json", cfg, req);
        const store = raw ? JSON.parse(raw) : { version: 1, items: [] };
        item.status = "pending";
        item.submittedBy = currentUser.username;
        item.submittedAt = new Date().toISOString();
        const idx = (store.items || []).findIndex((x) => x.id === item.id);
        if (idx >= 0) store.items[idx] = item; else store.items.unshift(item);
        await githubCommitFiles(
          { "pending_taught.json": JSON.stringify(store, null, 2) + "\n" },
          `Pending taught by ${currentUser.username}: "${item.question.slice(0, 40)}"`,
          cfg
        );
        return res.status(200).json({ ok: true, pending: true, item, message: "⏳ პასუხი გაგზავნილია ადმინის დასადასტურებლად" });
      }
    }

    if (action === "delete_taught") {
      if (!canPublishDirect(currentRole)) return res.status(403).json({ ok: false, error: "წაშლა მხოლოდ ლიდერს/ადმინს შეუძლია" });
      const raw = await readRepoText("taught_qa.json", cfg, req);
      const store = raw ? JSON.parse(raw) : { version: 1, items: [] };
      store.items = (store.items || []).filter((x) => x.id !== body.id);
      await githubCommitFiles(
        { "taught_qa.json": JSON.stringify(store, null, 2) + "\n" },
        `Admin: delete taught Q&A ${body.id}`,
        cfg
      );
      return res.status(200).json({ ok: true, message: "🗑️ ნასწავლი პასუხი წაშლილია" });
    }

    if (action === "test_ai") {
      const question = String(body.question || "").trim();
      const ctxId = body.ctxId || "global";
      const [lawsRaw, advRaw, taughtRaw, rpRaw] = await Promise.all([
        readRepoText("laws_data.js", cfg, req),
        readRepoText("advice_data.js", cfg, req),
        readRepoText("taught_qa.json", cfg, req),
        readRepoText("rp_knowledge.json", cfg, req),
      ]);
      const taught = taughtRaw ? JSON.parse(taughtRaw).items || [] : [];
      const rpItems = rpRaw ? JSON.parse(rpRaw).items || [] : [];
      const qLow = question.toLowerCase();
      const exact = taught.find((t) => (t.question || "").trim().toLowerCase() === qLow || (Array.isArray(t.aliases) && t.aliases.some((a) => String(a || "").trim().toLowerCase() === qLow)));
      if (exact) {
        return res.status(200).json({ ok: true, ...exact, taught: true, model: "taught_qa" });
      }
      const prefix = "window.NG_LAWS_DB = ";
      const idx = lawsRaw.indexOf(prefix);
      const lawsDb = JSON.parse(lawsRaw.slice(idx + prefix.length).trim().replace(/;$/, ""));
      const docsById = new Map(lawsDb.docs.map((d) => [d.id, d]));
      const isRpQ = /(?:\b(?:pg|dm|rdm|mdm|vdm|db|mg|rk|nlr|nrd|nrp|nonrp|swap|loot|gz|fear|power\s*gam|red\s*zone|green\s*zone|demorgan|gunban|warn|1v2|1v3)\b|პგ|ფაუერ|ფიარ|დემორგან|ნონრპ|გეტო|ბანდიტ|ტრასა|ორ[ია]?\s*პოლიც|2\s*პოლიც|რა\s*წესი\s*დავარღვი)/i.test(question);
      const qWords = question.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
      const ranked = lawsDb.chunks
        .map((c) => {
          const doc = docsById.get(c.docId);
          const low = (c.heading + " " + c.text).toLowerCase();
          let score = 0;
          for (const w of qWords) if (low.includes(w.slice(0, Math.max(4, w.length - 1)))) score++;
          if (isRpQ && doc && doc.source_section === "/rules") score += 3;
          if (isRpQ && (c.docId === 70 || c.docId === 77 || c.docId === 84)) score += 2;
          return { c, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      const exText = ranked
        .map((x, i) => `[${i + 1}] ${(docsById.get(x.c.docId)?.title || "")} — ${x.c.heading}\n${x.c.text.slice(0, 900)}`)
        .join("\n\n");
      const matchedRp = rpItems
        .filter((r) => Array.isArray(r.keywords) && r.keywords.some((kw) => qLow.includes(String(kw || "").toLowerCase())))
        .slice(0, 4);
      const rpText = matchedRp
        .map((r, i) => `[RP${i + 1}] ${r.title}\nწესი: ${r.rule}${r.penalty ? `\nსასჯელი: ${r.penalty}` : ""}${r.exceptions ? `\nგამონაკლისები: ${r.exceptions}` : ""}`)
        .join("\n\n");
      const advList = advRaw ? parseAdvicePlaybooks(advRaw) : [];
      const pb = ctxId && ctxId !== "global" ? advList.find((a) => a.id === ctxId) : null;
      const sys = [
        "შენ ხარ NG Georgia-ს (jamer.live) ქართული წესებისა და RP ასისტენტი.",
        "უპასუხე მხოლოდ ქართულად. აკრძალულია ფიქრების (<think>) ან ინგლისური ტექსტის დაწერა.",
        "RP სიტუაციებზე (PG, Fear RP, DM, 1v2, გეტო, ტრასა, დემორგანი) ჯერ შეაფასე OOC სერვერის წესები და ზუსტი Demorgan/GunBan/Warn სასჯელი, განასხვავე Red Zone/Light Zone/Green Zone და არ აურიო OOC დემორგანი IC ციხეში.",
        'დააბრუნე მხოლოდ JSON: {"summary":"...","bullets":["..."],"speech":"..."}',
      ].join("\n");
      const userPrompt = [
        pb ? `კონტექსტი: ${pb.title}` : "",
        rpText ? `RP წესების ცნობარი:\n${rpText}` : "",
        exText ? `ამონარიდები:\n${exText}` : "",
        `კითხვა: ${question}`,
      ]
        .filter(Boolean)
        .join("\n\n");
      const { raw, model } = await callAdminAi([
        { role: "system", content: sys },
        { role: "user", content: userPrompt },
      ]);
      const parsed = parseJsonLoose(raw);
      return res.status(200).json({ ok: true, ...parsed, model, docTitle: ranked[0] ? (docsById.get(ranked[0].c.docId)?.title || "") : "" });
    }

    if (action === "ai_draft") {
      const mode = body.mode || "qa";
      let prompt = "";
      if (mode === "simplify") {
        prompt = `გაამარტივე NG Georgia-ს ეს წესი ქართულ ენაზე მოკლე სალაპარაკო ახსნად. უპასუხე მხოლოდ ქართულად JSON ფორმატით {"summary":"...","bullets":["...","..."]}:\n\n${String(body.text || "").slice(0, 5500)}`;
      } else if (mode === "advice") {
        prompt = `შექმენი NG Georgia-ს „რა ვქნა?“ სიტუაციის პუნქტები ქართულად. უპასუხე მხოლოდ JSON-ით {"title":"...","desc":"...","summary":"...","bullets":["1) ...","2) ..."],"speech":"..."}:\nსიტუაცია: ${body.question}\nდოკუმენტები: ${(body.boostDocs || []).join(", ")}`;
      } else {
        prompt = `მოამზადე NG Georgia-ს ბოტის პასუხი ქართულად. უპასუხე მხოლოდ JSON-ით {"summary":"...","bullets":["..."],"speech":"..."}:\nკითხვა: ${body.question}\nდოკუმენტი: ${body.docTitle || "NG ბაზა"}`;
      }
      const { raw } = await callAdminAi([
        { role: "system", content: "უპასუხე მხოლოდ ქართულად სუფთა JSON-ით. არ დაწერო ფიქრები ან ინგლისური." },
        { role: "user", content: prompt },
      ]);
      return res.status(200).json({ ok: true, draft: parseJsonLoose(raw) });
    }

    if (action === "assistant") {
      if (!canTeach(currentRole)) return res.status(403).json({ ok: false, error: "წვდომა არ გაქვს" });
      if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });
      const message = String(body.message || "").trim().slice(0, 4000);
      if (!message) return res.status(400).json({ ok: false, error: "დაწერე ბრძანება ან კითხვა" });
      const history = Array.isArray(body.history) ? body.history.slice(-8) : [];

      const [taughtRaw, advRaw, simpRaw, lawsRaw, manRaw, rpRaw, chatLogsRes] = await Promise.all([
        readRepoText("taught_qa.json", cfg, req),
        readRepoText("advice_data.js", cfg, req),
        readRepoText("simplified_data.js", cfg, req),
        readRepoText("laws_data.js", cfg, req),
        readRepoText("manifest.json", cfg, req),
        readRepoText("rp_knowledge.json", cfg, req),
        readChatLogsStore().catch(() => ({ store: { sessions: {} } })),
      ]);
      const chatSessionsObj = (chatLogsRes && chatLogsRes.store && chatLogsRes.store.sessions) || {};
      const chatSessionsSorted = Object.values(chatSessionsObj)
        .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      const mentionedChatIds = [];
      const addChatId = (raw) => {
        const cid = normalizeChatId(raw);
        if (cid && !mentionedChatIds.includes(cid)) mentionedChatIds.push(cid);
      };
      if (body.chatLogId) addChatId(body.chatLogId);
      const scanSrc = [message, ...history.slice(-4).map((h) => String(h?.content || ""))].join(" ");
      for (const m of scanSrc.matchAll(/\bCHAT[-_\s]?([A-Z0-9]{4,12})\b/gi)) {
        addChatId(`CHAT-${m[1]}`);
      }
      if (!mentionedChatIds.length && /(ბოლო\s*ჩათ|უკანასკნელ[ია]?\s*(?:ჩათ|საუბარ)|ბოლო\s*საუბარ)/i.test(message) && chatSessionsSorted[0]) {
        mentionedChatIds.push(chatSessionsSorted[0].id);
      }
      const inspectedChatBlocks = [];
      for (const cid of mentionedChatIds.slice(0, 2)) {
        const sess = chatSessionsObj[cid];
        if (!sess) {
          inspectedChatBlocks.push(`ჩათი ${cid}: ვერ მოიძებნა (ან 24 საათის ვადა გაუვიდა).`);
          continue;
        }
        const turnsText = (sess.turns || [])
          .map((t, idx) => {
            const b = Array.isArray(t.bullets) && t.bullets.length ? `\n    პუნქტები: ${t.bullets.join(" | ")}` : "";
            return `  [${idx + 1}] მომხმარებელი: ${t.q}\n    ბოტი (${t.model || "ai"}): ${t.summary}${b}`;
          })
          .join("\n");
        inspectedChatBlocks.push(`ჩათის ლოგი ${sess.id} (განახლდა: ${sess.updatedAt}, სულ ${(sess.turns || []).length} ნაბიჯი):\n${turnsText}`);
      }
      const recentChatIdsCompact = chatSessionsSorted.slice(0, 10).map((s) => ({
        id: s.id,
        turns: (s.turns || []).length,
        firstQ: s.turns && s.turns[0] ? String(s.turns[0].q || "").slice(0, 70) : "",
      }));
      const taughtStore = taughtRaw ? JSON.parse(taughtRaw) : { version: 1, items: [] };
      if (!Array.isArray(taughtStore.items)) taughtStore.items = [];
      const rpStore = rpRaw ? JSON.parse(rpRaw) : { version: 1, items: [] };
      if (!Array.isArray(rpStore.items)) rpStore.items = [];
      let adviceList = advRaw ? parseAdvicePlaybooks(advRaw) : [];
      const manifest = manRaw ? JSON.parse(manRaw) : { documents: [] };
      const docs = Array.isArray(manifest.documents) ? manifest.documents : [];
      const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

      const taughtCompact = taughtStore.items.map((t) => ({
        id: t.id, question: t.question, aliases: t.aliases || [], docTitle: t.docTitle || "",
        summary: String(t.summary || "").slice(0, 160),
      }));
      const rpCompact = rpStore.items.map((r) => ({
        id: r.id, category: r.category || "general", title: r.title,
        keywords: (r.keywords || []).slice(0, 10),
        rule: String(r.rule || "").slice(0, 200),
        penalty: String(r.penalty || "").slice(0, 120),
      }));
      const adviceCompact = adviceList.map((p) => ({
        id: p.id, title: p.title, role: p.role, desc: String(p.desc || "").slice(0, 100),
      }));
      const docTitles = docs.map((d) => `${d.global_order}. ${d.title}`).join("\n");

      let excerptsText = "";
      if (lawsRaw) {
        try {
          const prefix = "window.NG_LAWS_DB = ";
          const idx = lawsRaw.indexOf(prefix);
          if (idx >= 0) {
            const lawsDb = JSON.parse(lawsRaw.slice(idx + prefix.length).trim().replace(/;$/, ""));
            const STOP = new Set([
              "რა", "რას", "როგორ", "რომ", "ეს", "ის", "უნდა", "იყოს", "როცა", "სად", "ვინ", "მითხარი",
              "ასწავლე", "ასწავლოს", "ბოტს", "პასუხი", "პასუხს", "კითხვაზე", "კითხვა", "კითხვის",
              "შეასწორე", "შეცვალე", "დაამატე", "წაშალე", "გააკეთე", "რამდენი", "არის", "მაგალითად",
              "მინდა", "უპასუხოს", "მომხმარებელი", "იკითხავს", "ჰკითხავს", "როგორ", "რატომ",
            ]);
            const qWords = Array.from(new Set((message.toLowerCase().match(/[ა-ჰa-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w)))).slice(0, 12);
            if (qWords.length && Array.isArray(lawsDb?.chunks)) {
              const docsById = new Map((lawsDb.docs || []).map((d) => [d.id, d]));
              const ranked = lawsDb.chunks
                .map((c) => {
                  const low = (c.heading + " " + c.text).toLowerCase();
                  let score = 0;
                  for (const w of qWords) if (low.includes(w.slice(0, Math.max(4, w.length - 1)))) score++;
                  return { c, score };
                })
                .filter((x) => x.score > 0)
                .sort((a, b) => b.score - a.score)
                .slice(0, 4);
              excerptsText = ranked
                .map((x, i) => `[${i + 1}] ${docsById.get(x.c.docId)?.title || ""} — ${x.c.heading}\n${String(x.c.text || "").slice(0, 700)}`)
                .join("\n\n");
            }
          }
        } catch {}
      }

      const canDirect = canPublishDirect(currentRole);
      const isAdmin = canManageUsers(currentRole);
      const sys = [
        "შენ ხარ NG Georgia-ს (jamer.live) ადმინ პანელის ჩაშენებული AI ასისტენტი და ბოტის ტრენერი.",
        "საიტზე გამოიყენება deploy.com API და მოდელი deepseek-ai/deepseek-v4.1-flash-1214.",
        "ადმინი პირდაპირ გესაუბრება შენ: შეუძლია დაგისვას საცდელი კითხვა როგორც ბოტს, გკითხოს რა გაქვს ბაზაში, ან შეგისწოროს („არა, ეგრე არა — სინამდვილეში X-ია, გადახედე და გადაასწორე შენს ბაზაში“). როცა შეგისწორებს, გადახედე არსებულ ჩანაწერებს და პირდაპირ განაახლე შენი ბაზა (`taught_qa.json`, `rp_knowledge.json`, `advice_data.js`, `simplified_data.js`).",
        'დააბრუნე მხოლოდ სუფთა JSON (არანაირი Markdown და არანაირი <think>): {"reply":"მოკლე პასუხი ქართულად","actions":[...]}',
        "მოქმედებების ფორმატები:",
        '1) {"type":"teach_qa","id":"არსებული id (სურვილისამებრ)","question":"კითხვა","aliases":["ვარიანტი 1"],"docTitle":"დოკუმენტის ზუსტი სათაური (სურვილისამებრ)","summary":"მთავარი პასუხი","bullets":["პუნქტი 1"],"speech":"ბუნებრივი ხმოვანი ტექსტი"}',
        '2) {"type":"delete_taught","id":"არსებული id ან","question":"კითხვა"}',
        '3) {"type":"upsert_rp_rule","id":"არსებული ან ახალი id (rp_...)","category":"pg|combat|zones|crime|state|general","title":"RP წესის სათაური","keywords":["საკვანძო1","საკვანძო2"],"rule":"ზუსტი RP წესი და სიტუაციური ლოგიკა","penalty":"ზუსტი სასჯელი (მაგ: Demorgan 30-120 წთ)","exceptions":"გამონაკლისები (სურვილისამებრ)","sourceDoc":"დოკუმენტის ზუსტი სათაური"}',
        '4) {"type":"delete_rp_rule","id":"rp_..."}',
        '5) {"type":"upsert_advice","id":"არსებული ან ახალი id (advice_...)","title":"სათაური","role":"crime|police|army|citizen","icon":"ემოჯი","tag":"რჩევა · ...","desc":"აღწერა","summary":"მოკლე პასუხი","bullets":["1) ..."],"speech":"ხმოვანი ტექსტი","singleTriggers":["..."],"anyGroups":[["სიტყვა1","სიტყვა2"],["სიტყვა3"]],"boostDocs":["დოკუმენტის ზუსტი სათაური"],"boostHeadings":["1.5."],"searchQuery":"საძიებო სიტყვები"}',
        '6) {"type":"delete_advice","id":"advice_..."}',
        '7) {"type":"update_simplified","docTitle":"დოკუმენტის ზუსტი სათაური","docId":1,"summary":"მარტივი ახსნა","bullets":["პუნქტი 1"]}',
        "მთავარი წესები:",
        "- თუ ადმინი უბრალოდ გატესტავს ან გეკითხება (მაგ: „შეიარაღებული ბანდიტი ვარ... PG არის?“) — უპასუხე ზუსტად როგორც NG Georgia-ს ბოტმა (ბაზიდან და ამონარიდებიდან) და actions დატოვე ცარიელი `[]`.",
        "- თუ ადმინი გისწორებს პასუხს ან გეუბნება „ასწავლე ბოტს“, „გადაასწორე შენს ბაზაში“, „დაიმახსოვრე რომ...“, „არა, სინამდვილეში ასეა...“ — გადახედე არსებულ `taught_qa` და `rp_knowledge` სიებს; თუ ზოგადი RP წესი/ლოგიკაა (PG, Fear RP, 1v2, ზონები, დემორგანი) გამოიყენე `upsert_rp_rule` (და საჭიროებისას `teach_qa`-ც კონკრეტულ კითხვაზე), ხოლო კონკრეტულ კითხვა-პასუხზე — `teach_qa`.",
        "- თუ ადმინი ითხოვს სიტუაციის დამატებას/შეცვლას — upsert_advice; არსებულის შეცვლისას მიუთითე id და მხოლოდ შესაცვლელი ველები (დანარჩენს სისტემა შეინარჩუნებს).",
        "- update_simplified და upsert_rp_rule/delete_rp_rule მხოლოდ ლიდერს/ადმინს შეუძლია (update_simplified მხოლოდ ადმინს); თუ მომხმარებელს არ აქვს უფლება — უთხარი.",
        "- boostDocs/docTitle/sourceDoc-ში გამოიყენე მხოლოდ ქვემოთ მოცემული დოკუმენტების ზუსტი სათაურები.",
        "- ფაქტები (ციფრები, ვადები, ჯარიმები) ნუ გამოიგონებ: დაეყრდენი ამონარიდებს ან ადმინის მიერ მოცემულ ინფორმაციას. თუ საკმარისი ინფორმაცია არ არის — reply-ში ჰკითხე დაზუსტება და actions: [] დატოვე.",
        "- თუ ადმინი გაჩვენებს ჩათის ID-ს (მაგ: CHAT-7X4K2P) ან გეუბნება „გადახედე ამ საუბარს და გააუმჯობესე“ — ყურადღებით გააანალიზე მოცემული ჩათის ყველა კითხვა და ჩაკითხვა, გამოავლინე სად აცდა ბოტი ან სად შეიძლება პასუხის სტრუქტურის/ლოგიკის გაუმჯობესება, და თუ გთხოვა გამოსწორება, პირდაპირ განაახლე `rp_knowledge.json`, `taught_qa.json` ან `advice_data.js`!",
        "- reply იყოს მოკლე, ბუნებრივი ქართული (ხმამაღლა წასაკითხადაც კომფორტული); არ ჩაწერო JSON ან ტექნიკური დეტალები.",
        canDirect ? "- მომხმარებელს აქვს პირდაპირი გამოქვეყნების უფლება — ცვლილებები მაშინვე შეინახება ბაზაში." : "- მომხმარებელს არ აქვს პირდაპირი გამოქვეყნების უფლება — teach_qa/upsert_advice გაიგზავნება დასადასტურებლად.",
        inspectedChatBlocks.length ? "🔍 მოთხოვნილი 24სთ ჩათის ლოგ(ებ)ი გასაანალიზებლად:\n" + inspectedChatBlocks.join("\n\n") : "",
        recentChatIdsCompact.length ? "ბოლო 24 საათის აქტიური ჩათების ID-ები:\n" + JSON.stringify(recentChatIdsCompact) : "",
        "არსებული RP სიტუაციური ცოდნა (`rp_knowledge.json`):\n" + JSON.stringify(rpCompact),
        "არსებული ნასწავლი Q&A (id, question, aliases, docTitle, summary):\n" + JSON.stringify(taughtCompact),
        "არსებული „რა ვქნა?“ სიტუაციები (id, title, role, desc):\n" + JSON.stringify(adviceCompact),
        "დოკუმენტების სია (id. სათაური):\n" + docTitles,
        excerptsText ? "შესაბამისი ამონარიდები წესებიდან:\n" + excerptsText : "",
      ].filter(Boolean).join("\n");

      const aiMessages = [{ role: "system", content: sys }];
      for (const h of history) {
        const role = h && h.role === "assistant" ? "assistant" : "user";
        const content = String(h && h.content || "").slice(0, 1500);
        if (content) aiMessages.push({ role, content });
      }
      aiMessages.push({ role: "user", content: message });

      let aiRaw = "";
      let model = DEPLOY_MODEL;
      try {
        const aiRes = await callAdminAi(aiMessages, { maxTokens: 2600 });
        aiRaw = aiRes.raw;
        model = aiRes.model || model;
      } catch (e) {
        return res.status(500).json({ ok: false, error: e?.message || "AI ვერ მოპასუხა" });
      }

      let parsedAi;
      try {
        parsedAi = parseJsonLoose(aiRaw);
      } catch (e) {
        return res.status(200).json({ ok: true, reply: String(aiRaw || "").slice(0, 1500), results: [], actions: [], model, committed: false });
      }
      const reply = String(parsedAi.reply || parsedAi.summary || parsedAi.message || "").trim() || "მზადაა.";
      const actionsIn = Array.isArray(parsedAi.actions) ? parsedAi.actions.slice(0, 8) : [];

      const files = {};
      const results = [];
      const nowIso = new Date().toISOString();
      let taughtDirty = false, adviceDirty = false, simplifiedDirty = false, rpDirty = false;
      let simplifiedRawNow = simpRaw || "";
      let pendingTaughtStore = null, pendingAdviceStore = null;

      const loadPendingTaught = async () => {
        if (pendingTaughtStore) return pendingTaughtStore;
        const raw = await readRepoText("pending_taught.json", cfg, req);
        pendingTaughtStore = raw ? JSON.parse(raw) : { version: 1, items: [] };
        if (!Array.isArray(pendingTaughtStore.items)) pendingTaughtStore.items = [];
        return pendingTaughtStore;
      };
      const loadPendingAdvice = async () => {
        if (pendingAdviceStore) return pendingAdviceStore;
        const raw = await readRepoText("pending_advice.json", cfg, req);
        pendingAdviceStore = raw ? JSON.parse(raw) : { version: 1, items: [] };
        if (!Array.isArray(pendingAdviceStore.items)) pendingAdviceStore.items = [];
        return pendingAdviceStore;
      };
      const findDoc = (id, title) => {
        if (id) {
          const byId = docs.find((d) => Number(d.global_order) === Number(id));
          if (byId) return byId;
        }
        const nt = norm(title);
        if (!nt) return null;
        return docs.find((d) => norm(d.title) === nt) || docs.find((d) => norm(d.title).includes(nt) || nt.includes(norm(d.title))) || null;
      };
      const docTitleMap = new Map(docs.map((d) => [norm(d.title), d.title]));
      const cleanDocTitle = (title) => docTitleMap.get(norm(title)) || "";

      for (const act of actionsIn) {
        const type = String(act?.type || "").trim();
        try {
          if (type === "teach_qa") {
            const actQ = String(act.question || "").trim();
            let existing = null;
            if (act.id) existing = taughtStore.items.find((x) => x.id === act.id) || null;
            if (!existing && actQ) {
              existing = taughtStore.items.find((x) => norm(x.question) === norm(actQ)) ||
                taughtStore.items.find((x) => Array.isArray(x.aliases) && x.aliases.some((al) => norm(al) === norm(actQ))) || null;
            }
            const item = existing ? { ...existing } : {
              id: act.id ? String(act.id) : `qa_${Date.now()}_${Math.floor(Math.random() * 900 + 100)}`,
              ctxId: "global", aliases: [], docTitle: "", bullets: [], speech: "",
            };
            if (actQ) item.question = actQ;
            if (act.ctxId) item.ctxId = String(act.ctxId).trim();
            if (Array.isArray(act.aliases)) item.aliases = act.aliases.map((x) => String(x).trim()).filter(Boolean);
            if (act.docTitle !== undefined) item.docTitle = String(act.docTitle || "").trim();
            if (act.summary) item.summary = stripAnalysisNote(String(act.summary));
            if (Array.isArray(act.bullets)) item.bullets = act.bullets.map((x) => String(x).trim()).filter(Boolean);
            if (act.speech) item.speech = stripAnalysisNote(String(act.speech));
            if (!item.summary && item.speech) item.summary = item.speech;
            if (!item.speech) item.speech = item.summary;
            item.updatedAt = nowIso;
            if (!item.question || !item.summary) {
              results.push({ type, ok: false, message: "კითხვა ან პასუხი აკლია" });
              continue;
            }
            if (canDirect) {
              const idx = taughtStore.items.findIndex((x) => x.id === item.id);
              if (idx >= 0) taughtStore.items[idx] = item; else taughtStore.items.unshift(item);
              taughtDirty = true;
              results.push({ type, ok: true, id: item.id, question: item.question, message: `${existing ? "🎓 განახლდა" : "🎓 დაემატა"} ნასწავლი პასუხი: „${item.question.slice(0, 90)}“` });
            } else {
              const p = await loadPendingTaught();
              item.status = "pending";
              item.submittedBy = currentUser.username;
              item.submittedAt = nowIso;
              const idx = p.items.findIndex((x) => x.id === item.id);
              if (idx >= 0) p.items[idx] = item; else p.items.unshift(item);
              files["pending_taught.json"] = "";
              results.push({ type, ok: true, pending: true, id: item.id, question: item.question, message: `⏳ დასადასტურებლად გაიგზავნა: „${item.question.slice(0, 90)}“` });
            }
            continue;
          }

          if (type === "delete_taught") {
            if (!canDirect) { results.push({ type, ok: false, message: "წაშლა მხოლოდ ლიდერს/ადმინს შეუძლია" }); continue; }
            const target = taughtStore.items.find((x) => x.id === act.id) || taughtStore.items.find((x) => act.question && norm(x.question) === norm(act.question));
            if (!target) { results.push({ type, ok: false, message: "ნასწავლი პასუხი ვერ მოიძებნა" }); continue; }
            taughtStore.items = taughtStore.items.filter((x) => x.id !== target.id);
            taughtDirty = true;
            results.push({ type, ok: true, id: target.id, message: `🗑️ წაიშალა ნასწავლი პასუხი: „${String(target.question || "").slice(0, 90)}“` });
            continue;
          }

          if (type === "upsert_rp_rule") {
            if (!canDirect) { results.push({ type, ok: false, message: "RP ცოდნის რედაქტირება მხოლოდ ლიდერს/ადმინს შეუძლია" }); continue; }
            const actId = act.id ? String(act.id).trim() : "";
            let existing = actId ? rpStore.items.find((x) => x.id === actId) : null;
            if (!existing && act.title) existing = rpStore.items.find((x) => norm(x.title) === norm(act.title)) || null;
            const item = existing ? { ...existing } : {
              id: actId || `rp_${Date.now()}_${Math.floor(Math.random() * 900 + 100)}`,
              category: "general", title: "", keywords: [], rule: "", penalty: "", exceptions: "", sourceDoc: "",
            };
            if (act.category) item.category = String(act.category).trim();
            if (act.title) item.title = String(act.title).trim();
            if (Array.isArray(act.keywords)) item.keywords = act.keywords.map((x) => String(x).trim()).filter(Boolean);
            if (act.rule) item.rule = stripAnalysisNote(String(act.rule));
            if (act.penalty !== undefined) item.penalty = String(act.penalty || "").trim();
            if (act.exceptions !== undefined) item.exceptions = String(act.exceptions || "").trim();
            if (act.sourceDoc !== undefined) item.sourceDoc = cleanDocTitle(act.sourceDoc) || String(act.sourceDoc || "").trim();
            item.updatedAt = nowIso;
            if (!item.title || !item.rule) {
              results.push({ type, ok: false, message: "RP წესის სათაური ან აღწერა აკლია" });
              continue;
            }
            const idx = rpStore.items.findIndex((x) => x.id === item.id);
            if (idx >= 0) rpStore.items[idx] = item; else rpStore.items.unshift(item);
            rpDirty = true;
            results.push({ type, ok: true, id: item.id, title: item.title, message: `${existing ? "🧠 განახლდა" : "🧠 დაემატა"} RP ცოდნა: „${item.title.slice(0, 90)}“` });
            continue;
          }

          if (type === "delete_rp_rule") {
            if (!canDirect) { results.push({ type, ok: false, message: "წაშლა მხოლოდ ლიდერს/ადმინს შეუძლია" }); continue; }
            const target = rpStore.items.find((x) => x.id === act.id) || rpStore.items.find((x) => act.title && norm(x.title) === norm(act.title));
            if (!target) { results.push({ type, ok: false, message: "RP წესი ვერ მოიძებნა" }); continue; }
            rpStore.items = rpStore.items.filter((x) => x.id !== target.id);
            rpDirty = true;
            results.push({ type, ok: true, id: target.id, message: `🗑️ წაიშალა RP ცოდნა: „${String(target.title || "").slice(0, 90)}“` });
            continue;
          }

          if (type === "upsert_advice") {
            const actId = act.id ? String(act.id).trim() : "";
            let existing = actId ? adviceList.find((x) => x.id === actId) : null;
            if (!existing && act.title) existing = adviceList.find((x) => norm(x.title) === norm(act.title)) || null;
            const role = String(act.role || existing?.role || "citizen").trim();
            const roleLabels = { crime: "🏴 კრაიმი", police: "🚓 პოლიცია / ძალოვანი", army: "🪖 გვარდია", citizen: "👥 მოქალაქე / დაზარალებული" };
            const pb = existing ? { ...existing } : {
              id: actId || `advice_${Date.now()}`,
              role, roleLabel: roleLabels[role] || roleLabels.citizen,
              icon: "🧭", tag: "რჩევა · NG", title: "", desc: "", anyGroups: [], singleTriggers: [],
              boostDocs: [], boostHeadings: [], searchQuery: "", summary: "", bullets: [], speech: "",
            };
            if (actId) pb.id = actId;
            if (act.role) { pb.role = role; pb.roleLabel = roleLabels[role] || pb.roleLabel || roleLabels.citizen; }
            if (act.icon) pb.icon = String(act.icon);
            if (act.tag) pb.tag = String(act.tag);
            if (act.title) pb.title = String(act.title).trim();
            if (act.desc !== undefined) pb.desc = String(act.desc || "").trim();
            if (act.summary) pb.summary = stripAnalysisNote(String(act.summary));
            if (Array.isArray(act.bullets)) pb.bullets = act.bullets.map((x) => String(x).trim()).filter(Boolean);
            if (act.speech) pb.speech = stripAnalysisNote(String(act.speech));
            if (!pb.speech) pb.speech = pb.summary || "";
            if (Array.isArray(act.singleTriggers)) pb.singleTriggers = act.singleTriggers.map((x) => String(x).trim()).filter(Boolean);
            if (Array.isArray(act.anyGroups)) {
              pb.anyGroups = act.anyGroups.map((g) => Array.isArray(g) ? g.map((x) => String(x).trim()).filter(Boolean) : []).filter((g) => g.length);
            }
            if (Array.isArray(act.boostDocs)) pb.boostDocs = act.boostDocs.map((t) => cleanDocTitle(t) || String(t).trim()).filter(Boolean);
            if (Array.isArray(act.boostHeadings)) pb.boostHeadings = act.boostHeadings.map((x) => String(x).trim()).filter(Boolean);
            if (act.searchQuery) pb.searchQuery = String(act.searchQuery).trim();
            if (!pb.searchQuery) pb.searchQuery = pb.title;
            if (!pb.singleTriggers || !pb.singleTriggers.length) pb.singleTriggers = [pb.title].filter(Boolean);
            if (!pb.title || !pb.summary) {
              results.push({ type, ok: false, message: "სათაური ან მოკლე პასუხი აკლია" });
              continue;
            }
            if (canDirect) {
              const idx = adviceList.findIndex((x) => x.id === pb.id);
              if (idx >= 0) adviceList[idx] = pb; else adviceList.push(pb);
              adviceDirty = true;
              results.push({ type, ok: true, id: pb.id, title: pb.title, message: `${existing ? "🧭 განახლდა" : "🧭 დაემატა"} სიტუაცია: „${pb.title.slice(0, 90)}“ (${pb.id})` });
            } else {
              const p = await loadPendingAdvice();
              pb.status = "pending";
              pb.submittedBy = currentUser.username;
              pb.submittedAt = nowIso;
              const idx = p.items.findIndex((x) => x.id === pb.id);
              if (idx >= 0) p.items[idx] = pb; else p.items.unshift(pb);
              files["pending_advice.json"] = "";
              results.push({ type, ok: true, pending: true, id: pb.id, title: pb.title, message: `⏳ დასადასტურებლად გაიგზავნა: „${pb.title.slice(0, 90)}“` });
            }
            continue;
          }

          if (type === "delete_advice") {
            if (!canDirect) { results.push({ type, ok: false, message: "წაშლა მხოლოდ ლიდერს/ადმინს შეუძლია" }); continue; }
            const target = adviceList.find((x) => x.id === act.id) || adviceList.find((x) => act.title && norm(x.title) === norm(act.title));
            if (!target) { results.push({ type, ok: false, message: "სიტუაცია ვერ მოიძებნა" }); continue; }
            adviceList = adviceList.filter((x) => x.id !== target.id);
            adviceDirty = true;
            results.push({ type, ok: true, id: target.id, message: `🗑️ წაიშალა სიტუაცია: „${String(target.title || "").slice(0, 90)}“ (${target.id})` });
            continue;
          }

          if (type === "update_simplified") {
            if (!isAdmin) { results.push({ type, ok: false, message: "მარტივი ახსნის შეცვლა მხოლოდ ადმინს შეუძლია" }); continue; }
            const d = findDoc(act.docId, act.docTitle);
            if (!d) { results.push({ type, ok: false, message: "დოკუმენტი ვერ მოიძებნა" }); continue; }
            const sum = stripAnalysisNote(String(act.summary || "").trim());
            if (!sum) { results.push({ type, ok: false, message: "მარტივი აღწერა აკლია" }); continue; }
            const bulletArr = Array.isArray(act.bullets) ? act.bullets.map((x) => String(x).trim()).filter(Boolean) : [];
            if (!simplifiedRawNow) { results.push({ type, ok: false, message: "simplified_data.js ვერ წაიკითხა" }); continue; }
            simplifiedRawNow = updateSimplifiedJs(simplifiedRawNow, d.title, sum, bulletArr);
            simplifiedDirty = true;
            results.push({ type, ok: true, docId: d.global_order, title: d.title, message: `✨ განახლდა მარტივი აღწერა: „${d.title}“` });
            continue;
          }

          results.push({ type: type || "unknown", ok: false, message: "უცნობი მოქმედება" });
        } catch (e) {
          results.push({ type: type || "unknown", ok: false, message: e?.message || "მოქმედება ვერ შესრულდა" });
        }
      }

      if (taughtDirty) files["taught_qa.json"] = JSON.stringify(taughtStore, null, 2) + "\n";
      if (rpDirty) files["rp_knowledge.json"] = JSON.stringify(rpStore, null, 2) + "\n";
      if (adviceDirty) files["advice_data.js"] = serializeAdvicePlaybooks(adviceList);
      if (simplifiedDirty) files["simplified_data.js"] = simplifiedRawNow;
      if (pendingTaughtStore) files["pending_taught.json"] = JSON.stringify(pendingTaughtStore, null, 2) + "\n";
      if (pendingAdviceStore) files["pending_advice.json"] = JSON.stringify(pendingAdviceStore, null, 2) + "\n";

      let committed = false;
      let commitSha = null;
      const changedFiles = Object.keys(files);
      if (changedFiles.length) {
        try {
          commitSha = await githubCommitFiles(files, `Admin AI: ${message.slice(0, 60)}`, cfg);
          committed = true;
        } catch (e) {
          return res.status(500).json({
            ok: false,
            error: e?.message || "GitHub-ზე შენახვა ვერ მოხერხდა",
            reply,
            results: results.map((r) => ({ ...r, ok: false, message: `❌ ვერ შეინახა: ${r.message}` })),
            actions: actionsIn, model, committed: false,
          });
        }
      }
      return res.status(200).json({ ok: true, reply, results, actions: actionsIn, model, committed, commitSha, files: changedFiles });
    }

    return res.status(400).json({ ok: false, error: `Unknown action: ${action}` });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || "Server error" });
  }
}
