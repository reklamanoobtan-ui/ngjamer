"""Local disk analytics store (.analytics_data.json) mirroring api/_analytics.js."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import threading

ROOT_DIR = Path(__file__).resolve().parent
STORE_PATH = ROOT_DIR / ".analytics_data.json"
TBILISI_TZ = timezone(timedelta(hours=4))
MAX_DAYS = 400
MAX_VISITORS_PER_DAY = 5000
MAX_KEYS_PER_BUCKET = 120
_lock = threading.Lock()


def tbilisi_date_str(dt: datetime | None = None) -> str:
    now = dt or datetime.now(timezone.utc)
    return now.astimezone(TBILISI_TZ).strftime("%Y-%m-%d")


def _empty_day() -> dict:
    return {
        "visits": 0,
        "visitors": [],
        "servers": {"hub": 0, "ng": 0, "shinauri": 0},
        "modes": {"ask_bot": 0, "browse_folders": 0},
        "ng_tiles": {},
        "ng_orgs": {},
        "shinauri_tiles": {},
        "questions": {},
        "items": {},
    }


def _inc_bucket(m: dict, key: str) -> None:
    k = (key or "").strip()[:110]
    if not k:
        return
    if k in m:
        m[k] += 1
        return
    if len(m) >= MAX_KEYS_PER_BUCKET:
        min_k = min(m, key=lambda x: m[x])
        if m[min_k] <= 1:
            del m[min_k]
        else:
            return
    m[k] = 1


def load_store() -> dict:
    if not STORE_PATH.exists():
        return {"version": 1, "updatedAt": None, "days": {}}
    try:
        data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("days"), dict):
            return data
    except Exception:
        pass
    return {"version": 1, "updatedAt": None, "days": {}}


def _save_store(store: dict) -> None:
    STORE_PATH.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding="utf-8")


def record_batch(vid: str, events: list[dict]) -> dict:
    with _lock:
        store = load_store()
        today = tbilisi_date_str()
        day = store["days"].setdefault(today, _empty_day())
        day.setdefault("servers", {"hub": 0, "ng": 0, "shinauri": 0})
        day.setdefault("modes", {"ask_bot": 0, "browse_folders": 0})
        for bk in ("ng_tiles", "ng_orgs", "shinauri_tiles", "questions", "items"):
            day.setdefault(bk, {})
        if not isinstance(day.get("visitors"), list):
            day["visitors"] = []

        clean_vid = re.sub(r"[^A-Za-z0-9_-]", "", str(vid or ""))[:28]
        if clean_vid and len(day["visitors"]) < MAX_VISITORS_PER_DAY and clean_vid not in day["visitors"]:
            day["visitors"].append(clean_vid)

        for ev in (events or [])[:30]:
            if not isinstance(ev, dict):
                continue
            etype = str(ev.get("type") or "").strip()
            srv = ev.get("server") if ev.get("server") in ("hub", "ng", "shinauri") else "ng"
            cat = str(ev.get("category") or "").strip()[:60]
            sub = str(ev.get("sub") or "").strip()[:60]
            label = str(ev.get("label") or "").strip()[:100]

            if etype == "visit":
                day["visits"] = int(day.get("visits", 0)) + 1
                day["servers"][srv] = int(day["servers"].get(srv, 0)) + 1
            elif etype in ("ask_bot", "preset_click", "followup_ask"):
                day["modes"]["ask_bot"] = int(day["modes"].get("ask_bot", 0)) + 1
                if label:
                    _inc_bucket(day["questions"], f"{srv}::{label}")
            elif etype == "tile_click":
                day["modes"]["browse_folders"] = int(day["modes"].get("browse_folders", 0)) + 1
                if srv == "ng" and cat:
                    _inc_bucket(day["ng_tiles"], cat)
                elif srv == "shinauri" and cat:
                    _inc_bucket(day["shinauri_tiles"], cat)
            elif etype == "suborg_click":
                day["modes"]["browse_folders"] = int(day["modes"].get("browse_folders", 0)) + 1
                if srv == "ng" and sub:
                    _inc_bucket(day["ng_orgs"], sub)
            elif etype == "item_click":
                day["modes"]["browse_folders"] = int(day["modes"].get("browse_folders", 0)) + 1
                if label:
                    _inc_bucket(day["items"], f"{srv}::{label}")

        all_days = sorted(store["days"].keys())
        if len(all_days) > MAX_DAYS:
            for old_d in all_days[: len(all_days) - MAX_DAYS]:
                del store["days"][old_d]

        store["updatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        _save_store(store)
        return {"ok": True, "backend": "local"}


def reset_store() -> dict:
    with _lock:
        store = {"version": 1, "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "days": {}}
        _save_store(store)
        return {"ok": True, "backend": "local"}


def _cutoff(n_days: int) -> str:
    return tbilisi_date_str(datetime.now(timezone.utc) - timedelta(days=n_days - 1))


def _agg(days_obj: dict, min_date: str | None) -> dict:
    visits = 0
    uniq: set[str] = set()
    servers = {"hub": 0, "ng": 0, "shinauri": 0}
    modes = {"ask_bot": 0, "browse_folders": 0}
    ng_tiles: dict[str, int] = {}
    ng_orgs: dict[str, int] = {}
    sh_tiles: dict[str, int] = {}
    questions: dict[str, int] = {}
    items: dict[str, int] = {}

    for d_str, d in (days_obj or {}).items():
        if min_date and d_str < min_date:
            continue
        visits += int(d.get("visits", 0))
        for v in d.get("visitors") or []:
            uniq.add(v)
        for k in ("hub", "ng", "shinauri"):
            servers[k] += int((d.get("servers") or {}).get(k, 0))
        modes["ask_bot"] += int((d.get("modes") or {}).get("ask_bot", 0))
        modes["browse_folders"] += int((d.get("modes") or {}).get("browse_folders", 0))
        for src_k, dst in (
            ("ng_tiles", ng_tiles),
            ("ng_orgs", ng_orgs),
            ("shinauri_tiles", sh_tiles),
            ("questions", questions),
            ("items", items),
        ):
            for k, val in (d.get(src_k) or {}).items():
                dst[k] = dst.get(k, 0) + int(val or 0)

    return {
        "visits": visits,
        "uniqueVisitors": len(uniq),
        "servers": servers,
        "modes": modes,
        "ngTiles": ng_tiles,
        "ngOrgs": ng_orgs,
        "shinauriTiles": sh_tiles,
        "questions": questions,
        "items": items,
    }


def _sort_entries(m: dict, limit: int = 15, prefix: str | None = None) -> list[dict]:
    out = []
    for k, c in (m or {}).items():
        if prefix and not k.startswith(prefix + "::"):
            continue
        if "::" in k:
            srv, label = k.split("::", 1)
            out.append({"server": srv, "key": label, "count": c})
        else:
            out.append({"key": k, "count": c})
    out.sort(key=lambda x: x["count"], reverse=True)
    return out[:limit]


def build_report(period: str = "month", server_filter: str = "all") -> dict:
    with _lock:
        store = load_store()
    days_obj = store.get("days") or {}
    today_str = tbilisi_date_str()
    periods = {
        "day": _agg(days_obj, today_str),
        "week": _agg(days_obj, _cutoff(7)),
        "month": _agg(days_obj, _cutoff(30)),
        "year": _agg(days_obj, _cutoff(365)),
        "all": _agg(days_obj, None),
    }
    active = periods.get(period) or periods["month"]
    prefix = server_filter if server_filter in ("ng", "shinauri") else None

    now = datetime.now(timezone.utc)
    daily_series = []
    for i in range(13, -1, -1):
        dt = tbilisi_date_str(now - timedelta(days=i))
        d = days_obj.get(dt) or {}
        daily_series.append({
            "date": dt,
            "visits": int(d.get("visits", 0)),
            "uniqueVisitors": len(d.get("visitors") or []),
            "askBot": int((d.get("modes") or {}).get("ask_bot", 0)),
            "browseFolders": int((d.get("modes") or {}).get("browse_folders", 0)),
        })

    return {
        "today": today_str,
        "updatedAt": store.get("updatedAt"),
        "summary": {k: {"visits": v["visits"], "uniqueVisitors": v["uniqueVisitors"]} for k, v in periods.items()},
        "period": period,
        "serverFilter": server_filter,
        "servers": active["servers"],
        "modes": active["modes"],
        "ngTiles": _sort_entries(active["ngTiles"], 12),
        "ngOrgs": _sort_entries(active["ngOrgs"], 15),
        "shinauriTiles": _sort_entries(active["shinauriTiles"], 12),
        "topQuestions": _sort_entries(active["questions"], 20, prefix),
        "topItems": _sort_entries(active["items"], 20, prefix),
        "dailySeries": daily_series,
    }
