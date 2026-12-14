// Shared Server Intake storage & schema helper for /api/server-intake and /api/admin.
// Persists hashed API keys + scrubbed public server submissions on the no-deploy `analytics-data` branch.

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

let memIntake = { version: 1, updatedAt: null, keys: [], submissions: [] };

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

export function buildIntakePrompt(game, apiKey, folderHint = "") {
  const isMc = game === "minecraft";
  const gameName = isMc ? "Minecraft" : "GTA 5 RP";
  const gameSlug = isMc ? "minecraft" : "gta5rp";
  const folderLine = folderHint || (isMc ? "[ჩასვი სერვერის ფოლდერის გზა, მაგ: D:\\MinecraftServer]" : "[ჩასვი სერვერის ფოლდერის გზა, მაგ: D:\\MyServer]");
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

  return `მინდა ჩემი ${gameName} სერვერი დავამატო jamer.live-ზე. არაფერი დააინსტალირო და არ შეცვალო ჩემი ფაილები — მხოლოდ წაიკითხე და გააგზავნე მონაცემები.

1. ჯერ წაიკითხე საჭირო JSON ფორმატი და წესები აქედან:
   https://www.jamer.live/api/server-intake?schema=1&game=${gameSlug}

2. ჩემი სერვერის ფაილები მდებარეობს ამ ფოლდერში:
   ${folderLine}

   შეისწავლე მხოლოდ საჯარო სათამაშო ინფორმაცია:
   ${topics}

   უსაფრთხოება (მკაცრი წესი): არასდროს წაიკითხო და არ გააგზავნო პაროლები, .env ფაილები, ტოკენები, ბაზის/RCON გასაღებები, მოთამაშეთა პირადი მონაცემები ან სერვერის დახურული კოდი.

3. დაალაგე ყველაფერი გამართული ქართულით სქემის მიხედვით (მაქსიმუმ 6 მთავარი კატეგორია, მოკლე ახსნებითა და „რა ვქნა?“ სიტუაციებით) და გააგზავნე POST მოთხოვნით:
   URL: https://www.jamer.live/api/server-intake
   Header: X-Intake-Key: ${apiKey}
   Content-Type: application/json

4. გაგზავნის შემდეგ მომწერე მოკლე პასუხი: რამდენი კატეგორია, გაიდი და „რა ვქნა?“ სიტუაცია აიტვირთა.`;
}

