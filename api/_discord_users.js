// Shared Discord OAuth2 user store & HMAC-SHA256 session helpers for /api/auth and /api/admin.
// Persists Discord-authenticated users & their site roles on no-deploy `analytics-data` branch (discord_users.json).

import crypto from "node:crypto";

const DEFAULT_REPO = "reklamanoobtan-ui/ngjamer";
const DATA_BRANCH = "analytics-data";
const USERS_FILE = "discord_users.json";
const MAX_DISCORD_USERS = 2000;

export const DISCORD_COOKIE_NAME = "jmr_discord_sess";
export const DISCORD_STATE_COOKIE = "jmr_oauth_state";
export const VALID_DISCORD_ROLES = ["user", "moderator", "leader", "admin"];

export const DISCORD_ROLE_META = {
  user: { label: "მომხმარებელი", icon: "👤", rank: 0 },
  moderator: { label: "მოდერატორი", icon: "🛡️", rank: 1 },
  leader: { label: "ლიდერი", icon: "🎖", rank: 2 },
  admin: { label: "ადმინი", icon: "👑", rank: 3 },
};

let memUsersStore = { version: 1, updatedAt: null, users: [] };

export function getDiscordAuthConfig(req) {
  const clientId = (process.env.DISCORD_CLIENT_ID || "").trim();
  const clientSecret = (process.env.DISCORD_CLIENT_SECRET || "").trim();
  const sessionSecret = (
    process.env.DISCORD_AUTH_SECRET ||
    process.env.AUTH_SECRET ||
    (clientSecret ? crypto.createHash("sha256").update(`jmr_discord_sess_v1::${clientSecret}`).digest("hex") : "") ||
    (process.env.ADMIN_SECRET ? crypto.createHash("sha256").update(`jmr_discord_sess_v1::${process.env.ADMIN_SECRET}`).digest("hex") : "") ||
    crypto.createHash("sha256").update(`jmr_discord_fallback::${process.env.GITHUB_TOKEN || "local"}`).digest("hex")
  ).trim();
  const githubToken = (process.env.GITHUB_TOKEN || "").trim();
  const githubRepo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();

  let redirectUri = (process.env.DISCORD_REDIRECT_URI || "").trim();
  if (!redirectUri && req) {
    const proto = String(req.headers["x-forwarded-proto"] || (process.env.VERCEL ? "https" : "http")).split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "www.jamer.live").split(",")[0].trim();
    redirectUri = `${proto}://${host}/api/auth?action=callback`;
  }
  if (!redirectUri) redirectUri = "https://www.jamer.live/api/auth?action=callback";

  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
    sessionSecret,
    redirectUri,
    githubToken,
    githubRepo,
  };
}

