#!/usr/bin/env python3
"""Advice-playbook freshness checker.

Run after every rule/law update (``rebuild_db.py`` calls it automatically):

    python check_advice_facts.py            # report only (exit 0)
    python check_advice_facts.py --strict   # exit 1 when something looks stale

Two checks per playbook in ``advice_data.js``:
 1. NUMBERS  - every digit token used in bullets/summary (60, 10,000, 16.2 ...)
               must still occur in at least one of the playbook's ``boostDocs``.
 2. FACTS    - explicit verbatim snippets listed in ``advice_facts.json``
               must still exist in the cited document.
A miss means the source text changed (or the playbook was written wrongly):
open the document, update the playbook text (advice_data.js) and, if needed,
the snippet in advice_facts.json.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STR = re.compile(r'"((?:[^"\\]|\\.)*)"')
NUM = re.compile(r"\d[\d,]*(?:\.\d+)*")


def norm(t: str) -> str:
    return re.sub(r"\s+", " ", t.replace("\u00a0", " ")).strip()


def load_docs():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    items = manifest["documents"] if isinstance(manifest, dict) and "documents" in manifest else manifest
    docs = {}
    for it in items:
        path = ROOT / it["relative_path"]
        if path.exists():
            docs[it["title"]] = norm(path.read_text(encoding="utf-8"))
    return docs


def parse_playbooks():
    src = (ROOT / "advice_data.js").read_text(encoding="utf-8")
    out = []
    for blk in re.split(r"\n\s*\{\s*\n\s*id:", src)[1:]:
        blk = "id:" + blk
        pid = STR.search(blk).group(1)

        def arr(name):
            m = re.search(name + r":\s*\[(.*?)\n?\s*\],?\s*\n", blk, re.S)
            return STR.findall(m.group(1)) if m else []

        summ = re.search(r'summary:\s*"((?:[^"\\]|\\.)*)"', blk)
        out.append(
            {"id": pid, "docs": arr("boostDocs"), "bullets": arr("bullets"),
             "summary": summ.group(1) if summ else ""}
        )
    return out


def main() -> int:
    strict = "--strict" in sys.argv
    docs = load_docs()
    playbooks = parse_playbooks()
    facts_path = ROOT / "advice_facts.json"
    facts = json.loads(facts_path.read_text(encoding="utf-8")) if facts_path.exists() else {}
    problems = []

    for pb in playbooks:
        corpus = " ".join(docs.get(t, "") for t in pb["docs"])
        for t in pb["docs"]:
            if t not in docs:
                problems.append(f"{pb['id']}: boostDoc not found: {t}")
        text = " ".join([pb["summary"]] + pb["bullets"])
        # drop the bullet numbering "1) "
        text = re.sub(r"(?<![\d.])\d\)\s", " ", text)
        missing = []
        for tok in sorted(set(NUM.findall(text))):
            tok = tok.rstrip(".,")
            if tok and tok not in corpus and tok.replace(",", "") not in corpus:
                missing.append(tok)
        if missing:
            problems.append(f"{pb['id']}: numbers not found in cited docs: {', '.join(missing)}")

    for pid, items in facts.items():
        if pid not in {p["id"] for p in playbooks}:
            problems.append(f"advice_facts.json: unknown playbook id {pid}")
            continue
        for f in items:
            body = docs.get(f["doc"])
            if body is None:
                problems.append(f"{pid}: fact doc not found: {f['doc']}")
            elif norm(f["snippet"]) not in body:
                problems.append(f"{pid}: SOURCE CHANGED -> «{f['claim']}» (snippet missing in {f['doc']})")

    print(f"Checked {len(playbooks)} playbooks, {sum(len(v) for v in facts.values())} pinned facts.")
    if problems:
        print(f"[WARN] {len(problems)} playbook(s) may be out of date:")
        for p in problems:
            print("  -", p)
        return 1 if strict else 0
    print("[OK] All playbooks match the current rule texts.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
