// Vercel Serverless Function: /api/ask
// Grounded NG Georgia Q&A with taught Q&A priority, multi-key rotation & in-memory LRU cache.

import fs from "node:fs";
import path from "node:path";
import { readHotAnswersStore, matchHotPreparedAnswer, cleanClusterQuery } from "./_analytics.js";

const MAX_CACHE = 500;
const answerCache = new Map(); // cacheKey -> { summary, bullets, speech, model, ts }
const deadKeys = new Map(); // key -> { reason, until }

function loadTaughtQa() {
  const candidates = [
    new URL("../taught_qa.json", import.meta.url),
    path.join(process.cwd(), "taught_qa.json"),
  ];
  for (const p of candidates) {
    try {
      const raw = fs.readFileSync(p, "utf8");
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.items)) return data.items;
    } catch {
      // Try next path
    }
  }
  return [];
}

function tokenizeQa(text) {
  return normalizeQuestion(text)
    .split(" ")
    .filter((t) => t.length >= 3);
}

function matchTaughtQa(ctxId, question) {
  const items = loadTaughtQa();
  if (!items.length) return null;
  const normQ = normalizeQuestion(question);
  if (!normQ) return null;

  for (const it of items) {
    if (it.ctxId && it.ctxId !== "global" && it.ctxId !== ctxId) continue;
    if (normalizeQuestion(it.question) === normQ) return it;
    if (Array.isArray(it.aliases)) {
      for (const al of it.aliases) {
        if (normalizeQuestion(al) === normQ) return it;
      }
    }
  }

  const qToks = new Set(tokenizeQa(normQ));
  if (qToks.size < 2) return null;
  let best = null;
  let bestScore = 0;
  for (const it of items) {
    if (it.ctxId && it.ctxId !== "global" && it.ctxId !== ctxId) continue;
    const pToks = new Set(tokenizeQa(it.question));
    if (!pToks.size) continue;
    let inter = 0;
    for (const t of qToks) if (pToks.has(t)) inter++;
    const jaccard = inter / (qToks.size + pToks.size - inter);
    if (jaccard >= 0.78 && jaccard > bestScore) {
      bestScore = jaccard;
      best = it;
    }
  }
  return best;
}

const ANALYSIS_NOTE = "ℹ️ შეჯამება NG Georgia-ს ოფიციალური კანონების ბაზიდან (AI დამხმარე).";
const ANALYSIS_NOTE_SPEECH = "";

function tokenOverlapScore(aTokens, bTokens) {
  const q = new Set(aTokens);
  const p = new Set(bTokens);
  if (!q.size || !p.size) return 0;
  let inter = 0;
  for (const t of q) {
    for (const u of p) {
      const n = Math.min(5, t.length, u.length);
      if (n >= 3 && t.slice(0, n) === u.slice(0, n)) {
        inter++;
        break;
      }
    }
  }
  const minSize = Math.min(q.size, p.size);
  const union = q.size + p.size - inter;
  return Math.max(inter / minSize, inter / union);
}

function findRelatedTaught(ctxId, question, limit = 3) {
  const items = loadTaughtQa();
  if (!items.length) return [];
  const qToks = tokenizeQa(question);
  if (qToks.length < 2) return [];
  const scored = [];
  for (const it of items) {
    if (it.ctxId && it.ctxId !== "global" && it.ctxId !== ctxId) continue;
    const variants = [it.question, ...(Array.isArray(it.aliases) ? it.aliases : [])].filter(Boolean);
    let best = 0;
    for (const v of variants) {
      const score = tokenOverlapScore(qToks, tokenizeQa(v));
      if (score > best) best = score;
    }
    if (best >= 0.34) scored.push({ it, score: best });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.it);
}

