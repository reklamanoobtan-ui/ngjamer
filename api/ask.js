// Vercel Serverless Function: /api/ask
// Grounded NG Georgia Q&A with multi-key rotation & in-memory LRU cache.

const MAX_CACHE = 500;
const answerCache = new Map(); // cacheKey -> { summary, bullets, speech, model, ts }
const deadKeys = new Map(); // key -> { reason, until }

function getApiKeys() {
  const raw = [
    process.env.AI_API_KEYS || "",
    process.env.AI_API_KEY || "",
    process.env.SAMBANOVA_API_KEY || "",
    process.env.DEEPSEEK_API_KEY || "",
  ]
    .filter(Boolean)
    .join(",");
  const seen = new Set();
  const keys = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const k = part.trim();
    if (k && !seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }
  return keys;
}

function normalizeQuestion(q) {
  return String(q || "")
    .toLowerCase()
    .replace(/[?!.,:;"'„“«»()[\]{}—–\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cacheGet(key) {
  if (!answerCache.has(key)) return null;
  const val = answerCache.get(key);
  answerCache.delete(key);
  answerCache.set(key, val);
  return val;
}

function cacheSet(key, val) {
  if (answerCache.has(key)) answerCache.delete(key);
  answerCache.set(key, val);
  while (answerCache.size > MAX_CACHE) {
    const oldest = answerCache.keys().next().value;
    answerCache.delete(oldest);
  }
}

function resolveProvider(entry) {
  if (entry.includes("|")) {
    const parts = entry.split("|");
    if (parts.length >= 3) {
      return {
        name: "custom",
        url: parts[0].trim(),
        model: parts[1].trim(),
        key: parts.slice(2).join("|").trim(),
      };
    }
    if (parts.length === 2) {
      return {
        name: "custom",
        url: process.env.AI_API_URL || "https://api.z.ai/api/paas/v4/chat/completions",
        model: parts[0].trim(),
        key: parts[1].trim(),
      };
    }
  }
  if (entry.startsWith("sk-")) {
    return {
      name: "deepseek",
      url: process.env.AI_DEEPSEEK_URL || "https://api.deepseek.com/chat/completions",
      model: process.env.AI_DEEPSEEK_MODEL || "deepseek-chat",
      key: entry,
    };
  }
  return {
    name: "sambanova",
    url: process.env.AI_API_URL || "https://api.sambanova.ai/v1/chat/completions",
    model: process.env.AI_MODEL || "gemma-4-31B-it",
    key: entry,
  };
}

function buildMessages(question, excerpts, adviceContext) {
  const sys = [
    "შენ ხარ NG Georgia (GTA 5 RP — ge-gta.com) კანონებისა და წესების ქართული ასისტენტი.",
    "მკაცრი წესები:",
    "1) უპასუხე მხოლოდ ქართულ ენაზე, მარტივად, გასაგებად და მოკლედ.",
    "2) დაეყრდენი მხოლოდ ქვემოთ მოცემულ NG Georgia-ს ოფიციალურ ამონარიდებს (და არჩეულ „რა ვქნა?“ რჩევას). არ გამოიგონო მუხლები, ჯარიმები, ვადები ან სხვა სერვერის წესები.",
    "3) თუ მოცემულ ტექსტში პასუხი არ არის, გულწრფელად დაწერე, რომ მოცემულ ამონარიდებში ეს დეტალი არ წერია.",
    "4) აუცილებლად მიუთითე შესაბამისი დოკუმენტი და მუხლი, თუ ტექსტში ჩანს.",
    '5) დააბრუნე მხოლოდ სუფთა JSON ამ ფორმატით: {"summary":"მოკლე მთავარი პასუხი 1-2 წინადადებით","bullets":["პუნქტი 1","პუნქტი 2"],"speech":"მარტივი სასაუბრო ტექსტი ხმამაღლა წასაკითხად"}',
  ].join("\n");

  const parts = [];
  if (adviceContext && adviceContext.title) {
    parts.push(`მიმდინარე „რა ვქნა?“ თემა: ${adviceContext.title}`);
    if (adviceContext.summary) parts.push(`მოკლე აზრი: ${adviceContext.summary}`);
    if (Array.isArray(adviceContext.bullets) && adviceContext.bullets.length) {
      parts.push("თემის პუნქტები:\n" + adviceContext.bullets.slice(0, 6).join("\n"));
    }
  }
  if (Array.isArray(excerpts) && excerpts.length) {
    const exText = excerpts
      .slice(0, 6)
      .map((e, i) => `[${i + 1}] ${e.docTitle || ""}${e.heading ? " — " + e.heading : ""}\n${String(e.text || "").slice(0, 900)}`)
      .join("\n\n");
    parts.push("NG Georgia-ს ოფიციალური ამონარიდები:\n" + exText);
  }
  parts.push(`მომხმარებლის კითხვა: ${question}`);

  return [
    { role: "system", content: sys },
    { role: "user", content: parts.join("\n\n") },
  ];
}

function parseAiReply(rawText) {
  const cleaned = String(rawText || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj.summary === "string") {
      return {
        summary: obj.summary.trim(),
        bullets: Array.isArray(obj.bullets) ? obj.bullets.map((b) => String(b).trim()).filter(Boolean).slice(0, 5) : [],
        speech: (obj.speech && String(obj.speech).trim()) || obj.summary.trim(),
      };
    }
  } catch {
    // Fallback to plain text
  }
  const lines = cleaned.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return {
    summary: lines[0] || cleaned,
    bullets: lines.slice(1, 5),
    speech: cleaned,
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const question = String(body.question || "").trim();
  const excerpts = Array.isArray(body.excerpts) ? body.excerpts : [];
  const adviceContext = body.adviceContext || null;
  if (!question) {
    return res.status(400).json({ ok: false, error: "Empty question" });
  }

  const ctxId = (adviceContext && adviceContext.id) ? adviceContext.id : "global";
  const cKey = `${ctxId}::${normalizeQuestion(question)}`;
  const cached = cacheGet(cKey);
  if (cached) {
    return res.status(200).json({ ok: true, ...cached, cached: true });
  }

  const keys = getApiKeys();
  if (!keys.length) {
    return res.status(200).json({ ok: false, fallback: true, error: "AI_API_KEYS not configured" });
  }

  const now = Date.now();
  const messages = buildMessages(question, excerpts, adviceContext);
  let lastError = "All keys failed";

  for (let i = 0; i < keys.length; i++) {
    const prov = resolveProvider(keys[i]);
    const key = prov.key;
    const dead = deadKeys.get(key);
    if (dead && dead.until > now) continue;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 22000);
      const r = await fetch(prov.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: prov.model,
          messages,
          temperature: 0.2,
          max_tokens: 2000,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
        const cooldownMs = r.status === 429 ? 5 * 60 * 1000 : 60 * 60 * 1000;
        deadKeys.set(key, { reason: `HTTP ${r.status}`, until: now + cooldownMs });
        lastError = `Key #${i + 1} (${prov.name}) HTTP ${r.status}`;
        continue;
      }

      if (!r.ok) {
        lastError = `Key #${i + 1} (${prov.name}) HTTP ${r.status}`;
        continue;
      }

      const data = await r.json();
      const msg = data?.choices?.[0]?.message || {};
      const rawContent = (msg.content || msg.reasoning_content || "").trim();
      if (!rawContent) {
        lastError = `Key #${i + 1} empty response`;
        continue;
      }

      const parsed = parseAiReply(rawContent);
      const result = {
        ...parsed,
        provider: prov.name,
        model: prov.model,
        keyIndex: i + 1,
        ts: now,
      };
      cacheSet(cKey, result);
      return res.status(200).json({ ok: true, ...result, cached: false });
    } catch (err) {
      lastError = `Key #${i + 1}: ${err?.message || "request error"}`;
    }
  }

  return res.status(200).json({ ok: false, fallback: true, error: lastError });
}
