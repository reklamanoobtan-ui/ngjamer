// Vercel Serverless Function: /api/ng-laws
// Public read-only NG Georgia Laws & Server Rules API for external AI agents & bots.
// Strictly scoped to manifest.json documents (NG Georgia only — zero private/admin/other-server data).

import fs from "node:fs";
import path from "node:path";

const SITE_BASE = "https://www.jamer.live";

let cachedManifest = null;
let cachedIndex = null;

function readRepoFile(relPath) {
  const candidates = [
    new URL(`../${relPath}`, import.meta.url),
    path.join(process.cwd(), relPath),
  ];
  for (const p of candidates) {
    try {
      return fs.readFileSync(p, "utf8");
    } catch {
      // try next
    }
  }
  return null;
}

function getManifest() {
  if (cachedManifest) return cachedManifest;
  const raw = readRepoFile("manifest.json");
  if (!raw) return { documents: [] };
  cachedManifest = JSON.parse(raw);
  return cachedManifest;
}

function getSearchIndex() {
  if (cachedIndex) return cachedIndex;
  const raw = readRepoFile("ng_search_index.json");
  if (!raw) return { meta: {}, chunks: [] };
  cachedIndex = JSON.parse(raw);
  return cachedIndex;
}

function norm(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function docSummary(d) {
  return {
    id: d.global_order,
    title: d.title,
    section: d.source_section === "/rules" ? "rules" : "laws",
    category: d.category || "",
    subcategory: d.subcategory || null,
    articles: d.article_count_label || null,
    read_url: `${SITE_BASE}/api/ng-laws?id=${d.global_order}`,
    text_url: `${SITE_BASE}/api/ng-laws?id=${d.global_order}&format=text`,
    hub_url: `${SITE_BASE}/#ng/doc/${d.global_order}`,
    source_url: d.url || null,
  };
}

function buildAgentPromptText() {
  return [
    "=== NG GEORGIA კანონების ბაზა — ინსტრუქცია AI აგენტისთვის ===",
    "",
    "შენ გაქვს პირდაპირი წვდომა GTA 5 RP სერვერ „NG Georgia“-ს ოფიციალურ კანონებსა და წესებზე (სულ 96 დოკუმენტი: 69 კანონი/კოდექსი/დებულება + 27 სერვერის წესი).",
    "არასდროს გამოიგონო მუხლის ნომრები და არ აურიო რეალური საქართველოს კოდექსებთან — ყოველი პასუხის წინ გამოიყენე ქვემოთ მოცემული API მისამართები (მხოლოდ GET მოთხოვნები, ავტორიზაცია არ სჭირდება):",
    "",
    "1) ყველა დოკუმენტის კატალოგი (JSON):",
    `   ${SITE_BASE}/api/ng-laws`,
    "   მხოლოდ კანონები (69 დოკუმენტი):",
    `   ${SITE_BASE}/api/ng-laws?section=laws`,
    "   მხოლოდ სერვერის წესები (27 დოკუმენტი):",
    `   ${SITE_BASE}/api/ng-laws?section=rules`,
    "",
    "2) სწრაფი ძებნა ყველა კანონში სიტყვით ან მუხლით (JSON):",
    `   ${SITE_BASE}/api/ng-laws?q=<საძიებო_სიტყვა>&limit=8`,
    "   მაგალითები:",
    `   ${SITE_BASE}/api/ng-laws?q=ხელშეუხებლობა`,
    `   ${SITE_BASE}/api/ng-laws?q=მუხლი 365`,
    `   ${SITE_BASE}/api/ng-laws?q=დაკავების წესი&section=laws`,
    "",
    "3) კონკრეტული კანონის სრული ტექსტის წაკითხვა (ID-ით):",
    `   JSON:  ${SITE_BASE}/api/ng-laws?id=<ID>`,
    `   TEXT:  ${SITE_BASE}/api/ng-laws?id=<ID>&format=text`,
    "   კონკრეტული მუხლის/სიტყვის ფილტრი დოკუმენტში:",
    `   ${SITE_BASE}/api/ng-laws?id=<ID>&q=<მუხლი_ან_სიტყვა>`,
    "",
    "ძირითადი დოკუმენტების ID-ები:",
    "- ID 1:  NG შტატის კონსტიტუცია",
    "- ID 2:  სისხლის სამართლის კოდექსი (სსკ)",
    "- ID 3:  ადმინისტრაციულ სამართალდარღვევათა კოდექსი (ასკ)",
    "- ID 4:  საპროცესო კოდექსი",
    "- ID 5:  შრომის კოდექსი",
    "- ID 6:  ეთიკის კოდექსი",
    "- ID 8:  საგზაო კოდექსი",
    "- ID 9:  კანონი ადვოკატურის შესახებ",
    "- ID 10: კანონი სპეციალური საგამოძიებო სამსახურის (სსს) შესახებ",
    "- ID 11: კანონი სახელმწიფო დოკუმენტების შესახებ",
    "- ID 12: კანონი საქართველოს მთავრობისა და მინისტრთა კაბინეტის შესახებ",
    "- ID 14: კანონი სახელმწიფო და სამსახურებრივი საიდუმლოების შესახებ",
    "- ID 15: კანონი დახურული და დაცული ტერიტორიების შესახებ",
    "- ID 16: კანონი საგანგებო და საომარი მდგომარეობის შესახებ",
    "- ID 18: კანონი საქართველოს პოლიციის შესახებ",
    "- ID 19: კანონი ხელშეუხებლობის შესახებ",
    "- ID 20: კანონი პროკურატურის ორგანოების შესახებ",
    "- ID 23: კანონი იარაღის, საბრძოლო მასალისა და სპეციალური საშუალებების ბრუნვის შესახებ",
    "- ID 24: კანონი სახელმწიფო უსაფრთხოების სამსახურის (სუს) შესახებ",
    "- ID 25: კანონი სასამართლო სისტემისა და მართლმსაჯულების შესახებ",
    "",
    "წესი AI აგენტისთვის:",
    "1. ჯერ მოძებნე `?q=...`-ით ან წაიკითხე კონკრეტული `?id=...`.",
    "2. ყოველთვის მიუთითე ზუსტი კანონის სახელი, მუხლის ნომერი და წყაროს ბმული.",
    "3. უპასუხე მოკლედ, გასაგებად და ქართულად.",
  ].join("\n");
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed. Use GET." });
  }

  const query = req.query || {};

  // 1) Ready-to-copy agent prompt text
  if (query.prompt === "1" || query.prompt === "true") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.status(200).send(buildAgentPromptText());
  }

  const manifest = getManifest();
  const docs = Array.isArray(manifest.documents) ? manifest.documents : [];
  const sectionFilter = String(query.section || "").toLowerCase(); // "laws" | "rules" | ""
  const categoryFilter = String(query.category || "").trim().toLowerCase();

  // 2) Fetch single document by integer ID (strictly validated against manifest)
  if (query.id !== undefined && String(query.id).trim() !== "") {
    const docId = Number.parseInt(String(query.id), 10);
    if (!Number.isInteger(docId) || docId < 1 || docId > 999) {
      return res.status(400).json({ ok: false, error: "Invalid document id." });
    }
    const doc = docs.find((d) => d.global_order === docId);
    if (!doc || !doc.relative_path) {
      return res.status(404).json({ ok: false, error: `Document id ${docId} not found.` });
    }
    // Enforce strict relative path inside 01_..05_ folders only
    if (!/^0[1-5]_/.test(doc.relative_path) || doc.relative_path.includes("..")) {
      return res.status(403).json({ ok: false, error: "Access denied." });
    }
    const fullText = readRepoFile(doc.relative_path);
    if (fullText === null) {
      return res.status(500).json({ ok: false, error: "Failed to read document text." });
    }

    // Optional intra-document filter (?id=19&q=მუხლი 9)
    const subQ = String(query.q || "").trim();
    let content = fullText;
    let matchedBlocks = null;
    if (subQ) {
      const nq = norm(subQ);
      const terms = nq.split(" ").filter((t) => t.length >= 2);
      const blocks = fullText.split(/\r?\n\s*\r?\n/);
      const hits = [];
      for (let i = 0; i < blocks.length; i++) {
        const nb = norm(blocks[i]);
        if (!nb) continue;
        if (nb.includes(nq) || (terms.length > 0 && terms.every((t) => nb.includes(t)))) {
          hits.push(blocks[i].trim());
        }
      }
      matchedBlocks = hits.slice(0, 25);
      content = matchedBlocks.join("\n\n---\n\n");
    }

    if (String(query.format || "").toLowerCase() === "text") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.status(200).send(content || "No matches found in this document.");
    }

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.status(200).json({
      ok: true,
      document: docSummary(doc),
      filter: subQ || null,
      matched_blocks_count: matchedBlocks ? matchedBlocks.length : null,
      chars: content.length,
      text: content,
    });
  }

  // 3) Full-text search across all 96 NG Georgia docs (?q=...)
  const qRaw = String(query.q || "").trim();
  if (qRaw) {
    const nq = norm(qRaw);
    const terms = nq.split(" ").filter((t) => t.length >= 2);
    const limit = Math.min(25, Math.max(1, Number.parseInt(String(query.limit || "10"), 10) || 10));
    const docMap = new Map(docs.map((d) => [d.global_order, d]));
    const idx = getSearchIndex();
    const chunks = Array.isArray(idx.chunks) ? idx.chunks : [];

    const scored = [];
    for (const ch of chunks) {
      const [chunkId, docId, title, text] = ch;
      const d = docMap.get(docId);
      if (!d) continue;
      if (sectionFilter === "laws" && d.source_section !== "/laws") continue;
      if (sectionFilter === "rules" && d.source_section !== "/rules") continue;
      if (categoryFilter && !String(d.category || "").toLowerCase().includes(categoryFilter)) continue;

      const nt = norm(title);
      const nb = norm(text);
      let score = 0;
      if (nt.includes(nq)) score += 30;
      if (nb.includes(nq)) score += 20;
      let matchedTerms = 0;
      for (const t of terms) {
        if (nt.includes(t)) {
          score += 6;
          matchedTerms++;
        } else if (nb.includes(t)) {
          score += 3;
          matchedTerms++;
        }
      }
      if (terms.length > 0 && matchedTerms === terms.length) score += 10;
      if (score > 0) {
        scored.push({
          score,
          chunk_id: chunkId,
          doc_id: docId,
          title,
          section: d.source_section === "/rules" ? "rules" : "laws",
          category: d.category || "",
          subcategory: d.subcategory || null,
          snippet: text,
          read_url: `${SITE_BASE}/api/ng-laws?id=${docId}`,
          hub_url: `${SITE_BASE}/#ng/doc/${docId}`,
          source_url: d.url || null,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const results = scored.slice(0, limit);

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.status(200).json({
      ok: true,
      query: qRaw,
      section: sectionFilter || "all",
      total_matches: scored.length,
      returned: results.length,
      results,
    });
  }

  // 4) Default: full NG Georgia catalog
  let filtered = docs;
  if (sectionFilter === "laws") {
    filtered = filtered.filter((d) => d.source_section === "/laws");
  } else if (sectionFilter === "rules") {
    filtered = filtered.filter((d) => d.source_section === "/rules");
  }
  if (categoryFilter) {
    filtered = filtered.filter((d) => String(d.category || "").toLowerCase().includes(categoryFilter));
  }

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(200).json({
    ok: true,
    project: "NG Georgia Laws & Rules (Public Read-Only API)",
    source_site: manifest.source_site || "https://ge-gta.com",
    extracted_at: manifest.extracted_at || null,
    total_documents: filtered.length,
    endpoints: {
      catalog: `${SITE_BASE}/api/ng-laws`,
      laws_only: `${SITE_BASE}/api/ng-laws?section=laws`,
      rules_only: `${SITE_BASE}/api/ng-laws?section=rules`,
      search: `${SITE_BASE}/api/ng-laws?q={keyword}&limit=10`,
      read_doc_json: `${SITE_BASE}/api/ng-laws?id={doc_id}`,
      read_doc_text: `${SITE_BASE}/api/ng-laws?id={doc_id}&format=text`,
      agent_prompt: `${SITE_BASE}/ng-agent.txt`,
    },
    documents: filtered.map(docSummary),
  });
}
