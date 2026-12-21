#!/usr/bin/env python3
"""
Pre-generate static Cartesia TTS MP3 files for NG Georgia Jobs step-by-step guides.
Reads CARTESIA_API_KEY and CARTESIA_VOICE_ID from local .env (never commit .env!).

Usage:
  python generate_job_audio.py              # generate only missing MP3s
  python generate_job_audio.py --force      # regenerate all MP3s
  python generate_job_audio.py --only 2,3   # regenerate specific step numbers
"""
import argparse
import json
import pathlib
import re
import shutil
import sys
import urllib.error
import urllib.request

REPO_DIR = pathlib.Path(__file__).resolve().parent
ENV_PATH = REPO_DIR / ".env"
JOBS_JS = REPO_DIR / "jobs_data.js"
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


def parse_job_steps() -> list[tuple[int, str, str]]:
    txt = JOBS_JS.read_text(encoding="utf-8")
    nums = [int(n) for n in re.findall(r"\bnum:\s*(\d+)", txt)]
    audios = [a.split("?")[0] for a in re.findall(r'audio:\s*"([^"]+)"', txt)]
    speeches = re.findall(r'speech:\s*"([^"]+)"', txt)
    if not (len(nums) == len(audios) == len(speeches)):
        raise SystemExit(f"Parse mismatch: nums={len(nums)} audios={len(audios)} speeches={len(speeches)}")
    return list(zip(nums, audios, speeches))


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
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="Regenerate even if file exists")
    ap.add_argument("--only", default="", help="Comma-separated step numbers (e.g. 2,3,4)")
    ap.add_argument("--copy-step1", default="", help="Optional existing MP3 path to reuse for step 1")
    args = ap.parse_args()

    env = load_env()
    api_key = env.get("CARTESIA_API_KEY", "").strip()
    voice_id = env.get("CARTESIA_VOICE_ID", "").strip()
    if not api_key or not voice_id:
        print("ERROR: Missing CARTESIA_API_KEY or CARTESIA_VOICE_ID in .env", file=sys.stderr)
        return 1

    only_set = {int(x) for x in args.only.split(",") if x.strip().isdigit()}
    steps = parse_job_steps()
    total_kb = 0.0

    for num, rel_audio, speech in steps:
        if only_set and num not in only_set:
            continue
        out_path = REPO_DIR / rel_audio
        out_path.parent.mkdir(parents=True, exist_ok=True)
        if num == 1 and args.copy_step1 and pathlib.Path(args.copy_step1).exists():
            shutil.copyfile(args.copy_step1, out_path)
            kb = out_path.stat().st_size / 1024
            total_kb += kb
            print(f"  [REUSED] step {num} -> {rel_audio} ({kb:.1f} KB)")
            continue
        if out_path.exists() and not args.force and not only_set:
            kb = out_path.stat().st_size / 1024
            total_kb += kb
            print(f"  [SKIP]   step {num} -> {rel_audio} already exists ({kb:.1f} KB)")
            continue
        try:
            mp3_bytes = synthesize_cartesia(speech, api_key, voice_id)
            out_path.write_bytes(mp3_bytes)
            kb = len(mp3_bytes) / 1024
            total_kb += kb
            print(f"  [OK]     step {num} -> {rel_audio} ({kb:.1f} KB)")
        except urllib.error.HTTPError as e:
            err = e.read().decode("utf-8", "ignore")[:300]
            print(f"  [FAIL]   step {num}: HTTP {e.code} {err}", file=sys.stderr)
            return 1

    print(f"Done. Processed audio total: {total_kb:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
