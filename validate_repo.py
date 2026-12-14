"""Fast repository integrity validator for humans and AI agents.

Run before every git commit / push:
    python validate_repo.py
"""

import hashlib
import json
import py_compile
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
CAT_FOLDER_RE = re.compile(r"^\d{2}_(.+)$")


def main() -> int:
    errors = []
    warnings = []

    manifest_raw = json.loads((BASE / "manifest.json").read_text(encoding="utf-8"))
    docs = manifest_raw["documents"] if isinstance(manifest_raw, dict) and "documents" in manifest_raw else manifest_raw
    titles = {d["title"] for d in docs}
    print(f"[OK] manifest.json: {len(docs)} docs, {len(titles)} unique titles")

    # 0. Sync check: .txt files on disk vs manifest.json vs laws_data.js
    disk_txts = {}
    for entry in sorted(BASE.iterdir()):
        if entry.is_dir() and CAT_FOLDER_RE.match(entry.name):
            for p in sorted(entry.rglob("*.txt")):
                rel = p.relative_to(BASE).as_posix()
                txt = p.read_bytes().decode("utf-8-sig").replace("\r\n", "\n")
                disk_txts[rel] = hashlib.sha256(txt.encode("utf-8")).hexdigest()

    manifest_paths = {d["relative_path"].replace("\\", "/"): d.get("sha256") for d in docs}
    added_on_disk = sorted(set(disk_txts) - set(manifest_paths))
    removed_on_disk = sorted(set(manifest_paths) - set(disk_txts))
    changed_on_disk = sorted(rp for rp in set(disk_txts) & set(manifest_paths) if disk_txts[rp] != manifest_paths[rp])
    if added_on_disk or removed_on_disk or changed_on_disk:
        errors.append(
            f".txt files out of sync with manifest.json/laws_data.js! Run `python rebuild_db.py` "
            f"(added={len(added_on_disk)}, modified={len(changed_on_disk)}, removed={len(removed_on_disk)})"
        )
    else:
        print(f"[OK] .txt <-> manifest.json sync: all {len(disk_txts)} files match SHA-256")

    raw_js = (BASE / "laws_data.js").read_text(encoding="utf-8")
    prefix = "window.NG_LAWS_DB = "
    idx = raw_js.index(prefix)
    laws_obj = json.loads(raw_js[idx + len(prefix) :].rstrip().rstrip(";"))
    if len(laws_obj.get("docs", [])) != len(docs):
        errors.append(
            f"laws_data.js doc count ({len(laws_obj.get('docs', []))}) != manifest.json ({len(docs)}). Run `python rebuild_db.py`."
        )
    else:
        print(f"[OK] laws_data.js: {len(laws_obj['docs'])} docs, {len(laws_obj['chunks'])} chunks")

    # 1. org_menus.js
    org_js = (BASE / "org_menus.js").read_text(encoding="utf-8")
    tier_titles = re.findall(r'\{\s*title:\s*"([^"]+)",\s*note:', org_js)
    hint_titles = []
    for hb in re.findall(r'docHints:\s*\[([^\]]+)\]', org_js):
        hint_titles.extend(re.findall(r'"([^"]+)"', hb))
    missing_tier = [t for t in tier_titles if t not in titles]
    missing_hint = [t for t in hint_titles if t not in titles]
    menu_ids = re.findall(r'^\s*id:\s*"([^"]+)"', org_js, re.M)
    print(f"[INFO] org_menus.js: {len(menu_ids)} menus, {len(tier_titles)} tier refs, {len(hint_titles)} hint refs")
    if missing_tier:
        errors.append(f"org_menus.js missing tier titles: {missing_tier}")
    if missing_hint:
        errors.append(f"org_menus.js missing hint titles: {missing_hint}")

    # 2. search_engine.js
    se_js = (BASE / "search_engine.js").read_text(encoding="utf-8")
    boost_titles = []
    for bb in re.findall(r'boostDocs:\s*\[([^\]]*)\]', se_js, re.S):
        boost_titles.extend(re.findall(r'"([^"]+)"', bb))
    missing_boost = [t for t in boost_titles if t not in titles]
    print(f"[INFO] search_engine.js: {len(boost_titles)} boostDocs refs")
    if missing_boost:
        errors.append(f"search_engine.js missing boostDocs titles: {missing_boost}")

    # 3. advice_data.js
    adv_js = (BASE / "advice_data.js").read_text(encoding="utf-8")
    adv_ids = re.findall(r'^\s*id:\s*"([^"]+)"', adv_js, re.M)
    adv_refs = []
    for ab in re.findall(r'boostDocs:\s*\[([^\]]*)\]', adv_js, re.S):
        adv_refs.extend(re.findall(r'"([^"]+)"', ab))
    missing_adv = [t for t in adv_refs if t not in titles]
    print(f"[INFO] advice_data.js: {len(adv_ids)} playbooks, {len(adv_refs)} boostDocs refs")
    if missing_adv:
        errors.append(f"advice_data.js missing boostDocs titles: {missing_adv}")

    # 4. simplified_data.js (supports both numeric IDs and title overrides in SIMPLIFIED_BY_TITLE)
    simp_js = (BASE / "simplified_data.js").read_text(encoding="utf-8")
    simp_ids = set(int(x) for x in re.findall(r'^\s*(\d+):\s*\{', simp_js, re.M))
    title_block_m = re.search(r"const SIMPLIFIED_BY_TITLE\s*=\s*\{(.*?)\};", simp_js, re.S)
    simp_titles = set(re.findall(r'"([^"]+)"\s*:\s*\{', title_block_m.group(1))) if title_block_m else set()

    uncovered = []
    for d in docs:
        did = int(d["global_order"])
        if did not in simp_ids and d["title"] not in simp_titles:
            uncovered.append(f"#{did} {d['title']}")
    print(f"[INFO] simplified_data.js: {len(docs) - len(uncovered)}/{len(docs)} hand-crafted summaries (+ auto fallback)")
    if uncovered:
        warnings.append(
            f"{len(uncovered)} doc(s) currently using auto-simplification (add custom summary to SIMPLIFIED_BY_TITLE in simplified_data.js): {uncovered[:10]}"
        )

    # 5. Python syntax check
    for pyf in ("server.py", "admin_backend.py", "analytics_local.py", "rebuild_db.py", "validate_repo.py", "check_advice_facts.py"):
        try:
            py_compile.compile(str(BASE / pyf), doraise=True)
            print(f"[OK] {pyf} syntax valid")
        except py_compile.PyCompileError as exc:
            errors.append(f"{pyf} syntax error: {exc}")

    # 5a. Advice playbook freshness check ("რა ვქნა?" <-> source .txt)
    if (BASE / "check_advice_facts.py").exists():
        import check_advice_facts
        if check_advice_facts.main() != 0:
            errors.append("check_advice_facts.py failed")

    # 5b. Shinauri Minecraft wiki sync (.txt <-> manifest.json <-> shinauri_data.js) & cross-ref check
    sh_dir = BASE / "shinauri"
    sh_data_p = sh_dir / "shinauri_data.js"
    sh_manifest_p = sh_dir / "manifest.json"
    sh_rebuild_p = sh_dir / "rebuild_shinauri_db.py"
    if sh_rebuild_p.exists():
        try:
            py_compile.compile(str(sh_rebuild_p), doraise=True)
            print("[OK] shinauri/rebuild_shinauri_db.py syntax valid")
        except py_compile.PyCompileError as exc:
            errors.append(f"shinauri/rebuild_shinauri_db.py syntax error: {exc}")

    if sh_data_p.exists() and sh_manifest_p.exists():
        sh_man_raw = json.loads(sh_manifest_p.read_text(encoding="utf-8"))
        sh_man_docs = sh_man_raw.get("documents", [])
        sh_disk = {}
        for p in sorted((sh_dir / "wiki_docs").glob("*.txt")):
            rel = f"shinauri/wiki_docs/{p.name}"
            txt = p.read_bytes().decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
            sh_disk[rel] = hashlib.sha256(txt.encode("utf-8")).hexdigest()
        sh_man_paths = {d["relative_path"].replace("\\", "/"): d.get("sha256") for d in sh_man_docs}
        sh_add = sorted(set(sh_disk) - set(sh_man_paths))
        sh_rem = sorted(set(sh_man_paths) - set(sh_disk))
        sh_mod = sorted(rp for rp in set(sh_disk) & set(sh_man_paths) if sh_disk[rp] != sh_man_paths[rp])
        if sh_add or sh_rem or sh_mod:
            errors.append(
                f"shinauri/wiki_docs/*.txt out of sync with shinauri/manifest.json! Run `python shinauri/rebuild_shinauri_db.py` "
                f"(added={len(sh_add)}, modified={len(sh_mod)}, removed={len(sh_rem)})"
            )
        else:
            print(f"[OK] shinauri .txt <-> manifest.json sync: all {len(sh_disk)} files match SHA-256")

        sh_raw = sh_data_p.read_text(encoding="utf-8")
        sh_db = json.loads(sh_raw[sh_raw.index("{") :].rstrip().rstrip(";"))
        if len(sh_db.get("docs", [])) != len(sh_man_docs):
            errors.append(
                f"shinauri_data.js doc count ({len(sh_db.get('docs', []))}) != shinauri/manifest.json ({len(sh_man_docs)}). Run `python shinauri/rebuild_shinauri_db.py`."
            )
        sh_titles = {d["title"] for d in sh_db.get("docs", [])}
        sh_bad = []
        for sfn in ("shinauri_menus.js", "shinauri_advice.js"):
            stxt = (sh_dir / sfn).read_text(encoding="utf-8")
            for t in re.findall(r'title:\s*"([^"]+)",\s*note:', stxt):
                if t not in sh_titles:
                    sh_bad.append(f"{sfn}: {t}")
            for blk in re.findall(r'(?:docHints|boostDocs):\s*\[([^\]]+)\]', stxt, re.S):
                for t in re.findall(r'"([^"]+)"', blk):
                    if t not in sh_titles:
                        sh_bad.append(f"{sfn}: {t}")
        sh_simp_js = (sh_dir / "shinauri_simplified.js").read_text(encoding="utf-8")
        sh_simp_ids = set(int(x) for x in re.findall(r'^\s*(\d+):\s*\{', sh_simp_js, re.M))
        sh_tb_m = re.search(r"const SIMPLIFIED_BY_TITLE\s*=\s*\{(.*?)\};", sh_simp_js, re.S)
        sh_simp_titles = set(re.findall(r'"([^"]+)"\s*:\s*\{', sh_tb_m.group(1))) if sh_tb_m else set()
        sh_uncovered = [d["title"] for d in sh_db.get("docs", []) if int(d["id"]) not in sh_simp_ids and d["title"] not in sh_simp_titles]
        print(f"[OK] shinauri_data.js: {len(sh_db.get('docs', []))} docs, {len(sh_db.get('chunks', []))} chunks ({len(sh_db.get('docs', [])) - len(sh_uncovered)}/{len(sh_db.get('docs', []))} simplified)")
        if sh_uncovered:
            warnings.append(f"Shinauri doc(s) using auto-simplification (add custom summary to SIMPLIFIED_BY_TITLE in shinauri/shinauri_simplified.js): {sh_uncovered[:10]}")
        if sh_bad:
            errors.append(f"Shinauri broken title refs: {sh_bad}")

    # 6. Required handoff & deploy files
    for req in (
        "index.html",
        "ng.html",
        "shinauri.html",
        "servers_config.js",
        "assets/site_logo.jpg",
        "assets/ng_logo.png",
        "assets/shinauri_logo.png",
        "assets/intro.mp3",
        "assets/intro_second.mp3",
        "assets/intro_quiet.mp3",
        "shinauri/rebuild_shinauri_db.py",
        "shinauri/manifest.json",
        "shinauri/shinauri_data.js",
        "shinauri/shinauri_simplified.js",
        "shinauri/shinauri_menus.js",
        "shinauri/shinauri_advice.js",
        "shinauri/shinauri_search.js",
        "AGENTS.md",
        "CHANGELOG.md",
        "rebuild_db.py",
        "check_advice_facts.py",
        "advice_facts.json",
        "vercel.json",
        "api/tts.js",
        "api/health.js",
        "api/ask.js",
        "api/admin.js",
        "api/track.js",
        "api/_analytics.js",
        "api/_panel_ui.html",
        "admin_backend.py",
        "analytics_local.py",
        "taught_qa.json",
        "rp_knowledge.json",
        "netlify.toml",
        "package.json",
        "netlify/functions/tts.mjs",
        "netlify/functions/health.mjs",
    ):
        if not (BASE / req).exists():
            errors.append(f"Missing required file: {req}")

    if warnings:
        print("\n[WARN] Reminders:")
        for w in warnings:
            print("  -", w)

    if errors:
        print("\n[FAIL] Validation errors:")
        for e in errors:
            print("  -", e)
        return 1

    print("\n[PASS] All repository checks passed with 0 errors!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