export function buildDiscordAvatarUrl(discordId, avatarHash, discriminator = "0") {
  const id = String(discordId || "").trim();
  const hash = String(avatarHash || "").trim();
  if (id && hash) {
    const ext = hash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${encodeURIComponent(id)}/${encodeURIComponent(hash)}.${ext}?size=256`;
  }
  try {
    const idx = discriminator && discriminator !== "0"
      ? Number(discriminator) % 5
      : Number((BigInt(id || "0") >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png";
  }
}

export function parseCookies(req) {
  const out = {};
  const raw = String(req?.headers?.cookie || "");
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function appendSetCookie(res, cookieStr) {
  const existing = res.getHeader("Set-Cookie");
  if (!existing) {
    res.setHeader("Set-Cookie", [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader("Set-Cookie", [...existing, cookieStr]);
  } else {
    res.setHeader("Set-Cookie", [String(existing), cookieStr]);
  }
}

export function makeCookieHeader(req, name, value, maxAgeSec, sameSite = "Lax") {
  const isHttps = String(req?.headers?.["x-forwarded-proto"] || "").includes("https") || Boolean(process.env.VERCEL);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${sameSite}`,
    `Max-Age=${Math.max(0, Number(maxAgeSec || 0))}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

function shaDigest(val) {
  return crypto.createHash("sha256").update(String(val || "")).digest();
}

function timingSafeStrEq(a, b) {
  return crypto.timingSafeEqual(shaDigest(a), shaDigest(b));
}

export function signDiscordSession(user, secret, ttlSec = 14 * 24 * 3600) {
  const payload = Buffer.from(
    JSON.stringify({
      did: String(user.discordId || ""),
      u: String(user.username || ""),
      gn: String(user.globalName || ""),
      av: String(user.avatarUrl || ""),
      exp: Date.now() + ttlSec * 1000,
    })
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyDiscordSession(req, cfg = null) {
  const conf = cfg || getDiscordAuthConfig(req);
  if (!conf.sessionSecret) return null;
  const cookies = parseCookies(req);
  const tok = cookies[DISCORD_COOKIE_NAME];
  if (!tok || !tok.includes(".")) return null;
  const [payload, sig] = tok.split(".", 2);
  const expected = crypto.createHmac("sha256", conf.sessionSecret).update(payload).digest("base64url");
  if (!timingSafeStrEq(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data || !data.did || Number(data.exp || 0) < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export function normalizeDiscordRole(role) {
  const r = String(role || "user").trim().toLowerCase();
  return VALID_DISCORD_ROLES.includes(r) ? r : "user";
}

export function publicDiscordUser(u) {
  const role = normalizeDiscordRole(u?.role);
  const meta = DISCORD_ROLE_META[role] || DISCORD_ROLE_META.user;
  return {
    discordId: String(u?.discordId || ""),
    username: String(u?.username || ""),
    globalName: String(u?.globalName || u?.username || ""),
    avatar: String(u?.avatar || ""),
    avatarUrl: String(u?.avatarUrl || buildDiscordAvatarUrl(u?.discordId, u?.avatar)),
    role,
    roleLabel: meta.label,
    roleIcon: meta.icon,
    roleRank: meta.rank,
    firstLoginAt: u?.firstLoginAt || "",
    lastLoginAt: u?.lastLoginAt || "",
    roleUpdatedAt: u?.roleUpdatedAt || "",
    roleUpdatedBy: u?.roleUpdatedBy || "",
  };
}

function ghHeaders(cfg) {
  return {
    Authorization: `Bearer ${cfg.githubToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "jamer-discord-auth",
  };
}

async function ghEnsureDataBranch(cfg) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const headers = ghHeaders(cfg);
  const check = await fetch(`${base}/git/ref/heads/${DATA_BRANCH}`, { headers });
  if (check.ok) return true;
  if (check.status !== 404) return false;
  const vJson = JSON.stringify({ git: { deploymentEnabled: { [DATA_BRANCH]: false } } }, null, 2) + "\n";
  const b1 = await (await fetch(`${base}/git/blobs`, { method: "POST", headers, body: JSON.stringify({ content: vJson, encoding: "utf-8" }) })).json();
  const tree = await (await fetch(`${base}/git/trees`, {
    method: "POST",
    headers,
    body: JSON.stringify({ tree: [{ path: "vercel.json", mode: "100644", type: "blob", sha: b1.sha }] }),
  })).json();
  const commit = await (await fetch(`${base}/git/commits`, {
    method: "POST",
    headers,
    body: JSON.stringify({ message: "Initialize data branch (no-deploy)", tree: tree.sha, parents: [] }),
  })).json();
  const ref = await fetch(`${base}/git/refs`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ref: `refs/heads/${DATA_BRANCH}`, sha: commit.sha }),
  });
  return ref.ok || ref.status === 422;
}

async function ghReadUsersWithSha(cfg) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const r = await fetch(`${base}/contents/${USERS_FILE}?ref=${DATA_BRANCH}`, { headers: ghHeaders(cfg) });
  if (r.status === 404) return { store: { version: 1, updatedAt: null, users: [] }, sha: null };
  if (!r.ok) throw new Error(`GitHub discord_users read HTTP ${r.status}`);
  const j = await r.json();
  const text = Buffer.from(j.content || "", "base64").toString("utf8");
  const parsed = JSON.parse(text);
  return {
    store: {
      version: 1,
      updatedAt: parsed.updatedAt || null,
      users: Array.isArray(parsed.users) ? parsed.users : [],
    },
    sha: j.sha,
  };
}

