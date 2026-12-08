import { Communicate } from "edge-tts-universal";

const ALLOWED_VOICES = new Set([
  "ka-GE-GiorgiNeural",
  "ka-GE-EkaNeural",
]);
const RATE_RE = /^[+-]\d{1,2}%$/;
const MAX_TTS_CHARS = 2500;

function jsonResp(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  }

  let text = "";
  let voice = "ka-GE-GiorgiNeural";
  let rate = "+0%";

  try {
    if (req.method === "GET") {
      const url = new URL(req.url);
      text = url.searchParams.get("text") || "";
      voice = url.searchParams.get("voice") || voice;
      rate = url.searchParams.get("rate") || rate;
    } else if (req.method === "POST") {
      const body = await req.json();
      text = body?.text || "";
      voice = body?.voice || voice;
      rate = body?.rate || rate;
    } else {
      return jsonResp(405, { error: "Method not allowed" });
    }
  } catch {
    return jsonResp(400, { error: "Invalid request payload" });
  }

  text = String(text).trim();
  if (!text) return jsonResp(400, { error: "Empty text" });
  if (text.length > MAX_TTS_CHARS) text = text.slice(0, MAX_TTS_CHARS);
  if (!ALLOWED_VOICES.has(voice)) voice = "ka-GE-GiorgiNeural";
  if (!RATE_RE.test(rate)) rate = "+0%";

  try {
    const communicate = new Communicate(text, { voice, rate });
    const chunks = [];
    for await (const chunk of communicate.stream()) {
      if (chunk && chunk.type === "audio" && chunk.data) {
        chunks.push(Buffer.isBuffer(chunk.data) ? chunk.data : Buffer.from(chunk.data));
      }
    }

    if (!chunks.length) {
      return jsonResp(502, { error: "Empty audio returned" });
    }

    const audioBuffer = Buffer.concat(chunks);
    return new Response(audioBuffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audioBuffer.length),
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch (err) {
    return jsonResp(500, { error: err?.message || "TTS generation failed" });
  }
};

export const config = {
  path: "/api/tts",
};
