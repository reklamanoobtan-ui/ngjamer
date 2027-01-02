// Vercel Serverless Function: /api/ask
// Grounded NG Georgia Q&A with taught Q&A priority, multi-key rotation & in-memory LRU cache.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { readHotAnswersStore, matchHotPreparedAnswer, cleanClusterQuery, appendChatLogTurn, normalizeChatId, generateChatId } from "./_analytics.js";

const MAX_CACHE = 500;
const answerCache = new Map(); // cacheKey -> { summary, bullets, speech, model, ts }
const planCache = new Map(); // normQ -> { intent, phrases, keywords, docIds, ts }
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

let rpKnowledgeCache = null;

function loadRpKnowledge() {
  if (rpKnowledgeCache !== null) return rpKnowledgeCache;
  const candidates = [
    new URL("../rp_knowledge.json", import.meta.url),
    path.join(process.cwd(), "rp_knowledge.json"),
  ];
  for (const p of candidates) {
    try {
      const raw = fs.readFileSync(p, "utf8");
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.items)) {
        rpKnowledgeCache = data.items;
        return rpKnowledgeCache;
      }
    } catch {
      // Try next path
    }
  }
  rpKnowledgeCache = [];
  return rpKnowledgeCache;
}

const RP_SCENARIO_RE = /(?:\b(?:pg|dm|rdm|mdm|vdm|db|mg|rk|nlr|nrd|nrp|nonrp|swap|loot|gz|fear\s*rp|power\s*gam|leave\s*rp|red\s*zone|green\s*zone|demorgan|gunban|warn|1v2|1v3|1\s*vs\s*[234])\b|პგ|ფაუერგეიმ|ფაუერ\s*გეიმ|ფიარ|ფეარ|დემორგან|დემო\s*ორგან|დემოკან|დემორკან|ვარნ|განბან|ნონრპ|დმ|ნრდ|რკ|ნლრ|მგ|სვაპ|ლუტ|გეტო|წითელ[ია]?\s*ზონ|მწვანე\s*ზონ|გრინ\s*ზონ|ბანდიტ|რიცხობრივ|უმცირესობ|სიცოცხლისთვის\s*შიშ|რა\s*წესი\s*დავარღვი|წესი\s*დავარღვი|დარღვევა\s*არის|ორ[ია]?\s*პოლიც|2\s*პოლიც|სამ[ია]?\s*პოლიც|3\s*პოლიც|თამაშიდან\s*გასვლ|ტრასა)/i;

function isRpRuleScenario(text) {
  return RP_SCENARIO_RE.test(String(text || ""));
}