const PREFERRED_DEPLOY_MODEL = (process.env.AI_DEPLOY_MODEL || "deepseek-ai/deepseek-v4.1-flash-1214").trim();
const FALLBACK_DEPLOY_MODEL = "zai-org/glm-5.3-flash";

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
  const pushUnique = (k) => {
    if (k && !seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  };
  for (const part of raw.split(/[\s,;]+/)) {
    const k = part.trim();
    if (!k) continue;
    const segs = k.split("|");
    if (segs.length >= 3 && /api\.deploy\.com/i.test(segs[0])) {
      const url = segs[0].trim();
      const origModel = segs[1].trim();
      const secret = segs.slice(2).join("|").trim();
      if (PREFERRED_DEPLOY_MODEL) {
        pushUnique(`${url}|${PREFERRED_DEPLOY_MODEL}|${secret}`);
      }
      pushUnique(`${url}|${origModel}|${secret}`);
      if (origModel !== FALLBACK_DEPLOY_MODEL && PREFERRED_DEPLOY_MODEL !== FALLBACK_DEPLOY_MODEL) {
        pushUnique(`${url}|${FALLBACK_DEPLOY_MODEL}|${secret}`);
      }
      continue;
    }
    pushUnique(k);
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

function buildMessages(question, excerpts, adviceContext, chatHistory = [], taughtRefs = []) {
  const sys = [
    "შენ ხარ NG Georgia (GTA 5 RP — ge-gta.com) კანონებისა და წესების ასისტენტი.",
    "მთავარი წესები:",
    "1) უპასუხე მხოლოდ ქართულად, მოკლედ, ადამიანურად და ლოგიკურად. აკრძალულია ინგლისურად ფიქრის, reasoning-ის ან thinking-ის ( thinking, Thinking Process, reasoning) გამოჩენა.",
    "2) დაეყრდენი მხოლოდ ქვემოთ მოცემულ NG Georgia-ის ოფიციალურ ამონარიდებს (და არსებულ კონტექსტს). არ გამოიგონო წესები, ზონები, დრო ან სხვა დეტალები წესებიდან. გაითვალისწინე ქართული/ლათინური ეკვივალენტები (მაგ: ტენკოდები = ten-კოდები / 10-კოდები, აირდროპი = AirDrop, ნონრპ = NonRP, გრინზონა = Green Zone, დრესკოდი = დრეს-კოდი, ბადლიდერი = Bad-Leader) — თუ პასუხი ამონარიდებში წერია, სრულად და ზუსტად გადმოეცი.",
    "3) თუ პასუხი გაურკვეველია, პირდაპირ თქვი რა აკლია, მაგრამ რაც ამონარიდებიდან ჩანს არ გამოტოვო.",
    "4) პასუხში არ დაწერო 'შემოწმებული ფაქტები:', 'დოკუმენტი:', 'წყარო:' ან მსგავსი მეტა-ლეიბლები. მომხმარებელს მიეცი მხოლოდ პასუხი.",
    "5) ეს არის ჩათი: გაითვალისწინე წინა შეტყობინებები და მომხმარებლის გაგრძელებული კითხვა წინა კონტექსტიდან.",
    '6) დააბრუნე მხოლოდ სუფთა JSON ამ ფორმატით: {"summary":"მოკლე მთავარი პასუხი 1-2 წინადადებით","bullets":["პუნქტი 1","პუნქტი 2"],"speech":"მარტივი გასაგები ტექსტი ხმამაღლა წასაკითხად"}',
    "7) შეგიძლია ადმინისტრაციის მიერ ნასწავლი პასუხები მოარგო მსგავს კითხვებს და, საჭიროებისამებრ, ოფიციალურ ამონარიდებთან ერთად დაასკვნა ახალი პასუხი. აკრძალულია კონკრეტული ციფრების, ვადების ან წესების გამოგონება, რომლებიც არც ამონარიდებშია და არც ნასწავლ პასუხებში.",
    "8) მომხმარებელი ხშირად გეკითხება ქართული მიკროფონით, ამიტომ სიტყვები შეიძლება ოდნავ დამახინჯებული იყოს (მაგ: 'დავიჯერე კრიმინალი' = 'დავიჭირე კრიმინალი', 'ბუხრები' = 'მუხლები', 'არარეგალური' = 'არალეგალური', 'იცენზე' = 'ლიცენზია') — მიხვდი კონტექსტით და ბუნებრივად უპასუხე.",
    "9) პასუხის სიგრძე მოარგე მომხმარებლის თხოვნას: თუ ითხოვს 'მარტო მუხლები', 'მოკლედ' ან 'მხოლოდ მუხლი და ვადა', მიეცი მხოლოდ ზუსტი მუხლის ნომრები და წუთები/ჯარიმა ზედმეტი ახსნის გარეშე; თუ ითხოვს 'მეტი განმარტება', 'დეტალურად' ან 'რატომ', მაშინ ჩაუღრმავდი დეტალურ ნაბიჯ-ნაბიჯ ახსნას; სხვა შემთხვევაში თავიდანვე დაასახელე ზუსტი მუხლი/ვადა და მოკლედ აუხსენი.",
  ].join("\n");

  const parts = [];
  if (adviceContext && adviceContext.title) {
    parts.push(`მიმდინარე კონტექსტი: ${adviceContext.title}`);
    if (adviceContext.summary) parts.push(`მოკლე კონტექსტი: ${adviceContext.summary}`);
    if (Array.isArray(adviceContext.bullets) && adviceContext.bullets.length) {
      parts.push("კონტექსტის პუნქტები:\n" + adviceContext.bullets.slice(0, 6).join("\n"));
    }
  }
  if (Array.isArray(excerpts) && excerpts.length) {
    const exText = excerpts
      .slice(0, 6)
      .map((e, i) => `[${i + 1}] ${e.docTitle || ""}${e.heading ? " — " + e.heading : ""}\n${String(e.text || "").slice(0, 1600)}`)
      .join("\n\n");
    parts.push("NG Georgia-ის ოფიციალური ამონარიდები:\n" + exText);
  }
  if (Array.isArray(taughtRefs) && taughtRefs.length) {
    const t = taughtRefs
      .slice(0, 3)
      .map((it, i) => `[T${i + 1}] კითხვა: ${it.question}\nპასუხი: ${String(it.summary || "").slice(0, 700)}`)
      .join("\n\n");
    parts.push(
      "ადმინისტრაციის მიერ ნასწავლი მსგავსი პასუხები (გამოიყენე როგორც სანდო მინიშნება; თუ კითხვა ოდნავ განსხვავებულია, მოარგე და საჭიროებისამებრ შეაერთე ოფიციალურ ამონაწერთან; ნუ გამოიგონებ):\n" + t
    );
  }
  if (Array.isArray(chatHistory) && chatHistory.length) {
    const hist = chatHistory
      .slice(-8)
      .map((m) => `${m.role === "assistant" ? "ბოტი" : "მომხმარებელი"}: ${String(m.text || "").slice(0, 500)}`)
      .join("\n");
    if (hist) parts.push("წინა საუბრის ისტორია:\n" + hist);
  }
  parts.push(`მომხმარებლის კითხვა: ${question}`);

  return [
    { role: "system", content: sys },
    { role: "user", content: parts.join("\n\n") },
  ];
}

function stripThinking(text) {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<\/?think>/gi, "")
    .trim();
}

function looksLikeEnglishReasoning(text) {
  const s = String(text || "").trim();
  if (!s) return true;
  if (/^(Thinking Process:|The user is asking|Let's check|Step \d+:)/i.test(s)) return true;
  const georgianChars = (s.match(/[\u10A0-\u10FF]/g) || []).length;
  const latinChars = (s.match(/[A-Za-z]/g) || []).length;
  return latinChars > 40 && georgianChars < 10;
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

function parseAiJsonLoose(raw) {
  const cleaned = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!cleaned) return null;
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
  return null;
}

function extractAiFields(text) {
  const src = String(text || "");
  if (!src.includes('"summary"')) return null;
  const unesc = (v) => String(v)
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, " ")
    .replace(/\\"/g, '"')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const clean = (v) => unesc(v).split(/"\s*,\s*"|"\s*}\s*$/)[0].trim();
  const grab = (key) => {
    const m = src.match(new RegExp('"' + key + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)(?:"|$)'));
    return m ? clean(m[1]) : "";
  };
  const summary = grab("summary");
  const speech = grab("speech");
  const bulletsBlock = src.match(/"bullets"\s*:\s*\[([\s\S]*?)(?:\]|$)/);
  const bullets = bulletsBlock
    ? Array.from(bulletsBlock[1].matchAll(/"((?:[^"\\]|\\.)*)(?:"|$)/g)).map((m) => clean(m[1])).filter(Boolean).slice(0, 5)
    : [];
  if (!summary && !bullets.length) return null;
  return { summary: summary || bullets[0], bullets, speech: speech || summary || bullets[0] };
}

function parseAiReply(rawText) {
  const withoutThink = stripThinking(rawText);
  const cleaned = withoutThink.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  const obj = parseAiJsonLoose(cleaned);
  if (obj && typeof obj.summary === "string" && obj.summary.trim()) {
    const summary = stripThinking(obj.summary);
    if (!looksLikeEnglishReasoning(summary)) {
      return {
        summary,
        bullets: Array.isArray(obj.bullets)
          ? obj.bullets.map((b) => stripThinking(String(b))).filter((b) => b && !looksLikeEnglishReasoning(b)).slice(0, 5)
          : [],
        speech: stripThinking(obj.speech) || summary,
      };
    }
    return null;
  }

  // Truncated or slightly broken JSON: pull fields out manually so raw JSON never reaches the user.
  const fields = extractAiFields(cleaned);
  if (fields && fields.summary && !looksLikeEnglishReasoning(fields.summary)) {
    return {
      summary: fields.summary,
      bullets: fields.bullets.filter((b) => !looksLikeEnglishReasoning(b)),
      speech: fields.speech || fields.summary,
    };
  }

  if (looksLikeEnglishReasoning(cleaned)) return null;
  if (/^\s*\{/.test(cleaned) || cleaned.includes('"summary"')) return null; // never show raw JSON

  const lines = cleaned.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return {
    summary: lines[0] || cleaned,
    bullets: lines.slice(1, 5),
    speech: lines.join(" "),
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
  const taughtOnly = Boolean(body.taughtOnly);
  const chatHistory = Array.isArray(body.chatHistory) ? body.chatHistory : [];
function isGreetingMessage(raw) {
  const cleaned = String(raw || "")
    .toLowerCase()
    .replace(/[!?.,…:;()\[\]{}"'«»~`@#$%^&*+=<>\/\\|_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length > 42) return false;
  const GREET_PHRASES = [
    "როგორ ხარ", "როგორ ხართ", "რას შვები", "რას შვრები", "რა ხდება",
    "დილა მშვიდობის", "დილა მშვიდობისა", "საღამო მშვიდობის", "საღამო მშვიდობისა",
    "rogor xar", "rogor khar", "ras shvebi", "ra xdeba", "ra khdeba",
  ];
  if (GREET_PHRASES.some((p) => cleaned === p || cleaned.startsWith(p + " "))) return true;
  const words = cleaned.split(" ");
  if (words.length > 4) return false;
  const GREET_WORDS = new Set([
    "ზდ", "ზდაროვა", "ზდაროვ", "ზდარ",
    "გამარჯობა", "გამარჯობათ", "გაუმარჯოს", "გამარჯობ",
    "სალამი", "სალამ", "პრივეტ", "პრივეტები",
    "ჰეი", "ჰაი", "ჰელოუ", "ჰელო",
    "zd", "zdarova", "zdarov", "zdar",
    "gamarjoba", "gamarjobat", "gaumarjos", "salami", "salam", "privet",
    "hi", "hey", "hello", "yo", "sup", "wassup", "hola", "qq", "ku",
  ]);
  const FILLER_WORDS = new Set([
    "ბოტ", "ბოტო", "ბოტი", "ძმა", "ძმაო", "ბრატ", "მეგობარო", "ყველას", "ხალხო", "ბიჭებო", "გიორგი", "ეკა",
    "bot", "boto", "dzma", "dzmao", "brat", "bro", "all", "giorgi", "eka", "jamer",
  ]);
  let hasGreet = false;
  for (const w of words) {
    const sq = w.replace(/(.)\1+/g, "$1");
    if (GREET_WORDS.has(w) || GREET_WORDS.has(sq)) { hasGreet = true; continue; }
    if (FILLER_WORDS.has(w)) continue;
    return false;
  }
  return hasGreet;
}

  if (!question) {
    return res.status(400).json({ ok: false, error: "Empty question" });
  }

  if (isGreetingMessage(question)) {
    const summary = "გამარჯობა! მე ვარ jamer.live-ის AI ასისტენტი NG Georgia-ს (GTA 5 RP) სერვერისთვის — მარტივად აგიხსნი და გაგიხმოვანებ ნებისმიერ კანონს, მუხლსა და RP სიტუაციას.";
    return res.status(200).json({
      ok: true,
      summary,
      bullets: [
        "⚖️ სრული ბაზა: 96 ოფიციალური კანონი, კოდექსი, ფრაქციის წესდება და პროექტის RP წესი.",
        "🧭 „რა ვქნა?“ რჩევები: სწრაფი ნაბიჯ-ნაბიჯ პასუხები კრაიმის, ძალოვნებისა და მოქალაქის სიტუაციებზე.",
        "✨ მკითხე ნებისმიერი წესი (მაგ: „პოლიციამ გამაჩერა რა უფლებები მაქვს?“) ან ეწვიე საიტს: https://www.jamer.live/",
      ],
      speech: "გამარჯობა! მე ვარ ჯეიმერ ერპეს ხმოვანი ასისტენტი. აქ შეგიძლია იპოვო და მოისმინო NG Georgia-ს ყველა ოფიციალური კანონი, წესი და პრაქტიკული რჩევები. უბრალოდ მკითხე ნებისმიერი კითხვა!",
      docTitle: "",
      cached: true,
      provider: "greeting",
      model: "builtin",
    });
  }

  const ctxId = (adviceContext && adviceContext.id) ? adviceContext.id : "global";
  const taught = matchTaughtQa(ctxId, question);
  if (taught) {
    return res.status(200).json({
      ok: true,
      summary: taught.summary,
      bullets: Array.isArray(taught.bullets) ? taught.bullets : [],
      speech: taught.speech || taught.summary,
      docTitle: taught.docTitle || "",
      taught: true,
      cached: true,
      provider: "admin-taught",
      model: "taught_qa",
    });
  }
  if (taughtOnly) {
    return res.status(200).json({ ok: false, taught: false });
  }

  // Fast-path: check auto-prepared hot cluster answers (5+ similar questions in last 7 days, auto-pruned if < 5)
  const hasHistory = Array.isArray(chatHistory) && chatHistory.length > 0;
  const wantsSpecificFollowup = hasHistory && !/(მარტო მუხლ|მხოლოდ მუხლ)/.test(cleanClusterQuery(question));
  if (!wantsSpecificFollowup) {
    try {
      const hotStore = await readHotAnswersStore();
      const hotHit = matchHotPreparedAnswer(question, hotStore, "ng");
      if (hotHit && (!excerpts || !excerpts.length || hotHit.shortMode || /(პოლიციელი ვარ|დავიჭირე|სსკ|მირანდ)/.test(cleanClusterQuery(question)))) {
        return res.status(200).json({
          ok: true,
          summary: hotHit.summary,
          bullets: Array.isArray(hotHit.bullets) ? hotHit.bullets : [],
          speech: hotHit.speech || hotHit.summary,
          hotPrepared: true,
          hotClusterId: hotHit.id,
          hotClusterTitle: hotHit.title,
          cached: true,
          provider: "hot-cluster-prepared",
          model: "prepared_fast_answer",
        });
      }
    } catch {
      // Fall through to grounded AI
    }
  }

  const relatedTaught = findRelatedTaught(ctxId, question);

  const cKey = `v2::${ctxId}::${normalizeQuestion(question)}`;
  const cached = cacheGet(cKey);
  if (cached) {
    return res.status(200).json({ ok: true, ...cached, cached: true });
  }

  const keys = getApiKeys();
  if (!keys.length) {
    return res.status(200).json({ ok: false, fallback: true, error: "AI_API_KEYS not configured" });
  }

  const now = Date.now();
  const messages = buildMessages(question, excerpts, adviceContext, chatHistory, relatedTaught);
  let lastError = "All keys failed";

  for (let i = 0; i < keys.length; i++) {
    const prov = resolveProvider(keys[i]);
    const key = prov.key;
    const deadKeyId = `${prov.url}|${prov.model}|${key}`;
    const dead = deadKeys.get(deadKeyId);
    if (dead && dead.until > now) continue;
    const isDeepSeekModel = prov.name === "deepseek" || /deepseek/i.test(prov.model);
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
          ...(!isDeepSeekModel ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429) {
        const cooldownMs = r.status === 429 ? 5 * 60 * 1000 : 60 * 60 * 1000;
        deadKeys.set(deadKeyId, { reason: `HTTP ${r.status}`, until: now + cooldownMs });
        lastError = `Key #${i + 1} (${prov.name}/${prov.model}) HTTP ${r.status}`;
        continue;
      }

      if (!r.ok) {
        lastError = `Key #${i + 1} (${prov.name}) HTTP ${r.status}`;
        continue;
      }

      const data = await r.json();
      const msg = data?.choices?.[0]?.message || {};
      const rawContent = String(msg.content || "").trim();
      if (!rawContent) {
        lastError = `Key #${i + 1} empty content`;
        continue;
      }

      const parsed = parseAiReply(rawContent);
      if (!parsed || !parsed.summary) {
        lastError = `Key #${i + 1} rejected non-Georgian/reasoning reply`;
        continue;
      }
      const baseSummary = String(parsed.summary || "").trim();
      const baseSpeech = String(parsed.speech || baseSummary).trim();
      const result = {
        ...parsed,
        summary: baseSummary ? `${baseSummary}\n\n${ANALYSIS_NOTE}` : baseSummary,
        speech: ANALYSIS_NOTE_SPEECH ? `${baseSpeech} ${ANALYSIS_NOTE_SPEECH}`.trim() : baseSpeech,
        provider: prov.name,
        model: prov.model,
        keyIndex: i + 1,
        ts: now,
        derived: true,
        taughtRefs: relatedTaught.length,
        note: ANALYSIS_NOTE,
      };
      cacheSet(cKey, result);
      return res.status(200).json({ ok: true, ...result, cached: false });
    } catch (err) {
      lastError = `Key #${i + 1}: ${err?.message || "request error"}`;
    }
  }

  return res.status(200).json({ ok: false, fallback: true, error: lastError });
}
