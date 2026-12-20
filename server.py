import argparse
import asyncio
from collections import OrderedDict
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import threading
import time
from urllib.error import HTTPError
from urllib.parse import parse_qs, quote, urlparse
import urllib.request

import edge_tts

import admin_backend
import analytics_local

ROOT_DIR = Path(__file__).resolve().parent


def _load_dotenv():
    env_path = ROOT_DIR / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()
ALLOWED_VOICES = {
    "ka-GE-GiorgiNeural": "Giorgi (ქართული მამაკაცის ხმა)",
    "ka-GE-EkaNeural": "Eka (ქართული ქალის ხმა)",
}
RATE_RE = re.compile(r"^[+-]\d{1,2}%$")
MAX_TTS_CHARS = 2500
CACHE_MAX = 120

_cache_lock = threading.Lock()
_tts_cache: OrderedDict[tuple[str, str, str], bytes] = OrderedDict()

AI_CACHE_PATH = ROOT_DIR / ".ai_cache.json"
AI_CACHE_MAX = 500
_ai_lock = threading.Lock()
_ai_cache: OrderedDict[str, dict] = OrderedDict()
_dead_keys: dict[str, float] = {}

if AI_CACHE_PATH.exists():
    try:
        for k, v in json.loads(AI_CACHE_PATH.read_text(encoding="utf-8")).items():
            _ai_cache[k] = v
    except Exception:
        pass


