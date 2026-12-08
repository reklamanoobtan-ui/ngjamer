"""Build Shinauri MMORPG Survival wiki archive (.txt) and client bundle (shinauri_data.js).

Reads the extracted official Discord wiki posts (strictly OP/Atlas content, zero player comments),
writes clean UTF-8 .txt files under shinauri/wiki_docs/, chunks them by sections, and generates
shinauri/shinauri_data.js setting window.SHINAURI_DB.
"""

import json
import re
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
DOCS_DIR = BASE / "wiki_docs"
SCRATCH = Path(r"C:\Users\giobe\.gemini\antigravity\brain\050b5506-614b-4427-87c5-a87c3f56877a\scratch")

DISCORD_BASE = "https://discord.com/channels/1545292142858080366"

# Clean canonical titles, categories, subcategories, and Discord links
POST_META = [
    ("სერვერის-ინფო", "🌐 სერვერის ინფორმაცია (IP, ვერსია და შესვლა)", "სერვერი & წესები", "ინფორმაცია", f"{DISCORD_BASE}/1545292146092019823"),
    ("წესები", "📜 სერვერის ოფიციალური წესები", "სერვერი & წესები", "წესები", f"{DISCORD_BASE}/1545292146092019822"),
    ("კლასების პროგრესიისა", "📜 კლასების პროგრესიისა და გადარჩევის სისტემა (15+15+15)", "კლასები", "სისტემა", f"{DISCORD_BASE}/1545950687228203080"),
    ("რაინდი (Knight)", "⚔️ რაინდი (Knight) — „Iron Vanguard“", "კლასები", "ახლო ბრძოლა (Melee)", f"{DISCORD_BASE}/1545950687228203080"),
    ("დუელისტი", "⚔️ დუელისტი (Duelist) — „Blade Dancer“", "კლასები", "ახლო ბრძოლა (Melee)", f"{DISCORD_BASE}/1545950687228203080"),
    ("მცველი (Tank)", "🛡️ მცველი (Tank)", "კლასები", "ახლო ბრძოლა (Tank)", f"{DISCORD_BASE}/1545950687228203080"),
    ("მშვილდოსანი (Archer)", "🏹 მშვილდოსანი (Archer)", "კლასები", "დისტანციური (Ranged)", f"{DISCORD_BASE}/1545950687228203080"),
    ("მკურნალი (Healer)", "🕯️ მკურნალი (Healer) 2.0 — „Holy Lifesaver“", "კლასები", "მხარდაჭერა (Support)", f"{DISCORD_BASE}/1545950687228203080"),
    ("მხარდამჭერი (Buffer)", "🎺 მხარდამჭერი (Buffer) — ომის მბრძანებელი", "კლასები", "მხარდაჭერა (Support)", f"{DISCORD_BASE}/1545950687228203080"),
    ("როგორ ვითამაშოთ ტელეფონით", "📱 როგორ ვითამაშოთ ტელეფონით (PojavLauncher)", "სერვერის გაიდები", "მობილური გაიდი", f"{DISCORD_BASE}/1545950688587292692"),
    ("სამჭედლო, ელიასი", "⚒️ სამჭედლო, ელიასი, რუნები & Upgrade Energy", "სერვერის გაიდები", "გაძლიერების სისტემა", f"{DISCORD_BASE}/1545950688587292692"),
    ("დაწყევლილი სასახლე", "🏰 დაწყევლილი სასახლე & Boss Kaldor (Raid Dungeon)", "ბოსები და დანჯენები", "რეიდ დანჯენი", f"{DISCORD_BASE}/1552091786850205696"),
    ("ENDER DRAGON", "🐉 Ender Dragon — End World Raid Boss & Loot Table (522 სლოტი)", "ბოსები და დანჯენები", "მსოფლიო ბოსი", f"{DISCORD_BASE}/1552091786850205696"),
    ("KING SKELETON", "🏹 King Skeleton — ჩონჩხცხენის მხედარი (Field Boss)", "ბოსები და დანჯენები", "ფილდ ბოსი", f"{DISCORD_BASE}/1552091786850205696"),
    ("KING OF ZOMBIES", "🧟 King of Zombies — დაუმარცხებელი ტირანი (Field Boss)", "ბოსები და დანჯენები", "ფილდ ბოსი", f"{DISCORD_BASE}/1552091786850205696"),
]


