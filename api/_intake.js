// Shared Server Intake storage, diffing, publishing & schema helper for /api/server-intake and /api/admin.
// Persists hashed API keys + scrubbed public server submissions & live published snapshots on no-deploy `analytics-data`.

import crypto from "node:crypto";

const DEFAULT_REPO = "reklamanoobtan-ui/ngjamer";
const DATA_BRANCH = "analytics-data";
const INTAKE_FILE = "server_intakes.json";
const MAX_SUBMISSIONS = 60;
const MAX_KEYS = 80;

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
  /\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{25,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{25,}\b/,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{24,}\b/,
  /\b(?:mongodb\+srv|postgres|postgresql|mysql):\/\/[^/\s:@]+:[^/\s@]+@/i,
  /\bDISCORD_BOT_TOKEN\s*[:=]\s*["']?[A-Za-z0-9._-]{25,}/i,
];

const KA_LATIN = {
  ა: "a", ბ: "b", გ: "g", დ: "d", ე: "e", ვ: "v", ზ: "z", თ: "t", ი: "i", კ: "k",
  ლ: "l", მ: "m", ნ: "n", ო: "o", პ: "p", ჟ: "zh", რ: "r", ს: "s", ტ: "t", უ: "u",
  ფ: "p", ქ: "k", ღ: "gh", ყ: "q", შ: "sh", ჩ: "ch", ც: "ts", ძ: "dz", წ: "ts", ჭ: "ch",
  ხ: "kh", ჯ: "j", ჰ: "h",
};

export const BUILTIN_SERVERS = [
  {
    id: "ng-georgia",
    name: "NG Georgia",
    game: "gta5rp",
    ip: "ge-gta.com",
    href: "/#ng",
    summary: "96 ოფიციალური დოკუმენტი · 12 ორგანიზაციის მენიუ · AI & ხმოვანი ბოტი",
  },
  {
    id: "shinauri",
    name: "Shinauri",
    game: "minecraft",
    ip: "Shinauri.online",
    href: "/shinauri.html",
    summary: "15 გაიდი · Minecraft MMORPG Survival (1.20.4) · AI & ხმოვანი ბოტი",
  },
];

let memIntake = { version: 1, updatedAt: null, keys: [], submissions: [], hiddenBuiltins: [] };

export function getIntakeConfig() {
  return {
    githubToken: (process.env.GITHUB_TOKEN || "").trim(),
    githubRepo: (process.env.GITHUB_REPO || DEFAULT_REPO).trim(),
    webhookUrl: (process.env.DISCORD_BOSS_WEBHOOK_URL || "").trim(),
  };
}

export function hashIntakeKey(rawKey) {
  return crypto.createHash("sha256").update(`jmr_intake_v1::${String(rawKey || "").trim()}`).digest("hex");
}

export function generateIntakeKey() {
  const bytes = crypto.randomBytes(8).toString("hex").toUpperCase();
  return `JMR-${bytes.slice(0, 4)}-${bytes.slice(4, 8)}-${bytes.slice(8, 12)}`;
}

export function slugifyServer(name, existingSlugs = new Set()) {
  const translit = Array.from(String(name || "server").toLowerCase())
    .map((ch) => KA_LATIN[ch] || ch)
    .join("");
  let base = translit.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "server";
  let slug = base;
  let n = 2;
  while (existingSlugs.has(slug)) {
    slug = `${base}-${n++}`;
  }
  return slug;
}

export function buildIntakePrompt(game, apiKey, opts = {}) {
  const isMc = game === "minecraft";
  const gameName = isMc ? "Minecraft" : "GTA 5 RP";
  const gameSlug = isMc ? "minecraft" : "gta5rp";
  const updateMode = ["once", "manual_update", "auto_sync"].includes(opts.updateMode)
    ? opts.updateMode
    : "manual_update";
  const autoPublish = Boolean(opts.autoPublish);
  const sourceType = opts.sourceType === "ftp" ? "ftp" : "folder";

  const folderLine = opts.folderHint || (isMc
    ? "[ჩასვი სერვერის ფოლდერის გზა, მაგ: D:\\MinecraftServer]"
    : "[ჩასვი სერვერის ფოლდერის გზა, მაგ: D:\\MyServer]");

  const topLocationBlock = sourceType === "ftp"
    ? `პროტოკოლი (FTP / SFTP): [FTP ან SFTP]
FTP ჰოსტი (Host): [მაგ: 123.45.67.89 ან ftp.myserver.ge]
FTP პორტი (Port): [21 FTP-სთვის / 22 ან 2022 SFTP-სთვის]
FTP მომხმარებელი (Username): [შენი ლოგინი]
FTP პაროლი (Password): [შენი პაროლი]
საწყისი ფოლდერი (Path): [/]`
    : `ფოლდერი: ${folderLine}`;

  const step2Lead = sourceType === "ftp"
    ? `2. ზემოთ მითითებულ FTP / SFTP სერვერზე დაუკავშირდი პირდაპირ კოდით (მხოლოდ წაკითხვის რეჟიმში — Python ftplib FTP-სთვის ან sftp/paramiko SFTP-სთვის; დამატებითი პროგრამა არ დაგჭირდება) და შეისწავლე მხოლოდ საჯარო სათამაშო ინფორმაცია:`
    : `2. ზემოთ მითითებულ ფოლდერში შეისწავლე მხოლოდ საჯარო სათამაშო ინფორმაცია:`;

  const secretExtra = sourceType === "ftp"
    ? " ასევე არასდროს გააგზავნო FTP ჰოსტი, ლოგინი ან პაროლი jamer.live-ზე!"
    : "";

  const topics = isMc
    ? [
        "- სერვერის სახელი, IP, ვერსია (PC / ტელეფონით შესვლა), Discord ლინკი",
        "- კლასები, სკილები, პროგრესია და როლები",
        "- გაძლიერების სისტემა (სამჭედლო, რუნები, ქრაფტი, კიტები, ეკონომიკა)",
        "- ბოსები, დანჯენები, ივენთები და ლუტი",
        "- სერვერის ოფიციალური წესები, მთავარი კომანდები და პრაქტიკული „რა ვქნა?“ სიტუაციები",
      ].join("\n   ")
    : [
        "- სერვერის სახელი, IP / შესვლის წესი, Discord ლინკი",
        "- პროექტის RP წესები (ზონები, აკრძალვები, სანქციები)",
        "- ფრაქციები და უწყებები (პოლიცია, სუს/გვარდია, მთავრობა, სასწრაფო, მედია, კრაიმი/ბანდები, ოჯახები)",
        "- კანონები, კოდექსები, ჯარიმები და ციხის ვადები",
        "- სამუშაოები, ეკონომიკა, მთავარი კომანდები და პრაქტიკული „რა ვქნა?“ სიტუაციები",
      ].join("\n   ");

  const publishNote = autoPublish
    ? "გაგზავნილი განახლებები ავტომატურად განახლდება jamer.live-ზე (საიდუმლოების შემოწმების შემდეგ)."
    : "გაგზავნილი მონაცემები ჯერ გაივლის jamer.live-ის ადმინის 1-კლიკიან დადასტურებას და შემდეგ გამოჩნდება საიტზე.";

  let step4 = "";
  let introRule = "არაფერი დააინსტალირო და არ შეცვალო ჩემი ფაილები — მხოლოდ წაიკითხე და გააგზავნე მონაცემები.";

  if (updateMode === "once") {
    step4 = `4. გაგზავნის შემდეგ მომწერე მოკლე პასუხი: რამდენი კატეგორია, გაიდი და „რა ვქნა?“ სიტუაცია აიტვირთა. (${publishNote})`;
  } else if (updateMode === "manual_update") {
    step4 = `4. მომავალი განახლებებისთვის: დაიმახსოვრე ეს API URL და X-Intake-Key. როცა მომავალში გეტყვი „განაახლე jamer.live“, თავიდან გადაამოწმე ჩემი საჯარო სათამაშო ფაილები და გააგზავნე განახლებული JSON იგივე ენდპოინტზე ველებით "mode": "update" და "changelog": "მოკლედ რა შეიცვალა". (${publishNote})

5. გაგზავნის შემდეგ მომწერე მოკლე პასუხი: რამდენი კატეგორია, გაიდი და „რა ვქნა?“ სიტუაცია აიტვირთა.`;
  } else {
    introRule = "ჩემი სერვერის არსებული ფაილები არ შეცვალო — მხოლოდ წაიკითხე საჯარო სათამაშო ინფორმაცია.";
    step4 = `4. ავტომატური განახლებების ჩართვა (ჩემი თანხმობით):
   - პირველი ატვირთვის შემდეგ შემომთავაზე მარტივი, გამჭვირვალე ლოკალური სინქრონიზაციის სკრიპტი (მაგ: jamer_sync.py + Windows Task Scheduler / cron დღეში 1-ჯერ), რომელიც მხოლოდ საჯარო სათამაშო ფაილების ცვლილებას (SHA-256 ჰეშს) ამოწმებს და ცვლილების შემთხვევაში ავტომატურად აგზავნის POST მოთხოვნას "mode": "update" + "changelog" ველებით იგივე X-Intake-Key-ით.
   - სკრიპტი მკაცრად გამოტოვებს .env, პაროლებს, ტოკენებს და ბაზის გასაღებებს, და დააყენებს მხოლოდ მას შემდეგ, რაც დაგიდასტურებ. (${publishNote})

5. პირველი გაგზავნის შემდეგ მომწერე: რამდენი კატეგორია, გაიდი და „რა ვქნა?“ სიტუაცია აიტვირთა.`;
  }

  return `${topLocationBlock}

მინდა ჩემი ${gameName} სერვერი დავამატო jamer.live-ზე. ${introRule}

1. ჯერ წაიკითხე საჭირო JSON ფორმატი და წესები აქედან:
   https://www.jamer.live/api/server-intake?schema=1&game=${gameSlug}

${step2Lead}
   ${topics}

   უსაფრთხოება (მკაცრი წესი): არასდროს წაიკითხო და არ გააგზავნო პაროლები, .env ფაილები, ტოკენები, ბაზის/RCON გასაღებები, მოთამაშეთა პირადი მონაცემები ან სერვერის დახურული კოდი.${secretExtra}

3. დაალაგე ყველაფერი გამართული ქართულით სქემის მიხედვით (მაქსიმუმ 6 მთავარი კატეგორია, მოკლე ახსნებითა და „რა ვქნა?“ სიტუაციებით) და გააგზავნე POST მოთხოვნით:
   URL: https://www.jamer.live/api/server-intake
   Header: X-Intake-Key: ${apiKey}
   Content-Type: application/json

${step4}`;
}

export function getIntakeSchema(gameRaw = "gta5rp") {
  const game = String(gameRaw || "gta5rp").toLowerCase() === "minecraft" ? "minecraft" : "gta5rp";
  const isMc = game === "minecraft";

  return {
    ok: true,
    version: 2,
    game,
    submit_endpoint: "https://www.jamer.live/api/server-intake",
    method: "POST",
    auth_header: "X-Intake-Key: <KEY>",
    language: "ka (Georgian — clear, natural Georgian for players)",
    update_support: {
      modes: ["initial", "update"],
      note: 'Send "mode": "update" and a short Georgian "changelog" string using the SAME X-Intake-Key whenever rules, classes, items, cars, or bosses change. The server record updates in place and computes a diff automatically.',
    },
    security_rules: [
      "NEVER read or include .env, secrets, passwords, API tokens, RCON passwords, database credentials, private keys, or player IPs/logs.",
      "NEVER modify existing game server files — read-only inspection only.",
      "Extract ONLY public gameplay mechanics, rules, commands, factions/classes, items/bosses, economy, and player help info.",
    ],
    limits: {
      max_categories: 6,
      max_docs: 60,
      max_advice: 40,
      max_doc_body_chars: 12000,
    },
    payload_schema: {
      mode: '"initial" | "update" (optional — auto-detected if this key already uploaded a server)',
      changelog: "string (optional, recommended on updates — short Georgian summary of what changed)",
      server: {
        name: "string (required) — Server display name",
        game: `"${game}" ("gta5rp" | "minecraft" | "other")`,
        ip: "string — Connect IP or launcher address",
        version: isMc ? "string — e.g. Java 1.20.4 / Bedrock" : "string — e.g. FiveM / RAGE:MP / alt:V",
        tagline: "string — 1 short sentence describing the server in Georgian",
        discordUrl: "string (optional) — https://discord.gg/...",
        websiteUrl: "string (optional) — https://...",
      },
      categories: [
        {
          id: "string (slug, e.g. 'advice', 'classes', 'rules')",
          icon: "emoji",
          title: "string (Georgian tile title)",
          desc: "string (short 1-line description)",
          overviewSpeech: "string (2-3 natural Georgian sentences for voice bot overview)",
          subTiles: ["optional array of sub-category titles (max 6)"],
        },
      ],
      docs: [
        {
          title: "string (required, Georgian)",
          category: "string (matches one of categories.title)",
          subcategory: "string (optional sub-tile name)",
          summary: "string (1-2 clear sentences for voice bot simple explanation)",
          bullets: ["3-6 short key facts in Georgian"],
          body: "string (detailed structured rules/guide text in Georgian)",
        },
      ],
      advice: [
        {
          title: "string (practical 'რა ვქნა?' question in Georgian)",
          role: isMc ? "start | classes | upgrade | bosses" : "crime | forces | citizen",
          tag: "string (short badge, e.g. 'დაწყება' or 'დაკავება')",
          summary: "string (1-2 direct answer sentences)",
          bullets: ["2-5 actionable steps"],
          speech: "string (optional natural spoken version)",
        },
      ],
    },
  };
}

export function computeSubmissionDiff(prevPayload, nextPayload) {
  if (!prevPayload) {
    return `პირველი ატვირთვა: ${(nextPayload.categories || []).length} კატეგორია · ${(nextPayload.docs || []).length} გაიდი · ${(nextPayload.advice || []).length} რჩევა`;
  }
  const prevDocs = new Map((prevPayload.docs || []).map((d) => [d.title, JSON.stringify(d)]));
  const nextDocs = new Map((nextPayload.docs || []).map((d) => [d.title, JSON.stringify(d)]));
  let docsAdded = 0, docsChanged = 0, docsRemoved = 0;
  for (const [t, v] of nextDocs) {
    if (!prevDocs.has(t)) docsAdded++;
    else if (prevDocs.get(t) !== v) docsChanged++;
  }
  for (const t of prevDocs.keys()) if (!nextDocs.has(t)) docsRemoved++;

  const prevAdv = new Map((prevPayload.advice || []).map((a) => [a.title, JSON.stringify(a)]));
  const nextAdv = new Map((nextPayload.advice || []).map((a) => [a.title, JSON.stringify(a)]));
  let advAdded = 0, advChanged = 0, advRemoved = 0;
  for (const [t, v] of nextAdv) {
    if (!prevAdv.has(t)) advAdded++;
    else if (prevAdv.get(t) !== v) advChanged++;
  }
  for (const t of prevAdv.keys()) if (!nextAdv.has(t)) advRemoved++;

  const parts = [];
  if (docsAdded) parts.push(`+${docsAdded} ახალი გაიდი`);
  if (docsChanged) parts.push(`~${docsChanged} განახლებული გაიდი`);
  if (docsRemoved) parts.push(`-${docsRemoved} წაშლილი გაიდი`);
  if (advAdded) parts.push(`+${advAdded} ახალი რჩევა`);
  if (advChanged) parts.push(`~${advChanged} განახლებული რჩევა`);
  if (advRemoved) parts.push(`-${advRemoved} წაშლილი რჩევა`);
  if (!parts.length) return "მცირე ტექნიკური/მეტადატის განახლება";
  return parts.join(", ");
}

function ghHeaders(cfg) {
  return {
    Authorization: `Bearer ${cfg.githubToken}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "jamer-intake",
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

async function ghReadIntakeWithSha(cfg) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const r = await fetch(`${base}/contents/${INTAKE_FILE}?ref=${DATA_BRANCH}`, { headers: ghHeaders(cfg) });
  if (r.status === 404) return { store: { version: 1, updatedAt: null, keys: [], submissions: [], hiddenBuiltins: [] }, sha: null };
  if (!r.ok) throw new Error(`GitHub intake read HTTP ${r.status}`);
  const j = await r.json();
  const text = Buffer.from(j.content || "", "base64").toString("utf8");
  const parsed = JSON.parse(text);
  return {
    store: {
      version: 1,
      updatedAt: parsed.updatedAt || null,
      keys: Array.isArray(parsed.keys) ? parsed.keys : [],
      submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
      hiddenBuiltins: Array.isArray(parsed.hiddenBuiltins) ? parsed.hiddenBuiltins : [],
    },
    sha: j.sha,
  };
}

async function ghWriteIntakeWithSha(cfg, store, sha, message) {
  const base = `https://api.github.com/repos/${cfg.githubRepo}`;
  const body = {
    message,
    content: Buffer.from(JSON.stringify(store, null, 2) + "\n", "utf8").toString("base64"),
    branch: DATA_BRANCH,
  };
  if (sha) body.sha = sha;
  return fetch(`${base}/contents/${INTAKE_FILE}`, {
    method: "PUT",
    headers: ghHeaders(cfg),
    body: JSON.stringify(body),
  });
}

export async function readIntakeStore(cfg = getIntakeConfig()) {
  if (cfg.githubToken) {
    try {
      const { store } = await ghReadIntakeWithSha(cfg);
      memIntake = store;
      return { store, backend: "github-branch" };
    } catch {
      // Fallback
    }
  }
  return { store: memIntake, backend: "memory" };
}

export async function mutateIntakeStore(mutatorFn, commitMsg = "intake: update", cfg = getIntakeConfig()) {
  if (cfg.githubToken) {
    await ghEnsureDataBranch(cfg);
    for (let attempt = 0; attempt < 3; attempt++) {
      const { store, sha } = await ghReadIntakeWithSha(cfg);
      const result = await mutatorFn(store);
      if (result && result.abort) return result;
      store.updatedAt = new Date().toISOString();
      const putRes = await ghWriteIntakeWithSha(cfg, store, sha, commitMsg);
      if (putRes.ok) {
        memIntake = store;
        return { ok: true, backend: "github-branch", store, ...(result || {}) };
      }
      if (putRes.status !== 409 && putRes.status !== 422) {
        throw new Error(`GitHub intake write HTTP ${putRes.status}`);
      }
    }
    return { ok: false, error: "conflict" };
  }
  const result = await mutatorFn(memIntake);
  if (result && result.abort) return result;
  memIntake.updatedAt = new Date().toISOString();
  return { ok: true, backend: "memory", store: memIntake, ...(result || {}) };
}

function containsSecretLeak(obj) {
  const raw = JSON.stringify(obj || {});
  for (const rx of SECRET_PATTERNS) {
    if (rx.test(raw)) return true;
  }
  return false;
}

function cleanStr(val, maxLen = 500) {
  return String(val || "").trim().slice(0, maxLen);
}

export function validateAndNormalizeSubmission(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "JSON სხეული ცარიელია ან არასწორია" };
  }
  if (containsSecretLeak(body)) {
    return {
      ok: false,
      error: "უსაფრთხოების ფილტრი: გაგზავნილ მონაცემში აღმოჩნდა პაროლი/ტოკენი/საიდუმლო გასაღები. ამოშალე საიდუმლო მონაცემები და სცადე ხელახლა.",
    };
  }

  const srvRaw = body.server && typeof body.server === "object" ? body.server : {};
  const serverName = cleanStr(srvRaw.name || body.serverName, 80);
  if (!serverName) {
    return { ok: false, error: "server.name სავალდებულოა (სერვერის სახელი)" };
  }

  const rawGame = cleanStr(srvRaw.game || body.game || "other", 24).toLowerCase();
  const game = ["gta5rp", "minecraft"].includes(rawGame) ? rawGame : "other";
  const mode = cleanStr(body.mode || "initial", 20).toLowerCase() === "update" ? "update" : "initial";
  const changelog = cleanStr(body.changelog || "", 400);

  const server = {
    name: serverName,
    game,
    ip: cleanStr(srvRaw.ip, 120),
    version: cleanStr(srvRaw.version, 60),
    tagline: cleanStr(srvRaw.tagline, 240),
    discordUrl: cleanStr(srvRaw.discordUrl, 200),
    websiteUrl: cleanStr(srvRaw.websiteUrl, 200),
  };

  const categories = (Array.isArray(body.categories) ? body.categories : [])
    .slice(0, 6)
    .map((c, idx) => ({
      id: cleanStr(c?.id || `cat_${idx + 1}`, 40).replace(/[^a-zA-Z0-9_-]/g, "") || `cat_${idx + 1}`,
      icon: cleanStr(c?.icon || "📁", 8),
      title: cleanStr(c?.title, 90),
      desc: cleanStr(c?.desc, 220),
      overviewSpeech: cleanStr(c?.overviewSpeech, 600),
      subTiles: (Array.isArray(c?.subTiles) ? c.subTiles : []).slice(0, 6).map((s) => cleanStr(s, 80)).filter(Boolean),
    }))
    .filter((c) => c.title);

  const docs = (Array.isArray(body.docs) ? body.docs : [])
    .slice(0, 60)
    .map((d) => ({
      title: cleanStr(d?.title, 140),
      category: cleanStr(d?.category, 80) || "ზოგადი",
      subcategory: cleanStr(d?.subcategory, 80),
      summary: cleanStr(d?.summary, 500),
      bullets: (Array.isArray(d?.bullets) ? d.bullets : []).slice(0, 8).map((b) => cleanStr(b, 240)).filter(Boolean),
      body: cleanStr(d?.body, 12000),
    }))
    .filter((d) => d.title && (d.summary || d.body));

  const advice = (Array.isArray(body.advice) ? body.advice : [])
    .slice(0, 40)
    .map((a) => ({
      title: cleanStr(a?.title, 140),
      role: cleanStr(a?.role || "general", 30),
      tag: cleanStr(a?.tag || "რჩევა", 40),
      summary: cleanStr(a?.summary, 500),
      bullets: (Array.isArray(a?.bullets) ? a.bullets : []).slice(0, 8).map((b) => cleanStr(b, 240)).filter(Boolean),
      speech: cleanStr(a?.speech, 900),
    }))
    .filter((a) => a.title && a.summary);

  if (!docs.length && !advice.length && !categories.length) {
    return { ok: false, error: "სულ მცირე ერთი კატეგორია, დოკუმენტი (docs) ან რჩევა (advice) მაინც უნდა იყოს მითითებული" };
  }

  return {
    ok: true,
    mode,
    changelog,
    data: { server, categories, docs, advice },
    counts: { categories: categories.length, docs: docs.length, advice: advice.length },
  };
}

