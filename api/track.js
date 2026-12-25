// Vercel Serverless Function: POST /api/track & GET /api/track?top_articles=1
// Privacy-friendly batched analytics collector (no cookies, no PII) + auto-promoted top-asked NG articles (3+ asks).

import { recordAnalyticsBatch, readAnalyticsStore } from "./_analytics.js";

const BOT_UA_RE = /bot|crawler|spider|headless|lighthouse|pingdom|uptime|curl|wget|python-urllib/i;

// Verified NG Georgia SSK / ASK / Road Code articles eligible for auto-promotion into "რა მუხლი?" once asked >= 3 times
const AUTO_ARTICLE_CATALOG = [
  {
    id: "ask_185",
    icon: "🚨",
    title: "პოლიციისადმი ბოროტი დაუმორჩილებლობა",
    code: "ასკ მუხლი 185",
    duration: "10–20 წუთი ან ჯარიმა $3,000",
    details: [
      "ნაწ. 1: პოლიციის / სუს / სსს / გვარდიის / სპს კანონიერი მოთხოვნისადმი ბოროტი დაუმორჩილებლობა — ჯარიმა $3,000 ან ადმინისტრაციული პატიმრობა 10–20 წუთი",
      "საჭესთან ჩადენისას დამატებით მართვის მოწმობის ჩამორთმევა 24 საათით"
    ],
    docId: 3,
    chunkId: "3_22",
    re: /(?:ასკ\s*185|მუხლი\s*185|დაუმორჩილ|თავმორჩილ|არ\s*დაემორჩილ|არ\s*დავემორჩილ)/i
  },
  {
    id: "ssk_115",
    icon: "☠️",
    title: "განზრახ მკვლელობა",
    code: "სსკ მუხლი 115",
    duration: "6–8 წელი (30–40 წუთი OOC)",
    details: [
      "ნაწ. 1: სხვა ადამიანის განზრახ მკვლელობა — 6–8 წელი (30–40 წუთი რეალური დრო)",
      "იარაღის ამოღება და იარაღის ლიცენზიის გაუქმება"
    ],
    docId: 2,
    chunkId: "2_30",
    re: /(?:სსკ\s*115|მუხლი\s*115|მკვლელობ|მოკლა|მოვკალ|მოკვლ)/i
  },
  {
    id: "ssk_185",
    icon: "🧤",
    title: "ქურდობა (სხვისი ქონების ფარული დაუფლება)",
    code: "სსკ მუხლი 185",
    duration: "2–3 წელი (10–15 წუთი) ან $5,000–$15,000",
    details: [
      "ნაწ. 1: $10,000-ზე მეტი ქონების ფარული დაუფლება — ჯარიმა $5,000–$15,000 ან 2–3 წელი (10–15 წუთი)"
    ],
    docId: 2,
    chunkId: "2_46",
    re: /(?:სსკ\s*185|ქურდობ|მოპარვ|მომპარ|გაქურდ)/i
  },
  {
    id: "ssk_186",
    icon: "💰",
    title: "ძარცვა (ქონების აშკარა დაუფლება)",
    code: "სსკ მუხლი 186",
    duration: "2–3 წელი (10–15 წუთი) ან $10,000–$20,000",
    details: [
      "ნაწ. 1: სხვისი ქონების აშკარა დაუფლება — ჯარიმა $10,000–$20,000 ან 2–3 წელი (10–15 წუთი)"
    ],
    docId: 2,
    chunkId: "2_47",
    re: /(?:სსკ\s*186|მუხლი\s*186|ძარცვ|გაძარცვ)/i
  },
  {
    id: "ssk_187",
    icon: "🗡️",
    title: "ყაჩაღობა (ძალადობით / მუქარით თავდასხმა)",
    code: "სსკ მუხლი 187",
    duration: "3–5 წელი (15–25 წუთი OOC)",
    details: [
      "ნაწ. 1: სიცოცხლისთვის საშიში ძალადობით ან მუქარით თავდასხმა ქონების დასაუფლებლად — 3–5 წელი (15–25 წუთი) + იარაღის ამოღება და ლიცენზიის გაუქმება"
    ],
    docId: 2,
    chunkId: "2_48",
    re: /(?:სსკ\s*187|მუხლი\s*187|ყაჩაღობ|დაყაჩაღ)/i
  },
  {
    id: "ssk_146",
    icon: "🪢",
    title: "ადამიანის გატაცება / თავისუფლების უკანონო აღკვეთა",
    code: "სსკ მუხლი 146",
    duration: "2–3 წელი (10–15 წუთი OOC)",
    details: [
      "ნაწ. 1: თავისუფლების უკანონო აღკვეთა ან ადამიანის გატაცება — 2–3 წელი (10–15 წუთი)",
      "ნაწ. 2: მძევლად აყვანა იძულების მიზნით — მძიმე სანქცია"
    ],
    docId: 2,
    chunkId: "2_38",
    re: /(?:სსკ\s*146|მუხლი\s*146|ადამიანის\s*გატაც|მძევლ|გამიტაც|მოქალაქ.*გატაც)/i
  },
  {
    id: "ssk_309",
    icon: "💊",
    title: "ნარკოტიკული საშუალებების უკანონო ბრუნვა",
    code: "სსკ მუხლი 309",
    duration: "2 წლამდე (10 წუთამდე) ან $5,000–$10,000",
    details: [
      "ნაწ. 1: 5 გრამზე (ან 3 დოზაზე) მეტი ნარკოტიკის შენახვა/გადაზიდვა — ჯარიმა $5,000–$10,000 ან 2 წლამდე (10 წუთამდე) + სავალდებულო ამოღება"
    ],
    docId: 2,
    chunkId: "2_63",
    re: /(?:სსკ\s*309|მუხლი\s*309|ნარკოტიკ|ფსიქოტროპ|მწვანე\s*ნარევ)/i
  },
  {
    id: "ssk_368",
    icon: "💵",
    title: "მექრთამეობა / ქრთამის აღება",
    code: "სსკ მუხლი 368",
    duration: "2–4 წელი (10–20 წუთი OOC)",
    details: [
      "ნაწ. 1: თანამდებობის პირის მიერ ქრთამის აღება — 2–4 წელი (10–20 წუთი) + ქრთამის თანხის სავალდებულო კონფისკაცია"
    ],
    docId: 2,
    chunkId: "2_76",
    re: /(?:სსკ\s*368|მუხლი\s*368|ქრთამ|მექრთამ|კორუფც)/i
  },
  {
    id: "ssk_393",
    icon: "⛓️",
    title: "დაკავებიდან ან ციხიდან გაქცევა",
    code: "სსკ მუხლი 393",
    duration: "2–3 წელი (10–15 წუთი OOC)",
    details: [
      "ნაწ. 1: პატიმრობიდან ან ბადრაგიდან გაქცევა — 2–3 წელი (10–15 წუთი)",
      "ნაწ. 2: ჯგუფურად / იარაღით / ძალადობით გაქცევა — 3 წლიდან ზემოთ"
    ],
    docId: 2,
    chunkId: "2_86",
    re: /(?:სსკ\s*393|მუხლი\s*393|ციხიდან\s*გაქც|დაკავებიდან\s*გაქც|ბადრაგიდან\s*გაქც)/i
  },
  {
    id: "ask_173",
    icon: "🗣️",
    title: "წვრილმანი ხულიგნობა / საჯარო გინება",
    code: "ასკ მუხლი 173",
    duration: "10–20 წუთი ან ჯარიმა $5,000",
    details: [
      "საჯარო ადგილებში უცენზურო გინება, შეურაცხმყოფელი გადაკიდება — ჯარიმა $5,000 ან ადმინისტრაციული პატიმრობა 10–20 წუთი"
    ],
    docId: 3,
    chunkId: "3_16",
    re: /(?:ასკ\s*173|მუხლი\s*173|ხულიგნობ|გინებ|შეურაცხყოფ)/i
  },
  {
    id: "ssk_126",
    icon: "🥊",
    title: "ცემა, ძალადობა და წამება",
    code: "სსკ მუხლი 126",
    duration: "$1,000–$5,000 ან 20–40 სთ შრომა (5–10 წთ)",
    details: [
      "ნაწ. 1: ცემა ან ფიზიკური ტკივილის მიყენება — ჯარიმა $1,000–$5,000 ან საზოგადოებისთვის სასარგებლო შრომა 20–40 სთ (5–10 წუთი OOC)"
    ],
    docId: 2,
    chunkId: "2_34",
    re: /(?:სსკ\s*126|მუხლი\s*126|ცემა|წამებ|დამარტყ|მცემ)/i
  },
  {
    id: "road_5",
    icon: "🚦",
    title: "ტრაფიკ-სტოპზე გაქცევა (3 მოთხოვნის წესი)",
    code: "საგზაო კოდექსი მუხლი 5 / 6",
    duration: "30 წუთამდე + $10,000 + 48 სთ მოწმობა",
    details: [
      "პოლიციის 3 მოთხოვნის (10 წმ ინტერვალი) შემდეგ გაქცევა — $10,000 ჯარიმა, მართვის მოწმობის ჩამორთმევა 48 სთ და 30 წუთამდე პატიმრობა"
    ],
    docId: 8,
    chunkId: "8_5",
    re: /(?:ტრაფიკ[\s-]*სტოპ|სამი\s*მოთხოვნ|პოლიციამ\s*გამაჩერ|მანქანიდან\s*გადმოსვლ|საგზაო.*გაქც)/i
  }
];

