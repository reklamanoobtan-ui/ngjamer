"""Rebuild laws_data.js, manifest.json, and INDEX.txt from the .txt folders.

Use this whenever existing NG Georgia laws/rules change or new .txt files are added:
    python rebuild_db.py
    python rebuild_db.py --dry-run

How it works:
  - Scans all numbered category folders (01_*, 02_*, ..., 09_*) for UTF-8 .txt files.
  - Preserves existing document IDs (global_order) and URLs from manifest.json so
    links and simplified_data.js IDs never shift unexpectedly.
  - Automatically detects ADDED, MODIFIED (via SHA-256), and REMOVED documents.
  - Re-chunks all documents cleanly into articles/clauses and regenerates:
      * laws_data.js  (window.NG_LAWS_DB)
      * manifest.json
      * INDEX.txt
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys

BASE = Path(__file__).resolve().parent
CAT_FOLDER_RE = re.compile(r"^\d{2}_(.+)$")

HEADING_PATTERNS = [
    re.compile(r"^(მუხლი\s+\d+(?:\.\d+)?\.?.*)$"),
    re.compile(r"^(კარი\s+[IVXLC\d]+\.?.*)$", re.I),
    re.compile(r"^(თავი\s+[IVXLC\d]+\.?.*)$", re.I),
    re.compile(r"^(\d+(?:\.\d+){1,2}\.?\s+\S.*)$"),
    re.compile(r"^(\d+\.\s+[A-ZA-Zა-ჰ][^\n]{2,110})$"),
]


def strip_folder_prefix(name: str) -> str:
    m = CAT_FOLDER_RE.match(name)
    raw = m.group(1) if m else name
    return raw.replace("_", " ").strip()


def parse_txt_document(path: Path, existing_meta: dict | None) -> tuple[dict, str]:
    raw_bytes = path.read_bytes()
    text = raw_bytes.decode("utf-8-sig").replace("\r\n", "\n")
    lf_bytes = text.encode("utf-8")
    sha256 = hashlib.sha256(lf_bytes).hexdigest()

    header_meta: dict[str, str] = {}
    body = text

    lines = text.split("\n")
    if len(lines) >= 3 and lines[0].startswith("===="):
        end_idx = None
        for i in range(1, min(25, len(lines))):
            if lines[i].startswith("===="):
                end_idx = i
                break
        if end_idx is not None:
            for hline in lines[1:end_idx]:
                if ":" in hline:
                    k, v = hline.split(":", 1)
                    header_meta[k.strip()] = v.strip()
            body = "\n".join(lines[end_idx + 1 :]).strip()

    rel_parts = path.relative_to(BASE).parts
    folder_cat = strip_folder_prefix(rel_parts[0]) if len(rel_parts) >= 2 else "დამატებითი"
    folder_sub = strip_folder_prefix(rel_parts[1]) if len(rel_parts) >= 3 else None

    fallback_title = re.sub(r"^\d{2}_", "", path.stem).replace("_", " ").strip()
    title = header_meta.get("სათაური") or (existing_meta.get("title") if existing_meta else None) or fallback_title
    category = header_meta.get("კატეგორია") or (existing_meta.get("category") if existing_meta else None) or folder_cat
    subcategory = header_meta.get("ქვეკატეგორია") or (existing_meta.get("subcategory") if existing_meta else None) or folder_sub
    source_section = (
        header_meta.get("წყარო განყოფილება")
        or (existing_meta.get("source_section") if existing_meta else None)
        or ("/rules" if "წესები" in category else "/laws")
    )
    url = header_meta.get("ბმული") or (existing_meta.get("url") if existing_meta else None) or f"https://ge-gta.com{source_section}"
    href = (existing_meta.get("href") if existing_meta else None) or re.sub(r"^https?://[^/]+", "", url)
    article_label = (
        header_meta.get("მოცულობა (საიტის ნიშნული)")
        or (existing_meta.get("article_count_label") if existing_meta else None)
        or ""
    )

    rel_path = path.relative_to(BASE).as_posix()
    meta = {
        "source_section": source_section,
        "category": category,
        "subcategory": subcategory,
        "title": title,
        "url": url,
        "href": href,
        "article_count_label": article_label,
        "relative_path": rel_path,
        "lines": len(text.split("\n")),
        "chars": len(text),
        "utf8_bytes": len(lf_bytes),
        "sha256": sha256,
    }
    return meta, body.strip()


def is_heading_line(line: str) -> bool:
    s = line.strip()
    if not s or len(s) > 160:
        return False
    return any(p.match(s) for p in HEADING_PATTERNS)


def chunk_document(doc_id: int, body: str, start_chunk_id: int) -> list[dict]:
    lines = [ln.rstrip() for ln in body.split("\n")]
    sections: list[tuple[str, list[str]]] = []
    cur_heading = "ზოგადი ინფორმაცია"
    cur_buf: list[str] = []

    def flush():
        nonlocal cur_buf
        txt = "\n".join(cur_buf).strip()
        if txt:
            sections.append((cur_heading, [txt]))
        cur_buf = []

    for ln in lines:
        stripped = ln.strip()
        if is_heading_line(stripped):
            flush()
            cur_heading = stripped[:140]
            cur_buf = [stripped]
        else:
            cur_buf.append(ln)
    flush()

    if not sections and body.strip():
        sections.append(("ზოგადი ინფორმაცია", [body.strip()]))

    # Split overly long sections (> 2400 chars) on paragraph boundaries so search remains precise
    chunks: list[dict] = []
    cid = start_chunk_id
    for heading, parts in sections:
        full_text = "\n".join(parts).strip()
        if len(full_text) <= 2400:
            chunks.append({"id": cid, "docId": doc_id, "heading": heading, "text": full_text})
            cid += 1
            continue

        paras = [p.strip() for p in re.split(r"\n{2,}", full_text) if p.strip()]
        buf = ""
        part_num = 1
        for p in paras:
            if buf and len(buf) + len(p) + 2 > 2200:
                h = heading if part_num == 1 else f"{heading} (ნაწილი {part_num})"
                chunks.append({"id": cid, "docId": doc_id, "heading": h, "text": buf})
                cid += 1
                part_num += 1
                buf = p
            else:
                buf = f"{buf}\n\n{p}" if buf else p
        if buf:
            h = heading if part_num == 1 else f"{heading} (ნაწილი {part_num})"
            chunks.append({"id": cid, "docId": doc_id, "heading": h, "text": buf})
            cid += 1

    return chunks


def discover_txt_files() -> list[Path]:
    found: list[Path] = []
    for entry in sorted(BASE.iterdir()):
        if entry.is_dir() and CAT_FOLDER_RE.match(entry.name):
            found.extend(sorted(entry.rglob("*.txt")))
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description="Rebuild NG Georgia laws_data.js, manifest.json, and INDEX.txt")
    parser.add_argument("--dry-run", action="store_true", help="Show detected changes without writing files")
    args = parser.parse_args()

    manifest_path = BASE / "manifest.json"
    existing_by_path: dict[str, dict] = {}
    max_existing_id = 0
    if manifest_path.exists():
        old_m = json.loads(manifest_path.read_text(encoding="utf-8"))
        old_docs = old_m.get("documents", []) if isinstance(old_m, dict) else old_m
        for d in old_docs:
            rp = d.get("relative_path", "").replace("\\", "/")
            if rp:
                existing_by_path[rp] = d
                max_existing_id = max(max_existing_id, int(d.get("global_order", 0)))

    txt_files = discover_txt_files()
    seen_paths: set[str] = set()
    added, modified, unchanged = [], [], []
    parsed_records: list[tuple[int, dict, str]] = []
    next_id = max_existing_id + 1

    for p in txt_files:
        rel = p.relative_to(BASE).as_posix()
        seen_paths.add(rel)
        prev = existing_by_path.get(rel)
        meta, body = parse_txt_document(p, prev)

        if prev is None:
            doc_id = next_id
            next_id += 1
            added.append(f"#{doc_id} {meta['title']} ({rel})")
        else:
            doc_id = int(prev["global_order"])
            if prev.get("sha256") != meta["sha256"]:
                modified.append(f"#{doc_id} {meta['title']} ({rel})")
            else:
                unchanged.append(doc_id)

        meta["global_order"] = doc_id
        meta["source_index"] = int(prev["source_index"]) if prev and "source_index" in prev else doc_id
        parsed_records.append((doc_id, meta, body))

    removed = [
        f"#{d.get('global_order')} {d.get('title')} ({rp})"
        for rp, d in existing_by_path.items()
        if rp not in seen_paths
    ]

    parsed_records.sort(key=lambda r: r[0])

    print(f"Scanned .txt files: {len(parsed_records)}")
    print(f"  Unchanged: {len(unchanged)}")
    print(f"  Modified : {len(modified)}")
    for item in modified:
        print(f"    ~ {item}")
    print(f"  Added    : {len(added)}")
    for item in added:
        print(f"    + {item}")
    print(f"  Removed  : {len(removed)}")
    for item in removed:
        print(f"    - {item}")

    if args.dry_run:
        print("\n[DRY RUN] No files written.")
        return 0

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    now_date = datetime.now().strftime("%Y-%m-%d")

    manifest_docs = []
    js_docs = []
    js_chunks = []
    chunk_id = 1
    laws_count = 0
    rules_count = 0

    for doc_id, meta, body in parsed_records:
        if meta["source_section"] == "/rules":
            rules_count += 1
        else:
            laws_count += 1

        manifest_docs.append(meta)
        js_docs.append(
            {
                "id": doc_id,
                "source_section": meta["source_section"],
                "category": meta["category"],
                "subcategory": meta["subcategory"],
                "title": meta["title"],
                "url": meta["url"],
                "relative_path": meta["relative_path"],
                "article_count_label": meta["article_count_label"],
                "body": body,
            }
        )
        doc_chunks = chunk_document(doc_id, body, chunk_id)
        js_chunks.extend(doc_chunks)
        chunk_id += len(doc_chunks)

    # 1. Write manifest.json
    new_manifest = {
        "source_site": "https://ge-gta.com",
        "extracted_at": now_iso,
        "updated_date": now_date,
        "total_documents": len(manifest_docs),
        "laws_count": laws_count,
        "rules_count": rules_count,
        "documents": manifest_docs,
    }
    manifest_path.write_text(json.dumps(new_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 2. Write laws_data.js
    laws_db = {
        "meta": {
            "source_site": "https://ge-gta.com",
            "updated_at": now_iso,
            "updated_date": now_date,
            "total_docs": len(js_docs),
            "laws_count": laws_count,
            "rules_count": rules_count,
            "total_chunks": len(js_chunks),
        },
        "docs": js_docs,
        "chunks": js_chunks,
    }
    js_payload = "window.NG_LAWS_DB = " + json.dumps(laws_db, ensure_ascii=False, separators=(",", ":")) + ";\n"
    (BASE / "laws_data.js").write_text(js_payload, encoding="utf-8")

    # 3. Write INDEX.txt
    index_lines = [
        f"NG Georgia Laws & Rules Database — Index ({len(manifest_docs)} docs, updated {now_date})",
        "=" * 80,
        "",
    ]
    for d in manifest_docs:
        sub = f" > {d['subcategory']}" if d["subcategory"] else ""
        index_lines.append(f"{d['global_order']:02d}. [{d['category']}{sub}] {d['title']}")
        index_lines.append(f"    File: {d['relative_path']} | URL: {d['url']}")
    (BASE / "INDEX.txt").write_text("\n".join(index_lines) + "\n", encoding="utf-8")

    print(f"\n[OK] Rebuilt manifest.json, INDEX.txt, and laws_data.js ({len(js_docs)} docs, {len(js_chunks)} chunks).")
    if (BASE / "check_advice_facts.py").exists():
        import subprocess
        print("\n[CHECK] Verifying 'რა ვქნა?' playbooks against updated rules...")
        subprocess.run([sys.executable, str(BASE / "check_advice_facts.py")], check=False)
    if added or modified:
        print("[NEXT] Update simplified_data.js, advice_data.js / advice_facts.json (if needed), run `python validate_repo.py`, update CHANGELOG.md, and git push.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