def parse_raw_posts(raw_text: str) -> list[tuple[str, str]]:
    raw_text = raw_text.replace("\r\n", "\n")
    posts = []
    pattern = re.compile(r"^--- POST:\s*(.+?)\s*---\s*$", re.M)
    matches = list(pattern.finditer(raw_text))
    for i, m in enumerate(matches):
        header = m.group(1).strip()
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(raw_text)
        body = raw_text[start:end].strip()
        # Strip trailing === CHANNEL ... === or === EXTRA CLASSES === dividers
        body = re.split(r"\n=== ", body, maxsplit=1)[0].strip()
        # Strip extraction metadata header line like "Author: Atlas (APP) | Date: ..."
        lines = body.splitlines()
        cleaned = []
        for idx, ln in enumerate(lines):
            if idx == 0 and ln.startswith("Author:"):
                continue
            if re.match(r"^\[Message \d+.*\]$", ln.strip()):
                continue
            cleaned.append(ln)
        body = "\n".join(cleaned).strip()
        # Remove duplicate consecutive header lines (from Discord embed title+preview)
        body = re.sub(r"\n{3,}", "\n\n", body)
        posts.append((header, body))
    return posts


def chunk_document(doc_id: int, title: str, category: str, subcategory: str, url: str, body: str) -> list[dict]:
    """Split a Discord wiki post cleanly into logical section chunks."""
    # Split on divider bars or numbered/named major headings
    lines = body.splitlines()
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

    # Merge tiny sections (< 60 chars) into the next/prev section so every chunk is meaningful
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
            "docTitle": title,
            "docCategory": category,
            "docSubcategory": subcategory,
            "docUrl": url,
            "heading": h,
            "text": txt,
        })
    return chunks


def slugify_filename(idx: int, title: str) -> str:
    clean = re.sub(r"[^\w\u10A0-\u10FF]+", "_", title).strip("_")
    return f"{idx:02d}_{clean[:48]}.txt"


def main():
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    raw1 = (SCRATCH / "shinauri_part1.txt").read_text(encoding="utf-8")
    raw2 = (SCRATCH / "shinauri_part2.txt").read_text(encoding="utf-8")
    all_raw = parse_raw_posts(raw1) + parse_raw_posts(raw2)

    docs = []
    chunks = []
    matched_count = 0

    for idx, (key, title, cat, subcat, url) in enumerate(POST_META, 1):
        found_body = None
        for raw_h, raw_b in all_raw:
            if key.lower() in raw_h.lower():
                found_body = raw_b
                break
        if not found_body:
            raise RuntimeError(f"Could not match post for key: {key}")
        matched_count += 1

        fname = slugify_filename(idx, title)
        txt_file = DOCS_DIR / fname
        txt_file.write_text(
            f"სათაური: {title}\nკატეგორია: {cat}\nქვეკატეგორია: {subcat}\nწყარო: {url}\n{'='*60}\n\n{found_body}\n",
            encoding="utf-8",
        )

        doc_chunks = chunk_document(idx, title, cat, subcat, url, found_body)
        docs.append({
            "id": idx,
            "title": title,
            "category": cat,
            "subcategory": subcat,
            "source_section": "discord-wiki",
            "url": url,
            "article_count_label": f"{len(doc_chunks)} სექცია",
            "relative_path": f"shinauri/wiki_docs/{fname}",
        })
        chunks.extend(doc_chunks)

    now = datetime.now(timezone.utc)
    db = {
        "meta": {
            "server": "Shinauri MMORPG Survival",
            "ip": "Shinauri.online",
            "version": "Java Edition 1.20.4",
            "discord": "https://discord.gg/A7pVN395fE",
            "updated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "updated_date": now.strftime("%Y-%m-%d"),
            "total_docs": len(docs),
            "total_chunks": len(chunks),
        },
        "docs": docs,
        "chunks": chunks,
    }

    js_out = BASE / "shinauri_data.js"
    js_out.write_text(
        "window.SHINAURI_DB = " + json.dumps(db, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    print(f"[OK] Built Shinauri DB: {matched_count} docs, {len(chunks)} chunks -> {js_out} ({js_out.stat().st_size:,} bytes)")
    for d in docs:
        print(f"  #{d['id']:02d} [{d['category']}] {d['title']} ({d['article_count_label']})")


if __name__ == "__main__":
    main()