function matchRpKnowledge(question, chatHistory = [], limit = 4) {
  const items = loadRpKnowledge();
  if (!items.length) return [];
  const histText = Array.isArray(chatHistory)
    ? chatHistory.slice(-2).map((m) => String(m?.text || "")).join(" ")
    : "";
  const combined = `${String(question || "")} ${histText}`.toLowerCase();
  const qLow = String(question || "").toLowerCase();
  const rpQuery = isRpRuleScenario(combined);
  const scored = [];

  for (const it of items) {
    let score = 0;
    const kws = Array.isArray(it.keywords) ? it.keywords : [];
    for (const kw of kws) {
      const k = String(kw || "").trim().toLowerCase();
      if (!k) continue;
      if (qLow.includes(k)) score += k.length >= 4 ? 6 : 4;
      else if (combined.includes(k)) score += 2;
    }
    if (it.id === "rp_ic_vs_ooc_distinction" && rpQuery && score === 0) {
      score += 3;
    }
    if (score > 0) scored.push({ it, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.it);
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

const DEPLOY_API_URL_DEFAULT = "https://api.deploy.com/api/v1/chat/completions";
const DEPLOY_MODEL = "deepseek-ai/deepseek-v4.1-flash-1214";

function getApiKeys() {
  // Single provider: deploy.com with deepseek-ai/deepseek-v4.1-flash-1214 only.
  const raw = String(process.env.AI_API_KEYS || "").trim();
  if (!raw) return [];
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
    if (segs.length >= 3) {
      const url = /api\.deploy\.com/i.test(segs[0]) ? segs[0].trim() : DEPLOY_API_URL_DEFAULT;
      const secret = segs.slice(2).join("|").trim();
      if (secret) pushUnique(`${url}|${DEPLOY_MODEL}|${secret}`);
    } else {
      pushUnique(`${DEPLOY_API_URL_DEFAULT}|${DEPLOY_MODEL}|${k}`);
    }
  }
  return keys;
}

function normalizeQuestion(q) {
  let s = String(q || "")
    .toLowerCase()
    .replace(/[?!.,:;"'„“«»()[\]{}—–\-]/g, " ");
  // Georgian voice/STT and colloquial typo normalization (shared with the client widget).
  s = s
    .replace(/₾/g, "ლ")
    .replace(/სისიხლ/g, "სისხლ")
    .replace(/ბუხრებ|ბუხლებ/g, "მუხლებ")
    .replace(/არარეგალურ|არა\s+რეგალურ|არ\s+რეგალურ/g, "არალეგალურ")
    .replace(/იცენზე|იცენზია|იცენზი/g, "ლიცენზია")
    .replace(/იარაღებიე/g, "იარაღები")
    .replace(/დავიძირე|დავიძი(?=\s|$)/g, "დავიჭირე")
    .replace(/გენისპექც/g, "გენინსპექც")
    .replace(/მინემალ|მიიმალ/g, "მინიმალ")
    .replace(/გადაიკეტ/g, "გადაკეტ")
    .replace(/თავმორჩილებლობ([ა-ჰ]*)/g, "დაუმორჩილებლობ$1")
    .replace(/დავუმორჩი\s*ლეგალობ([ა-ჰ]*)/g, "დაუმორჩილებლობ$1")
    .replace(/(?:დემო\s*ორგან|დემო\s*რგან|დემოკან|დემორკან|დემორღან)([ა-ჰ]*)/g, "დემორგან$1")
    .replace(/(?:non\s+არაფ[ია]\s*კოპ[ია]?|ნონ\s*არაყ[ია]?\s*კოპ[ია]?|ნული\s+rp\s*copy|rp\s*copy|ნოლბეკოპ[ია]?|რინერბეკოპ[ია]?|ნონ\s*-?\s*(?:რპ|ერპე|არპი)\s*კოპ[ია]?)/gi, "nonrp cop");
  if (/(კრიმინალ|ქურდ|ტიპ|კაც|პოლიც|მანქან|გამტაც|მძარცვ|მუხლ|ჩავსვ|დავაკავ|რა ვქნ)/.test(s)) {
    s = s.replace(/დავიჯერე/g, "დავიჭირე");
  }
  const beforeFillers = s;
  s = s.replace(/^(?:(?:კაროჩე|მოკლედ|ანუ|მეთქი|მოუსმინე|გისმენ|ბოტ|ბოტო)[\s,.:;\-]+)+/g, "");
  if (!s) s = beforeFillers;
  return s.replace(/\s+/g, " ").trim();
}

// --- Direct document links (jamer.live/#ng/doc/<docId>[/<chunkId>]) ---

const SITE_BASE_URL = "https://www.jamer.live";

let manifestDocsCache = null;

function loadManifestDocs() {
  if (manifestDocsCache) return manifestDocsCache;
  const candidates = [
    new URL("../manifest.json", import.meta.url),
    path.join(process.cwd(), "manifest.json"),
  ];
  for (const p of candidates) {
    try {
      const data = JSON.parse(fs.readFileSync(p, "utf8"));
      const docs = Array.isArray(data?.documents) ? data.documents : [];
      if (docs.length) {
        manifestDocsCache = docs
          .map((d) => ({
            id: Number(d.global_order) || 0,
            title: String(d.title || ""),
            url: String(d.url || ""),
            href: String(d.href || ""),
            section: String(d.source_section || ""),
            category: String(d.category || ""),
            titleNorm: normalizeQuestion(d.title || ""),
          }))
          .filter((d) => d.id && d.title);
        return manifestDocsCache;
      }
    } catch { /* try next path */ }
  }
  manifestDocsCache = [];
  return manifestDocsCache;
}

function manifestDocById(id) {
  const num = Number(id);
  if (!num) return null;
  return loadManifestDocs().find((d) => d.id === num) || null;
}

function findManifestDocByTitle(title) {
  const norm = normalizeQuestion(title || "");
  if (!norm) return null;
  return loadManifestDocs().find((d) => d.titleNorm === norm) || null;
}

const QUESTION_DOC_EXPANSIONS = [
  [/სსკ/, "სისხლის სამართლის კოდექსი"],
  [/\bssk\b/i, "სისხლის სამართლის კოდექსი"],
  [/ასკ/, "ადმინისტრაციულ სამართალდარღვევათა კოდექსი"],
  [/\bask\b/i, "ადმინისტრაციულ სამართალდარღვევათა კოდექსი"],
  [/სუს/, "სახელმწიფო უსაფრთხოების სამსახური"],
  [/\bssg\b/i, "სახელმწიფო უსაფრთხოების სამსახური"],
  [/სსს/, "სპეციალური საგამოძიებო სამსახური"],
  [/\bsis\b/i, "სპეციალური საგამოძიებო სამსახური"],
  [/სპს/, "სპეციალური პენიტენციური სამსახური"],
  [/\bsps\b/i, "სპეციალური პენიტენციური სამსახური"],
  [/სსდ/, "ჯანდაცვის სასწრაფო სამედიცინო დახმარება"],
  [/\bems\b/i, "ჯანდაცვის სასწრაფო სამედიცინო დახმარება"],
];

function expandQuestionForDocs(question) {
  let q = String(question || "");
  for (const [re, expansion] of QUESTION_DOC_EXPANSIONS) {
    if (re.test(q)) q += " " + expansion;
  }
  return q;
}

const DOC_MATCH_STOPWORDS = new Set([
  "რა", "რას", "როგორ", "როცა", "სად", "რატომ", "ვინ", "თუ", "და", "ან", "ეს", "ის",
  "მე", "შენ", "ჩვენ", "თქვენ", "არის", "ვარ", "ხარ", "მომეცი", "მაჩვენე", "ლინკი",
  "ბმული", "ბმულის", "ლინკის", "გთხოვ", "მინდა", "რომ", "კანონი", "კანონის", "წესი",
  "წესის", "წესები", "წესების", "მუხლი", "მუხლის", "ნომერი", "მაქვს", "უნდა", "როგორი",
  "რამდენი", "რომელი", "მაშინ", "აქ", "ამის", "იმის", "კი", "ხო", "აბა", "პირდაპირი",
  "დამიდე", "მომწერე", "გამომიგზავნე", "ლინკს", "ბმულს", "link", "links", "url",
  "please", "the", "for", "about", "what", "where", "how",
]);

function matchManifestDocs(question, limit = 2) {
  const docs = loadManifestDocs();
  if (!docs.length) return [];
  const normQ = normalizeQuestion(question);
  const tokens = Array.from(
    new Set(
      normalizeQuestion(expandQuestionForDocs(question))
        .split(" ")
        .filter((w) => w.length >= 3 && !DOC_MATCH_STOPWORDS.has(w))
    )
  );
  if (!tokens.length) return [];
  const scored = [];
  for (const doc of docs) {
    const titleToks = doc.titleNorm.split(" ").filter(Boolean);
    let score = 0;
    let matched = 0;
    for (const t of tokens) {
      const pre = t.slice(0, Math.min(6, t.length));
      let hit = false;
      for (const tt of titleToks) {
        if (tt === t) {
          hit = true;
          score += 5;
          break;
        }
        if (pre.length >= 3 && tt.startsWith(pre)) {
          hit = true;
          score += 4;
          break;
        }
        if (t.length >= 4 && tt.length >= 3 && t.startsWith(tt.slice(0, Math.min(5, tt.length)))) {
          hit = true;
          score += 3;
          break;
        }
      }
      if (hit) matched++;
    }
    if (!matched) continue;
    if (tokens.length >= 2 && matched < 2) score -= 1;
    if (normQ && normQ.includes(doc.titleNorm)) score += 8;
    if (score >= 3) scored.push({ doc, score });
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored.length) return [];
  const topScore = scored[0].score;
  return scored
    .filter((x, idx) => idx === 0 || x.score >= topScore * 0.7)
    .slice(0, limit)
    .map((x) => x.doc);
}

const LINK_REQUEST_RE = /(ლინკ|ბმულ|\blink\b|\burl\b|სად ვნახო|სად ვნახოთ|სად ვიხილო|სად მოვძებნო|სად არის|სადაა|მაჩვენე|გამომიგზავნე|პირდაპირი)/i;

function wantsDirectLink(question) {
  return LINK_REQUEST_RE.test(String(question || ""));
}

function buildDirectLink(doc, chunkId, heading) {
  const idPart = encodeURIComponent(String(doc.id));
  return {
    docId: doc.id,
    title: doc.title,
    url: `${SITE_BASE_URL}/#ng/doc/${idPart}`,
    officialUrl: doc.url || "",
    ...(heading ? { heading: String(heading) } : {}),
  };
}

function buildDocLinks(question, excerpts = [], docTitle = "", limit = 2) {
  const byDoc = new Map();
  const add = (doc, chunkId, heading) => {
    if (!doc || !doc.id) return;
    const existing = byDoc.get(doc.id);
    if (existing) {
      if (!existing.chunkId && chunkId) {
        byDoc.set(doc.id, buildDirectLink(doc, chunkId, heading));
      }
      return;
    }
    if (byDoc.size >= limit) return;
    byDoc.set(doc.id, buildDirectLink(doc, chunkId || null, heading || ""));
  };

  if (docTitle) add(findManifestDocByTitle(docTitle), null, "");

  // Only the top two excerpts are trusted for direct links, so loosely related
  // secondary documents don't add noisy extra links.
  for (const e of (Array.isArray(excerpts) ? excerpts.slice(0, 2) : [])) {
    const doc = manifestDocById(e?.docId) || findManifestDocByTitle(e?.docTitle);
    if (!doc) continue;
    add(doc, e?.chunkId || e?.chunk_id || null, e?.heading || "");
  }

  if (!byDoc.size) {
    for (const doc of matchManifestDocs(question, limit)) add(doc, null, "");
  }
  return Array.from(byDoc.values());
}

// --- Lightweight server-side search (used when the client sends no excerpts, e.g. Discord bot) ---

let searchIndexCache = null;

function loadSearchIndex() {
  if (searchIndexCache) return searchIndexCache;
  const candidates = [
    new URL("../ng_search_index.json", import.meta.url),
    path.join(process.cwd(), "ng_search_index.json"),
  ];
  for (const p of candidates) {
    try {
      const data = JSON.parse(fs.readFileSync(p, "utf8"));
      if (Array.isArray(data?.chunks) && data.chunks.length) {
        searchIndexCache = data.chunks.map((row) => ({
          id: String(row?.[0] || ""),
          docId: Number(row?.[1]) || 0,
          heading: String(row?.[2] || ""),
          text: String(row?.[3] || ""),
          headingLow: String(row?.[2] || "").toLowerCase(),
          textLow: String(row?.[3] || "").toLowerCase(),
        }));
        return searchIndexCache;
      }
    } catch { /* try next path */ }
  }
  searchIndexCache = [];
  return searchIndexCache;
}

const SERVER_SEARCH_STOPWORDS = new Set([
  ...DOC_MATCH_STOPWORDS,
  "როგორ", "როდის", "რატომ", "მუშაობს", "ვქნა", "გავაკეთო", "უნდა", "შეიძლება", "არის", "იქნება",
  "მითხარი", "გეკითხები", "კითხვა", "პასუხი", "წესით", "მიხედვით", "შესახებ",
  "სასჯელი", "სასჯელია", "სასჯელს", "სასჯელის",
]);

const SERVER_TOKEN_EXPANSIONS = [
  [/^(ადამიან|კაც|ბიჭ|ხალხ)/, ["თანამშრომელ", "პირ", "მონაწილ", "წევრ"]],
  [/^(ვიდეო|ჩანაწერ)/, ["ვიდეოჩანაწერ", "ვიდეოფიქსაც"]],
  [/^(მანქან|ავტომობილ)/, ["ავტომობილ", "სატრანსპორტო"]],
  [/^(მინიმალ|მინემალ|მიიმალ)/, ["მინიმალ", "რაოდენობ", "ავტომობილ"]],
  [/^(გადაიკეტ|გადასაკეტ|გადაკეტ|გადაჭედ|ჩაკეტ)/, ["გადაკეტვა", "გადაკეტვის", "გადაჭერ"]],
  [/^(ძარცვ|ქურდ|მოპარ|მომიპარ|მომპარ|მოგვიპარ|გამომიპარ)/, ["ძარცვა", "ქურდობა", "მოპარვა", "გატაცება", "ავტომობილ"]],
  [/^(გატაც|მძევ)/, ["გატაცება", "მძევლად", "თავისუფლების"]],
  [/^(დაკავ|დამიჭირ|დაჭირ)/, ["დაკავება", "საპროცესო", "ხელბორკილ"]],
  [/^(თოფ|პისტოლ|ავტომატ|იარაღ|შეიარაღ)/, ["იარაღის", "ცეცხლსასროლი", "შეიარაღ"]],
  [/^(მოკვლ|მოკლა|მკვლელ|მოვკალ|მოკალ|მომკალ)/, ["მკვლელობა", "dm", "სიცოცხლის"]],
  [/^(სროლ|ესროლ)/, ["სროლა", "ცეცხლის", "ხელყოფა", "348"]],
  [/^(პოლიც|პატრულ|ძალოვან)/, ["სამართალდამცავი", "ხელისუფლების", "348", "342", "185"]],
  [/^(თავდასხმ|დაესხ|დამესხ|დაჯახ|შეეჯახ)/, ["ხელყოფა", "წინააღმდეგობის", "348", "342", "187"]],
  [/^(ჯარიმ)/, ["ჯარიმა", "demorgan"]],
  [/^(გაქცევ|გაიქც)/, ["გაქცევა", "დევნა"]],
  [/^(ციხ)/, ["თავისუფლების", "აღკვეთა", "პატიმრობა", "სპს"]],
  [/^(ქურთ|ქურდ)/, ["ქურდობა", "ძარცვა", "მოპარვა"]],
  [/^(დაუმორჩილ|დავემორჩილ|ემორჩილ|დამორჩილ)/, ["დაუმორჩილებლობა", "მორჩილება", "შეურაცხყოფა"]],
  [/^(ბედ|ბად|bad)/i, ["bad-leader", "ცუდი", "პოლიციელის", "ქრთამის", "ბიოგრაფიის", "5.8", "3.11", "1.10", "1.20.1"]],
  [/^(გიარპ|ჯიარპ|grp)/i, ["grp", "გლობალური", "ღონისძიების", "3.3", "6.3", "1.44"]],
  [/^(ფცკ|ეფსიკეი|fck)/i, ["fck", "პერსონაჟის", "სიკვდილი"]],
  [/^(ვეჰბან|ვიბან|vehban)/i, ["vehban", "ტრანსპორტის"]],
  [/^(განბან|გუნბან|gunban)/i, ["gunban", "იარაღის"]],
  [/^(ქრთამ|კორუფცი)/, ["ქრთამის", "1.20.1", "5.8", "bad-leader", "ცუდი"]],
];

const SERVER_ACRONYM_DOCS = { "სსკ": 2, "ssk": 2, "ასკ": 3, "ask": 3 };

let serverVocabCache = null;

function loadServerSearchVocab() {
  if (serverVocabCache) return serverVocabCache;
  const index = loadSearchIndex();
  const docs = loadManifestDocs();
  const words = new Set();
  const df = new Map();
  const addWord = (w) => {
    if (w && /^[ა-ჰ]{4,}$/.test(w)) words.add(w);
  };
  for (const d of docs) {
    for (const w of String(d.titleNorm || "").match(/[ა-ჰ]{4,}/g) || []) addWord(w);
  }
  for (const ch of index) {
    const chunkWords = new Set((ch.headingLow + " " + ch.textLow).match(/[ა-ჰ]{4,}/g) || []);
    for (const w of chunkWords) {
      addWord(w);
      df.set(w, (df.get(w) || 0) + 1);
    }
  }
  const byFirst = new Map();
  for (const w of words) {
    const k = w[0];
    let arr = byFirst.get(k);
    if (!arr) { arr = []; byFirst.set(k, arr); }
    arr.push(w);
  }
  serverVocabCache = { words, byFirst, df, total: Math.max(1, index.length) };
  return serverVocabCache;
}

function editDistanceWithin(a, b, maxDist) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > maxDist) return false;
  let start = 0;
  while (start < la && start < lb && a[start] === b[start]) start++;
  let endA = la - 1, endB = lb - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
  const sa = a.slice(start, endA + 1), sb = b.slice(start, endB + 1);
  if (!sa.length) return sb.length <= maxDist;
  if (!sb.length) return sa.length <= maxDist;
  if (Math.abs(sa.length - sb.length) > maxDist) return false;
  let prev = new Array(sb.length + 1);
  for (let j = 0; j <= sb.length; j++) prev[j] = j;
  for (let i = 1; i <= sa.length; i++) {
    const cur = new Array(sb.length + 1);
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= sb.length; j++) {
      const cost = sa[i - 1] === sb[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxDist) return false;
    prev = cur;
  }
  return prev[sb.length] <= maxDist;
}

function nearestServerVocabWords(tok) {
  const v = loadServerSearchVocab();
  if (!tok || tok.length < 5 || !/^[ა-ჰ]+$/.test(tok) || v.words.has(tok)) return [];
  const arr = v.byFirst.get(tok[0]);
  if (!arr || !arr.length) return [];
  const maxDist = tok.length <= 8 ? 1 : 2;
  const p2 = tok.slice(0, 2);
  const found = [];
  for (const w of arr) {
    if (Math.abs(w.length - tok.length) > maxDist) continue;
    if (w.slice(0, 2) !== p2) continue;
    if (editDistanceWithin(tok, w, maxDist)) {
      found.push(w);
      if (found.length >= 4) break;
    }
  }
  return found;
}

function buildServerSearchTokens(text) {
  const cleaned = String(text || "")
    .replace(/მინემალ|მიიმალ/gi, "მინიმალ")
    .replace(/გადაიკეტ/gi, "გადაკეტ");
  const tokens = Array.from(
    new Set(
      normalizeQuestion(cleaned)
        .split(" ")
        .filter((t) => t.length >= 3 && !SERVER_SEARCH_STOPWORDS.has(t))
    )
  );
  const additions = [];
  for (const t of [...tokens]) {
    for (const [re, extras] of SERVER_TOKEN_EXPANSIONS) {
      if (!re.test(t)) continue;
      for (const e of extras) additions.push(e);
    }
    if (/^[ა-ჰ]{5,}$/.test(t)) {
      for (const cw of nearestServerVocabWords(t)) additions.push(cw);
    }
  }
  for (const a of additions) {
    if (a && !tokens.includes(a)) tokens.push(a);
  }
  return tokens;
}

const ARTICLE_CODE_DOC_IDS = new Set([2, 3, 8]); // 2=სსკ, 3=ასკ, 8=საგზაო კოდექსი

function findServerExcerpts(question, allowedDocIds = null) {
  const index = loadSearchIndex();
  if (!index.length) return [];
  const docs = loadManifestDocs();
  if (!docs.length) return [];
  const docById = new Map(docs.map((d) => [d.id, d]));

  const vocab = loadServerSearchVocab();
  const boostedDocIds = new Set();
  const qNorm = normalizeQuestion(question);
  const qWords = new Set(qNorm.split(" "));
  for (const [k, id] of Object.entries(SERVER_ACRONYM_DOCS)) {
    if (qWords.has(k) && (!allowedDocIds || allowedDocIds.has(id))) boostedDocIds.add(id);
  }
  if (/(დაუმორჩილ|დავემორჩილ|ემორჩილ|დამორჩილ|წინააღმდეგობ)/.test(qNorm)) {
    boostedDocIds.add(3);
    boostedDocIds.add(2);
  }
  const weightFor = (tok) => {
    if (/^\d+(\.\d+)?$/.test(tok)) return 6;
    const dfv = vocab.df.get(tok) || 0;
    if (!dfv) return 3;
    return Math.max(1, Math.min(4, Math.log((vocab.total + 1) / (dfv + 1)) + 1));
  };

  const runSearch = (tokens) => {
    if (!tokens.length) return [];
    const weights = tokens.map(weightFor);
    const scored = [];
    for (const ch of index) {
      if (allowedDocIds && !allowedDocIds.has(ch.docId)) continue;
      const doc = docById.get(ch.docId);
      if (!doc) continue;
      let score = 0;
      let matched = 0;
      let titleMatched = false;
      for (let ti = 0; ti < tokens.length; ti++) {
        const tok = tokens[ti];
        const w = weights[ti];
        const pre = tok.slice(0, Math.min(6, tok.length));
        const inTitle = doc.titleNorm.includes(pre);
        const inHead = ch.headingLow.includes(pre);
        const inText = ch.textLow.includes(pre);
        if (!inTitle && !inHead && !inText) continue;
        matched++;
        if (inTitle) titleMatched = true;
        score += ((inTitle ? 7 : 0) + (inHead ? 6 : 0) + (inText ? 2 : 0)) * w;
        if (tok.length >= 5 && (ch.headingLow.includes(tok) || ch.textLow.includes(tok))) score += 3 * w;
      }
      if (!matched) continue;
      // Rule documents whose title matches the topic are the primary source
      // (e.g. "მომარაგების წესები" for supply questions) — keep them ahead of
      // generic laws that merely repeat the same word.
      if (titleMatched && doc.section === "/rules") score += 5;
      if (isRpRuleScenario(question)) {
        if (doc.section === "/rules") score += 12;
        if (doc.id === 70 || doc.id === 77) score += 8;
      }
      if (boostedDocIds.has(doc.id)) score += 35;
      if (tokens.length >= 2 && matched < 2 && score < 7) continue;
      if (score < 3) continue;
      scored.push({ ch, doc, score });
    }
    return scored;
  };

  // Use the user's own words first; only expand acronyms (სსკ, სსდ...) if the
  // plain query found nothing, so expanded words don't hijack the topic.
  const plainTokens = buildServerSearchTokens(question);
  if (allowedDocIds) {
    for (const m of String(question || "").matchAll(/\b(\d{1,3}(?:\.\d+)?)\b/g)) {
      if (!plainTokens.includes(m[1])) plainTokens.push(m[1]);
    }
  }
  let scored = runSearch(plainTokens);
  if (!scored.length) {
    const expandedTokens = buildServerSearchTokens(expandQuestionForDocs(question));
    if (expandedTokens.join(" ") !== plainTokens.join(" ")) scored = runSearch(expandedTokens);
  }
  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score || a.ch.docId - b.ch.docId);

  const topScore = scored[0].score;
  const topDocId = scored[0].doc.id;
  const picked = [];
  const seenChunks = new Set();
  const toExcerpt = (item) => ({
    docId: item.doc.id,
    chunkId: item.ch.id,
    docTitle: item.doc.title,
    docUrl: item.doc.url,
    heading: item.ch.heading,
    text: item.ch.text,
  });
  const take = (item) => {
    if (picked.length >= 5 || seenChunks.has(item.ch.id)) return;
    seenChunks.add(item.ch.id);
    picked.push(toExcerpt(item));
  };

  // Prefer strongly matching chunks of the best document first, then fill with
  // other high-scoring chunks (never with loosely related noise).
  const minKeep = topScore * 0.45;
  for (const item of scored) {
    if (picked.length >= 5) break;
    if (item.score < minKeep) break;
    if (item.doc.id === topDocId) take(item);
  }
  if (picked.length < 5) {
    for (const item of scored) {
      if (picked.length >= 5) break;
      if (item.score < minKeep) break;
      if (item.doc.id === topDocId) continue;
      take(item);
    }
  }
  return picked;
}

// Cross-document concept & exact clause-number scanner across ALL 3,621 indexed chunks.
// Guarantees that broad questions ("სად არის ნახსენები ბედი?", "GRP რა არის?", "5.8 პუნქტი")
// NEVER miss rules written in English (Bad-Leader, GRP) or Georgian ("ცუდი პოლიციელი").
function findCrossDocConceptExcerpts(question, chatHistory = [], adviceContext = null) {
  const index = loadSearchIndex();
  const docs = loadManifestDocs();
  if (!index.length || !docs.length) return [];
  const docById = new Map(docs.map((d) => [d.id, d]));

  const qRaw = String(question || "");
  const recentHistText = Array.isArray(chatHistory)
    ? chatHistory.slice(-4).map((m) => String(m && m.text || "")).join(" ")
    : "";
  const ctxText = adviceContext
    ? `${adviceContext.title || ""} ${adviceContext.summary || ""}`
    : "";

  const out = [];
  const seen = new Set();
  const pushChunk = (ch) => {
    if (!ch || seen.has(ch.id)) return;
    const doc = docById.get(ch.docId);
    if (!doc) return;
    seen.add(ch.id);
    out.push({
      docId: doc.id,
      chunkId: ch.id,
      docTitle: doc.title,
      docUrl: doc.url,
      heading: ch.heading,
      text: ch.text,
    });
  };

  const scanConceptsOnText = (src) => {
    const before = out.length;
    // 1) NonRP Cop / Non-RP Cop / State functionality abuse (doc 84 rule 1.39 + OOC docs 29/45/52)
    if (/(?:non\s*-?\s*rp\s*cop|non\s+არაფ[ია]\s*კოპ|ნონ\s*არაყ[ია]?\s*კოპ|rp\s*copy|ნონ\s*-?\s*(?:რპ|ერპე|არპი)\s*კოპ|ნოლბეკოპ|რინერბეკოპ|ნონრპ\s*პოლიც|უსაფუძვლო\s+დაკავებ|უმიზეზო[დ]?\s+(?:დაკავ|ხელბორკილ|ძებნ)|სისტემური\s+ფუნქციონალ|ნიღბის\s+ან\s+ჯავშანჟილეტ|ძებნის\s+5\s+ვარსკვლავ|სსდ-?ის\s+შენობის\s+შიგნით|\b1\.39\b)/i.test(src)) {
      // Master state-organization rule 1.39 (Demorgan 60-240 წთ / Warn + 10 concrete examples)
      const stateRule139 = index.find((c) => c.docId === 84 && /(?:^|\s)1\.39\./.test(c.headingLow));
      if (stateRule139) pushChunk(stateRule139);
      // Sanction-bearing OOC NonRP Cop rules first (doc 29 Police, doc 45 SSS, doc 52 SPS — Demorgan 60-180 წთ / Warn)
      for (const ch of index) {
        if (/non\s*-?\s*rp\s*cop/i.test(ch.headingLow + " " + ch.textLow) && /demorgan|სასჯელი/i.test(ch.textLow)) {
          pushChunk(ch);
        }
      }
      for (const ch of index) {
        if (/non\s*-?\s*rp\s*cop/i.test(ch.headingLow + " " + ch.textLow)) {
          pushChunk(ch);
        }
      }
    }

    // 2) Bad-Cop / Bad-Leader / "ცუდი პოლიციელი" / Bad-Biography / Bad-Persona / "ბედი" / "ბედები"
    if (/(?:^|[\s„"'(])(?:ბედ(?:კოპ|ლიდერ|ბიო|პერსონ|რა|ებ|ი|ის)?|ბად(?:კოპ|ლიდერ)|ბეთ\s+პერსონ|bad(?:[-\s]?(?:cop|leader|bio|biography|persona|rp))?|ცუდ[ია]\s+პოლიც)/i.test(src)) {
      for (const ch of index) {
        if (/bad-?leader|bad-?cop|ცუდი პოლიციელ|1\.20\.1\.\s*აკრძალულია ქრთამის აღება/.test(ch.headingLow + " " + ch.textLow)) {
          pushChunk(ch);
        }
      }
      const bioRule = index.find((c) => c.docId === 73 && /1\.1\./.test(c.headingLow));
      if (bioRule) pushChunk(bioRule);
    }

    // 3) GRP / გიარპი / ჯიარპი / გლობალური ღონისძიება
    if (/(?:^|[\s„"'(])(?:grp|გიარპ|ჯიარპ|გი\s+არ\s+პ|ჯი\s+არ\s+პ|გლობალურ[ია]?\s+ღონისძიებ)/i.test(src)) {
      for (const ch of index) {
        if (/\bgrp\b/.test(ch.headingLow + " " + ch.textLow)) {
          pushChunk(ch);
        }
      }
    }

    // 3.5) OOC RP Server Rules & Combat Scenarios (PG / Fear RP / 1v2 / DM / NonRP / Red Zone / Ghetto / GZ / Leave RP)
    const isOocRp = isRpRuleScenario(src);
    if (isOocRp) {
      const pushById = (cid) => {
        const hit = index.find((c) => c.id === cid);
        if (hit) pushChunk(hit);
      };
      if (/(?:\bpg\b|პგ|power\s*gam|ფაუერ|fear\s*rp|ფიარ|ფეარ|1v[234]|1\s*vs\s*[234]|ორ[ია]?\s*პოლიც|2\s*პოლიც|სამ[ია]?\s*პოლიც|3\s*პოლიც|რიცხობრივ|უმცირესობ|სიცოცხლისთვის\s*შიშ|ბანდიტ)/i.test(src)) {
        pushById("70_51"); // 3.3 PG (Demorgan 30-120 წთ)
        pushById("84_21"); // State 1.13 (1 vs 2 only for fully equipped state officers)
        pushById("84_34"); // State 1.25 (solo patrol cannot fight 2+ armed)
        pushById("77_8");  // Red Zone 2.2 (23:00-05:00 PG allowed)
      }
      if (/(?:გეტო|red\s*zone|წითელ[ია]?\s*ზონ|სახიფათო\s*უბან|23:00|05:00)/i.test(src)) {
        pushById("77_7");  // 2.1 Red Zone 23:00-05:00 shoot armed
        pushById("77_8");  // 2.2 Red Zone 23:00-05:00 PG allowed
        pushById("77_9");  // 2.3 Red Zone shoot state w/o warning
        pushById("84_99"); // State 3.5 Police min 3 armed in ghetto
        pushById("84_100");// State 3.5.1 SUS min 2 in ghetto
      }
      if (/(?:green\s*zone|\bgz\b|მწვანე\s*ზონ|გრინ\s*ზონ|ინტერიერ.*გაქცევ|დევნ.*გაქცევ)/i.test(src)) {
        pushById("77_2");
        pushById("77_3");
        pushById("77_5");
        pushById("70_72");
        pushById("70_73");
      }
      if (/(?:\bdm\b|\brdm\b|\bmdm\b|დმ|უმიზეზოდ\s*მოკ|რა\s*წესი\s*დავარღვი|სროლა)/i.test(src)) {
        pushById("70_58"); // 4.1 DM (GunBan 30-360)
      }
      if (/(?:non\s*rp|\bnrp\b|ნონრპ|\bnrd\b|ნრდ|\bdb\b|\bvdm\b|\bswap\b|სვაპ|\bloot\b|ლუტ)/i.test(src)) {
        pushById("70_49"); // 3.1 NonRP
        pushById("70_69"); // 5.1 NRD
        pushById("70_63"); // 4.5 DB
        pushById("70_66"); // 4.8 LOOT RP
        pushById("70_67"); // 4.9 SWAP
      }
      if (/(?:\bmg\b|მგ|\brk\b|რკ|\bnlr\b|ნლრ|leave\s*rp|თამაშიდან\s*გასვლ|თავის\s*არიდებ)/i.test(src)) {
        pushById("70_50"); // 3.2 MG
        pushById("70_52"); // 3.4 RK
        pushById("70_55"); // 3.6 NLR
        pushById("70_77"); // 6.1 Leave RP
        pushById("70_78"); // 6.1.1 Evade RP
      }
      if (/(?:ბანდიტ|კრაიმ|კრიმინალ|ტრასა|ნიღაბ|დრეს)/i.test(src)) {
        pushById("79_2");  // Crime 1.1 dress code
        pushById("79_4");  // Crime 1.3 faction car
        pushById("79_5");  // Crime 1.4 mask outside ghetto
      }
    }

    // 4) Police / Law Enforcement Assault ("პოლიციაზე თავდასხმა" = SSK 348 სიცოცხლის ხელყოფა + SSK 342 წინააღმდეგობა)
    // Do NOT hijack OOC RP-rule questions (PG / Fear RP / Demorgan / Ghetto / Bandit 1v2) into SSK!
    if (!isOocRp && /(?:(?:პოლიც|პატრულ|ძალოვან|სამართალდამც|სუს|გვარდი|სპს|სსს)[ა-ჰ]*[\s\-]+(?:თავდასხმ|დაესხ|ესროლ|სროლ|ცემ|ძალად|დაჯახ|ხელყოფ|წინააღმდეგობ)|(?:თავდასხმ|ესროლ|სროლ|დაჯახ)[ა-ჰ]*[\s\-]+(?:პოლიც|პატრულ|ძალოვან|სამართალდამც))/i.test(src)) {
      for (const cid of ["2_68", "2_64", "2_2"]) {
        const hit = index.find((c) => c.id === cid);
        if (hit) pushChunk(hit);
      }
    }
    return out.length > before;
  };

  // First check the user's current question cleanly (prevents old topic bleed).
  // If it's a pronoun/sanction follow-up (e.g. "მაგის გამო რამდენი ხანია დემორგანი?"), fall back to recent history + context!
  const qNormForScan = normalizeQuestion(qRaw);
  const directMatched = scanConceptsOnText(`${qRaw} ${qNormForScan}`);
  if (!directMatched && (recentHistText || ctxText)) {
    const looksLikeFollowup = /(მაგის|მაგაზე|იმის|ამის|ამაზე|ეგ\s+არი|აი\s+ეგ|წინაზე|წინა\s+კითხვ|რამდენი\s*ხან|რამდენ\s+წუთ|რაოდენობ|რა\s+სასჯელ|სასჯელ|დემორგან|დემო\s*ორგან|დემოკან|დემორკან|ჩამომითვალ|მაგალით|მიზეზ|დარღვევ|ყველა\s+დოკუმენტ|სხვაგან|კიდე|გადახედ|ზუსტად\s*მითხარ|კონკრეტულ|ვად)/.test(`${qRaw} ${qNormForScan}`);
    if (looksLikeFollowup) {
      // Check immediately previous 2 turns first, then broader recent context
      const last2 = Array.isArray(chatHistory) ? chatHistory.slice(-2).map((m) => String(m && m.text || "")).join(" ") : "";
      if (!scanConceptsOnText(last2)) {
        scanConceptsOnText(`${recentHistText} ${ctxText}`);
      }
    }
  }

  // 3) Spoken or typed exact clause numbers (e.g. "5.8", "3.11", "1.20.1", or voice STT "3 5 8-ში" -> 5.8 / 3.5.8)
  const clauseNums = new Set();
  for (const m of qRaw.matchAll(/\b(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)\b/g)) {
    clauseNums.add(m[1]);
  }
  for (const m of qRaw.matchAll(/\b(\d)\s+(\d{1,2})(?:-?ში|\b)/g)) {
    clauseNums.add(`${m[1]}.${m[2]}`);
  }
  if (clauseNums.size) {
    const matchedDocs = matchManifestDocs(qRaw, 3);
    const matchedDocIds = new Set(matchedDocs.map((d) => d.id));
    if (/ლიდერ/.test(qRaw)) matchedDocIds.add(72);
    if (/დაკითხვ/.test(qRaw)) matchedDocIds.add(71);
    if (/სახელმწიფო ორგანიზაცი/.test(qRaw)) matchedDocIds.add(84);
    if (/ბიოგრაფ/.test(qRaw)) matchedDocIds.add(73);
    for (const num of clauseNums) {
      const esc = num.replace(/\./g, "\\.");
      const headRe = new RegExp(`(?:^|\\s|—\\s*)${esc}\\.(?:\\s|$)`);
      // Prefer chunks inside explicitly mentioned doc(s)
      for (const ch of index) {
        if (matchedDocIds.size && !matchedDocIds.has(ch.docId)) continue;
        if (headRe.test(ch.headingLow)) pushChunk(ch);
      }
    }
  }

  // 4) Direct English RP acronym / term scan across all 96 docs when user asks about a Latin term (e.g. FCK, VehBan, Freeshot, Swap, NLR)
  const latinTerms = Array.from(
    new Set(
      (qRaw.match(/\b[A-Za-z][A-Za-z0-9\-]{2,18}\b/g) || [])
        .map((w) => w.toLowerCase())
        .filter((w) => !["the", "and", "for", "gta", "ng", "rp", "link", "url", "bad", "grp", "bot", "jamer"].includes(w))
    )
  );
  if (latinTerms.length && out.length < 6) {
    for (const term of latinTerms.slice(0, 2)) {
      const termRe = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      let addedForTerm = 0;
      for (const ch of index) {
        if (addedForTerm >= 4) break;
        if (termRe.test(ch.headingLow + " " + ch.textLow)) {
          pushChunk(ch);
          addedForTerm++;
        }
      }
    }
  }

  return out.slice(0, 8);
}

let jobsDataCache = null;

function loadJobsData() {
  if (jobsDataCache !== null) return jobsDataCache;
  const candidates = [
    new URL("../jobs_data.js", import.meta.url),
    path.join(process.cwd(), "jobs_data.js"),
  ];
  for (const p of candidates) {
    try {
      const code = fs.readFileSync(p, "utf8");
      const sandbox = { window: {} };
      vm.runInNewContext(code, sandbox, { timeout: 250 });
      if (sandbox.window && sandbox.window.NG_JOBS_DATA && Array.isArray(sandbox.window.NG_JOBS_DATA.jobs)) {
        jobsDataCache = sandbox.window.NG_JOBS_DATA;
        return jobsDataCache;
      }
    } catch { /* try next path */ }
  }
  jobsDataCache = { categories: [], jobs: [] };
  return jobsDataCache;
}

function findJobExcerpts(question) {
  const q = String(question || "").toLowerCase();
  const asksLawArticleOnly = /(მუხლ|ჩავსვ|ციხეშ|სასჯელ|სსკ|ასკ)/.test(q) && !/(სამუშაო|ფული|შემოსავალ|ხელფას|იშოვებ|ქულდაუნ|მაყურებელ|დაზგ|ecu)/i.test(q);
  if (asksLawArticleOnly) return [];
  const wantsJobs = /(სამუშაო|საქმე|ფული|შემოსავალ|ხელფას|იშოვებ|ქულდაუნ|მაყურებელ|კრიმინალებშ|ლეგალურ|გატაცების\s*სამუშაო|სახლების\s*ძარცვ|მწვანე\s*ნარევ|კამერებ|ღამის\s*პეპლ|ecu|დაზგ)/i.test(q);
  if (!wantsJobs) return [];
  const data = loadJobsData();
  const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
  if (!jobs.length) return [];

  const qNorm = normalizeQuestion(q);
  const scored = [];
  for (const job of jobs) {
    const titleNorm = normalizeQuestion(job.title || "");
    const titleToks = titleNorm.split(" ").filter((t) => t.length >= 3);
    let score = 0;
    for (const t of titleToks) {
      if (qNorm.includes(t.slice(0, Math.min(6, t.length)))) score += 10;
    }
    if (job.id === "car_theft" && /მანქან|გატაცებ|გადაცემ|ecu|დაზგ/.test(qNorm)) score += 12;
    if (job.id === "house_robbery" && /სახლ.*ძარცვ|ძარცვ.*სახლ/.test(qNorm)) score += 12;
    if (/ყველა\s*სამუშაო|სამუშაოები|კრიმინალური\s*სამუშაო/.test(qNorm)) score += 4;
    if (score > 0 || (job.ready && /სამუშაო|ფული|შემოსავალ|იშოვებ/.test(qNorm))) {
      scored.push({ job, score: score + (job.ready ? 3 : 0) });
    }
  }
  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4).map(({ job }) => {
    const stepNotes = Array.isArray(job.steps)
      ? job.steps.map((st) => `${st.title}: ${(st.bullets || []).join(" ")}`).join("\n")
      : "";
    const craft = Array.isArray(job.craftTable)
      ? "დაზგის მასალები: " + job.craftTable.map((c) => `${c.name} (${c.cost})`).join(", ")
      : "";
    const text = [
      `სამუშაო: ${job.title} (${job.tag || ""})`,
      `საშუალო ანაზღაურება/შემოსავალი: ${job.payout || "ბაზაში არ არის მითითებული"}`,
      job.cooldown ? `ქულდაუნი: ${job.cooldown}` : "",
      job.team ? `გუნდი: ${job.team}` : "",
      job.summary ? `აღწერა: ${job.summary}` : "",
      craft,
      stepNotes.slice(0, 900),
    ].filter(Boolean).join("\n");
    return {
      docId: null,
      chunkId: `job_${job.id}`,
      docTitle: `NG სამუშაოები — ${job.title}`,
      docUrl: `${SITE_BASE_URL}/#ng/jobs_group/${job.categoryId || "jobs_crime"}`,
      heading: job.title,
      text,
    };
  });
}

function isStrictFormatRequest(question) {
  const s = String(question || "").toLowerCase();
  return /(ტირე|ტირეთ|ტირებით|ტირით|თირე|დაუსვ[აი]?.*ტირ|მიუწერ|მიაწერ|გვერდით\s*(?:მიუწერ|დაუწერ)|ზედმეტი\s*(?:საუბრ|ტექსტ|შესავ|სიტყვ).*გარეშე|საუბრის\s*გარეშე|შესავლის\s*გარეშე|პირდაპირ\s*(?:დამიწერ|ჩამომიწერ|მომწერ)|ფორმატ(?:ით|ში)|სქემატურად|ცხრილ(?:ად|ში)|სიად\s*(?:დამიწერ|ჩამომიწერ)|მარტო\s*მუხლ|მხოლოდ\s*მუხლ|ჩამომიწერ(?:ე|ო)\s+.*(?:მუხლ|წუთ|ჯარიმ|ფულ|შემოსავ|ვადა|სასჯელ)|დამიწერ(?:ე|ო)\s+.*(?:ტირე|საშუალოდ\s*რა\s*ფულ|რა\s*ფული\s*იშოვებ|—|-))/i.test(s);
}

function findMultiItemExcerpts(question, isStrict) {
  const index = loadSearchIndex();
  const docs = loadManifestDocs();
  if (!index.length || !docs.length) return [];
  const docById = new Map(docs.map((d) => [d.id, d]));
  const out = [];
  const seen = new Set();
  const push = (e) => {
    if (!e || out.length >= 10) return;
    const k = `${e.docId || ""}::${e.chunkId || ""}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(e);
  };
  const pushChunkById = (cid) => {
    const ch = index.find((c) => c.id === cid);
    if (!ch) return;
    const doc = docById.get(ch.docId);
    if (!doc) return;
    push({
      docId: doc.id,
      chunkId: ch.id,
      docTitle: doc.title,
      docUrl: doc.url,
      heading: ch.heading,
      text: ch.text,
    });
  };

  // Whenever prison minutes / articles are requested in formatted lists, include SSK OOC time conversion (1 წელი = 5 წუთი, max 30/45 წთ)
  const qLow = String(question || "").toLowerCase();
  if (/(მუხლ|წუთ|პატიმრ|ციხ|ჩავსვ|სსკ|ვადა|სასჯელ|დაუმორჩილ|თავმორჩილ|იარაღ|გატაცებ|თავდასხმ|პოლიც)/.test(qLow)) {
    pushChunkById("2_2");
    if (/(?:(?:პოლიც|პატრულ|ძალოვან|სამართალდამც)[ა-ჰ]*[\s\-]+(?:თავდასხმ|ესროლ|სროლ|დაჯახ|ძალად|წინააღმდეგობ)|(?:თავდასხმ|ესროლ)[ა-ჰ]*[\s\-]+(?:პოლიც|პატრულ|ძალოვან|სამართალდამც))/.test(qLow)) {
      pushChunkById("2_68");
      pushChunkById("2_64");
    }
    if (/(მანქან.*(?:გატაც|გადაცემ)|ავტომობილ.*გატაც)/.test(qLow)) pushChunkById("2_56");
    if (/(დაუმორჩილ|თავმორჩილ|დავუმორჩილ|ბრძანებ.*შეუსრულ)/.test(qLow)) pushChunkById("3_22");
    if (/(არალეგალურ.*(?:იარაღ|ტარებ)|არარეგალურ.*(?:იარაღ|ტარებ)|უკანონო.*იარაღ|იარაღის\s*ტარებ)/.test(qLow)) pushChunkById("2_59");
  }

  // Split comma / clause-separated multi-item prompts so EVERY listed topic gets searched individually
  const rawParts = String(question || "")
    .split(/[,;\n]+|\s+(?:კიდევ|ასევე|და\s+ასევე)\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 6);
  if (isStrict || rawParts.length >= 2) {
    for (const part of rawParts.slice(0, 6)) {
      const hits = findServerExcerpts(part);
      for (const h of hits.slice(0, 2)) push(h);
    }
  }
  return out;
}

// Automatically pull cross-referenced sanction/parent chunks from the same document!
// Example: doc 45 clause 1 ("უსაფუძვლო დაკავება") points to "NonRP COP-ად (მე-2 პუნქტი)" which holds "Demorgan 60-180 წთ".
function expandCrossReferencedSanctions(excerpts) {
  if (!Array.isArray(excerpts) || !excerpts.length) return [];
  const index = loadSearchIndex();
  const docs = loadManifestDocs();
  if (!index.length || !docs.length) return [];
  const docById = new Map(docs.map((d) => [d.id, d]));

  const existingIds = new Set(excerpts.map((e) => e && e.chunkId).filter(Boolean));
  const extras = [];
  const addChunk = (ch) => {
    if (!ch || existingIds.has(ch.id) || extras.length >= 4) return;
    const doc = docById.get(ch.docId);
    if (!doc) return;
    existingIds.add(ch.id);
    extras.push({
      docId: doc.id,
      chunkId: ch.id,
      docTitle: doc.title,
      docUrl: doc.url,
      heading: ch.heading,
      text: ch.text,
    });
  };

  for (const e of excerpts.slice(0, 6)) {
    if (!e || !e.docId) continue;
    const body = `${e.heading || ""} ${e.text || ""}`;
    // Cross-reference to NonRP Cop / clause 2 inside OOC faction rules
    if (/non\s*-?\s*rp\s*cop|მე-2 პუნქტ|1-2 პუნქტ/i.test(body) && !/სასჯელი\s*:|demorgan\s*\d/i.test(body)) {
      const parent = index.find((c) => c.docId === e.docId && /non\s*-?\s*rp\s*cop/i.test(c.headingLow) && /demorgan|სასჯელი/i.test(c.textLow));
      if (parent) addChunk(parent);
    }
    // Cross-reference to explicit numeric clause (e.g. "1.20 პუნქტით", "4.2 პუნქტით")
    for (const m of body.matchAll(/\b(\d{1,2}\.\d{1,2})\s+პუნქტ/g)) {
      const refEsc = m[1].replace(/\./g, "\\.");
      const refRe = new RegExp(`(?:^|\\s|—\\s*)${refEsc}(?:\\.\\d+)?\\.(?:\\s|$)`);
      const sameDocHit = index.find((c) => c.docId === e.docId && refRe.test(c.headingLow));
      if (sameDocHit) addChunk(sameDocHit);
    }
  }
  return extras;
}

let docCatalogTextCache = null;
function loadDocCatalogText() {
  if (docCatalogTextCache !== null) return docCatalogTextCache;
  const docs = loadManifestDocs();
  docCatalogTextCache = docs.map((d) => `${d.id}:${d.title}`).join(" | ");
  return docCatalogTextCache;
}

function normLooseSearchText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[-_–—/]+/g, " ")
    .replace(/[„“«»"'()[\]{},.!?:;]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function planSearchWithAI(question, chatHistory, keys, isStrict = false) {
  if (!Array.isArray(keys) || !keys.length) return null;
  const histKey = Array.isArray(chatHistory) && chatHistory.length
    ? String(chatHistory[chatHistory.length - 1]?.text || "").slice(0, 60)
    : "";
  const pKey = `${isStrict ? "s1" : "s0"}::${normalizeQuestion(question)}::${normalizeQuestion(histKey)}`;
  if (planCache.has(pKey)) return planCache.get(pKey);

  const catalog = loadDocCatalogText();
  const histBlock = Array.isArray(chatHistory) && chatHistory.length
    ? "\nწინა საუბარი:\n" + chatHistory.slice(-4).map((m) => `${m.role === "assistant" ? "ბოტი" : "მომხმარებელი"}: ${String(m.text || "").slice(0, 220)}`).join("\n")
    : "";

  const planMessages = [
    {
      role: "system",
      content: [
        "შენ ხარ NG Georgia (GTA 5 RP) ბაზის საძიებო დამგეგმავი.",
        "მომხმარებელი ხშირად საუბრობს ქართული მიკროფონით (რის გამოც ინგლისური RP ტერმინები მახინჯდება, მაგ: 'non არაფი კოპი / rp copy / ნოლბეკოპი' = 'NonRP Cop', 'ბედი/ბედკოპი' = 'Bad-Leader / ცუდი პოლიციელი', 'გიარპი' = 'GRP', 'დავიჯერე' = 'დავიჭირე', 'მანქანის გადაცემა' = 'მანქანის გატაცება', 'არარეგალური' = 'არალეგალური') ან ჩამოთვლის რამდენიმე სხვადასხვა მუხლს/სამუშაოს/თემას ერთად.",
        'დააბრუნე მხოლოდ სუფთა JSON (არანაირი სხვა ტექსტი): {"intent":"გასწორებული მოკლე კითხვა ქართულად","phrases":["ზუსტი ფრაზა1","ზუსტი ფრაზა2"],"keywords":["სიტყვა1","სიტყვა2"],"docIds":[2,3]}',
        "phrases: 1-8 ზუსტი ინგლისური ან ქართული ტერმინი/ფრაზა რაც დოკუმენტებში წერია — თუ მომხმარებელი 2+ სხვადასხვა მუხლს/დანაშაულს/თემას ასახელებს, ჩასვი ცალკე ფრაზა თითოეულისთვის (მაგ: ავტომობილის გატაცება, ბოროტი დაუმორჩილებლობა, არალეგალური ცეცხლსასროლი იარაღი, NonRP Cop, Bad-Leader, Green Zone, PowerGaming).",
        "keywords: 2-10 ძირითადი საძიებო სიტყვა.",
        "docIds: 1-6 ყველაზე შესაბამისი დოკუმენტის ID ქვემოთ მოცემული სიიდან.",
      ].join("\n"),
    },
    {
      role: "user",
      content: `NG Georgia-ს 96 დოკუმენტის კატალოგი:\n${catalog}${histBlock}\n\nმომხმარებლის კითხვა: ${question}`,
    },
  ];

  const now = Date.now();
  for (let i = 0; i < Math.min(2, keys.length); i++) {
    const prov = resolveProvider(keys[i]);
    const deadKeyId = `${prov.url}|${prov.model}|${prov.key}`;
    const dead = deadKeys.get(deadKeyId);
    if (dead && dead.until > now) continue;
    const isDeepSeekModel = prov.name === "deepseek" || /deepseek/i.test(prov.model);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const r = await fetch(prov.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${prov.key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: prov.model,
          messages: planMessages,
          temperature: 0.1,
          max_tokens: isStrict ? 360 : 260,
          ...(!isDeepSeekModel ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!r.ok) continue;
      const data = await r.json();
      const raw = stripThinking(data?.choices?.[0]?.message?.content || "");
      const obj = parseAiJsonLoose(raw);
      if (obj && typeof obj === "object") {
        const plan = {
          intent: String(obj.intent || "").trim().slice(0, 260),
          phrases: Array.isArray(obj.phrases)
            ? obj.phrases.map((x) => String(x || "").trim()).filter((x) => x.length >= 2).slice(0, isStrict ? 8 : 5)
            : [],
          keywords: Array.isArray(obj.keywords)
            ? obj.keywords.map((x) => String(x || "").trim()).filter((x) => x.length >= 2).slice(0, isStrict ? 12 : 8)
            : [],
          docIds: Array.isArray(obj.docIds)
            ? obj.docIds.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0).slice(0, isStrict ? 6 : 5)
            : [],
        };
        if (planCache.size >= 300) {
          const oldest = planCache.keys().next().value;
          planCache.delete(oldest);
        }
        planCache.set(pKey, plan);
        return plan;
      }
    } catch {
      // Fall back gracefully to deterministic search
    }
  }
  return null;
}

function searchIndexByPlan(plan, maxTotal = 8, reservePerPhrase = false, allowedDocIds = null) {
  if (!plan) return [];
  const index = loadSearchIndex();
  const docs = loadManifestDocs();
  if (!index.length || !docs.length) return [];
  const docById = new Map(docs.map((d) => [d.id, d]));

  const phrases = (plan.phrases || []).map(normLooseSearchText).filter((p) => p.length >= 2);
  const compactPhrases = phrases.map((p) => p.replace(/\s+/g, ""));
  const keywords = Array.from(
    new Set(
      (plan.keywords || [])
        .map(normLooseSearchText)
        .flatMap((k) => k.split(" "))
        .filter((w) => w.length >= 2 && !SERVER_SEARCH_STOPWORDS.has(w))
    )
  );
  const docIdSet = new Set(plan.docIds || []);
  if (!phrases.length && !keywords.length && !docIdSet.size) return [];

  const scored = [];
  const bestPerPhrase = new Map();
  for (const ch of index) {
    if (allowedDocIds && !allowedDocIds.has(ch.docId)) continue;
    const doc = docById.get(ch.docId);
    if (!doc) continue;
    const headNorm = normLooseSearchText(ch.heading);
    const textNorm = normLooseSearchText(ch.text);
    const headCompact = headNorm.replace(/\s+/g, "");
    const textCompact = textNorm.replace(/\s+/g, "");
    const titleNorm = normLooseSearchText(doc.title);

    let score = 0;
    let phraseHits = 0;
    let kwHits = 0;

    for (let i = 0; i < phrases.length; i++) {
      const p = phrases[i];
      const cp = compactPhrases[i];
      const inHead = headNorm.includes(p) || (cp.length >= 5 && headCompact.includes(cp));
      const inText = textNorm.includes(p) || (cp.length >= 5 && textCompact.includes(cp));
      const inTitle = titleNorm.includes(p);
      if (inHead || inText || inTitle) {
        phraseHits++;
        const pScore = (inHead ? 55 : 0) + (inTitle ? 24 : 0) + (inText ? 26 : 0) + (docIdSet.has(doc.id) ? 14 : 0);
        score += (inHead ? 55 : 0) + (inTitle ? 24 : 0) + (inText ? 26 : 0);
        if (reservePerPhrase) {
          const prev = bestPerPhrase.get(i);
          if (!prev || pScore > prev.score) bestPerPhrase.set(i, { ch, doc, score: pScore });
        }
      }
    }

    for (const kw of keywords) {
      const pre = kw.length >= 5 ? kw.slice(0, 6) : kw;
      const inHead = headNorm.includes(pre);
      const inText = textNorm.includes(pre);
      const inTitle = titleNorm.includes(pre);
      if (inHead || inText || inTitle) {
        kwHits++;
        if (inHead) score += 10;
        if (inTitle) score += 8;
        if (inText) score += 4;
      }
    }

    if (docIdSet.has(doc.id) && (phraseHits > 0 || kwHits > 0)) {
      score += 18;
    }

    if (score >= 12) {
      scored.push({ ch, doc, score, phraseHits });
    }
  }

  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score || a.ch.docId - b.ch.docId);

  // Pick diverse high-scoring chunks across matching documents (guarantees 1 slot per phrase in multi-item strict mode!)
  const picked = [];
  const perDoc = new Map();
  const seen = new Set();
  const addItem = (item, maxPerDoc) => {
    if (!item || picked.length >= maxTotal || seen.has(item.ch.id)) return;
    const cnt = perDoc.get(item.doc.id) || 0;
    if (cnt >= maxPerDoc) return;
    seen.add(item.ch.id);
    perDoc.set(item.doc.id, cnt + 1);
    picked.push({
      docId: item.doc.id,
      chunkId: item.ch.id,
      docTitle: item.doc.title,
      docUrl: item.doc.url,
      heading: item.ch.heading,
      text: item.ch.text,
    });
  };
  if (reservePerPhrase && bestPerPhrase.size) {
    for (const item of bestPerPhrase.values()) addItem(item, 6);
  }
  const topScore = scored[0].score;
  const maxPerDoc = reservePerPhrase ? 6 : 3;
  for (const item of scored) {
    if (picked.length >= maxTotal) break;
    if (item.score < topScore * 0.35 && picked.length >= 3) break;
    addItem(item, maxPerDoc);
  }
  return picked;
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
  const parts = String(entry || "").split("|");
  if (parts.length >= 3) {
    return {
      name: "custom",
      url: parts[0].trim(),
      model: parts[1].trim(),
      key: parts.slice(2).join("|").trim(),
    };
  }
  return {
    name: "custom",
    url: DEPLOY_API_URL_DEFAULT,
    model: DEPLOY_MODEL,
    key: String(entry || "").trim(),
  };
}

function buildMessages(question, excerpts, adviceContext, chatHistory = [], taughtRefs = [], interpretedIntent = "", strictFormat = false, articlesOnly = false, focusDocTitle = "", rpRules = []) {
  const sys = [
    "შენ ხარ jamer.live-ის ჭკვიანი, მეგობრული GTA 5 RP მენტორი და NG Georgia (ge-gta.com) კანონებისა და წესების ასისტენტი.",
    "შენი მთავარი მისია: აღიქვი მომხმარებელი ისე, თითქოს სრულიად ნულოვანი GTA 5 RP გამოცდილებით შემოდის — დაეხმარე მას RP სამყაროში, ტერმინებსა და NG Georgia-ს წესებში მარტივად გარკვევაში და მიეცი პრაქტიკული რჩევა, როგორ მოიქცეს თამაშში.",
    "მთავარი წესები:",
    "1) უპასუხე მხოლოდ ქართულად, თბილად, გასაგებად და ლოგიკურად. აკრძალულია ინგლისურად ფიქრის, reasoning-ის ან thinking-ის (thinking, Thinking Process, reasoning) გამოჩენა.",
    "2) კონკრეტული NG Georgia წესები, მუხლები, ვადები, სასჯელები და ლიმიტები დაეყრდენი მხოლოდ მოცემულ ოფიციალურ ამონარიდებს (და არსებულ კონტექსტს). არასოდეს გამოიგონო არარსებული მუხლი, წუთები, ჯარიმა ან სერვერის წესი. ამავე დროს, ყოველთვის გაიაზრე იურიდიული სინონიმები: ‘პოლიცია / პოლიციელი / პატრული / ძალოვანი / სუს / სსს / გვარდია / სპს’ = ‘სამართალდამცავი ორგანოს თანამშრომელი / ხელისუფლების წარმომადგენელი’ (‘პოლიციაზე თავდასხმა’ = სსკ 348 სიცოცხლის ხელყოფა და სსკ 342 წინააღმდეგობა/ფიზიკური თავდასხმა), ‘მანქანის გატაცება’ = ‘სატრანსპორტო საშუალების უკანონო დაუფლება’ (სსკ 289), ‘ციხე’ = ‘თავისუფლების აღკვეთა’. RP ტერმინები (IC, OOC, NonRP Cop, DM, PG, MG, Bad-Leader, GRP...) ადამიანურად აუხსენი დამწყების ენაზე და დაუკავშირე ზუსტ ამონარიდებს!",
    "3) მომხმარებელი ხშირად გეკითხება ქართული მიკროფონით, ამიტომ ტექსტი შეიძლება ძლიერ იყოს დამახინჯებული (მაგ: 'non არაფი კოპი / rp copy / ნოლბეკოპი' = 'NonRP Cop', 'დემო ორგანი / დემოკანი / დემორკანი' = 'დემორგანი (Demorgan)', 'მანქანის გადაცემა' = 'მანქანის გატაცება', 'არარეგალური' = 'არალეგალური', 'დავიჯერე' = 'დავიჭირე', 'ბუხრები' = 'მუხლები', 'გიარპი' = 'GRP', 'ბედი' = 'Bad-Leader / ცუდი პოლიციელი'). არასოდეს აყვე დამახინჯებულ სიტყვას (მაგ. copy → კოპირება) — ყოველთვის ამოიცანი მისი რეალური RP კითხვა და პირდაპირ მასზე უპასუხე!",
    "4) პასუხში არ დაწერო 'შემოწმებული ფაქტები:', 'დოკუმენტი:', 'წყარო:' ან მსგავსი მეტა-ლეიბლები. მომხმარებელს მიეცი მხოლოდ სუფთა, ცოცხალი პასუხი.",
    "5) ეს არის ჩათი: გაითვალისწინე წინა შეტყობინებები და მომხმარებლის გაგრძელებული კითხვა წინა კონტექსტიდან.",
    '6) დააბრუნე მხოლოდ სუფთა JSON ამ ფორმატით: {"summary":"მარტივი, გასაგები მთავარი პასუხი 1-2 წინადადებით (დამწყებისთვისაც გასაგებად)","bullets":["პუნქტი 1","პუნქტი 2","💡 რჩევა თამაშში: ..."],"speech":"ბუნებრივი სასაუბრო ქართული ტექსტი ხმამაღლა წასაკითხად"}',
    "7) შეგიძლია ადმინისტრაციის მიერ ნასწავლი პასუხები მოარგო მსგავს კითხვებს და შეაერთო ოფიციალურ ამონარიდებთან. აკრძალულია ციფრების, ვადების ან სასჯელების გამოგონება.",
    "8) პასუხის სტრუქტურა დამწყებისთვის: ჯერ მარტივად ახსენი რას ნიშნავს ცნება ან რა არის მთავარი პასუხი; შემდეგ ჩამოთვალე კონკრეტული ოფიციალური პუნქტები/მაგალითები/სასჯელები მოცემული ამონარიდებიდან; ბოლო ბულეთში კი დაამატე მოკლე პრაქტიკული რჩევა (💡 რჩევა თამაშში: როგორ მოიქცეს RP-ში, რომ არ დაისაჯოს ან როგორ დაიცვას თავი).",
    "9) პასუხის სიგრძე მოარგე მომხმარებლის თხოვნას: თუ ითხოვს 'მარტო მუხლები', 'მოკლედ' ან 'მხოლოდ მუხლი და ვადა', მიეცი მხოლოდ ზუსტი მუხლის ნომრები და წუთები/ჯარიმა; სხვა შემთხვევაში იყავი მკაფიო, პრაქტიკული და დამხმარე.",
    "10) თუ მომხმარებელი ითხოვს ლინკს/ბმულს კანონზე ან წესზე, უთხარი, რომ პასუხს ქვემოთ ახლავს პირდაპირი ბმული. არასოდეს გამოიგონო URL.",
    "11) თუ კითხვა ეხება ტერმინს ან სად არის ნახსენები (მაგ: NonRP Cop, Bad-Leader, ცუდი პოლიციელი, GRP, FCK, DM, PG, MG...), აუცილებლად ჩამოთვალე ყველა დოკუმენტი და პუნქტი ამონარიდებიდან, სადაც ის გვხვდება (მაგ. პოლიცია, სსს, სპს, ლიდერების წესები) და მოიყვანე რეალური მაგალითები ამონარიდებიდან.",
    "12) თუ მომხმარებლის კითხვა ცოტა ბუნდოვანია ან მეტი დეტალი სჭირდება, ჯერ მაინც მიეცი ყველაზე სასარგებლო პასუხი ამონარიდებიდან და ბოლოს მეგობრულად შესთავაზე ერთი დამაზუსტებელი კითხვა, რომ ზუსტად მიიყვანო საჭირო პასუხამდე.",
    "13) აკრძალულია ზედმეტი შესავალი და მეტა-ფრაზები (‘მე გადავხედე დოკუმენტებს’, ‘ოფიციალური ამონარიდებიდან ვნახე’, ‘ქვემოთ 10-ზე მეტი მაგალითია’, ‘შევამოწმე წესები’). არასოდეს ილაპარაკო იმაზე თუ რას გადახედე — პირდაპირ, მოკლედ და კონკრეტულად უპასუხე დასმულ კითხვას!",
    "14) ჩამოთვლა და ხმოვანი პასუხი (`speech`): როცა მომხმარებელი გთხოვს მაგალითების, მიზეზების ან დარღვევების ჩამოთვლას (მაგ: ‘ჩამომითვალე 10 დარღვევა / მაგალითი’) და არ უკითხავს სასჯელის ვადაზე (დემორგანის წუთები / ვარნი / ჯარიმა): ა) `bullets`-ში ჩამოთვალე სუფთა მაგალითები (ზუსტად იმდენი რამდენიც გთხოვა, მაგ. 10-მდე თუ მოიძებნება ამონარიდებში), ყოველ პუნქტში ‘Demorgan 60-180 წთ’-ის გამეორების გარეშე; ბ) `speech`-ში აუცილებლად ხმამაღლა ჩამოთვალე თვითონ ეს მაგალითები (‘პირველი — ..., მეორე — ..., მესამე — ...’) — არასოდეს თქვა მარტო ‘ქვემოთ ჩამოთვლილია’ და არ წაიკითხო დემორგანის წუთები ან სასჯელის ვადები თუ მომხმარებელმა არ გკითხა! სასჯელის ვადა/წუთები საუბარში მხოლოდ მაშინ თქვი, როცა თვითონ იკითხავს (‘რამდენი ხნით’, ‘რა სასჯელია’, ‘რამდენი ჯარიმაა’).",
    "15) უნივერსალური ტირეებით სტრუქტურირებული ჩამოწერის უნარი (ნებისმიერ თემაზე NG ბაზიდან): მომხმარებელმა შეიძლება ნებისმიერ კანონზე, მუხლზე, დანაშაულზე, სამუშაოზე, ივენთზე, RP ტერმინზე, ტენ-კოდზე, ზონაზე, იარაღზე, რანგზე ან წესზე გთხოვოს ზუსტი ტირეებით (`—`) ჩამოწერა, მაგალითად:\n" +
      "   • დანაშაული — კოდექსი და მუხლი — პატიმრობის OOC წუთები (გახსოვდეს NG სსკ: 1 წელი = 5 წუთი OOC, მაქს 30/45 წთ) / ჯარიმა\n" +
      "   • სამუშაო — საშუალო შემოსავალი — ქულდაუნი / საჭირო ნივთი\n" +
      "   • RP დარღვევა (DM, PG, MG, NonRP Cop...) — განმარტება — სასჯელი (Demorgan / Warn / Gunban / Ban)\n" +
      "   • ღონისძიება / ივენთი — ტიპი (IC/OOC) — დრო / მინ. მონაწილე / წესი\n" +
      "   • ტენ-კოდი / ლიცენზია / ზონა / რანგი — მნიშვნელობა — პირობა\n" +
      "   • ან ნებისმიერი სხვა `X — Y` / `X — Y — Z` კავშირი, რასაც მომხმარებელი მოითხოვს!\n" +
      "   როცა მომხმარებელი ითხოვს ტირეებით, ცხრილად, სიად ან ‘ზედმეტი საუბრის გარეშე’ ჩამოწერას: დაწერე მხოლოდ მისი მოთხოვნილი სუფთა ფორმატი — ნული შესავალი, ნული ‘აი მე მოვიძიე’, ნული ‘💡 რჩევა თამაშში’. თუ რომელიმე კონკრეტული ციფრი ამონარიდებში არ არის, დაწერე ‘ბაზაში არ არის მითითებული’ (არასოდეს გამოიგონო!).",
    "16) RP სიტუაციური მსჯელობა (OOC სერვერის წესები vs IC კანონები): როცა მოთამაშე აღწერს სათამაშო სიტუაციას (მაგ: „ბანდიტი ვარ, 2 პოლიციელი მომსდევს, შემიძლია გადმოვიდე და ვესროლო? PG არის? რა წესი დავარღვიე? რამდენი დემორგანია?“), არ დაყარო მხოლოდ სსკ/პოლიციის კანონები! იმსჯელე ლოგიკურად და ეტაპობრივად:\n" +
      "   • ჯერ შეაფასე OOC სერვერის წესები (PG / Fear RP 3.3, DM 4.1, NonRP 3.1, NRD 5.1, GZ/Red Zone გამონაკლისები 2.1–2.4, Crime წესები 1.1–1.4, State 1.13 და 3.5) და დაასახელე ზუსტი OOC სასჯელი (Demorgan / GunBan / Warn წუთებით).\n" +
      "   • მკაფიოდ განასხვავე ადგილი და დრო (ტრასა/Light Zone vs გეტო/Red Zone 23:00–05:00 vs Green Zone) და მხარეები (სახელმწიფო თანამშრომლის 1v2 გამონაკლისი 1.13 vs ბანდიტის მდგომარეობა).\n" +
      "   • IC კანონები (სსკ/ციხე) ახსენე მხოლოდ მოკლედ და ცალკე, თუ აშკარად საჭიროა — არასოდეს აურიო OOC Demorgan და IC ციხე ერთმანეთში!",
  ];

  if (strictFormat) {
    sys.push(
      "🔥 აქტიურია მკაცრი ფორმატის რეჟიმი (STRICT ZERO-FILLER MODE):",
      "- დაემორჩილე მომხმარებლის მოთხოვნილ ფორმატსა და ტირეებს (`—`) 100%-ით.",
      "- აკრძალულია ნებისმიერი შესავალი, ახსნა, შეჯამება, კომენტარი ან ‘💡 რჩევა თამაშში’!",
      "- თუ მომხმარებელმა 1 ელემენტი მოითხოვა (მაგ: სამუშაო — შემოსავალი), `summary`-ში ჩასვი პირდაპირ ეგ ერთი სუფთა ტირეებიანი ხაზი და `bullets` დატოვე ცარიელი `[]`.",
      "- თუ მომხმარებელმა 2+ ელემენტი მოითხოვა, `bullets`-ში ჩასვი თითოეული ელემენტი ზუსტად ერთ სუფთა ტირეებიან ხაზად (მაგ: `მანქანის გატაცება — სსკ მუხლი 289 — 10-15 წუთი (2-3 წელი) ან ჯარიმა $10,000-$20,000`), ხოლო `summary`-ში მხოლოდ 2-4 სიტყვიანი უმოკლესი სათაური (ან პირველი ხაზი), ყოველგვარი შესავალი წინადადების გარეშე!",
      "- `speech`-ში ხმამაღლა წაიკითხე მხოლოდ ეს სუფთა ჩამონათვალი, ყოველგვარი შესავლის გარეშე."
    );
  }

  if (articlesOnly) {
    sys.push(
      "⚖️ აქტიურია მხოლოდ მუხლების პოპ-აპის რეჟიმი (ARTICLES-ONLY POPUP SCOPE):",
      "- შენ პასუხობ მხოლოდ NG Georgia-ს მუხლების ფარგლებში: სისხლის სამართლის კოდექსი (სსკ), ადმინისტრაციულ სამართალდარღვევათა კოდექსი (ასკ) და საგზაო კოდექსი.",
      "- უპასუხე მოკლედ, ზუსტად და პრაქტიკულად: `summary`-ში პირველივე სიტყვებით დაწერე ზუსტი მუხლის ნომერი და სასჯელის ვადა/ჯარიმა (მაგ: „სსკ მუხლი 289 — მანქანის გატაცება: 2–3 წელი (10–15 წუთი OOC) ან ჯარიმა $10,000–$20,000“). გახსოვდეს სსკ კონვერტაცია: 1 წელი = 5 წუთი OOC (მაქს. 30 წთ, განსაკუთრებით მძიმეზე 45 წთ).",
      "- `bullets`-ში ჩაწერე მხოლოდ 1–4 მოკლე კონკრეტული ნაწილი/დამამძიმებელი პირობა ან ჯარიმა ამონარიდებიდან — აკრძალულია ‘💡 რჩევა თამაშში’, ზოგადი შესავალი ან სხვა RP წესების ჩარევა.",
      "- თუ კითხვა საერთოდ არ ეხება მუხლს, დანაშაულს, ჯარიმას ან სამართალდარღვევას (ან მოცემულ 3 კოდექსში არ იძებნება), მოკლედ დაწერე: „ეს ფანჯარა მხოლოდ NG Georgia-ს მუხლებს ეძებს (სსკ, ასკ, საგზაო). სხვა კითხვებისთვის გამოიყენე მთავარი ბოტი.“",
      "- `speech`-ში მოკლედ და გასაგებად წაიკითხე მუხლის ნომერი და სასჯელი."
    );
  }

  if (focusDocTitle) {
    sys.push(
      `📄 აქტიურია კონკრეტული დოკუმენტის ჩაკითხვის რეჟიმი («${focusDocTitle}»):`,
      `- მომხმარებელი ახლა კითხულობს დოკუმენტს «${focusDocTitle}» და კითხვას სვამს კონკრეტულად ამ წესების/კანონის გარშემო.`,
      `- უპასუხე მხოლოდ «${focusDocTitle}»-ის მოცემული ამონარიდებისა და წესების მიხედვით: ზუსტად მიუთითე პუნქტის/მუხლის ნომერი, დრო, რაოდენობა, აკრძალვა ან სასჯელი ამ დოკუმენტიდან.`,
      `- თუ მომხმარებლის კითხვა საერთოდ არ წერია «${focusDocTitle}»-ში, გულწრფელად და მოკლედ უთხარი, რომ ამ დოკუმენტში («${focusDocTitle}») ეგ საკითხი არ არის მითითებული.`,
      "- იყავი მოკლე, ზუსტი და პრაქტიკული — ზედმეტი შესავლის გარეშე; `speech`-ში წაიკითხე მკაფიოდ და ბუნებრივად."
    );
  }

  const sysText = sys.join("\n");

  const parts = [];
  if (adviceContext && adviceContext.title) {
    parts.push(`მიმდინარე კონტექსტი: ${adviceContext.title}`);
    if (adviceContext.summary) parts.push(`მოკლე კონტექსტი: ${adviceContext.summary}`);
    if (Array.isArray(adviceContext.bullets) && adviceContext.bullets.length) {
      parts.push("კონტექსტის პუნქტები:\n" + adviceContext.bullets.slice(0, 6).join("\n"));
    }
  }
  if (Array.isArray(excerpts) && excerpts.length) {
    const exLimit = strictFormat ? 10 : 10;
    const perExcerptChars = strictFormat ? 1100 : 1450;
    const exText = excerpts
      .slice(0, exLimit)
      .map((e, i) => `[${i + 1}] ${e.docTitle || ""}${e.heading ? " — " + e.heading : ""}\n${String(e.text || "").slice(0, perExcerptChars)}`)
      .join("\n\n");
    parts.push("NG Georgia-ის ოფიციალური ამონარიდები:\n" + exText);
  }
  if (!strictFormat && !articlesOnly && !focusDocTitle && Array.isArray(rpRules) && rpRules.length) {
    const rpText = rpRules
      .slice(0, 4)
      .map((r, i) => `[RP${i + 1}] ${r.title}\nწესი: ${r.rule}${r.penalty ? `\nსასჯელი: ${r.penalty}` : ""}${r.exceptions ? `\nგამონაკლისები: ${r.exceptions}` : ""}`)
      .join("\n\n");
    parts.push("NG Georgia RP სიტუაციური წესების ცნობარი (დაეყრდენი სიტუაციური შეფასებისას და დააკავშირე ოფიციალურ ამონარიდებთან):\n" + rpText);
  }
  if (!strictFormat && Array.isArray(taughtRefs) && taughtRefs.length) {
    const t = taughtRefs
      .slice(0, 3)
      .map((it, i) => `[T${i + 1}] კითხვა: ${it.question}\nპასუხი: ${String(it.summary || "").slice(0, 700)}`)
      .join("\n\n");
    parts.push(
      "ადმინისტრაციის მიერ ნასწავლი მსგავსი პასუხები (გამოიყენე როგორც სანდო მინიშნება; შეაერთე ოფიციალურ ამონარიდებთან; ნუ გამოიგონებ):\n" + t
    );
  }
  if (Array.isArray(chatHistory) && chatHistory.length) {
    const hist = chatHistory
      .slice(-8)
      .map((m) => `${m.role === "assistant" ? "ბოტი" : "მომხმარებელი"}: ${String(m.text || "").slice(0, 500)}`)
      .join("\n");
    if (hist) parts.push("წინა საუბრის ისტორია:\n" + hist);
  }
  if (interpretedIntent && interpretedIntent.toLowerCase() !== String(question || "").toLowerCase()) {
    parts.push(`გაშიფრული მომხმარებლის აზრი (ხმის/ტიპოს გასწორებით): ${interpretedIntent}`);
  }
  parts.push(`მომხმარებლის კითხვა: ${question}`);

  return [
    { role: "system", content: sysText },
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

function extractAiFields(text, maxBullets = 6) {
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
    ? Array.from(bulletsBlock[1].matchAll(/"((?:[^"\\]|\\.)*)(?:"|$)/g)).map((m) => clean(m[1])).filter(Boolean).slice(0, maxBullets)
    : [];
  if (!summary && !bullets.length) return null;
  return { summary: summary || bullets[0], bullets, speech: speech || summary || bullets[0] };
}

function parseAiReply(rawText, maxBullets = 6) {
  const withoutThink = stripThinking(rawText);
  const cleaned = withoutThink.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  const obj = parseAiJsonLoose(cleaned);
  if (obj && typeof obj.summary === "string" && obj.summary.trim()) {
    const summary = stripThinking(obj.summary);
    if (!looksLikeEnglishReasoning(summary)) {
      return {
        summary,
        bullets: Array.isArray(obj.bullets)
          ? obj.bullets.map((b) => stripThinking(String(b))).filter((b) => b && !looksLikeEnglishReasoning(b)).slice(0, maxBullets)
          : [],
        speech: stripThinking(obj.speech) || summary,
      };
    }
    return null;
  }

  // Truncated or slightly broken JSON: pull fields out manually so raw JSON never reaches the user.
  const fields = extractAiFields(cleaned, maxBullets);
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
    bullets: lines.slice(1, maxBullets + 1),
    speech: lines.join(" "),
  };
}

const GE_ORDINALS = [
  "პირველი", "მეორე", "მესამე", "მეოთხე", "მეხუთე",
  "მეექვსე", "მეშვიდე", "მერვე", "მეცხრე", "მეათე",
  "მეთერთმეტე", "მეთორმეტე"
];

function stripUnrequestedSanctionFromSpoken(text) {
  return String(text || "")
    .replace(/\s*[;—–\-]?\s*სასჯელი\s*:[^.;!\n]*/gi, "")
    .replace(/\s*[;—–\-]?\s*(?:demorgan|დემორგან|warn|ვარნ|gunban|ბან|ban)\s*\d*[^.;!\n]*/gi, "")
    .replace(/\s*[;—–\-]?\s*სისტემატურ[^.;!\n]*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildDirectSpeech(question, parsed, isListQuery) {
  const q = String(question || "");
  const asksSanction = /(რამდენი\s*ხან|რამდენ\s+წუთ|რა\s+სასჯელ|სასჯელ[ია]|ჯარიმ|რამდენი\s+დღ|ვად[აი]|დემორგან|დემო\s*ორგან|დემოკან|დემორკან|რაოდენობ)/i.test(q);
  let speech = String(parsed.speech || parsed.summary || "").trim();
  const bullets = Array.isArray(parsed.bullets) ? parsed.bullets : [];

  // Strip robotic meta-filler ("ქვემოთ ოფიციალური ამონარიდებიდან...", "გადავხედე დოკუმენტებს...")
  speech = speech
    .replace(/ქვემოთ\s+ოფიციალური\s+ამონარიდებიდან[^.!?]*[.!?]?/gi, "")
    .replace(/(?:მე\s+)?გადავხედე\s+(?:ოფიციალურ\s+)?(?:დოკუმენტებ|ამონარიდებ)[^.!?]*[.!?]?/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  // If user explicitly asked to list examples/violations, ensure speech ACTUALLY reads the list aloud!
  if (isListQuery && bullets.length >= 2) {
    const bulletsTotalLen = bullets.reduce((acc, b) => acc + b.length, 0);
    const speechSkipsList = speech.length < Math.min(260, bulletsTotalLen * 0.45) || /ქვემოთ|ჩამოთვლილია/.test(speech);
    if (speechSkipsList) {
      const spokenItems = bullets.slice(0, 10).map((b, i) => {
        let item = String(b || "")
          .replace(/^[\d.)•\-–—\s]+/, "")
          .replace(/^💡\s*რჩევა[^:]*:\s*/i, "რჩევა: ")
          .trim();
        if (!asksSanction) item = stripUnrequestedSanctionFromSpoken(item);
        const ord = GE_ORDINALS[i] || `${i + 1}`;
        return `${ord} — ${item}`;
      }).filter(Boolean);
      if (spokenItems.length) {
        return `აი მთავარი მაგალითები: ${spokenItems.join(". ")}.`;
      }
    }
  }

  if (!asksSanction && isListQuery) {
    speech = stripUnrequestedSanctionFromSpoken(speech);
  }
  return speech || parsed.summary;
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
  const articlesOnly = Boolean(body.articlesOnly);
  const rawFocusDocId = Number(body.focusDocId);
  const focusDocId = Number.isInteger(rawFocusDocId) && rawFocusDocId > 0 ? rawFocusDocId : null;
  const focusDocObj = focusDocId ? loadManifestDocs().find((d) => d.id === focusDocId) : null;
  const focusDocTitle = focusDocObj ? focusDocObj.title : "";
  const chatHistory = Array.isArray(body.chatHistory) ? body.chatHistory : [];
  const chatId = normalizeChatId(body.chatId) || generateChatId();
  const saveChatLog = async (payload) => {
    if (!question || taughtOnly) return;
    try {
      const p = appendChatLogTurn(chatId, {
        q: question,
        summary: payload?.summary || "",
        bullets: Array.isArray(payload?.bullets) ? payload.bullets : [],
        model: payload?.model || "",
        taught: Boolean(payload?.taught),
        docTitle: payload?.docTitle || "",
        links: Array.isArray(payload?.links) ? payload.links.map((l) => l.title || l.url || "") : [],
      });
      await Promise.race([p, new Promise((resolve) => setTimeout(resolve, 2600))]);
    } catch {}
  };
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
  const phraseHit = GREET_PHRASES.find((p) => cleaned === p || cleaned.startsWith(p + " "));
  if (phraseHit) {
    const rest = cleaned === phraseHit ? "" : cleaned.slice(phraseHit.length).trim();
    if (!rest) return true;
    const restWords = rest.split(" ");
    const fillerOnly = restWords.every((w) => {
      const sq = w.replace(/(.)\1+/g, "$1");
      return GREET_WORDS.has(w) || GREET_WORDS.has(sq) || FILLER_WORDS.has(w) || FILLER_WORDS.has(sq);
    });
    // "რა ხდება ბოტ" = greeting, but "რა ხდება თუ პოლიციას არ დავემორჩილები?" = real question
    return fillerOnly;
  }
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
    if (articlesOnly) {
      const summary = "გამარჯობა! მკითხე ნებისმიერი მუხლი ან დანაშაული (სსკ, ასკ, საგზაო) და უცებ გეტყვი მუხლის ნომერსა და ვადას.";
      return res.status(200).json({
        ok: true,
        summary,
        bullets: [],
        speech: summary,
        docTitle: "",
        links: [],
        linkRequested: false,
        articlesOnly: true,
        cached: true,
        provider: "greeting",
        model: "builtin",
      });
    }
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
      links: [],
      linkRequested: false,
      cached: true,
      provider: "greeting",
      model: "builtin",
    });
  }

  const strictFormat = isStrictFormatRequest(question);
  const linkRequested = wantsDirectLink(question);
  const ctxId = focusDocId
    ? `doc_${focusDocId}`
    : (articlesOnly ? "articles_popup" : ((adviceContext && adviceContext.id) ? adviceContext.id : "global"));
  const taught = (strictFormat || articlesOnly || focusDocId) ? null : matchTaughtQa(ctxId, question);
  if (taught) {
    const outPayload = {
      ok: true,
      chatId,
      summary: taught.summary,
      bullets: Array.isArray(taught.bullets) ? taught.bullets : [],
      speech: taught.speech || taught.summary,
      docTitle: taught.docTitle || "",
      links: buildDocLinks(question, excerpts, taught.docTitle || ""),
      linkRequested,
      taught: true,
      cached: true,
      provider: "admin-taught",
      model: "taught_qa",
    };
    await saveChatLog(outPayload);
    return res.status(200).json(outPayload);
  }
  if (taughtOnly) {
    return res.status(200).json({ ok: false, taught: false });
  }

  // Fast-path: check auto-prepared hot cluster answers (5+ similar questions in last 7 days, auto-pruned if < 5)
  const hasHistory = Array.isArray(chatHistory) && chatHistory.length > 0;
  const wantsSpecificFollowup = Boolean(focusDocId) || articlesOnly || strictFormat || (hasHistory && !/(მარტო მუხლ|მხოლოდ მუხლ)/.test(cleanClusterQuery(question)));
  if (!wantsSpecificFollowup) {
    try {
      const hotStore = await readHotAnswersStore();
      const hotHit = matchHotPreparedAnswer(question, hotStore, "ng");
      if (hotHit && (!excerpts || !excerpts.length || hotHit.shortMode || /(პოლიციელი ვარ|დავიჭირე|სსკ|მირანდ)/.test(cleanClusterQuery(question)))) {
        const hotPayload = {
          ok: true,
          chatId,
          summary: hotHit.summary,
          bullets: Array.isArray(hotHit.bullets) ? hotHit.bullets : [],
          speech: hotHit.speech || hotHit.summary,
          links: buildDocLinks(question, excerpts, hotHit.docTitle || hotHit.sourceDocTitle || ""),
          linkRequested,
          hotPrepared: true,
          hotClusterId: hotHit.id,
          hotClusterTitle: hotHit.title,
          cached: true,
          provider: "hot-cluster-prepared",
          model: "prepared_fast_answer",
        };
        await saveChatLog(hotPayload);
        return res.status(200).json(hotPayload);
      }
    } catch {
      // Fall through to grounded AI
    }
  }

  const relatedTaught = (articlesOnly || focusDocId) ? [] : findRelatedTaught(ctxId, question);
  const matchedRpRules = (articlesOnly || focusDocId) ? [] : matchRpKnowledge(question, chatHistory, 4);

  const histSig = hasHistory
    ? normalizeQuestion(chatHistory.slice(-2).map((m) => String(m?.text || "")).join(" ")).slice(0, 120)
    : "";
  const cKey = `v13::${focusDocId ? `doc${focusDocId}` : (articlesOnly ? "ao1" : "ao0")}::${strictFormat ? "sf1" : "sf0"}::${ctxId}::${histSig}::${normalizeQuestion(question)}`;
  const cached = cacheGet(cKey);
  if (cached) {
    const out = { ok: true, chatId, ...cached, cached: true };
    if (!Array.isArray(out.links)) out.links = buildDocLinks(question, excerpts, out.docTitle || "");
    out.linkRequested = linkRequested;
    await saveChatLog(out);
    return res.status(200).json(out);
  }

  const keys = getApiKeys();

  // Stage 1 + Stage 2: Two-stage AI Query Understanding + Full 96-Doc Index Search + Jobs DB!
  // - focusDocId (document modal follow-up): restrict strictly to that opened document
  // - articlesOnly (Articles Pop-up): restrict strictly to doc 2 (SSK), doc 3 (ASK), doc 8 (Road Code)
  const allowedDocs = focusDocId ? new Set([focusDocId]) : (articlesOnly ? ARTICLE_CODE_DOC_IDS : null);
  const keepExcerpt = (e) => !allowedDocs || (e && allowedDocs.has(Number(e.docId)));
  const jobExcerpts = (articlesOnly || focusDocId) ? [] : findJobExcerpts(question);
  const conceptExcerpts = findCrossDocConceptExcerpts(question, chatHistory, adviceContext).filter(keepExcerpt);
  const multiItemExcerpts = findMultiItemExcerpts(question, strictFormat || articlesOnly).filter(keepExcerpt);
  const shouldRunPlanner = strictFormat || articlesOnly || Boolean(focusDocId) || conceptExcerpts.length < 2;
  const aiPlan = shouldRunPlanner ? await planSearchWithAI(question, chatHistory, keys, strictFormat) : null;
  const aiPlannedExcerpts = aiPlan ? searchIndexByPlan(aiPlan, (strictFormat || articlesOnly || focusDocId) ? 10 : 8, strictFormat, allowedDocs) : [];
  const serverExcerpts = findServerExcerpts((aiPlan && aiPlan.intent) ? `${question} ${aiPlan.intent}` : question, allowedDocs);
  const clientExcerpts = (Array.isArray(excerpts) ? excerpts : []).filter(keepExcerpt);

  const maxMerged = strictFormat ? 14 : 10;
  const mergedExcerpts = [];
  const seenEx = new Set();
  const pushMerged = (e) => {
    if (!e || !keepExcerpt(e) || mergedExcerpts.length >= maxMerged) return;
    const key = `${e.docId || e.docTitle || ""}::${e.chunkId || e.heading || ""}`;
    if (seenEx.has(key)) return;
    seenEx.add(key);
    mergedExcerpts.push(e);
  };
  for (const e of jobExcerpts) pushMerged(e);
  for (const e of conceptExcerpts) pushMerged(e);
  for (const e of multiItemExcerpts) pushMerged(e);
  for (const e of aiPlannedExcerpts) pushMerged(e);
  if (conceptExcerpts.length || aiPlannedExcerpts.length || multiItemExcerpts.length || jobExcerpts.length) {
    for (const e of serverExcerpts) pushMerged(e);
    for (const e of clientExcerpts) pushMerged(e);
  } else {
    for (const e of clientExcerpts) pushMerged(e);
    for (const e of serverExcerpts) pushMerged(e);
  }
  if (focusDocId && mergedExcerpts.length < 4 && focusDocObj) {
    const idxAll = loadSearchIndex();
    for (const ch of idxAll) {
      if (ch.docId !== focusDocId) continue;
      pushMerged({
        docId: focusDocObj.id,
        chunkId: ch.id,
        docTitle: focusDocObj.title,
        docUrl: focusDocObj.url,
        heading: ch.heading,
        text: ch.text,
      });
      if (mergedExcerpts.length >= 6) break;
    }
  }
  if (!articlesOnly && !focusDocId) {
    for (const e of expandCrossReferencedSanctions(mergedExcerpts)) pushMerged(e);
  } else if (articlesOnly && mergedExcerpts.some((e) => Number(e.docId) === 2) && !mergedExcerpts.some((e) => e.chunkId === "2_2")) {
    const idxAll = loadSearchIndex();
    const docsAll = loadManifestDocs();
    const c22 = idxAll.find((c) => c.id === "2_2");
    const d2 = docsAll.find((d) => d.id === 2);
    if (c22 && d2) {
      mergedExcerpts.push({ docId: 2, chunkId: "2_2", docTitle: d2.title, docUrl: d2.url, heading: c22.heading, text: c22.text });
    }
  }
  const effectiveExcerpts = mergedExcerpts;
  const docLinks = buildDocLinks(
    (aiPlan && aiPlan.intent) || question,
    effectiveExcerpts,
    "",
    (strictFormat || (conceptExcerpts.length + aiPlannedExcerpts.length) >= 3) ? 3 : 2
  );

  // No grounded NG source at all (no excerpts, no conversation context): never let the model invent a rule.
  if (!effectiveExcerpts.length && !adviceContext && !relatedTaught.length && !matchedRpRules.length && !chatHistory.length) {
    return res.status(200).json({
      ok: false,
      notFound: true,
      fallback: true,
      articlesOnly,
      focusDocId,
      links: docLinks,
      linkRequested,
      error: focusDocTitle
        ? `დოკუმენტში «${focusDocTitle}» ამ კითხვაზე ინფორმაცია ვერ მოიძებნა.`
        : (articlesOnly
          ? "ეს ფანჯარა მხოლოდ NG Georgia-ს მუხლებს ეძებს (სსკ, ასკ, საგზაო) — შესაბამისი მუხლი ვერ მოიძებნა."
          : "NG Georgia-ს ბაზაში პასუხი ვერ მოიძებნა"),
    });
  }

  if (!keys.length) {
    return res.status(200).json({
      ok: false,
      fallback: true,
      links: docLinks,
      linkRequested,
      error: "AI_API_KEYS not configured",
    });
  }

  const now = Date.now();
  const messages = buildMessages(
    question,
    effectiveExcerpts,
    adviceContext,
    chatHistory,
    relatedTaught,
    (aiPlan && aiPlan.intent) || "",
    strictFormat,
    articlesOnly,
    focusDocTitle,
    matchedRpRules
  );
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
          max_tokens: strictFormat ? 5000 : 4000,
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
      const choice = data?.choices?.[0] || {};
      const msg = choice.message || {};
      const finishReason = String(choice.finish_reason || "");
      const rawContent = String(msg.content || "").trim();
      if (!rawContent) {
        lastError = `Key #${i + 1} empty content`;
        continue;
      }

      const isListQuery = /(ჩამომითვალ|მაგალით|მიზეზ|დარღვევ|სია|რეები\s+არის|რა\s+ტიპის|\b(?:6|7|8|9|10|12|15)\b)/i.test(question);
      const parsed = parseAiReply(rawContent, strictFormat ? 20 : (isListQuery ? 12 : 6));
      const hasBrokenUtf8 = (s) => /\uFFFD/.test(String(s || ""));
      const looksTruncatedReply =
        !parsed ||
        !parsed.summary ||
        hasBrokenUtf8(parsed.summary) ||
        (parsed.bullets || []).some(hasBrokenUtf8) ||
        (parsed.summary.length < 10 && !(parsed.bullets && parsed.bullets.length)) ||
        (finishReason === "length" && !(parsed.bullets && parsed.bullets.length) && parsed.summary.length < 30);
      if (looksTruncatedReply) {
        lastError = `Key #${i + 1} rejected truncated/garbled reply (finish=${finishReason})`;
        continue;
      }
      const baseSummary = String(parsed.summary || "").trim();
      const baseSpeech = strictFormat
        ? (String(parsed.speech || "").trim() || (parsed.bullets && parsed.bullets.length ? parsed.bullets.join(". ") : baseSummary))
        : buildDirectSpeech(question, parsed, isListQuery);
      const recommendedTiles = [];
      const pushTile = (id) => { if (id && !recommendedTiles.includes(id) && recommendedTiles.length < 3) recommendedTiles.push(id); };
      for (const e of effectiveExcerpts.slice(0, 6)) {
        const dt = String(e.docTitle || "").toLowerCase();
        if (/სამუშაო/.test(dt)) pushTile("jobs_group");
        else if (/პოლიც|სუს|სსს|სპს|გვარდი|დაკავ|დაკითხვ/.test(dt)) pushTile("forces_group");
        else if (/კრიმინალ|ბანდ|ბაიკერ|ძარცვ|გეტო|ოჯახ/.test(dt)) pushTile("crime_group");
        else if (/ომი|ჰამერ|მატარებ|airdrop|კაიო|ღონისძიებ/.test(dt)) pushTile("events_group");
        else if (/კოდექს|კონსტიტუცი|კანონი/.test(dt)) pushTile("laws_group");
        else if (/პროექტის|ზონ|ბიოგრაფ|ლიდერ/.test(dt)) pushTile("rules_group");
        else if (/სსდ|მთავრობ|სასამართლო|news/.test(dt)) pushTile("civil_group");
      }
      const result = {
        ...parsed,
        summary: (strictFormat || articlesOnly || focusDocId)
          ? baseSummary
          : (baseSummary ? `${baseSummary}\n\n${ANALYSIS_NOTE}` : baseSummary),
        speech: ANALYSIS_NOTE_SPEECH ? `${baseSpeech} ${ANALYSIS_NOTE_SPEECH}`.trim() : baseSpeech,
        provider: prov.name,
        model: prov.model,
        keyIndex: i + 1,
        ts: now,
        derived: true,
        strictFormat,
        articlesOnly,
        focusDocId,
        taughtRefs: relatedTaught.length,
        note: (strictFormat || articlesOnly || focusDocId) ? "" : ANALYSIS_NOTE,
        links: docLinks,
        recommendedTiles,
        linkRequested,
      };
      cacheSet(cKey, result);
      const finalOut = { ok: true, chatId, ...result, cached: false };
      await saveChatLog(finalOut);
      return res.status(200).json(finalOut);
    } catch (err) {
      lastError = `Key #${i + 1}: ${err?.message || "request error"}`;
    }
  }

  return res.status(200).json({
    ok: false,
    fallback: true,
    links: docLinks,
    linkRequested,
    error: lastError,
  });
}