async function ghWriteUsersWithSha(cfg, store, sha, message) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const body = {
    message,
    content: Buffer.from(JSON.stringify(store, null, 2) + "\n", "utf8").toString("base64"),
    branch: DATA_BRANCH,
  };
  if (sha) body.sha = sha;
  return fetch(`${base}/contents/${USERS_FILE}`, {
    method: "PUT",
    headers: ghHeaders(cfg),
    body: JSON.stringify(body),
  });
}

export async function readDiscordUsersStore(cfg = getDiscordAuthConfig()) {
  if (cfg.githubToken) {
    try {
      const { store } = await ghReadUsersWithSha(cfg);
      memUsersStore = store;
      return { store, backend: "github-branch" };
    } catch {
      // Fallback to memory
    }
  }
  return { store: memUsersStore, backend: "memory" };
}

export async function mutateDiscordUsersStore(mutatorFn, commitMsg = "auth: update discord users", cfg = getDiscordAuthConfig()) {
  if (cfg.githubToken) {
    await ghEnsureDataBranch(cfg);
    for (let attempt = 0; attempt < 3; attempt++) {
      const { store, sha } = await ghReadUsersWithSha(cfg);
      const result = await mutatorFn(store);
      if (result && result.abort) return result;
      if (store.users.length > MAX_DISCORD_USERS) {
        store.users = store.users.slice(0, MAX_DISCORD_USERS);
      }
      store.updatedAt = new Date().toISOString();
      const putRes = await ghWriteUsersWithSha(cfg, store, sha, commitMsg);
      if (putRes.ok) {
        memUsersStore = store;
        return { ok: true, backend: "github-branch", store, ...(result || {}) };
      }
      if (putRes.status !== 409 && putRes.status !== 422) {
        throw new Error(`GitHub discord_users write HTTP ${putRes.status}`);
      }
    }
    return { ok: false, error: "conflict" };
  }
  const result = await mutatorFn(memUsersStore);
  if (result && result.abort) return result;
  memUsersStore.updatedAt = new Date().toISOString();
  return { ok: true, backend: "memory", store: memUsersStore, ...(result || {}) };
}

export async function findDiscordUserById(discordId, cfg = getDiscordAuthConfig()) {
  const id = String(discordId || "").trim();
  if (!id) return null;
  const { store } = await readDiscordUsersStore(cfg);
  return (store.users || []).find((u) => String(u.discordId) === id) || null;
}

export async function upsertDiscordUser(profile, cfg = getDiscordAuthConfig()) {
  const discordId = String(profile?.id || "").trim();
  if (!discordId) throw new Error("Missing Discord user id");
  const username = String(profile.username || "").trim().slice(0, 64);
  const globalName = String(profile.global_name || profile.globalName || username).trim().slice(0, 80);
  const avatar = String(profile.avatar || "").trim();
  const avatarUrl = buildDiscordAvatarUrl(discordId, avatar, profile.discriminator);
  const nowIso = new Date().toISOString();

  const res = await mutateDiscordUsersStore(
    (store) => {
      let existing = store.users.find((u) => String(u.discordId) === discordId);
      if (existing) {
        existing.username = username;
        existing.globalName = globalName;
        existing.avatar = avatar;
        existing.avatarUrl = avatarUrl;
        existing.lastLoginAt = nowIso;
        existing.role = normalizeDiscordRole(existing.role);
        return { user: existing, isNew: false };
      }
      const created = {
        discordId,
        username,
        globalName,
        avatar,
        avatarUrl,
        role: "user",
        firstLoginAt: nowIso,
        lastLoginAt: nowIso,
        roleUpdatedAt: null,
        roleUpdatedBy: null,
      };
      store.users.unshift(created);
      return { user: created, isNew: true };
    },
    `auth: discord login ${username || discordId}`,
    cfg
  );

  if (!res.ok) {
    return {
      discordId,
      username,
      globalName,
      avatar,
      avatarUrl,
      role: "user",
      firstLoginAt: nowIso,
      lastLoginAt: nowIso,
    };
  }
  return res.user;
}
