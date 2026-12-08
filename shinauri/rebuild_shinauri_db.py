"""One-command database rebuilder for Shinauri MMORPG Survival wiki.

Whenever Shinauri rules, classes, guides, or bosses change (or new posts like Mage / Assassin
are added):
  1. Edit an existing .txt file or add a new .txt file inside shinauri/wiki_docs/
  2. Run:
       python shinauri/rebuild_shinauri_db.py --dry-run   # preview changes
       python shinauri/rebuild_shinauri_db.py             # rebuild shinauri_data.js & manifest.json
  3. Run:
       python validate_repo.py

This script has ZERO external dependencies — it reads directly from shinauri/wiki_docs/*.txt,
preserves existing doc IDs, detects added/modified/removed docs via LF-normalized SHA-256,
and regenerates shinauri/shinauri_data.js + shinauri/manifest.json automatically.
"""

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
DOCS_DIR = BASE / "wiki_docs"
MANIFEST_PATH = BASE / "manifest.json"
DATA_JS_PATH = BASE / "shinauri_data.js"
DEFAULT_DISCORD_URL = "https://discord.gg/A7pVN395fE"


def normalize_text(raw_bytes: bytes) -> str:
    return raw_bytes.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")


def sha256_lf(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def parse_txt_file(path: Path) -> dict:
    raw = normalize_text(path.read_bytes())
    digest = sha256_lf(raw)

    meta = {}
    body = raw
    sep_match = re.search(r"^={10,}\s*$", raw, re.M)
    if sep_match:
        header_block = raw[: sep_match.start()]
        body = raw[sep_match.end() :].strip()
        for ln in header_block.splitlines():
            if ":" in ln:
                k, v = ln.split(":", 1)
                meta[k.strip()] = v.strip()
    else:
        body = raw.strip()

    stem_clean = re.sub(r"^\d+_", "", path.stem).replace("_", " ").strip()
    title = meta.get("სათაური") or stem_clean
    category = meta.get("კატეგორია") or "სერვერის გაიდები"
    subcategory = meta.get("ქვეკატეგორია") or "ზოგადი"
    url = meta.get("წყარო") or DEFAULT_DISCORD_URL

    return {
        "relative_path": f"shinauri/wiki_docs/{path.name}",
        "title": title,
        "category": category,
        "subcategory": subcategory,
        "url": url,
        "sha256": digest,
        "body": body,
    }


def chunk_document(doc_id: int, doc: dict) -> list[dict]:
    lines = doc["body"].splitlines()
    sections: list[tuple[str, list[str]]] = []
    cur_heading = "მიმოხილვა"
    cur_lines: list[str] = []

    heading_rx = re.compile(
        r"^(?:"
        r"\d+\.\s+.+|"
        r"[1-9]️⃣\s+.+|"
        r"სკილი\s+\d+.*:|"
        r"უნარი\s+\d+.*:|"
        r"ულტიმეიტი.*:|"
        r"ფაზა\s+\d+.*:|"
        r"(?:საბაზისო სტატისტიკა|დასაშვები იარაღები|პასიური უნარები|აქტიური სკილები|რჩევები|ტაქტიკური რჩევები|ბოსის|როგორ მოკლათ|როგორ გადახვიდეთ|რესპაუნი|ფულადი და EXP|ექსკლუზიური დრაკონის|უიშვიათესი ნივთები|სქროლები და წიგნები|100 სავსე Shulker|4 გასაღები|ბოლო დარტყმის|რეიდ ბოსი|არენის წესები|სამჭედლოს შანსების|საჭირო მასალები|ბანერების კატალოგი|FIFO 6-ბაფის|⚖️ სანქციები|📖 როგორ შემოხვიდეთ).*)"
    )

    for ln in lines:
        s = ln.strip()
        if re.match(r"^[━─=]{6,}$", s):
            continue
        if s and len(s) <= 110 and heading_rx.match(s) and not s.startswith(("•", "┗", "✦")):
            if cur_lines and any(x.strip() for x in cur_lines):
                sections.append((cur_heading, cur_lines))
            cur_heading = s.rstrip(":")
            cur_lines = [s]
        else:
            cur_lines.append(ln)
    if cur_lines and any(x.strip() for x in cur_lines):
        sections.append((cur_heading, cur_lines))

    merged: list[tuple[str, str]] = []
    for h, ls in sections:
        txt = "\n".join(ls).strip()
        if not txt:
            continue
        if merged and len(txt) < 70:
            ph, pt = merged[-1]
            merged[-1] = (ph, pt + "\n\n" + txt)
        else:
            merged.append((h, txt))

    chunks = []
    for idx, (h, txt) in enumerate(merged, 1):
        chunks.append({
            "id": f"s{doc_id}_{idx}",
            "docId": doc_id,
            "docTitle": doc["title"],
            "docCategory": doc["category"],
            "docSubcategory": doc["subcategory"],
            "docUrl": doc["url"],
            "heading": h,
            "text": txt,
        })
    return chunks


def load_existing_manifest() -> dict[str, dict]:
    if not MANIFEST_PATH.exists():
        return {}
    raw = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    docs = raw.get("documents", []) if isinstance(raw, dict) else raw
    return {d["relative_path"].replace("\\", "/"): d for d in docs}


def main() -> int:
    parser = argparse.ArgumentParser(description="Rebuild Shinauri MMORPG Survival wiki DB from shinauri/wiki_docs/*.txt")
    parser.add_argument("--dry-run", action="store_true", help="Preview changes without modifying files")
    args = parser.parse_args()

    if not DOCS_DIR.exists():
        print(f"[ERROR] Missing folder: {DOCS_DIR}", file=sys.stderr)
        return 1

    prev_by_path = load_existing_manifest()
    max_prev_id = max((int(d.get("id", 0)) for d in prev_by_path.values()), default=0)

    disk_files = sorted(DOCS_DIR.glob("*.txt"))
    parsed = [parse_txt_file(p) for p in disk_files]
    disk_paths = {d["relative_path"] for d in parsed}

    unchanged, modified, added, removed = [], [], [], []
    for rp in sorted(prev_by_path.keys()):
        if rp not in disk_paths:
            removed.append(rp)

    docs_out = []
    manifest_docs = []
    chunks_out = []

    for d in parsed:
        rp = d["relative_path"]
        prev = prev_by_path.get(rp)
        if prev:
            doc_id = int(prev["id"])
            if prev.get("sha256") == d["sha256"] and prev.get("title") == d["title"]:
                unchanged.append(rp)
            else:
                modified.append(rp)
        else:
            max_prev_id += 1
            doc_id = max_prev_id
            added.append(rp)

        doc_chunks = chunk_document(doc_id, d)
        docs_out.append({
            "id": doc_id,
            "title": d["title"],
            "category": d["category"],
            "subcategory": d["subcategory"],
            "source_section": "discord-wiki",
            "url": d["url"],
            "article_count_label": f"{len(doc_chunks)} სექცია",
            "relative_path": rp,
        })
        manifest_docs.append({
            "id": doc_id,
            "title": d["title"],
            "category": d["category"],
            "subcategory": d["subcategory"],
            "url": d["url"],
            "sha256": d["sha256"],
            "relative_path": rp,
            "section_count": len(doc_chunks),
        })
        chunks_out.extend(doc_chunks)

    docs_out.sort(key=lambda x: x["id"])
    manifest_docs.sort(key=lambda x: x["id"])

    print(
        f"[Shinauri DB] Unchanged: {len(unchanged)}, Modified: {len(modified)}, "
        f"Added: {len(added)}, Removed: {len(removed)} | Total: {len(docs_out)} docs, {len(chunks_out)} chunks"
    )
    for tag, lst in (("ADDED", added), ("MODIFIED", modified), ("REMOVED", removed)):
        for item in lst:
            print(f"  [{tag}] {item}")

    if args.dry_run:
        print("[DRY-RUN] No files were written.")
        return 0

    now = datetime.now(timezone.utc)
    meta = {
        "server": "Shinauri MMORPG Survival",
        "ip": "Shinauri.online",
        "version": "Java Edition 1.20.4",
        "discord": DEFAULT_DISCORD_URL,
        "updated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "updated_date": now.strftime("%Y-%m-%d"),
        "total_docs": len(docs_out),
        "total_chunks": len(chunks_out),
    }

    MANIFEST_PATH.write_text(
        json.dumps({"meta": meta, "documents": manifest_docs}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    DATA_JS_PATH.write_text(
        "window.SHINAURI_DB = "
        + json.dumps({"meta": meta, "docs": docs_out, "chunks": chunks_out}, ensure_ascii=False, separators=(",", ":"))
        + ";\n",
        encoding="utf-8",
    )
    print(f"[OK] Wrote {MANIFEST_PATH.name} and {DATA_JS_PATH.name} ({DATA_JS_PATH.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