export function getIntakeSchema(gameRaw = "gta5rp") {
  const game = String(gameRaw || "gta5rp").toLowerCase() === "minecraft" ? "minecraft" : "gta5rp";
  const isMc = game === "minecraft";

  return {
    ok: true,
    version: 1,
    game,
    submit_endpoint: "https://www.jamer.live/api/server-intake",
    method: "POST",
    auth_header: "X-Intake-Key: <ONE_TIME_KEY>",
    language: "ka (Georgian — clear, natural Georgian for players)",
    security_rules: [
      "NEVER read or include .env, secrets, passwords, API tokens, RCON passwords, database credentials, private keys, or player IPs/logs.",
      "NEVER modify or install anything in the server owner's folder — read-only inspection only.",
      "Extract ONLY public gameplay mechanics, rules, commands, factions/classes, items/bosses, economy, and player help info.",
    ],
    limits: {
      max_categories: 6,
      max_docs: 60,
      max_advice: 40,
      max_doc_body_chars: 12000,
    },
    payload_schema: {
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
    example_payload: isMc
      ? {
          server: {
            name: "ExampleCraft",
            game: "minecraft",
            ip: "play.examplecraft.ge",
            version: "Java 1.20.4",
            tagline: "ქართული Minecraft Survival სერვერი კლასებით, ბოსებით და ეკონომიკით",
            discordUrl: "https://discord.gg/example",
          },
          categories: [
            {
              id: "start",
              icon: "🌐",
              title: "დაწყება & წესები",
              desc: "შესვლის ინსტრუქცია, კომანდები და წესები",
              overviewSpeech: "აქ ნახავ სერვერზე შემოსვლის ინსტრუქციას და მთავარ წესებს.",
            },
          ],
          docs: [
            {
              title: "სერვერის წესები და კომანდები",
              category: "დაწყება & წესები",
              subcategory: "წესები",
              summary: "ჩეთები და ბაგების გამოყენება აკრძალულია; მთავარი კომანდებია /spawn, /home, /tpa.",
              bullets: ["აკრძალულია X-Ray და KillAura", "მიწის დაცვა ხდება ოქროს ნიჩბით"],
              body: "1. ჩეთების გამოყენება — სამუდამო ბანი.\n2. /spawn — მთავარ მოედანზე დაბრუნება.",
            },
          ],
          advice: [
            {
              title: "როგორ დავიწყო თამაში და დავიცვა სახლი?",
              role: "start",
              tag: "დაწყება",
              summary: "შემოსვლისთანავე გამოიყენე /kit start და დაიცავი ტერიტორია ოქროს ნიჩბით.",
              bullets: ["შედი IP-ით play.examplecraft.ge", "ჩაწერე /kit start", "მონიშნე 2 კუთხე ოქროს ნიჩბით"],
            },
          ],
        }
      : {
          server: {
            name: "Example RP Georgia",
            game: "gta5rp",
            ip: "connect rp.example.ge",
            version: "FiveM / RAGE:MP",
            tagline: "ქართული GTA 5 Roleplay სერვერი",
            discordUrl: "https://discord.gg/example",
          },
          categories: [
            {
              id: "rules",
              icon: "📜",
              title: "პროექტის RP წესები",
              desc: "DM/VDM/PG, მწვანე ზონები და სანქციები",
              overviewSpeech: "აქ თავმოყრილია სერვერის მთავარი RP წესები და აკრძალვები.",
            },
          ],
          docs: [
            {
              title: "ძირითადი RP წესები",
              category: "პროექტის RP წესები",
              subcategory: "ძირითადი",
              summary: "აკრძალულია უმიზეზო მკვლელობა (DM), მანქანით გატანა (VDM) და თამაშიდან გასვლა (Combat Log).",
              bullets: ["DM — 120 წთ დემორგანი", "Combat Log — Warn / ბანი"],
              body: "მუხლი 1: Deathmatch (DM) — უმიზეზო სროლა ან მკვლელობა აკრძალულია.",
            },
          ],
          advice: [
            {
              title: "პოლიციამ გამაჩერა — რა უფლებები მაქვს?",
              role: "citizen",
              tag: "პოლიცია",
              summary: "პოლიციელმა უნდა წარმოგიდგინოს საბუთი და აგიხსნას გაჩერების მიზეზი.",
              bullets: ["მოითხოვე მიზეზი და სამსახურებრივი ნომერი", "დაკავებისას გაქვს ადვოკატის უფლება"],
            },
          ],
        },
  };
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
  if (r.status === 404) return { store: { version: 1, updatedAt: null, keys: [], submissions: [] }, sha: null };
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
    const gameLabel = sub.server.game === "minecraft" ? "⚔️ Minecraft" : sub.server.game === "gta5rp" ? "🚔 GTA 5 RP" : "🎮 სხვა";
    const embed = {
      title: `📥 ახალი სერვერის ინფორმაცია მზადაა — ${sub.server.name}!`,
      description: [
        `**თამაში:** ${gameLabel}`,
        sub.server.ip ? `**IP:** \`${sub.server.ip}\`` : "",
        sub.server.version ? `**ვერსია:** ${sub.server.version}` : "",
        sub.server.tagline ? `**აღწერა:** ${sub.server.tagline}` : "",
        `\n📊 **შეგროვდა:** ${sub.counts.categories} კატეგორია · ${sub.counts.docs} გაიდი/წესი · ${sub.counts.advice} „რა ვქნა?“ რჩევა`,
        `\n✅ მონაცემები შენახულია ადმინ პანელში (\`/paneloba.html\` → **📥 სერვერების მიღება**). შეგიძლია დაამატო საიტზე!`,
      ].filter(Boolean).join("\n"),
      color: 0x2EE6D6,
      footer: { text: `ჯamerRP Intake API • ID: ${sub.id}` },
    };
    const r = await fetch(cfg.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "🔔 **ახალი სერვერი მზადაა საიტზე დასამატებლად!**", embeds: [embed] }),
    });
    return r.ok;
  } catch {
    return false;
  }
}
