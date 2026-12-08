import argparse
import asyncio
from collections import OrderedDict
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import threading
from urllib.parse import parse_qs, urlparse

import edge_tts

ROOT_DIR = Path(__file__).resolve().parent
ALLOWED_VOICES = {
    "ka-GE-GiorgiNeural": "Giorgi (ქართული მამაკაცის ხმა)",
    "ka-GE-EkaNeural": "Eka (ქართული ქალის ხმა)",
}
RATE_RE = re.compile(r"^[+-]\d{1,2}%$")
MAX_TTS_CHARS = 2500
CACHE_MAX = 120

_cache_lock = threading.Lock()
_tts_cache: OrderedDict[tuple[str, str, str], bytes] = OrderedDict()


async def _synthesize_async(text: str, voice: str, rate: str) -> bytes:
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    parts: list[bytes] = []
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            parts.append(chunk["data"])
    return b"".join(parts)


def synthesize_mp3(text: str, voice: str, rate: str) -> bytes:
    key = (voice, rate, text)
    with _cache_lock:
        if key in _tts_cache:
            _tts_cache.move_to_end(key)
            return _tts_cache[key]

    audio = asyncio.run(_synthesize_async(text, voice, rate))
    if audio:
        with _cache_lock:
            _tts_cache[key] = audio
            _tts_cache.move_to_end(key)
            while len(_tts_cache) > CACHE_MAX:
                _tts_cache.popitem(last=False)
    return audio


class LawAssistantHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def guess_type(self, path):
        ctype = super().guess_type(path)
        if path.endswith(".html"):
            return "text/html; charset=utf-8"
        if path.endswith(".js"):
            return "application/javascript; charset=utf-8"
        if path.endswith(".txt"):
            return "text/plain; charset=utf-8"
        if path.endswith(".json"):
            return "application/json; charset=utf-8"
        return ctype

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass

    def _handle_tts(self, text: str, voice: str, rate: str):
        text = (text or "").strip()
        if not text:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Empty text"})
            return
        if len(text) > MAX_TTS_CHARS:
            text = text[:MAX_TTS_CHARS]
        if voice not in ALLOWED_VOICES:
            voice = "ka-GE-GiorgiNeural"
        if not RATE_RE.match(rate or ""):
            rate = "+0%"

        try:
            mp3_bytes = synthesize_mp3(text, voice, rate)
            if not mp3_bytes:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"error": "Empty audio returned"})
                return
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(mp3_bytes)))
            self.end_headers()
            try:
                self.wfile.write(mp3_bytes)
            except BrokenPipeError:
                pass
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "engine": "edge-tts",
                    "default_voice": "ka-GE-GiorgiNeural",
                    "voices": ALLOWED_VOICES,
                },
            )
            return

        if parsed.path == "/api/tts":
            qs = parse_qs(parsed.query)
            text = qs.get("text", [""])[0]
            voice = qs.get("voice", ["ka-GE-GiorgiNeural"])[0]
            rate = qs.get("rate", ["+0%"])[0]
            self._handle_tts(text, voice, rate)
            return

        if parsed.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/api/tts":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 65536))
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON"})
            return

        self._handle_tts(
            data.get("text", ""),
            data.get("voice", "ka-GE-GiorgiNeural"),
            data.get("rate", "+0%"),
        )

    def log_message(self, format, *args):
        pass


def main():
    default_port = int(os.environ.get("PORT", "8765"))
    default_host = "0.0.0.0" if "PORT" in os.environ else "127.0.0.1"

    parser = argparse.ArgumentParser(description="NG Georgia Laws Audio Assistant Server")
    parser.add_argument("--host", default=default_host)
    parser.add_argument("--port", type=int, default=default_port)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), LawAssistantHandler)
    print(f"NG Georgia Audio Bot running at http://{args.host}:{args.port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
