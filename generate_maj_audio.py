#!/usr/bin/env python3
"""
Pre-generate static Cartesia TTS MP3 files for the Admin-only 'მაჯ' (Majestic RP Government) tab.
Reads CARTESIA_API_KEY and CARTESIA_VOICE_ID from local .env (never commit .env!).
"""
import argparse
import json
import pathlib
import sys
import urllib.error
import urllib.request

REPO_DIR = pathlib.Path(__file__).resolve().parent
ENV_PATH = REPO_DIR / ".env"
DATA_JSON = REPO_DIR / "assets" / "maj" / "gov_data.json"
CARTESIA_URL = "https://api.cartesia.ai/tts/bytes"
CARTESIA_VERSION = "2025-04-16"
CARTESIA_MODEL = "sonic-3"


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s and not s.startswith("#") and "=" in s:
                k, v = s.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def synthesize_cartesia(text: str, api_key: str, voice_id: str) -> bytes:
    payload = {
        "model_id": CARTESIA_MODEL,
        "transcript": text,
        "voice": {"mode": "id", "id": voice_id},
        "language": "ka",
        "output_format": {
            "container": "mp3",
            "sample_rate": 44100,
            "bit_rate": 128000,
        },
    }
    req = urllib.request.Request(
        CARTESIA_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "X-API-Key": api_key,
            "Cartesia-Version": CARTESIA_VERSION,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="Regenerate even if MP3 already exists")
    args = ap.parse_args()

    env = load_env()
    api_key = env.get("CARTESIA_API_KEY", "").strip()
    voice_id = env.get("CARTESIA_VOICE_ID", "").strip()
    if not api_key or not voice_id:
        print("ERROR: Missing CARTESIA_API_KEY or CARTESIA_VOICE_ID in .env", file=sys.stderr)
        return 1

    data = json.loads(DATA_JSON.read_text(encoding="utf-8"))
    jobs: list[tuple[str, str, str]] = []
    if data.get("overviewAudio") and data.get("overviewSpeech"):
        jobs.append(("overview", data["overviewAudio"].lstrip("/"), data["overviewSpeech"]))
    for sec in data.get("sections", []):
        if sec.get("audio") and sec.get("speech"):
            jobs.append((sec["id"], sec["audio"].lstrip("/"), sec["speech"]))

    total_kb = 0.0
    for label, rel_path, speech in jobs:
        out_path = REPO_DIR / rel_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        if out_path.exists() and not args.force:
            kb = out_path.stat().st_size / 1024
            total_kb += kb
            print(f"  [SKIP] {label} -> {rel_path} ({kb:.1f} KB)")
            continue
        try:
            mp3_bytes = synthesize_cartesia(speech, api_key, voice_id)
            out_path.write_bytes(mp3_bytes)
            kb = len(mp3_bytes) / 1024
            total_kb += kb
            print(f"  [OK]   {label} -> {rel_path} ({kb:.1f} KB)")
        except urllib.error.HTTPError as e:
            err = e.read().decode("utf-8", "ignore")[:300]
            print(f"  [FAIL] {label}: HTTP {e.code} {err}", file=sys.stderr)
            return 1
    print(f"Done. Total MP3 size: {total_kb:.1f} KB ({len(jobs)} files).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