function computeTopAskedArticles(store, minCount = 3) {
  const counts = new Map();
  const days = store && store.days && typeof store.days === "object" ? store.days : {};
  for (const day of Object.values(days)) {
    const qs = day && day.questions && typeof day.questions === "object" ? day.questions : {};
    for (const [k, rawCnt] of Object.entries(qs)) {
      const cnt = Number(rawCnt || 0);
      if (!cnt) continue;
      if (!k.startsWith("ng::")) continue;
      const q = k.slice(4);
      for (const art of AUTO_ARTICLE_CATALOG) {
        if (art.re.test(q)) {
          counts.set(art.id, (counts.get(art.id) || 0) + cnt);
        }
      }
    }
  }
  const promoted = [];
  for (const art of AUTO_ARTICLE_CATALOG) {
    const count = counts.get(art.id) || 0;
    if (count >= minCount) {
      promoted.push({
        id: art.id,
        icon: art.icon,
        title: art.title,
        code: art.code,
        duration: art.duration,
        details: art.details,
        docId: art.docId,
        chunkId: art.chunkId,
        askCount: count,
        autoPromoted: true
      });
    }
  }
  promoted.sort((a, b) => b.askCount - a.askCount);
  return promoted;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") return res.status(204).end();

  if (req.method === "GET") {
    const q = req.query || {};
    if (q.top_articles === "1") {
      try {
        const { store, backend } = await readAnalyticsStore();
        const items = computeTopAskedArticles(store, 3);
        return res.status(200).json({ ok: true, threshold: 3, backend, items });
      } catch (err) {
        return res.status(200).json({ ok: true, threshold: 3, items: [] });
      }
    }
    return res.status(400).json({ ok: false, error: "Unsupported GET query" });
  }

  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });

  const ua = String(req.headers["user-agent"] || "");
  if (BOT_UA_RE.test(ua)) {
    return res.status(200).json({ ok: true, ignored: "bot" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const vid = String(body.vid || "").trim();
  const events = Array.isArray(body.events) ? body.events : [];
  if (!events.length) {
    return res.status(200).json({ ok: true, recorded: 0 });
  }

  try {
    const out = await recordAnalyticsBatch(vid, events);
    return res.status(200).json({ ok: true, recorded: events.length, backend: out.backend });
  } catch (err) {
    return res.status(200).json({ ok: false, error: err?.message || "track error" });
  }
}
