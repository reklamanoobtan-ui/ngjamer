"""Local Admin Backend (/paneloba.html + /api/admin) for NG Georgia server.py."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from http import HTTPStatus
from http.cookies import SimpleCookie
from urllib.parse import parse_qs

import analytics_local

ROOT_DIR = Path(__file__).resolve().parent
COOKIE_NAME = "ng_admin_sess"
TAUGHT_QA_PATH = ROOT_DIR / "taught_qa.json"
ADVICE_JS_PATH = ROOT_DIR / "advice_data.js"
ADVICE_FACTS_PATH = ROOT_DIR / "advice_facts.json"
SIMPLIFIED_JS_PATH = ROOT_DIR / "simplified_data.js"
MANIFEST_PATH = ROOT_DIR / "manifest.json"
LAWS_JS_PATH = ROOT_DIR / "laws_data.js"
PANEL_UI_PATH = ROOT_DIR / "api" / "_panel_ui.html"


def _get_config() -> dict:
    user = os.environ.get("ADMIN_USER", "unoobi")
    pass_ = os.environ.get("ADMIN_PASS", "Unoobi123!")
    secret = os.environ.get("ADMIN_SECRET") or hashlib.sha256(
        f"{user}::{pass_}::ng_paneloba_v1".encode("utf-8")
    ).hexdigest()
    allowed_raw = os.environ.get("ADMIN_ALLOWED_IPS", "89.232.6.13,89.232.6.108")
    allowed_ips = [x.strip() for x in re.split(r"[\s,;]+", allowed_raw) if x.strip()]
    return {
        "user": user,
        "pass": pass_,
        "secret": secret,
        "allowed_ips": allowed_ips,
    }


def _norm_ip(raw: str) -> str:
    ip = (raw or "").split(",")[0].strip()
    if ip.startswith("::ffff:"):
        ip = ip[7:]
    return ip


def extract_client_ip(handler) -> str:
    peer = _norm_ip(handler.client_address[0] if handler.client_address else "")
    if os.environ.get("ADMIN_TRUST_PROXY") == "1":
        for hdr in ("X-Real-IP", "X-Forwarded-For"):
            v = handler.headers.get(hdr)
            if v:
                return _norm_ip(v)
    return peer


def is_ip_allowed(handler, cfg: dict) -> tuple[bool, str]:
    # Soft gate: per-user binding is enforced in login/session. Keep localhost bypass.
    ip = extract_client_ip(handler)
    peer = _norm_ip(handler.client_address[0] if handler.client_address else "")
    if os.environ.get("ADMIN_STRICT_IP") != "1" and peer in ("127.0.0.1", "::1"):
        return True, ip
    return True, ip


def _sha256_bytes(val: str) -> bytes:
    return hashlib.sha256((val or "").encode("utf-8")).digest()


def _sign_session(user: str, ip: str, secret: str, extra: dict | None = None) -> str:
    extra = extra or {}
    payload_raw = json.dumps(
        {"u": user, "ip": ip, "uid": extra.get("uid",""), "role": extra.get("role","admin"), "exp": int((time.time() + 86400) * 1000)},
        separators=(",", ":"),
    ).encode("utf-8")
    payload = base64.urlsafe_b64encode(payload_raw).decode("ascii").rstrip("=")
    sig_bytes = hmac.new(secret.encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest()
    sig = base64.urlsafe_b64encode(sig_bytes).decode("ascii").rstrip("=")
    return f"{payload}.{sig}"


def _verify_session(handler, ip: str, cfg: dict) -> dict | None:
    raw_cookie = handler.headers.get("Cookie", "")
    if not raw_cookie:
        return None
    jar = SimpleCookie()
    try:
        jar.load(raw_cookie)
    except Exception:
        return None
    if COOKIE_NAME not in jar:
        return None
    tok = jar[COOKIE_NAME].value
    if "." not in tok:
        return None
    payload, sig = tok.split(".", 1)
    exp_sig_bytes = hmac.new(cfg["secret"].encode("utf-8"), payload.encode("ascii"), hashlib.sha256).digest()
    exp_sig = base64.urlsafe_b64encode(exp_sig_bytes).decode("ascii").rstrip("=")
    if not hmac.compare_digest(sig, exp_sig):
        return None
    try:
        padded = payload + "=" * ((4 - len(payload) % 4) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if not data.get("u") or data.get("exp", 0) < int(time.time() * 1000):
            return None
        if data.get("ip") != ip:
            return None
        return data
    except Exception:
        return None


def _js_literal_to_json(src: str) -> str:
    """Convert JS object/array literal (with unquoted keys, // comments, trailing commas) into strict JSON."""
    out: list[str] = []
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        # String literal "..."
        if ch == '"':
            out.append(ch)
            i += 1
            while i < n:
                c = src[i]
                out.append(c)
                if c == "\\" and i + 1 < n:
                    out.append(src[i + 1])
                    i += 2
                    continue
                i += 1
                if c == '"':
                    break
            continue
        # Line comment //
        if ch == "/" and i + 1 < n and src[i + 1] == "/":
            while i < n and src[i] != "\n":
                i += 1
            continue
        # Block comment /* ... */
        if ch == "/" and i + 1 < n and src[i + 1] == "*":
            end = src.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        # Unquoted identifier before ':' -> wrap in quotes
        if ch.isalpha() or ch == "_" or (ch.isdigit() and (not out or out[-1] in "{,\n\r\t ")):
            j = i
            while j < n and (src[j].isalnum() or src[j] == "_"):
                j += 1
            ident = src[i:j]
            k = j
            while k < n and src[k] in " \t\r\n":
                k += 1
            if k < n and src[k] == ":":
                out.append(json.dumps(ident))
                i = j
                continue
        out.append(ch)
        i += 1
    res = "".join(out)
    # Remove trailing commas before } or ] safely outside strings
    cleaned: list[str] = []
    i = 0
    rn = len(res)
    while i < rn:
        ch = res[i]
        if ch == '"':
            cleaned.append(ch)
            i += 1
            while i < rn:
                c = res[i]
                cleaned.append(c)
                if c == "\\" and i + 1 < rn:
                    cleaned.append(res[i + 1])
                    i += 2
                    continue
                i += 1
                if c == '"':
                    break
            continue
        if ch == ",":
            k = i + 1
            while k < rn and res[k] in " \t\r\n":
                k += 1
            if k < rn and res[k] in "}]":
                i += 1
                continue
        cleaned.append(ch)
        i += 1
    return "".join(cleaned)


def parse_advice_playbooks() -> list[dict]:
    if not ADVICE_JS_PATH.exists():
        return []
    raw = ADVICE_JS_PATH.read_text(encoding="utf-8")
    m = re.search(r"const ADVICE_PLAYBOOKS\s*=\s*(\[[\s\S]*\]);\s*global\.NG_ADVICE_PLAYBOOKS", raw)
    if not m:
        return []
    return json.loads(_js_literal_to_json(m.group(1)))


def save_advice_playbooks(items: list[dict]) -> None:
    def _arr(xs, indent):
        if not xs:
            return "[]"
        inner = ",\n".join(f"{indent}  {json.dumps(x, ensure_ascii=False)}" for x in xs)
        return f"[\n{inner}\n{indent}]"

    blocks = []
    for pb in items:
        any_g = ",\n".join(f"        {json.dumps(g, ensure_ascii=False)}" for g in (pb.get("anyGroups") or []))
        block = "\n".join([
            "    {",
            f'      id: {json.dumps(pb.get("id", ""), ensure_ascii=False)},',
            f'      role: {json.dumps(pb.get("role", "citizen"), ensure_ascii=False)},',
            f'      roleLabel: {json.dumps(pb.get("roleLabel", "👥 მოქალაქე"), ensure_ascii=False)},',
            f'      icon: {json.dumps(pb.get("icon", "🧭"), ensure_ascii=False)},',
            f'      tag: {json.dumps(pb.get("tag", "რჩევა · NG"), ensure_ascii=False)},',
            f'      title: {json.dumps(pb.get("title", ""), ensure_ascii=False)},',
            f'      desc: {json.dumps(pb.get("desc", ""), ensure_ascii=False)},',
            f"      anyGroups: [\n{any_g}\n      ],",
            f'      singleTriggers: {json.dumps(pb.get("singleTriggers") or [], ensure_ascii=False)},',
            f'      boostDocs: {_arr(pb.get("boostDocs") or [], "      ")},',
            f'      boostHeadings: {json.dumps(pb.get("boostHeadings") or [], ensure_ascii=False)},',
            f'      searchQuery: {json.dumps(pb.get("searchQuery") or pb.get("title", ""), ensure_ascii=False)},',
            f'      summary: {json.dumps(pb.get("summary", ""), ensure_ascii=False)},',
            f'      bullets: {_arr(pb.get("bullets") or [], "      ")},',
            f'      speech: {json.dumps(pb.get("speech") or pb.get("summary", ""), ensure_ascii=False)}',
            "    }",
        ])
        blocks.append(block)
    out = (
        '(function (global) {\n  "use strict";\n\n  const ADVICE_PLAYBOOKS = [\n'
        + ",\n".join(blocks)
        + "\n  ];\n\n  global.NG_ADVICE_PLAYBOOKS = ADVICE_PLAYBOOKS;\n})(window);\n"
    )
    ADVICE_JS_PATH.write_text(out, encoding="utf-8")


def parse_simplified_maps() -> tuple[dict[str, dict], dict[str, dict]]:
    if not SIMPLIFIED_JS_PATH.exists():
        return {}, {}
    raw = SIMPLIFIED_JS_PATH.read_text(encoding="utf-8")
    by_id: dict[str, dict] = {}
    by_title: dict[str, dict] = {}
    m_docs = re.search(r"const SIMPLIFIED_DOCS\s*=\s*(\{[\s\S]*?\});\s*\n\s*(?://|const SIMPLIFIED_BY_TITLE)", raw)
    if m_docs:
        by_id = {str(k): v for k, v in json.loads(_js_literal_to_json(m_docs.group(1))).items()}
    m_title = re.search(r"const SIMPLIFIED_BY_TITLE\s*=\s*(\{[\s\S]*?\});", raw)
    if m_title:
        by_title = json.loads(_js_literal_to_json(m_title.group(1)))
    return by_id, by_title


def save_simplified_title(title: str, summary: str, bullets: list[str]) -> None:
    raw = SIMPLIFIED_JS_PATH.read_text(encoding="utf-8")
    _, by_title = parse_simplified_maps()
    if summary:
        by_title[title] = {"summary": summary, "bullets": bullets}
    else:
        by_title.pop(title, None)
    serialized = json.dumps(by_title, ensure_ascii=False, indent=2).replace("\n", "\n  ")
    updated = re.sub(
        r"const SIMPLIFIED_BY_TITLE\s*=\s*\{[\s\S]*?\};",
        lambda _: f"const SIMPLIFIED_BY_TITLE = {serialized};",
        raw,
        count=1,
    )
    SIMPLIFIED_JS_PATH.write_text(updated, encoding="utf-8")


def load_taught_qa() -> list[dict]:
    if not TAUGHT_QA_PATH.exists():
        return []
    try:
        data = json.loads(TAUGHT_QA_PATH.read_text(encoding="utf-8"))
        return data.get("items", []) if isinstance(data, dict) else []
    except Exception:
        return []


def norm_question(q: str) -> str:
    q = re.sub(r'[?!.,:;"\'„“«»()[\]{}—–\-]', " ", (q or "").lower())
    return re.sub(r"\s+", " ", q).strip()


def match_taught_qa(ctx_id: str, question: str) -> dict | None:
    items = load_taught_qa()
    if not items:
        return None
    nq = norm_question(question)
    if not nq:
        return None
    for it in items:
        ic = it.get("ctxId") or "global"
        if ic != "global" and ic != ctx_id:
            continue
        if norm_question(it.get("question", "")) == nq:
            return it
        for al in it.get("aliases") or []:
            if norm_question(al) == nq:
                return it
    q_toks = {t for t in nq.split(" ") if len(t) >= 3}
    if len(q_toks) < 2:
        return None
    best = None
    best_score = 0.0
    for it in items:
        ic = it.get("ctxId") or "global"
        if ic != "global" and ic != ctx_id:
            continue
        p_toks = {t for t in norm_question(it.get("question", "")).split(" ") if len(t) >= 3}
        if not p_toks:
            continue
        inter = len(q_toks & p_toks)
        jacc = inter / len(q_toks | p_toks)
        if jacc >= 0.78 and jacc > best_score:
            best_score = jacc
            best = it
    return best


def _strip_analysis_note(text: str) -> str:
    """Remove the bot-analysis disclaimer (never persist it into taught answers)."""
    t = str(text or "")
    marker = "⚠️ ბოტის ანალიზი"
    idx = t.find(marker)
    clean = t[:idx] if idx >= 0 else t
    lines = [ln.rstrip() for ln in clean.replace("\r\n", "\n").split("\n")]
    while lines and not lines[-1].strip():
        lines.pop()
    out = "\n".join(lines).strip()
    return out


USERS_PATH = ROOT_DIR / "admin_users.json"

def _hash_password(password: str) -> str:
    return hashlib.sha256(f"ng_salt_v1::{password}".encode("utf-8")).hexdigest()

def _load_users_store() -> dict:
    store = {"version": 1, "users": []}
    if USERS_PATH.exists():
        try:
            data = json.loads(USERS_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("users"), list):
                store = data
        except Exception:
            pass
    cfg = _get_config()
    if not any(str(u.get("username","")).lower() == cfg["user"].lower() for u in store["users"]):
        store["users"].insert(0, {
            "id": "u_admin_default",
            "username": cfg["user"],
            "passwordHash": _hash_password(cfg["pass"]),
            "role": "admin",
            "allowedIps": list(cfg.get("allowed_ips") or []),
            "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "createdBy": "system",
        })
    return store

def _save_users_store(store: dict) -> None:
    USERS_PATH.write_text(json.dumps(store, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

def _find_user(store: dict, username: str) -> dict | None:
    n = (username or "").strip().lower()
    for u in store.get("users", []):
        if str(u.get("username","")).lower() == n:
            return u
    return None

def _public_user(u: dict) -> dict:
    return {"id": u.get("id"), "username": u.get("username"), "role": u.get("role"), "allowedIps": u.get("allowedIps") or [], "createdAt": u.get("createdAt"), "updatedAt": u.get("updatedAt"), "createdBy": u.get("createdBy")}

def _role_rank(role: str) -> int:
    return {"moderator":1,"leader":2,"admin":3}.get(role or "", 0)
def _can_teach(role: str) -> bool: return _role_rank(role) >= 1
def _can_publish_direct(role: str) -> bool: return _role_rank(role) >= 2
def _can_manage_users(role: str) -> bool: return role == "admin"

def _save_taught_store(items: list[dict]) -> None:
    TAUGHT_QA_PATH.write_text(
        json.dumps({"version": 1, "items": items}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def _send_html(handler, status: int, html: str):
    body = html.encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "text/html; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    try:
        handler.wfile.write(body)
    except BrokenPipeError:
        pass


def _send_json_cookie(handler, status: int, payload: dict, set_cookie: str | None = None):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    if set_cookie is not None:
        handler.send_header("Set-Cookie", set_cookie)
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    try:
        handler.wfile.write(body)
    except BrokenPipeError:
        pass


def handle_panel_page(handler) -> None:
    cfg = _get_config()
    allowed, ip = is_ip_allowed(handler, cfg)
    if not allowed:
        _send_html(
            handler,
            HTTPStatus.FORBIDDEN,
            f'<!DOCTYPE html><html lang="ka"><meta charset="utf-8"><title>403</title>'
            f'<body style="background:#080c12;color:#fca5a5;font-family:sans-serif;padding:40px;text-align:center;">'
            f'<h1>403 — წვდომა აკრძალულია</h1><p>თქვენი IP ({ip}) არ არის დაშვებული.</p></body></html>',
        )
        return
    html = PANEL_UI_PATH.read_text(encoding="utf-8")
    _send_html(handler, HTTPStatus.OK, html)


def handle_admin_api(handler, method: str, parsed_url, body: dict, *, ai_keys_fn, ai_direct_fn, ai_cache, ai_lock, save_cache_fn) -> None:
    cfg = _get_config()
    allowed, ip = is_ip_allowed(handler, cfg)
    if not allowed:
        handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": f"წვდომა აკრძალულია IP-დან: {ip}", "ip": ip})
        return

    qs = parse_qs(parsed_url.query)
    action = (qs.get("action", [""])[0] or "").strip()

    if action == "me":
        sess = _verify_session(handler, ip, cfg)
        if not sess:
            handler._send_json(HTTPStatus.OK, {"ok": True, "ip": ip, "authenticated": False, "user": None})
            return
        store = _load_users_store()
        me_user = next((x for x in store.get("users", []) if x.get("id") == sess.get("uid")), None) or _find_user(store, sess.get("u"))
        if not me_user:
            handler._send_json(HTTPStatus.OK, {"ok": True, "ip": ip, "authenticated": False, "user": None})
            return
        ips = [str(x).strip() for x in (me_user.get("allowedIps") or []) if str(x).strip()]
        if ips and ip not in ips:
            handler._send_json(HTTPStatus.OK, {"ok": True, "ip": ip, "authenticated": False, "user": None, "error": "IP ?? ????????"})
            return
        handler._send_json(HTTPStatus.OK, {"ok": True, "ip": ip, "authenticated": True, "user": me_user.get("username"), "role": me_user.get("role","admin"), "uid": me_user.get("id"), "userRecord": _public_user(me_user)})
        return

    if action == "login":
        if method != "POST":
            handler._send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"ok": False, "error": "Method not allowed"})
            return
        u = (body.get("username") or "").strip()
        pw = body.get("password") or ""
        store = _load_users_store()
        user = _find_user(store, u)
        if not user or not hmac.compare_digest(_hash_password(pw), str(user.get("passwordHash") or "")):
            handler._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "???????????? ?? ?????? ?????????"})
            return
        ips = [str(x).strip() for x in (user.get("allowedIps") or []) if str(x).strip()]
        if not ips:
            user["allowedIps"] = [ip]
            user["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            _save_users_store(store)
        elif ip not in ips:
            handler._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": f"?? ???????? ?????????? ???? IP-???. ?????? IP: {ip}", "ip": ip})
            return
        tok = _sign_session(user.get("username"), ip, cfg["secret"], {"uid": user.get("id"), "role": user.get("role","admin")})
        _send_json_cookie(handler, HTTPStatus.OK, {"ok": True, "ip": ip, "authenticated": True, "user": user.get("username"), "role": user.get("role","admin"), "uid": user.get("id")}, set_cookie=f"{COOKIE_NAME}={tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400")
        return

    if action == "logout":
        _send_json_cookie(handler, HTTPStatus.OK, {"ok": True}, set_cookie=f"{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0")
        return

    sess = _verify_session(handler, ip, cfg)
    if not sess:
        handler._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "??????????? ???????"})
        return
    store = _load_users_store()
    current_user = next((x for x in store.get("users", []) if x.get("id") == sess.get("uid")), None) or _find_user(store, sess.get("u"))
    if not current_user:
        handler._send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "???????????? ??? ????????"})
        return
    ips = [str(x).strip() for x in (current_user.get("allowedIps") or []) if str(x).strip()]
    if ips and ip not in ips:
        handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": f"IP ?? ???? ????????? ({ip})"})
        return
    current_role = current_user.get("role", "moderator")

    try:
        if action == "list_users":
            if not _can_manage_users(current_role):
                handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "?????? ?????? ?????? ????"})
                return
            store = _load_users_store()
            handler._send_json(HTTPStatus.OK, {"ok": True, "items": [_public_user(u) for u in store.get("users", [])]})
            return

        if action == "save_user":
            if not _can_manage_users(current_role):
                handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "?????? ?????? ?????? ????"})
                return
            store = _load_users_store()
            username = (body.get("username") or "").strip()
            password = body.get("password") or ""
            role = (body.get("role") or "moderator").strip()
            user_id = str(body.get("id") or "").strip()
            allowed_ips_raw = body.get("allowedIps")
            if isinstance(allowed_ips_raw, list):
                allowed_ips = [str(x).strip() for x in allowed_ips_raw if str(x).strip()]
            else:
                allowed_ips = [x.strip() for x in re.split(r"[\s,;]+", str(allowed_ips_raw or "")) if x.strip()]
            if not username or len(username) < 3:
                handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Username ???. 3 ???????"})
                return
            if role not in ("admin", "leader", "moderator"):
                handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "???????? ????"})
                return
            target = next((x for x in store.get("users", []) if x.get("id") == user_id), None) if user_id else _find_user(store, username)
            if not target and not password:
                handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "????? ???????????????? ?????? ????????????"})
                return
            if not target and _find_user(store, username):
                handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "????? username ???? ????????"})
                return
            if target:
                target["username"] = username
                if password:
                    target["passwordHash"] = _hash_password(password)
                target["role"] = role
                if body.get("allowedIps") is not None:
                    target["allowedIps"] = allowed_ips
                target["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            else:
                target = {"id": f"u_{int(time.time()*1000)}", "username": username, "passwordHash": _hash_password(password), "role": role, "allowedIps": allowed_ips, "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "createdBy": current_user.get("username")}
                store.setdefault("users", []).insert(0, target)
            _save_users_store(store)
            handler._send_json(HTTPStatus.OK, {"ok": True, "item": _public_user(target), "message": "? ???????????? ?????????"})
            return

        if action == "delete_user":
            if not _can_manage_users(current_role):
                handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "?????? ?????? ?????? ????"})
                return
            uid = str(body.get("id") or "")
            if uid == current_user.get("id"):
                handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "???????? ????????? ????? ?? ????????"})
                return
            store = _load_users_store()
            before = len(store.get("users", []))
            store["users"] = [u for u in store.get("users", []) if u.get("id") != uid]
            if len(store["users"]) == before:
                handler._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "???????????? ??? ????????"})
                return
            _save_users_store(store)
            handler._send_json(HTTPStatus.OK, {"ok": True, "message": "??? ???????????? ????????"})
            return

        if action == "list_pending":
            def _read_pending(name):
                pth = ROOT_DIR / name
                if not pth.exists(): return {"version":1,"items":[]}
                try: return json.loads(pth.read_text(encoding="utf-8"))
                except Exception: return {"version":1,"items":[]}
            pt = _read_pending("pending_taught.json")
            pa = _read_pending("pending_advice.json")
            handler._send_json(HTTPStatus.OK, {"ok": True, "taught": pt.get("items", []), "advice": pa.get("items", [])})
            return

        if action == "approve_pending":
            if not _can_manage_users(current_role):
                handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "??????????? ?????? ?????? ???????"})
                return
            kind = str(body.get("kind") or "")
            pid = str(body.get("id") or "")
            if kind == "taught":
                pth = ROOT_DIR / "pending_taught.json"
                pending = json.loads(pth.read_text(encoding="utf-8")) if pth.exists() else {"version":1,"items":[]}
                idx = next((i for i,x in enumerate(pending.get("items",[])) if x.get("id")==pid), None)
                if idx is None:
                    handler._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "pending ??? ????????"})
                    return
                item = pending["items"].pop(idx)
                for k in ("status","submittedBy","submittedAt"): item.pop(k, None)
                item["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
                items = load_taught_qa()
                ex = next((i for i,x in enumerate(items) if x.get("id")==item.get("id")), None)
                if ex is not None: items[ex] = item
                else: items.insert(0, item)
                _save_taught_store(items)
                pth.write_text(json.dumps(pending, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                handler._send_json(HTTPStatus.OK, {"ok": True, "message": "? ???????? ?????? ??????????"})
                return
            if kind == "advice":
                pth = ROOT_DIR / "pending_advice.json"
                pending = json.loads(pth.read_text(encoding="utf-8")) if pth.exists() else {"version":1,"items":[]}
                idx = next((i for i,x in enumerate(pending.get("items",[])) if x.get("id")==pid), None)
                if idx is None:
                    handler._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "pending ??? ????????"})
                    return
                pb = pending["items"].pop(idx)
                for k in ("status","submittedBy","submittedAt"): pb.pop(k, None)
                items = parse_advice_playbooks()
                ex = next((i for i,x in enumerate(items) if x.get("id")==pb.get("id")), None)
                if ex is not None: items[ex] = pb
                else: items.append(pb)
                save_advice_playbooks(items)
                pth.write_text(json.dumps(pending, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                handler._send_json(HTTPStatus.OK, {"ok": True, "message": "? ???????? ??????????"})
                return
            handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "???????? kind"})
            return

        if action == "analytics":
            period = (qs.get("period", ["month"])[0] or "month").strip()
            srv_filter = (qs.get("server", ["all"])[0] or "all").strip()
            report = analytics_local.build_report(period, srv_filter)
            handler._send_json(HTTPStatus.OK, {"ok": True, "backend": "local", **report})
            return

        if action == "reset_analytics":
            if not _can_manage_users(current_role):
                handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "განულება მხოლოდ ადმინს შეუძლია"})
                return
            analytics_local.reset_store()
            handler._send_json(HTTPStatus.OK, {"ok": True, "backend": "local", "message": "🧹 სტატისტიკა განულდა"})
            return

        if action == "reject_pending":
            if not _can_manage_users(current_role):
                handler._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "??????? ?????? ?????? ???????"})
                return
            kind = str(body.get("kind") or "")
            pid = str(body.get("id") or "")
            name = "pending_taught.json" if kind == "taught" else "pending_advice.json" if kind == "advice" else None
            if not name:
                handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "???????? kind"})
                return
            pth = ROOT_DIR / name
            pending = json.loads(pth.read_text(encoding="utf-8")) if pth.exists() else {"version":1,"items":[]}
            before = len(pending.get("items", []))
            pending["items"] = [x for x in pending.get("items", []) if x.get("id") != pid]
            if len(pending["items"]) == before:
                handler._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "pending ??? ????????"})
                return
            pth.write_text(json.dumps(pending, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            handler._send_json(HTTPStatus.OK, {"ok": True, "message": "??? ??????????"})
            return

        if action == "status":
            man = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            adv = parse_advice_playbooks()
            taught = load_taught_qa()
            facts = json.loads(ADVICE_FACTS_PATH.read_text(encoding="utf-8")) if ADVICE_FACTS_PATH.exists() else {}
            keys = ai_keys_fn()
            with ai_lock:
                cache_len = len(ai_cache)
            providers = []
            for idx, entry in enumerate(keys):
                parts = entry.split("|")
                providers.append({
                    "index": idx + 1,
                    "url": parts[0].strip() if len(parts) >= 3 else "https://api.deploy.com/api/v1/chat/completions",
                    "model": parts[1].strip() if len(parts) >= 3 else "deepseek-ai/deepseek-v4.1-flash-1214",
                })
            handler._send_json(HTTPStatus.OK, {
                "ok": True,
                "storageMode": "local",
                "githubConfigured": bool(os.environ.get("GITHUB_TOKEN")),
                "repo": "local disk",
                "allowedIps": cfg["allowed_ips"],
                "providers": providers,
                "counts": {
                    "docs": len(man.get("documents", [])),
                    "advice": len(adv),
                    "taught": len(taught),
                    "cache": cache_len,
                    "facts": sum(len(v) for v in facts.values() if isinstance(v, list)),
                    "aiKeys": len(keys),
                },
            })
            return

        if action == "list_docs":
            man = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            docs = man.get("documents", [])
            folders = sorted({d.get("relative_path", "").split("/")[0] for d in docs if "/" in d.get("relative_path", "")})
            handler._send_json(HTTPStatus.OK, {"ok": True, "items": docs, "folders": folders})
            return

        if action == "get_doc":
            doc_id = int(qs.get("id", ["0"])[0])
            man = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            doc = next((d for d in man.get("documents", []) if int(d.get("global_order", 0)) == doc_id), None)
            if not doc:
                handler._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "დოკუმენტი ვერ მოიძებნა"})
                return
            txt_p = ROOT_DIR / doc["relative_path"]
            raw_text = txt_p.read_text(encoding="utf-8") if txt_p.exists() else ""
            by_id, by_title = parse_simplified_maps()
            simp = by_title.get(doc["title"]) or by_id.get(str(doc_id))
            handler._send_json(HTTPStatus.OK, {"ok": True, "doc": doc, "rawText": raw_text, "simplified": simp})
            return

        if action == "save_doc":
            raw_text = (body.get("rawText") or "").replace("\r\n", "\n")
            man = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            doc_id = body.get("id")
            doc_meta = next((d for d in man.get("documents", []) if doc_id and int(d["global_order"]) == int(doc_id)), None)
            if doc_meta:
                target_path = ROOT_DIR / doc_meta["relative_path"]
                title = doc_meta["title"]
                m_t = re.search(r"^სათაური:\s*(.+)$", raw_text, re.M)
                if m_t:
                    title = m_t.group(1).strip()
            else:
                title = (body.get("title") or "").strip()
                m_t = re.search(r"^სათაური:\s*(.+)$", raw_text, re.M)
                if m_t:
                    title = m_t.group(1).strip()
                folder = re.sub(r"[^0-9A-Za-z_\u10A0-\u10FF-]", "", body.get("folder") or "09_სხვა")
                next_id = max([int(d["global_order"]) for d in man.get("documents", [])] + [0]) + 1
                slug = re.sub(r"[^\w\u10A0-\u10FF]+", "_", title).strip("_")[:48] or f"doc_{next_id}"
                target_path = ROOT_DIR / folder / f"{next_id:02d}_{slug}.txt"
                target_path.parent.mkdir(parents=True, exist_ok=True)
            target_path.write_text(raw_text, encoding="utf-8")

            res = subprocess.run([sys.executable, str(ROOT_DIR / "rebuild_db.py")], cwd=str(ROOT_DIR), capture_output=True, text=True)
            if res.returncode != 0:
                handler._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": f"rebuild_db.py შეცდომა: {res.stderr or res.stdout}"})
                return

            new_man = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            rel = target_path.relative_to(ROOT_DIR).as_posix()
            saved_doc = next((d for d in new_man.get("documents", []) if d.get("relative_path") == rel), None)
            saved_id = saved_doc["global_order"] if saved_doc else doc_id

            summary = (body.get("summary") or "").strip()
            bullets = [str(b).strip() for b in (body.get("bullets") or []) if str(b).strip()]
            if summary or bullets:
                save_simplified_title(saved_doc["title"] if saved_doc else title, summary, bullets)

            handler._send_json(HTTPStatus.OK, {"ok": True, "docId": saved_id, "message": "✅ წესი შენახულია და ბაზა (laws_data.js) განახლდა!"})
            return

        if action == "list_advice":
            handler._send_json(HTTPStatus.OK, {"ok": True, "items": parse_advice_playbooks()})
            return

        if action == "save_advice":
            items = parse_advice_playbooks()
            pb_id = body.get("id")
            idx = next((i for i, x in enumerate(items) if x.get("id") == pb_id), None)
            if idx is not None:
                items[idx] = body
            else:
                items.append(body)
            save_advice_playbooks(items)
            handler._send_json(HTTPStatus.OK, {"ok": True, "message": f"✅ სიტუაცია {pb_id} შენახულია advice_data.js-ში!"})
            return

        if action == "delete_advice":
            pb_id = body.get("id")
            items = [x for x in parse_advice_playbooks() if x.get("id") != pb_id]
            save_advice_playbooks(items)
            handler._send_json(HTTPStatus.OK, {"ok": True, "message": f"🗑️ წაშლილია ({pb_id})"})
            return

        if action == "list_taught":
            items = load_taught_qa()
            with ai_lock:
                cache_list = [
                    {
                        "key": k,
                        "ctxId": k.split("::", 1)[0] if "::" in k else "global",
                        "question": k.split("::", 1)[1] if "::" in k else k,
                        "summary": v.get("summary", ""),
                        "bullets": v.get("bullets", []),
                        "speech": v.get("speech", ""),
                    }
                    for k, v in list(ai_cache.items())[-40:][::-1]
                ]
            handler._send_json(HTTPStatus.OK, {"ok": True, "items": items, "cache": cache_list})
            return

        if action == "save_taught":
            items = load_taught_qa()
            item = {
                "id": body.get("id") or f"qa_{int(time.time() * 1000)}",
                "ctxId": body.get("ctxId") or "global",
                "question": (body.get("question") or "").strip(),
                "aliases": body.get("aliases") or [],
                "docTitle": (body.get("docTitle") or "").strip(),
                "summary": _strip_analysis_note(body.get("summary")),
                "bullets": body.get("bullets") or [],
                "speech": _strip_analysis_note(body.get("speech") or body.get("summary") or ""),
                "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            idx = next((i for i, x in enumerate(items) if x.get("id") == item["id"]), None)
            if idx is not None:
                items[idx] = item
            else:
                items.insert(0, item)
            _save_taught_store(items)
            handler._send_json(HTTPStatus.OK, {"ok": True, "item": item, "message": "✅ ნასწავლი პასუხი შენახულია taught_qa.json-ში!"})
            return

        if action == "delete_taught":
            tid = body.get("id")
            items = [x for x in load_taught_qa() if x.get("id") != tid]
            _save_taught_store(items)
            handler._send_json(HTTPStatus.OK, {"ok": True, "message": "🗑️ ნასწავლი პასუხი წაშლილია"})
            return

        if action == "clear_cache":
            with ai_lock:
                ai_cache.clear()
                save_cache_fn()
            handler._send_json(HTTPStatus.OK, {"ok": True})
            return

        if action == "test_ai":
            question = (body.get("question") or "").strip()
            ctx_id = body.get("ctxId") or "global"
            taught = match_taught_qa(ctx_id, question)
            if taught:
                handler._send_json(HTTPStatus.OK, {"ok": True, **taught, "taught": True, "model": "taught_qa"})
                return
            raw_js = LAWS_JS_PATH.read_text(encoding="utf-8")
            prefix = "window.NG_LAWS_DB = "
            laws_db = json.loads(raw_js[raw_js.index(prefix) + len(prefix) :].strip().rstrip(";"))
            docs_by_id = {d["id"]: d for d in laws_db["docs"]}
            q_words = [w for w in question.lower().split() if len(w) >= 3]
            scored = []
            for c in laws_db["chunks"]:
                low = (c.get("heading", "") + " " + c.get("text", "")).lower()
                sc = sum(1 for w in q_words if w[: max(4, len(w) - 1)] in low)
                if sc > 0:
                    scored.append((sc, c))
            scored.sort(key=lambda x: x[0], reverse=True)
            excerpts = [
                {
                    "docTitle": docs_by_id.get(c["docId"], {}).get("title", ""),
                    "heading": c.get("heading", ""),
                    "text": c.get("text", ""),
                }
                for _, c in scored[:5]
            ]
            adv_pb = next((a for a in parse_advice_playbooks() if a.get("id") == ctx_id), None) if ctx_id != "global" else None
            res = ai_direct_fn(question, excerpts, adv_pb)
            if res.get("ok") and excerpts:
                res["docTitle"] = excerpts[0]["docTitle"]
            handler._send_json(HTTPStatus.OK, res)
            return

        if action == "ai_draft":
            mode = body.get("mode") or "qa"
            if mode == "simplify":
                prompt = f'გაამარტივე NG Georgia-ს ეს წესი ქართულ ენაზე მოკლე სალაპარაკო ახსნად. უპასუხე მხოლოდ ქართულად JSON ფორმატით {{"summary":"...","bullets":["..."]}}:\n\n{str(body.get("text",""))[:5500]}'
            elif mode == "advice":
                prompt = f'შექმენი NG Georgia-ს „რა ვქნა?“ სიტუაციის პუნქტები ქართულად. უპასუხე მხოლოდ JSON-ით {{"title":"...","desc":"...","summary":"...","bullets":["1) ..."],"speech":"..."}}:\nსიტუაცია: {body.get("question","")}\nდოკუმენტები: {", ".join(body.get("boostDocs") or [])}'
            else:
                prompt = f'მოამზადე NG Georgia-ს ბოტის პასუხი ქართულად. უპასუხე მხოლოდ JSON-ით {{"summary":"...","bullets":["..."],"speech":"..."}}:\nკითხვა: {body.get("question","")}\nდოკუმენტი: {body.get("docTitle") or "NG ბაზა"}'
            res = ai_direct_fn(prompt, [], None, raw_mode=True)
            handler._send_json(HTTPStatus.OK, res)
            return

        handler._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": f"Unknown action: {action}"})
    except Exception as exc:
        handler._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"ok": False, "error": str(exc)})