def _save_ai_cache():
    try:
        AI_CACHE_PATH.write_text(json.dumps(dict(_ai_cache), ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


DEPLOY_API_URL_DEFAULT = "https://api.deploy.com/api/v1/chat/completions"
DEPLOY_MODEL = "deepseek-ai/deepseek-v4.1-flash-1214"


def _get_api_keys() -> list[str]:
    # Single provider: deploy.com with deepseek-ai/deepseek-v4.1-flash-1214 only.
    raw = os.environ.get("AI_API_KEYS", "").strip()
    seen, keys = set(), []

    def _push(entry: str) -> None:
        if entry and entry not in seen:
            seen.add(entry)
            keys.append(entry)

    for part in re.split(r"[\s,;]+", raw):
        k = part.strip()
        if not k:
            continue
        segs = k.split("|")
        if len(segs) >= 3:
            url = segs[0].strip() if "api.deploy.com" in segs[0].lower() else DEPLOY_API_URL_DEFAULT
            secret = "|".join(segs[2:]).strip()
            if secret:
                _push(f"{url}|{DEPLOY_MODEL}|{secret}")
        else:
            _push(f"{DEPLOY_API_URL_DEFAULT}|{DEPLOY_MODEL}|{k}")
    return keys


def _norm_question(q: str) -> str:
    s = re.sub(r'[?!.,:;"\'„“«»()[\]{}—–\-]', " ", (q or "").lower())
    s = s.replace("₾", "ლ")
    s = re.sub(r"სისიხლ", "სისხლ", s)
    s = re.sub(r"ბუხრებ|ბუხლებ", "მუხლებ", s)
    s = re.sub(r"არარეგალურ|არა\s+რეგალურ|არ\s+რეგალურ", "არალეგალურ", s)
    s = re.sub(r"იცენზე|იცენზია|იცენზი", "ლიცენზია", s)
    s = re.sub(r"იარაღებიე", "იარაღები", s)
    s = re.sub(r"დავიძირე|დავიძი(?=\s|$)", "დავიჭირე", s)
    s = re.sub(r"გენისპექც", "გენინსპექც", s)
    s = re.sub(r"მინემალ|მიიმალ", "მინიმალ", s)
    s = re.sub(r"გადაიკეტ", "გადაკეტ", s)
    if re.search(r"(კრიმინალ|ქურდ|ტიპ|კაც|პოლიც|მანქან|გამტაც|მძარცვ|მუხლ|ჩავსვ|დავაკავ|რა ვქნ)", s):
        s = re.sub(r"დავიჯერე", "დავიჭირე", s)
    before_fillers = s
    s = re.sub(r"^(?:(?:კაროჩე|მოკლედ|ანუ|მეთქი|მოუსმინე|გისმენ|ბოტ|ბოტო)[\s,.:;\-]+)+", "", s)
    if not s:
        s = before_fillers
    return re.sub(r"\s+", " ", s).strip()


def _resolve_provider(entry: str) -> tuple[str, str, str, str]:
    parts = str(entry or "").split("|")
    if len(parts) >= 3:
        return ("custom", parts[0].strip(), parts[1].strip(), "|".join(parts[2:]).strip())
    return ("custom", DEPLOY_API_URL_DEFAULT, DEPLOY_MODEL, str(entry or "").strip())


def _strip_thinking(text: str) -> str:
    s = re.sub(r"<think>[\s\S]*?</think>", "", str(text or ""), flags=re.I)
    return re.sub(r"</?think>", "", s, flags=re.I).strip()


def _looks_like_english_reasoning(text: str) -> bool:
    s = (text or "").strip()
    if not s:
        return True
    if re.match(r"^(Thinking Process:|The user is asking|Let's check|Step \d+:)", s, flags=re.I):
        return True
    ka = len(re.findall(r"[\u10A0-\u10FF]", s))
    lat = len(re.findall(r"[A-Za-z]", s))
    return lat > 40 and ka < 10



def _repair_truncated_json(text: str) -> str:
    s = (text or "").strip()
    if not s:
        return s
    in_str = False
    esc = False
    stack: list[str] = []
    for ch in s:
        if esc:
            esc = False
            continue
        if ch == "\\":
            esc = True
            continue
        if in_str:
            if ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
            continue
        if ch in "{[":
            stack.append(ch)
        elif ch in "}]":
            if stack:
                stack.pop()
    if esc:
        s = s[:-1]
    if in_str:
        s += '"'
    s = re.sub(r"[,\s]+$", "", s)
    while stack:
        s += "}" if stack.pop() == "{" else "]"
    return s


def _parse_json_loose(text: str):
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", (text or "").strip(), flags=re.I).strip()
    if not cleaned:
        return None
    bases = []
    idx = cleaned.find("{")
    if idx > 0:
        bases.append(cleaned[idx:])
    bases.append(cleaned)
    for base in bases:
        end = base.rfind("}")
        trimmed = base[: end + 1] if end > 0 else base
        for cand in (base, trimmed, _repair_truncated_json(base)):
            try:
                obj = json.loads(cand)
            except Exception:
                continue
            if isinstance(obj, dict):
                return obj
    return None


def _extract_ai_fields(text: str):
    src = text or ""
    if '"summary"' not in src:
        return None

    def unesc(v: str) -> str:
        return (
            v.replace("\\n", "\n")
            .replace("\\t", " ")
            .replace('\\"', '"')
            .replace("\\\\", "\\")
        )

    def clean(v: str) -> str:
        v = unesc(v)
        v = re.split(r'"\s*,\s*"|"\s*}\s*$', v)[0]
        return v.strip()

    def grab(key: str) -> str:
        m = re.search(r'"' + key + r'"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)', src, flags=re.S)
        return clean(m.group(1)) if m else ""

    summary = grab("summary")
    speech = grab("speech")
    m_bul = re.search(r'"bullets"\s*:\s*\[([\s\S]*?)(?:\]|$)', src)
    bullets = []
    if m_bul:
        for bm in re.finditer(r'"((?:[^"\\]|\\.)*)(?:"|$)', m_bul.group(1)):
            b = clean(bm.group(1))
            if b:
                bullets.append(b)
    if not summary and not bullets:
        return None
    return {"summary": summary or bullets[0], "bullets": bullets[:5], "speech": speech or summary or bullets[0]}


def _salvage_ai_text(cleaned: str) -> dict:
    """Extract summary/bullets from partially broken JSON or plain text (never returns raw JSON)."""
    text = (cleaned or "").strip()
    obj = _parse_json_loose(text)
    if isinstance(obj, dict):
        summary = _strip_thinking(obj.get("summary") or "")
        if summary:
            bullets = [
                _strip_thinking(str(b))
                for b in (obj.get("bullets") or [])
                if _strip_thinking(str(b))
            ]
            speech = _strip_thinking(obj.get("speech") or "") or summary
            return {"summary": summary, "bullets": bullets[:5], "speech": speech}
    fields = _extract_ai_fields(text)
    if fields:
        return fields
    if text.lstrip().startswith("{"):
        # Looks like JSON we could not understand — reject instead of showing it.
        return {"summary": "", "bullets": [], "speech": ""}
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    if not lines:
        lines = [text]
    return {"summary": lines[0], "bullets": lines[1:5], "speech": " ".join(lines[:6])}


ANALYSIS_NOTE = "⚠️ ბოტის ანალიზი — ადმინისტრაციის მიერ არ არის დადასტურებული."
ANALYSIS_NOTE_SPEECH = "ეს არის ბოტის ანალიზი და არ არის დადასტურებული ადმინისტრაციის მიერ."


def _token_overlap_score(a_tokens: list[str], b_tokens: list[str]) -> float:
    q = set(a_tokens)
    p = set(b_tokens)
    if not q or not p:
        return 0.0
    inter = 0
    for t in q:
        for u in p:
            n = min(5, len(t), len(u))
            if n >= 3 and t[:n] == u[:n]:
                inter += 1
                break
    min_size = min(len(q), len(p))
    union = len(q) + len(p) - inter
    return max(inter / min_size, inter / union)


def _find_related_taught(ctx_id: str, question: str, limit: int = 3) -> list[dict]:
    items = admin_backend.load_taught_qa()
    if not items:
        return []
    q_toks = [t for t in admin_backend.norm_question(question).split(" ") if len(t) >= 3]
    if len(q_toks) < 2:
        return []
    scored = []
    for it in items:
        ic = it.get("ctxId") or "global"
        if ic != "global" and ic != ctx_id:
            continue
        variants = [it.get("question") or ""] + list(it.get("aliases") or [])
        best = 0.0
        for v in variants:
            if not v:
                continue
            p_toks = [t for t in admin_backend.norm_question(v).split(" ") if len(t) >= 3]
            score = _token_overlap_score(q_toks, p_toks)
            if score > best:
                best = score
        if best >= 0.34:
            scored.append((best, it))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [it for _, it in scored[:limit]]


SITE_BASE_URL = "https://www.jamer.live"
_MANIFEST_DOCS = None
_LINK_REQUEST_RE = re.compile(
    r"(ლინკ|ბმულ|\blink\b|\burl\b|სად ვნახო|სად ვნახოთ|სად ვიხილო|სად მოვძებნო|სად არის|სადაა|მაჩვენე|გამომიგზავნე|პირდაპირი)",
    re.I,
)
_DOC_EXPANSIONS = [
    ("სსკ", "სისხლის სამართლის კოდექსი"),
    ("ასკ", "ადმინისტრაციულ სამართალდარღვევათა კოდექსი"),
    ("სუს", "სახელმწიფო უსაფრთხოების სამსახური"),
    ("სსს", "სპეციალური საგამოძიებო სამსახური"),
    ("სპს", "სპეციალური პენიტენციური სამსახური"),
    ("სსდ", "ჯანდაცვის სასწრაფო სამედიცინო დახმარება"),
]
_DOC_STOPWORDS = {
    "რა", "რას", "როგორ", "როცა", "სად", "რატომ", "ვინ", "თუ", "და", "ან", "ეს", "ის",
    "მე", "შენ", "ჩვენ", "თქვენ", "არის", "ვარ", "ხარ", "მომეცი", "მაჩვენე", "ლინკი",
    "ბმული", "ბმულის", "ლინკის", "გთხოვ", "მინდა", "რომ", "კანონი", "კანონის", "წესი",
    "წესის", "წესები", "წესების", "მუხლი", "მუხლის", "ნომერი", "მაქვს", "უნდა", "როგორი",
    "რამდენი", "რომელი", "მაშინ", "აქ", "ამის", "იმის", "კი", "ხო", "აბა", "პირდაპირი",
    "დამიდე", "მომწერე", "გამომიგზავნე", "ლინკს", "ბმულს", "link", "links", "url",
    "please", "the", "for", "about", "what", "where", "how",
}


def _load_manifest_docs() -> list[dict]:
    global _MANIFEST_DOCS
    if _MANIFEST_DOCS is not None:
        return _MANIFEST_DOCS
    docs: list[dict] = []
    try:
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "manifest.json")
        with open(p, "r", encoding="utf-8") as f:
            data = json.load(f)
        for d in data.get("documents") or []:
            if not d.get("global_order") or not d.get("title"):
                continue
            docs.append({
                "id": int(d.get("global_order")),
                "title": str(d.get("title") or ""),
                "url": str(d.get("url") or ""),
                "title_norm": _norm_question(str(d.get("title") or "")),
            })
    except Exception:
        docs = []
    _MANIFEST_DOCS = docs
    return docs


def _build_doc_links(question: str, excerpts: list, doc_title: str = "", limit: int = 2) -> list[dict]:
    docs = _load_manifest_docs()
    if not docs:
        return []
    by_id = {d["id"]: d for d in docs}
    by_title = {d["title_norm"]: d for d in docs}
    picked: dict[int, dict] = {}

    def add(doc: dict | None, chunk_id=None, heading: str = "") -> None:
        if not doc:
            return
        did = doc["id"]
        if did in picked:
            if not picked[did].get("chunkId") and chunk_id:
                picked[did] = _make_link(doc, chunk_id, heading)
            return
        if len(picked) >= limit:
            return
        picked[did] = _make_link(doc, chunk_id, heading)

    if doc_title:
        add(by_title.get(_norm_question(doc_title)))

    for e in (excerpts or [])[:2]:
        if not isinstance(e, dict):
            continue
        did = e.get("docId")
        doc = by_id.get(int(did)) if did else None
        if doc is None and e.get("docTitle"):
            doc = by_title.get(_norm_question(str(e.get("docTitle") or "")))
        if not doc:
            continue
        add(doc, e.get("chunkId") or e.get("chunk_id"), str(e.get("heading") or ""))

    if not picked:
        # Match the question against manifest document titles.
        q = question or ""
        for acronym, expansion in _DOC_EXPANSIONS:
            if acronym in q:
                q += " " + expansion
        tokens = [
            t for t in _norm_question(q).split(" ")
            if len(t) >= 3 and t not in _DOC_STOPWORDS
        ]
        tokens = list(dict.fromkeys(tokens))
        norm_q = _norm_question(question)
        scored = []
        for doc in docs:
            title_toks = [t for t in doc["title_norm"].split(" ") if t]
            score = 0
            matched = 0
            for t in tokens:
                pre = t[:6]
                hit = False
                for tt in title_toks:
                    if tt == t:
                        hit = True
                        score += 5
                        break
                    if len(pre) >= 3 and tt.startswith(pre):
                        hit = True
                        score += 4
                        break
                    if len(t) >= 4 and len(tt) >= 3 and t.startswith(tt[:min(5, len(tt))]):
                        hit = True
                        score += 3
                        break
                if hit:
                    matched += 1
            if not matched:
                continue
            if len(tokens) >= 2 and matched < 2:
                score -= 1
            if norm_q and doc["title_norm"] and doc["title_norm"] in norm_q:
                score += 8
            if score >= 3:
                scored.append((score, doc))
        scored.sort(key=lambda x: x[0], reverse=True)
        if scored:
            top = scored[0][0]
            for score, doc in scored:
                if picked and score < top * 0.7:
                    continue
                add(doc)
                if len(picked) >= limit:
                    break
    return list(picked.values())


def _make_link(doc: dict, chunk_id=None, heading: str = "") -> dict:
    link = {
        "docId": doc["id"],
        "title": doc["title"],
        "url": f"{SITE_BASE_URL}/#ng/doc/{doc['id']}",
        "officialUrl": doc["url"],
    }
    if heading:
        link["heading"] = heading
    return link


def _wants_direct_link(question: str) -> bool:
    return bool(_LINK_REQUEST_RE.search(question or ""))


def _ask_ai(question: str, excerpts: list, advice_context: dict | None, *, taught_only: bool = False, raw_mode: bool = False, chat_history: list | None = None) -> dict:
    ctx_id = (advice_context or {}).get("id") or "global"
    link_requested = _wants_direct_link(question)
    if not raw_mode:
        taught = admin_backend.match_taught_qa(ctx_id, question)
        if taught:
            return {
                "ok": True,
                "summary": taught.get("summary", ""),
                "bullets": taught.get("bullets") or [],
                "speech": taught.get("speech") or taught.get("summary", ""),
                "docTitle": taught.get("docTitle", ""),
                "links": _build_doc_links(question, excerpts, taught.get("docTitle", "")),
                "linkRequested": link_requested,
                "taught": True,
                "cached": True,
                "provider": "admin-taught",
                "model": "taught_qa",
            }
        if taught_only:
            return {"ok": False, "taught": False}

    related_taught = _find_related_taught(ctx_id, question)
    ckey = f"v3::{ctx_id}::{_norm_question(question)}"
    has_chat_history = isinstance(chat_history, list) and len(chat_history) > 0
    if not raw_mode and not has_chat_history:
        with _ai_lock:
            if ckey in _ai_cache:
                _ai_cache.move_to_end(ckey)
                cached_val = dict(_ai_cache[ckey])
                if not _looks_like_english_reasoning(cached_val.get("summary", "")):
                    if not isinstance(cached_val.get("links"), list):
                        cached_val["links"] = _build_doc_links(question, excerpts, cached_val.get("docTitle", ""))
                    cached_val["linkRequested"] = link_requested
                    return {"ok": True, **cached_val, "cached": True}

    if not raw_mode and not excerpts and not advice_context and not related_taught and not has_chat_history:
        return {
            "ok": False,
            "notFound": True,
            "fallback": True,
            "links": _build_doc_links(question, excerpts, ""),
            "linkRequested": link_requested,
            "error": "NG Georgia-ს ბაზაში პასუხი ვერ მოიძებნა",
        }

    keys = _get_api_keys()
    if not keys:
        return {
            "ok": False,
            "fallback": True,
            "links": _build_doc_links(question, excerpts, ""),
            "linkRequested": link_requested,
            "error": "AI_API_KEYS not configured",
        }

    if raw_mode:
        messages = [
            {"role": "system", "content": "უპასუხე მხოლოდ ქართულად სუფთა JSON-ით. აკრძალულია ფიქრები (<think>) და ინგლისური ტექსტი."},
            {"role": "user", "content": question},
        ]
    else:
        sys_prompt = "\n".join([
            "შენ ხარ NG Georgia (GTA 5 RP — ge-gta.com) კანონებისა და წესების ასისტენტი.",
            "მთავარი წესები:",
            "1) უპასუხე მხოლოდ ქართულად, მოკლედ, ადამიანურად და ლოგიკურად. აკრძალულია ინგლისურად ფიქრის, reasoning-ის ან thinking-ის ( thinking, Thinking Process, reasoning) გამოჩენა.",
            "2) დაეყრდენი მხოლოდ ქვემოთ მოცემულ NG Georgia-ის ოფიციალურ ამონარიდებს (და არსებულ კონტექსტს). არ გამოიგონო წესები, ზონები, დრო ან სხვა დეტალები წესებიდან.",
            "3) თუ პასუხი გაურკვეველია, პირდაპირ თქვი რა აკლია, მაგრამ რაც ამონარიდებიდან ჩანს არ გამოტოვო.",
            "4) პასუხში არ დაწერო 'შემოწმებული ფაქტები:', 'დოკუმენტი:', 'წყარო:' ან მსგავსი მეტა-ლეიბლები. მომხმარებელს მიეცი მხოლოდ პასუხი.",
            "5) ეს არის ჩათი: გაითვალისწინე წინა შეტყობინებები და მომხმარებლის გაგრძელებული კითხვა წინა კონტექსტიდან.",
            '6) დააბრუნე მხოლოდ სუფთა JSON ამ ფორმატით: {"summary":"მოკლე მთავარი პასუხი 1-2 წინადადებით","bullets":["პუნქტი 1","პუნქტი 2"],"speech":"მარტივი გასაგები ტექსტი ხმამაღლა წასაკითხად"}',
            "7) შეგიძლია ადმინისტრაციის მიერ ნასწავლი პასუხები მოარგო მსგავს კითხვებს და, საჭიროებისამებრ, ოფიციალურ ამონარიდებთან ერთად დაასკვნა ახალი პასუხი. აკრძალულია კონკრეტული ციფრების, ვადების ან წესების გამოგონება, რომლებიც არც ამონარიდებშია და არც ნასწავლ პასუხებში.",
            "8) თუ მომხმარებელი ითხოვს ლინკს/ბმულს კანონზე ან წესზე, უპასუხე მოკლედ და უთხარი, რომ პასუხს ქვემოთ ახლავს პირდაპირი ბმული შესაბამის დოკუმენტზე. არასოდეს გამოიგონო URL ან დომენი და არ ჩაწერო ბმული ტექსტში — მას სისტემა ავტომატურად დაამატებს.",
            "9) მომხმარებლის კითხვა ხშირად იმპროვიზირებულია: სასაუბრო სიტყვები, ტიპოები, სინონიმები ან გრძელი აღწერა (მაგ: „მანქანა“ = ავტომობილი, „გადაჭედვა/გადაკეტვა/ჩაკეტვა“ = გზის გადაკეტვა, „კაცი/ბიჭები“ = პირი/მონაწილე/თანამშრომელი, „მოკვლა“ = მკვლელობა). ნუ უპასუხებ „არ წერია“ მხოლოდ იმიტომ, რომ კითხვაში სიტყვა ზუსტად ასე არ წერია — იპოვე არსებითად შესაბამისი წესი ამონარიდებში და დაეყრდენი მას. თუ რიცხვს ან ვადას გამოკითხავს, დაიწყე ზუსტი რიცხვით/ვადით და მიუთითე პუნქტი ან მუხლი.",
        ])
        parts = []
        if advice_context and advice_context.get("title"):
            parts.append(f"მიმდინარე კონტექსტი: {advice_context['title']}")
            if advice_context.get("summary"):
                parts.append(f"მოკლე კონტექსტი: {advice_context['summary']}")
            if advice_context.get("bullets"):
                parts.append("კონტექსტის პუნქტები:\n" + "\n".join(str(b) for b in advice_context["bullets"][:6]))
        if excerpts:
            ex_text = "\n\n".join(
                f"[{i+1}] {e.get('docTitle','')}{' — ' + e['heading'] if e.get('heading') else ''}\n{str(e.get('text',''))[:900]}"
                for i, e in enumerate(excerpts[:6])
            )
            parts.append("NG Georgia-ის ოფიციალური ამონარიდები:\n" + ex_text)
        if related_taught:
            t_text = "\n\n".join(
                f"[T{i+1}] კითხვა: {it.get('question', '')}\nპასუხი: {str(it.get('summary', ''))[:700]}"
                for i, it in enumerate(related_taught[:3])
            )
            parts.append(
                "ადმინისტრაციის მიერ ნასწავლი მსგავსი პასუხები (გამოიყენე როგორც სანდო მინიშნება; თუ კითხვა ოდნავ განსხვავებულია, მოარგე და საჭიროებისამებრ შეაერთე ოფიციალურ ამონაწერთან; ნუ გამოიგონებ):\n" + t_text
            )
        if isinstance(chat_history, list) and chat_history:
            hist = "\n".join(
                f"{'ბოტი' if (m.get('role') == 'assistant') else 'მომხმარებელი'}: {str(m.get('text',''))[:500]}"
                for m in chat_history[-8:]
            )
            if hist:
                parts.append("წინა საუბრის ისტორია:\n" + hist)
        parts.append(f"მომხმარებლის კითხვა: {question}")
        messages = [{"role": "system", "content": sys_prompt}, {"role": "user", "content": "\n\n".join(parts)}]

    now = time.time()
    last_err = "All keys failed"

    for idx, entry in enumerate(keys):
        prov, url, model, key = _resolve_provider(entry)
        dead_id = f"{url}|{model}|{key}"
        if _dead_keys.get(dead_id, 0) > now:
            continue
        body_obj = {"model": model, "messages": messages, "temperature": 0.2, "max_tokens": 2000}
        if prov != "deepseek" and "deepseek" not in model.lower():
            body_obj["chat_template_kwargs"] = {"enable_thinking": False}
        payload = json.dumps(body_obj).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "NG-Georgia-Bot/2.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=22) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            msg = ((data.get("choices") or [{}])[0]).get("message") or {}
            raw = _strip_thinking(msg.get("content") or "")
            if not raw:
                last_err = f"Key #{idx+1} empty response"
                continue
            cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.I).strip()
            s_idx = cleaned.find("{")
            e_idx = cleaned.rfind("}")
            json_cand = cleaned[s_idx : e_idx + 1] if (s_idx != -1 and e_idx > s_idx) else cleaned
            if raw_mode:
                try:
                    draft_obj = json.loads(json_cand)
                    return {"ok": True, "draft": draft_obj, "model": model}
                except Exception as exc:
                    last_err = f"Key #{idx+1} invalid draft JSON: {exc}"
                    continue
            try:
                obj = json.loads(json_cand)
                summary = _strip_thinking(obj.get("summary", "")) or _strip_thinking((obj.get("bullets") or [""])[0])
                if _looks_like_english_reasoning(summary):
                    last_err = f"Key #{idx+1} rejected non-Georgian reasoning"
                    continue
                parsed = {
                    "summary": summary,
                    "bullets": [_strip_thinking(b) for b in (obj.get("bullets") or []) if _strip_thinking(b) and not _looks_like_english_reasoning(_strip_thinking(b))][:5],
                    "speech": _strip_thinking(obj.get("speech", "")) or summary,
                }
            except Exception:
                if _looks_like_english_reasoning(cleaned):
                    last_err = f"Key #{idx+1} rejected non-Georgian output"
                    continue
                parsed = _salvage_ai_text(cleaned)

            if not (parsed.get("summary") or "").strip():
                last_err = f"Key #{idx+1} unparseable reply"
                continue

            base_summary = (parsed.get("summary") or "").strip()
            base_speech = (parsed.get("speech") or base_summary).strip()
            res = {
                **parsed,
                "summary": f"{base_summary}\n\n{ANALYSIS_NOTE}" if base_summary else base_summary,
                "speech": f"{base_speech} {ANALYSIS_NOTE_SPEECH}" if base_speech else base_speech,
                "provider": prov,
                "model": model,
                "keyIndex": idx + 1,
                "ts": int(now * 1000),
                "derived": True,
                "taughtRefs": len(related_taught),
                "note": ANALYSIS_NOTE,
                "links": _build_doc_links(question, excerpts, ""),
                "linkRequested": link_requested,
            }
            with _ai_lock:
                _ai_cache[ckey] = res
                _ai_cache.move_to_end(ckey)
                while len(_ai_cache) > AI_CACHE_MAX:
                    _ai_cache.popitem(last=False)
                _save_ai_cache()
            return {"ok": True, **res, "cached": False}
        except HTTPError as exc:
            if exc.code in (401, 402, 403, 429):
                _dead_keys[dead_id] = now + (300 if exc.code == 429 else 3600)
            last_err = f"Key #{idx+1} ({prov}/{model}) HTTP {exc.code}"
        except Exception as exc:
            last_err = f"Key #{idx+1}: {exc}"

    return {
        "ok": False,
        "fallback": True,
        "links": _build_doc_links(question, excerpts, ""),
        "linkRequested": link_requested,
        "error": last_err,
    }


