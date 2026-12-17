#!/usr/bin/env python3
"""Build a compact server-side search index (ng_search_index.json) from laws_data.js.

Used by /api/ask when the client (e.g. the Discord bot) sends only a question
without excerpts: the API can still find the relevant articles and return
direct document links.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "laws_data.js"
OUT = ROOT / "ng_search_index.json"
MAX_TEXT = 900


def main() -> None:
    raw = SRC.read_text(encoding="utf-8")
    m = re.match(r"window\.NG_LAWS_DB\s*=\s*(\{.*\});?\s*$", raw, re.S)
    if not m:
        raise SystemExit("Could not parse laws_data.js")
    db = json.loads(m.group(1))
    chunks = []
    for c in db.get("chunks", []):
        text = str(c.get("text") or "")
        if len(text) > MAX_TEXT:
            text = text[:MAX_TEXT]
        chunks.append([str(c.get("id") or ""), int(c.get("docId") or 0), str(c.get("heading") or ""), text])
    payload = {
        "meta": {
            "docs": len(db.get("docs", [])),
            "chunks": len(chunks),
            "max_text_chars": MAX_TEXT,
        },
        "chunks": chunks,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT.name}: {len(chunks)} chunks, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
