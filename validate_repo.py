"""Fast repository integrity validator for humans and AI agents.

Run before every git commit / push:
    python validate_repo.py
"""

import json
import py_compile
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent


def main() -> int:
    errors = []

    manifest_raw = json.loads((BASE / "manifest.json").read_text(encoding="utf-8"))
    docs = manifest_raw["documents"] if isinstance(manifest_raw, dict) and "documents" in manifest_raw else manifest_raw
    titles = {d["title"] for d in docs}
    print(f"[OK] manifest.json: {len(docs)} docs, {len(titles)} unique titles")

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

    # 4. simplified_data.js
    simp_js = (BASE / "simplified_data.js").read_text(encoding="utf-8")
    simp_ids = set(int(x) for x in re.findall(r'^\s*(\d+):\s*\{', simp_js, re.M))
    expected_ids = set(range(1, len(docs) + 1))
    missing_ids = sorted(expected_ids - simp_ids)
    print(f"[INFO] simplified_data.js: {len(simp_ids)}/{len(docs)} simplified docs")
    if missing_ids:
        errors.append(f"simplified_data.js missing doc IDs: {missing_ids}")

    # 5. Python syntax check
    try:
        py_compile.compile(str(BASE / "server.py"), doraise=True)
        print("[OK] server.py syntax valid")
    except py_compile.PyCompileError as exc:
        errors.append(f"server.py syntax error: {exc}")

    # 6. Required handoff & deploy files
    for req in ("index.html", "AGENTS.md", "CHANGELOG.md", "netlify.toml", "package.json", "netlify/functions/tts.mjs", "netlify/functions/health.mjs"):
        if not (BASE / req).exists():
            errors.append(f"Missing required file: {req}")

    if errors:
        print("\n[FAIL] Validation errors:")
        for e in errors:
            print("  -", e)
        return 1

    print("\n[PASS] All repository checks passed with 0 errors!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
