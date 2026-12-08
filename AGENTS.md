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
| `index.html` | **Unified SPA: Multi-Server Hub + NG Georgia Audio Bot (v2)** — opens with the centered glowing server selector (`#serverHubOverlay`, NG Georgia logo `assets/ng_logo.png`), left-edge sticky Discord dock (`#floatingDiscordDock`, switching between `JamerRp DC` on Hub and `NG DC` inside NG), auto-playing welcome audio (`assets/intro.mp3`, synchronous playback on NG entry without page reload), and full NG Georgia Audio Bot (`#ngAppRoot` at `#ng` — 12-org menu bar, Giorgi dual-mode TTS player, sticky right-edge floating voice dock, `prepareSpeechText()`, 13 RP advice cards, simplified-first Answer Panel + collapsible official specifics drawer, 2-tab Document Modal, dynamic explorer, and `← სერვერები` toggle back to Hub). |
| `servers_config.js` | `window.RP_SERVERS` (with per-server `discordName` / `discordUrl`) + `window.RP_COMMUNITY_PROMO` (`JamerRp DC`). Edit here to add new GTA 5 RP servers or update Discord invite links. |
| `ng.html` | Clean redirect to `./#ng` preserving legacy bookmarks/links to `/ng.html`. |
| `shinauri.html` & `shinauri/` | **Shinauri MMORPG Survival (Minecraft Java 1.20.4) Audio Bot & Wiki** — dedicated emerald-diamond themed server page with 15 official Discord wiki docs (`shinauri/wiki_docs/*.txt`, `shinauri_data.js`), 15/15 simplified summaries (`shinauri_simplified.js`), 6 category menus (`shinauri_menus.js`), 8 practical advice playbooks (`shinauri_advice.js`), bilingual intent search + rune capacity calculator (`shinauri_search.js`), left sticky `Shinauri DC` + one-click `Shinauri.online` IP copy dock, and right floating voice dock. |
| `assets/site_logo.jpg`, `assets/ng_logo.png`, `assets/shinauri_logo.png` & `assets/intro.mp3` | Main site crest logo (`Georgian Roleplay` — obsidian/crimson/gold Hub theme), NG Georgia logo, Shinauri Minecraft server logo, and ElevenLabs welcome voice (`assets/intro.mp3`). |
| `laws_data.js` | Client bundle setting `window.NG_LAWS_DB = { docs: [...96], chunks: [...3621] }`. Do NOT hand-edit unless re-extracting from `ge-gta.com`. |
| `simplified_data.js` | `window.NG_SIMPLIFIED_DOCS` (`1..96`) + `window.getNGSimplifiedDoc(doc)` — plain-Georgian simplified summaries & bullets for **every single one** of the 96 documents. |
| `org_menus.js` | `window.NG_ORG_MENUS` — **12** per-organization menus (`all`, `crime`, `bikers`, `family`, `police`, `ssg`, `sis`, `guard`, `sps`, `ems`, `gov`, `news`), each ordered Priority 1 (🔴) → 2 (🟡) → 3 (🟢). |
| `advice_data.js` | `window.NG_ADVICE_PLAYBOOKS` — **13** practical RP situation playbooks ("რა ვქნა?") covering crime, police/detention, and citizen scenarios. |
| `search_engine.js` | `window.createNGSearchEngine(DB)` — intent-aware Georgian semantic search (`latinToGeorgian`, `looseKa` typo tolerance, `stemKa`, `CONCEPT_SYNONYMS`, 21 `INTENTS`, advice playbook detection, OOC prison time calculator, `simplifyLegalSnippet`). |
| `server.py` | Local & cloud (Render) Python `ThreadingHTTPServer` serving static files + `GET /api/health` + `GET/POST /api/tts` via `edge-tts` (`ka-GE-GiorgiNeural`, `ka-GE-EkaNeural`) with 120-item LRU cache. |
| `api/tts.js` & `api/health.js` & `vercel.json` | **Vercel** serverless functions (`/api/tts` & `/api/health`) using native 2026 v2 `Sec-MS-GEC` (`ws` + `node:crypto`), recommended free host with 100 deploys/day and zero sleep. |
| `netlify/functions/tts.mjs` | Netlify serverless function (`POST/GET /api/tts`) using native 2026 v2 `Sec-MS-GEC` (`ws` + `node:crypto`). |
| `netlify/functions/health.mjs` | Netlify serverless function (`GET /api/health`). |
| `netlify.toml` & `package.json` | Netlify build & function bundling configuration (Node 20 + `esbuild` + `edge-tts-universal` + `ws`). |
| `render.yaml` & `requirements.txt` | Alternative Python hosting config for Render.com. |
| `manifest.json` | Canonical metadata for all extracted documents (`title`, `category`, `subcategory`, `url`, `sha256`, `relative_path`). Auto-updated by `rebuild_db.py`. |
| `rebuild_db.py` | **One-command DB rebuilder** (`python rebuild_db.py`). Scans all `01_*`..`09_*` `.txt` folders, preserves existing doc IDs, detects added/modified/removed docs via SHA-256, re-chunks articles, and regenerates `laws_data.js`, `manifest.json`, and `INDEX.txt`. |
| `validate_repo.py` | Fast integrity script verifying `.txt` ↔ `manifest.json` ↔ `laws_data.js` sync, all doc title references, simplified summaries, and Python syntax. |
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