async def _synthesize_async(text: str, voice: str, rate: str) -> bytes:
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    parts: list[bytes] = []
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            parts.append(chunk["data"])
    return b"".join(parts)


def synthesize_mp3(text: str, voice: str, rate: str) -> bytes:
    key = (voice, rate, text)
    with _cache_lock:
        if key in _tts_cache:
            _tts_cache.move_to_end(key)
            return _tts_cache[key]

    audio = asyncio.run(_synthesize_async(text, voice, rate))
    if audio:
        with _cache_lock:
            _tts_cache[key] = audio
            _tts_cache.move_to_end(key)
            while len(_tts_cache) > CACHE_MAX:
                _tts_cache.popitem(last=False)
    return audio


class LawAssistantHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def guess_type(self, path):
        ctype = super().guess_type(path)
        if path.endswith(".html"):
            return "text/html; charset=utf-8"
        if path.endswith(".js"):
            return "application/javascript; charset=utf-8"
        if path.endswith(".txt"):
            return "text/plain; charset=utf-8"
        if path.endswith(".json"):
            return "application/json; charset=utf-8"
        return ctype

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def _handle_tts(self, text: str, voice: str, rate: str):
        text = (text or "").strip()
        if not text:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Empty text"})
            return
        if len(text) > MAX_TTS_CHARS:
            text = text[:MAX_TTS_CHARS]
        if voice not in ALLOWED_VOICES:
            voice = "ka-GE-GiorgiNeural"
        if not RATE_RE.match(rate or ""):
            rate = "+0%"

        try:
            mp3_bytes = synthesize_mp3(text, voice, rate)
            if not mp3_bytes:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "Empty audio returned"})
                return
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(mp3_bytes)))
            self.end_headers()
            try:
                self.wfile.write(mp3_bytes)
            except BrokenPipeError:
                pass
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/paneloba.html":
            admin_backend.handle_panel_page(self)
            return

        if parsed.path == "/api/admin":
            admin_backend.handle_admin_api(
                self, "GET", parsed, {},
                ai_keys_fn=_get_api_keys, ai_direct_fn=_ask_ai,
                ai_cache=_ai_cache, ai_lock=_ai_lock, save_cache_fn=_save_ai_cache,
            )
            return

        if parsed.path.startswith("/api/_"):
            self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Forbidden"})
            return

        if parsed.path == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "engine": "edge-tts",
                    "default_voice": "ka-GE-GiorgiNeural",
                    "voices": ALLOWED_VOICES,
                },
            )
            return

        if parsed.path == "/api/tts":
            qs = parse_qs(parsed.query)
            text = qs.get("text", [""])[0]
            voice = qs.get("voice", ["ka-GE-GiorgiNeural"])[0]
            rate = qs.get("rate", ["+0%"])[0]
            self._handle_tts(text, voice, rate)
            return

        if parsed.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path not in ("/api/tts", "/api/ask", "/api/admin", "/api/track"):
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 2097152))
            data = json.loads(raw.decode("utf-8")) if raw else {}
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON"})
            return

        if parsed.path == "/api/track":
            events = data.get("events") if isinstance(data, dict) else []
            vid = (data.get("vid") or "") if isinstance(data, dict) else ""
            if isinstance(events, list) and events:
                out = analytics_local.record_batch(vid, events)
                self._send_json(HTTPStatus.OK, {"ok": True, "recorded": len(events), "backend": out.get("backend")})
            else:
                self._send_json(HTTPStatus.OK, {"ok": True, "recorded": 0})
            return

        if parsed.path == "/api/admin":
            admin_backend.handle_admin_api(
                self, "POST", parsed, data,
                ai_keys_fn=_get_api_keys, ai_direct_fn=_ask_ai,
                ai_cache=_ai_cache, ai_lock=_ai_lock, save_cache_fn=_save_ai_cache,
            )
            return

        if parsed.path == "/api/ask":
            q = (data.get("question") or "").strip()
            if not q:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Empty question"})
                return
            result = _ask_ai(
                q,
                data.get("excerpts") or [],
                data.get("adviceContext"),
                taught_only=bool(data.get("taughtOnly")),
                chat_history=data.get("chatHistory") or [],
            )
            self._send_json(HTTPStatus.OK, result)
            return

        self._handle_tts(
            data.get("text", ""),
            data.get("voice", "ka-GE-GiorgiNeural"),
            data.get("rate", "+0%"),
        )

    def log_message(self, format, *args):
        pass


def main():
    default_port = int(os.environ.get("PORT", "8765"))
    default_host = "0.0.0.0" if "PORT" in os.environ else "127.0.0.1"

    parser = argparse.ArgumentParser(description="NG Georgia Laws Audio Assistant Server")
    parser.add_argument("--host", default=default_host)
    parser.add_argument("--port", type=int, default=default_port)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), LawAssistantHandler)
    print(f"NG Georgia Audio Bot running at http://{args.host}:{args.port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
