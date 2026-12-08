// Vercel Serverless Function: /api/admin (+ /paneloba.html via vercel.json rewrite)
// Strictly IP-gated (89.232.6.13 default) + HMAC-SHA256 HttpOnly cookie authenticated Admin API.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const COOKIE_NAME = "ng_admin_sess";
const DEFAULT_ALLOWED_IPS = "89.232.6.13";
const DEFAULT_REPO = "reklamanoobtan-ui/ngjamer";
const DEFAULT_BRANCH = "main";

const HEADING_PATTERNS = [
  /^(მუხლი\s+\d+(?:\.\d+)?\.?.*)$/,
  /^(კარი\s+[IVXLC\d]+\.?.*)$/i,
  /^(თავი\s+[IVXLC\d]+\.?.*)$/i,
  /^(\d+(?:\.\d+){1,2}\.?\s+\S.*)$/,
  /^(\d+\.\s+[А-ЯA-Zა-ჰ][^\n]{2,110})$/,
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

function normalizeIp(raw) {
  let ip = String(raw || "").split(",")[0].trim();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  return ip;
}

function extractClientIp(req) {
  const realIp = req.headers["x-real-ip"];
  if (realIp) return normalizeIp(realIp);
  const vercelFwd = req.headers["x-vercel-forwarded-for"];
  if (vercelFwd) return normalizeIp(vercelFwd);
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return normalizeIp(fwd);
  return normalizeIp(req.socket?.remoteAddress || "");
}

function isIpAllowed(req, cfg) {
  const ip = extractClientIp(req);
  if (cfg.allowedIps.includes(ip)) return { ok: true, ip };
  const isVercel = Boolean(process.env.VERCEL || req.headers["x-vercel-id"]);
  const sockIp = normalizeIp(req.socket?.remoteAddress || "");
  if (!isVercel && process.env.ADMIN_STRICT_IP !== "1" && (sockIp === "127.0.0.1" || sockIp === "::1")) {
    return { ok: true, ip };
  }
  return { ok: false, ip };
}

function shaDigest(val) {
  return crypto.createHash("sha256").update(String(val || "")).digest();
}

function timingSafeStrEq(a, b) {
  return crypto.timingSafeEqual(shaDigest(a), shaDigest(b));
}

function signSession(user, ip, secret) {
  const payload = Buffer.from(
    JSON.stringify({ u: user, ip, exp: Date.now() + 24 * 60 * 60 * 1000 })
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

function getApiKeysInfo() {
  const raw = [
    process.env.AI_API_KEYS || "",
    process.env.AI_API_KEY || "",
    process.env.SAMBANOVA_API_KEY || "",
    process.env.DEEPSEEK_API_KEY || "",
  ]
    .filter(Boolean)
    .join(",");
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry, i) => {
      const parts = entry.split("|");
      if (parts.length >= 3) return { index: i + 1, url: parts[0].trim(), model: parts[1].trim(), raw: entry };
      if (entry.startsWith("sk-")) return { index: i + 1, url: "deepseek", model: "deepseek-chat", raw: entry };
      return { index: i + 1, url: "sambanova", model: process.env.AI_MODEL || "gemma-4-31B-it", raw: entry };
    });
}

async function callAdminAi(messages) {
  const keys = getApiKeysInfo();
  if (!keys.length) throw new Error("AI_API_KEYS არ არის კონფიგურირებული");
  let lastErr = "All keys failed";
  for (const k of keys) {
    const parts = k.raw.split("|");
    let url = process.env.AI_API_URL || "https://api.sambanova.ai/v1/chat/completions";
    let model = process.env.AI_MODEL || "gemma-4-31B-it";
    let secretKey = k.raw;
    let isDeepSeek = false;
    if (parts.length >= 3) {
      url = parts[0].trim();
      model = parts[1].trim();
      secretKey = parts.slice(2).join("|").trim();
    } else if (k.raw.startsWith("sk-")) {
      url = process.env.AI_DEEPSEEK_URL || "https://api.deepseek.com/chat/completions";
      model = process.env.AI_DEEPSEEK_MODEL || "deepseek-chat";
      isDeepSeek = true;
    }
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
          max_tokens: 2000,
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
    const m = cleaned.match(new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)(?:"|$)'));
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
    return res.status(200).json({ ok: true, ip: ipCheck.ip, authenticated: Boolean(sess), user: sess ? sess.u : null });
  }

  if (action === "login") {
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });
    const u = String(body.username || "").trim();
    const p = String(body.password || "");
    if (!timingSafeStrEq(u, cfg.user) || !timingSafeStrEq(p, cfg.pass)) {
      return res.status(401).json({ ok: false, error: "მომხმარებელი ან პაროლი არასწორია" });
    }
    const token = signSession(u, ipCheck.ip, cfg.secret);
    setSessionCookie(res, req, token, 86400);
    return res.status(200).json({ ok: true, ip: ipCheck.ip, authenticated: true, user: u });
  }

  if (action === "logout") {
    setSessionCookie(res, req, "", 0);
    return res.status(200).json({ ok: true });
  }

  const sess = verifySession(req, ipCheck.ip, cfg);
  if (!sess) {
    return res.status(401).json({ ok: false, error: "ავტორიზაცია საჭიროა" });
  }

  try {
    if (action === "status") {
      const [manRaw, advRaw, taughtRaw, factsRaw] = await Promise.all([
        readRepoText("manifest.json", cfg, req),
        readRepoText("advice_data.js", cfg, req),
        readRepoText("taught_qa.json", cfg, req),
        readRepoText("advice_facts.json", cfg, req),
      ]);
      const man = manRaw ? JSON.parse(manRaw) : { documents: [] };
      const adv = advRaw ? parseAdvicePlaybooks(advRaw) : [];
      const taught = taughtRaw ? JSON.parse(taughtRaw) : { items: [] };
      const facts = factsRaw ? JSON.parse(factsRaw) : {};
      const keys = getApiKeysInfo();
      return res.status(200).json({
        ok: true,
        storageMode: cfg.githubToken ? "github" : "readonly",
        githubConfigured: Boolean(cfg.githubToken),
        repo: `${cfg.githubRepo}@${cfg.githubBranch}`,
        allowedIps: cfg.allowedIps,
        providers: keys.map((k) => ({ index: k.index, url: k.url, model: k.model })),
        counts: {
          docs: (man.documents || []).length,
          advice: adv.length,
          taught: (taught.items || []).length,
          cache: 0,
          facts: Object.values(facts).reduce((acc, v) => acc + (Array.isArray(v) ? v.length : 0), 0),
          aiKeys: keys.length,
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
      const advRaw = await readRepoText("advice_data.js", cfg, req);
      const items = advRaw ? parseAdvicePlaybooks(advRaw) : [];
      const idx = items.findIndex((x) => x.id === body.id);
      if (idx >= 0) items[idx] = body;
      else items.push(body);
      const nextJs = serializeAdvicePlaybooks(items);
      await githubCommitFiles({ "advice_data.js": nextJs }, `Admin: save advice playbook ${body.id}`, cfg);
      return res.status(200).json({ ok: true, message: `✅ სიტუაცია ${body.id} შენახულია GitHub/Vercel-ზე!` });
    }

    if (action === "delete_advice") {
      const advRaw = await readRepoText("advice_data.js", cfg, req);
      const items = (advRaw ? parseAdvicePlaybooks(advRaw) : []).filter((x) => x.id !== body.id);
      await githubCommitFiles({ "advice_data.js": serializeAdvicePlaybooks(items) }, `Admin: delete advice ${body.id}`, cfg);
      return res.status(200).json({ ok: true, message: `🗑️ წაშლილია (${body.id})` });
    }

    if (action === "list_taught") {
      const raw = await readRepoText("taught_qa.json", cfg, req);
      const data = raw ? JSON.parse(raw) : { version: 1, items: [] };
      return res.status(200).json({ ok: true, items: data.items || [], cache: [] });
    }

    if (action === "save_taught") {
      const raw = await readRepoText("taught_qa.json", cfg, req);
      const store = raw ? JSON.parse(raw) : { version: 1, items: [] };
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
      const idx = store.items.findIndex((x) => x.id === item.id);
      if (idx >= 0) store.items[idx] = item;
      else store.items.unshift(item);
      await githubCommitFiles(
        { "taught_qa.json": JSON.stringify(store, null, 2) + "\n" },
        `Admin: teach Q&A "${item.question.slice(0, 48)}"`,
        cfg
      );
      return res.status(200).json({ ok: true, item, message: "✅ ნასწავლი პასუხი შენახულია GitHub/Vercel-ზე!" });
    }

    if (action === "delete_taught") {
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
      const [lawsRaw, advRaw, taughtRaw] = await Promise.all([
        readRepoText("laws_data.js", cfg, req),
        readRepoText("advice_data.js", cfg, req),
        readRepoText("taught_qa.json", cfg, req),
      ]);
      const taught = taughtRaw ? JSON.parse(taughtRaw).items || [] : [];
      const exact = taught.find((t) => (t.question || "").trim().toLowerCase() === question.toLowerCase());
      if (exact) {
        return res.status(200).json({ ok: true, ...exact, taught: true, model: "taught_qa" });
      }
      const prefix = "window.NG_LAWS_DB = ";
      const idx = lawsRaw.indexOf(prefix);
      const lawsDb = JSON.parse(lawsRaw.slice(idx + prefix.length).trim().replace(/;$/, ""));
      const docsById = new Map(lawsDb.docs.map((d) => [d.id, d]));
      const qWords = question.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
      const ranked = lawsDb.chunks
        .map((c) => {
          const low = (c.heading + " " + c.text).toLowerCase();
          let score = 0;
          for (const w of qWords) if (low.includes(w.slice(0, Math.max(4, w.length - 1)))) score++;
          return { c, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);
      const exText = ranked
        .map((x, i) => `[${i + 1}] ${(docsById.get(x.c.docId)?.title || "")} — ${x.c.heading}\n${x.c.text.slice(0, 800)}`)
        .join("\n\n");
      const advList = advRaw ? parseAdvicePlaybooks(advRaw) : [];
      const pb = ctxId && ctxId !== "global" ? advList.find((a) => a.id === ctxId) : null;
      const sys = [
        "შენ ხარ NG Georgia-ს ქართული წესების ასისტენტი.",
        "უპასუხე მხოლოდ ქართულად. აკრძალულია ფიქრების (<think>) ან ინგლისური ტექსტის დაწერა.",
        'დააბრუნე მხოლოდ JSON: {"summary":"...","bullets":["..."],"speech":"..."}',
      ].join("\n");
      const userPrompt = [pb ? `კონტექსტი: ${pb.title}` : "", exText ? `ამონარიდები:\n${exText}` : "", `კითხვა: ${question}`]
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

    return res.status(400).json({ ok: false, error: `Unknown action: ${action}` });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || "Server error" });
  }
}