## 4. How to Update Changed Rules or Add New Rules (`ge-gta.com`)
The codebase is **100% dynamic** — `index.html` automatically computes document counts, category tabs, advice counts, and database update dates from `laws_data.js`. When NG Georgia changes a rule or adds a new law/event:
1. **Update or add the `.txt` file** inside the matching numbered folder (`01_კონსტიტუცია/`, `02_კოდექსები/`, `03_კანონები/`, `04_ფრაქციები/...`, `05_პროექტის_წესები/...`, or a new `06_*` folder).
   - Keep the `====` header (`სათაური:`, `წყარო განყოფილება:`, `კატეგორია:`, `ბმული:`) when possible (if omitted, `rebuild_db.py` infers metadata from the folder & filename).
2. **Rebuild the client database in 1 command:**
   ```bash
   python rebuild_db.py --dry-run   # preview added / modified / removed docs
   python rebuild_db.py             # regenerates laws_data.js, manifest.json, INDEX.txt
   ```
   Existing doc IDs (`1..96`) are automatically preserved; new docs receive sequential IDs (`97+`).
3. **Update plain-Georgian summaries & menus (if numbers/rules changed):**
   - Add or override simplified summaries in **`simplified_data.js`** inside `SIMPLIFIED_BY_TITLE` (keyed by exact document title — immune to ID changes!). Even without a manual entry, new docs automatically receive a clean auto-simplified summary.
   - If relevant, add the new document title to the right priority tier in **`org_menus.js`**, or update affected playbooks/intents in **`advice_data.js`**, **`advice_facts.json`**, and **`search_engine.js`**.
   - `python rebuild_db.py` and `python validate_repo.py` automatically run **`check_advice_facts.py`** to verify every `"რა ვქნა?"` playbook's cited numbers and pinned verbatim snippets (`advice_facts.json`) still match the current `.txt` rules — whenever a rule changes or a new rule is added, update the affected `"რა ვქნა?"` playbooks (or add new ones) and refresh `advice_facts.json` so `check_advice_facts.py` stays clean.
4. **Validate, log & push** (see Section 5 below) → Vercel (`https://jamerrp.vercel.app`) auto-deploys in ~15–20 seconds!

---

## 4b. How to Update Changed Shinauri Rules / Classes / Bosses (Discord Wiki)
Shinauri (`shinauri.html`) is also **100% dynamic & future-proof** — doc counts, categories, advice counts, and update dates are computed live from `shinauri/shinauri_data.js`. When Shinauri changes rules, rebalances a class/boss, or adds a new wiki post (e.g., Mage / Assassin):
1. **Edit an existing `.txt` or drop a new `.txt`** inside `shinauri/wiki_docs/` (keep the `სათაური:`, `კატეგორია:`, `ქვეკატეგორია:`, `წყარო:` header followed by `====`, or omit it to auto-infer). Strictly exclude player comments!
2. **Rebuild the Shinauri DB in 1 command:**
   ```bash
   python shinauri/rebuild_shinauri_db.py --dry-run   # preview added / modified / removed docs
   python shinauri/rebuild_shinauri_db.py             # regenerates shinauri/shinauri_data.js & shinauri/manifest.json
   ```
   Existing doc IDs (`1..15`) are preserved automatically; new docs receive sequential IDs (`16+`).
3. **Update plain-Georgian summaries & menus (optional for new docs):**
   - Add or override summaries in `shinauri/shinauri_simplified.js` inside `SIMPLIFIED_BY_TITLE` (keyed by exact document title — immune to ID changes!). Even without a manual entry, new docs automatically receive a clean auto-simplified summary via `autoSimplifyShinauriDoc()`.
   - Add new doc titles to the right menu in `shinauri/shinauri_menus.js` or update playbooks in `shinauri/shinauri_advice.js` if numbers/rules changed.
4. **Validate, log & push** → `python validate_repo.py` checks BOTH NG Georgia AND Shinauri `.txt` ↔ `manifest.json` ↔ `.js` SHA-256 sync!

---

## 5. Mandatory Workflow for Every AI Before Pushing to GitHub
Whenever you make any change to this repository:
1. **Sync first:** Run `git pull --rebase` to pull any changes from collaborators or other AIs.
2. **Rebuild DB if any `.txt` changed:** Run `python rebuild_db.py` (for NG Georgia) and/or `python shinauri/rebuild_shinauri_db.py` (for Shinauri).
3. **Validate before commit:** Run `python validate_repo.py` — confirm **0** errors (`.txt` ↔ `manifest.json` ↔ `laws_data.js` sync, zero broken refs, valid Python syntax).
4. **Update `CHANGELOG.md`:** Add a new dated section at the top of `CHANGELOG.md` listing:
   - Date & short title
   - Exact files added/modified
   - Summary of what changed and why
5. **Commit & push cleanly:** Use a clear commit message describing what changed so both `git log` and `CHANGELOG.md` stay completely transparent.