export function trimStoreLimits(store) {
  if (Array.isArray(store.submissions) && store.submissions.length > MAX_SUBMISSIONS) {
    store.submissions = store.submissions.slice(0, MAX_SUBMISSIONS);
  }
  if (Array.isArray(store.keys) && store.keys.length > MAX_KEYS) {
    store.keys = store.keys.slice(0, MAX_KEYS);
  }
}

export async function notifyDiscordWebhookIfConfigured(sub, cfg = getIntakeConfig()) {
  if (!cfg.webhookUrl) return false;
  try {
    const isUpd = Number(sub.version || 1) > 1;
    const gameLabel = sub.server.game === "minecraft" ? "⚔️ Minecraft" : sub.server.game === "gta5rp" ? "🚔 GTA 5 RP" : "🎮 სხვა";
    const statusLine = sub.published
      ? (sub.pendingUpdate ? "⏳ ახალი განახლება ელოდება დადასტურებას პანელში." : `⚡ გამოქვეყნებულია ლაივში: https://www.jamer.live/server.html?s=${sub.slug}`)
      : "✅ მონაცემები შენახულია ადმინ პანელში (`/paneloba.html` → **📥 სერვერების მიღება**).";
    const embed = {
      title: isUpd
        ? `🔄 სერვერის განახლება (v${sub.version}) — ${sub.server.name}!`
        : `📥 ახალი სერვერის ინფორმაცია მზადაა — ${sub.server.name}!`,
      description: [
        `**თამაში:** ${gameLabel}`,
        sub.server.ip ? `**IP:** \`${sub.server.ip}\`` : "",
        sub.changelog ? `**სიახლე:** ${sub.changelog}` : "",
        sub.diffSummary ? `**ცვლილება:** ${sub.diffSummary}` : "",
        `\n📊 **შემადგენლობა:** ${sub.counts.categories} კატეგორია · ${sub.counts.docs} გაიდი/წესი · ${sub.counts.advice} „რა ვქნა?“ რჩევა`,
        `\n${statusLine}`,
      ].filter(Boolean).join("\n"),
      color: isUpd ? 0x38BDF8 : 0x2EE6D6,
      footer: { text: `ჯamerRP Intake API • ${sub.slug} • v${sub.version || 1}` },
    };
    const r = await fetch(cfg.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: isUpd ? "🔄 **სერვერიდან განახლება მოვიდა!**" : "🔔 **ახალი სერვერი მზადაა საიტზე დასამატებლად!**", embeds: [embed] }),
    });
    return r.ok;
  } catch {
    return false;
  }
}
