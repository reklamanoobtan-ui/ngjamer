# AGENTS.md — AI Handoff & Architecture Guide

> **Read this file and `CHANGELOG.md` first before making any edits to this repository.**
> Also inspect `git log -n 10 --stat` to see recent commits from the owner, collaborators, or previous AI sessions.

---

## 1. Project Overview
**გიორგი — NG Georgia კანონებისა და წესების აუდიო ბოტი (v2)** is a Georgian-language interactive audio assistant built strictly on the official legislation and server rules of **NG Georgia (GTA 5 RP)**:
- Source of truth: `ge-gta.com/laws` (**69** documents) + `ge-gta.com/rules` (**27** documents) = **96** documents (**3,621** indexed chunks).
- All 96 source documents are archived as UTF-8 `.txt` files across `01_კონსტიტუცია/` through `05_პროექტის_წესები/` and indexed in `manifest.json` + `laws_data.js`.

---

## 2. Architecture & File Map
| File / Folder | Purpose |
| --- | --- |
| `index.html` | Single-page UI, 12-org menu bar, centered Giorgi audio bot, dual-mode TTS player (`/api/tts` + Web Speech fallback), `prepareSpeechText()` Georgian pronunciation formatter, 13 RP advice cards, simplified-first Answer Panel + collapsible official specifics drawer, 2-tab Document Modal, 96-doc explorer. |
| `laws_data.js` | Client bundle setting `window.NG_LAWS_DB = { docs: [...96], chunks: [...3621] }`. Do NOT hand-edit unless re-extracting from `ge-gta.com`. |
| `simplified_data.js` | `window.NG_SIMPLIFIED_DOCS` (`1..96`) + `window.getNGSimplifiedDoc(doc)` — plain-Georgian simplified summaries & bullets for **every single one** of the 96 documents. |
| `org_menus.js` | `window.NG_ORG_MENUS` — **12** per-organization menus (`all`, `crime`, `bikers`, `family`, `police`, `ssg`, `sis`, `guard`, `sps`, `ems`, `gov`, `news`), each ordered Priority 1 (🔴) → 2 (🟡) → 3 (🟢). |
| `advice_data.js` | `window.NG_ADVICE_PLAYBOOKS` — **13** practical RP situation playbooks ("რა ვქნა?") covering crime, police/detention, and citizen scenarios. |
| `search_engine.js` | `window.createNGSearchEngine(DB)` — intent-aware Georgian semantic search (`latinToGeorgian`, `looseKa` typo tolerance, `stemKa`, `CONCEPT_SYNONYMS`, 21 `INTENTS`, advice playbook detection, OOC prison time calculator, `simplifyLegalSnippet`). |
| `server.py` | Local & cloud (Render) Python `ThreadingHTTPServer` serving static files + `GET /api/health` + `GET/POST /api/tts` via `edge-tts` (`ka-GE-GiorgiNeural`, `ka-GE-EkaNeural`) with 120-item LRU cache. |
| `netlify/functions/tts.mjs` | Netlify serverless function (`POST/GET /api/tts`) using `edge-tts-universal` so Giorgi voice works on `*.netlify.app` in Chrome, Safari, iOS, and Android. |
| `netlify/functions/health.mjs` | Netlify serverless function (`GET /api/health`). |
| `netlify.toml` & `package.json` | Netlify build & function bundling configuration (Node 20 + `esbuild` + `edge-tts-universal` + `ws`). |
| `render.yaml` & `requirements.txt` | Alternative Python hosting config for Render.com. |
| `manifest.json` | Canonical metadata for all 96 extracted documents (`title`, `category`, `subcategory`, `url`, local path). |
| `validate_repo.py` | Fast integrity script verifying all doc title references, all 96 simplified IDs, and `server.py` syntax. |
| `CHANGELOG.md` | Chronological log of all changes made by humans and AI agents. |

---

## 3. Non-Negotiable Product Rules (DO NOT BREAK)
1. **Strict Grounding (Zero Hallucination):**
   - Never invent rules, fines, timers, or factions. Every fact MUST come from the 96 `.txt` files in this repository.
   - Official crime lore: 4 street gangs (`The Families`, `The Ballas Gang`, `Los Santos Vagos`, `Marabunta Grande`), 2 biker MCs (`The Lost MC`, `Angels of Death`), and criminal-branch families (`საოჯახო ორგანიზაციები`). There is **no separate "მაფია" faction** — keep the honest explanation when users ask about mafia.
2. **Simplified Voice First, Specifics Separate:**
   - Giorgi's voice (`ka-GE-GiorgiNeural`) MUST speak plain, simplified Georgian by default (`simpleSpeech`), NEVER raw bureaucratic prose.
   - Verbatim official articles stay collapsed behind the **`📖 რთული / ოფიციალური ტექსტის ნახვა (კონკრეტიკა)`** toggle button (and Tab 2 in the Document Modal).
3. **Georgian TTS Pronunciation Rules (`prepareSpeechText` in `index.html`):**
   - Dotted article/clause numbers (`4.1.`, `4.1.1.`, `1.9`, `16.1`, `185.2.`) MUST be converted to Georgian number words (`ოთხი ერთი`, `ერთი ცხრა`) via `numToKa()` so Microsoft Neural TTS never misreads them as calendar dates (`4 იანვარი`). Real 4-digit-year dates (`01.02.2026`) and times (`23:00`) must stay intact.
4. **Verbatim Title Integrity:**
   - Every `title` in `org_menus.js` and every string in `boostDocs` / `docHints` (`search_engine.js`, `advice_data.js`, `org_menus.js`) MUST match `manifest.json` verbatim (case-sensitive!).
   - `window.NG_LAWS_DB` uses `DB.docs.length` and `DB.chunks.length` (there is NO `DB.stats` property).

---

## 4. Mandatory Workflow for Every AI Before Pushing to GitHub
Whenever you make any change to this repository:
1. **Sync first:** Run `git pull --rebase` to pull any changes from collaborators or other AIs.
2. **Validate before commit:** Run `python validate_repo.py` — confirm **0** missing references, **96/96** simplified docs, and valid `server.py` syntax.
3. **Update `CHANGELOG.md`:** Add a new dated section at the top of `CHANGELOG.md` listing:
   - Date & short title
   - Exact files added/modified
   - Summary of what changed and why
4. **Commit & push cleanly:** Use a clear commit message describing what changed so both `git log` and `CHANGELOG.md` stay completely transparent.
