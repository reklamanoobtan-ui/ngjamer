// Vercel Serverless Function: /api/stt
// Optional server-side Georgian Speech-to-Text fallback (Groq Whisper free tier / OpenAI Whisper).
// Automatically used by mini_bot_widget.js when browser Web Speech API fails with "network"
// or is unsupported (Brave, Firefox, Safari, in-app browsers, VPNs), using the user's saved mic.

const MAX_AUDIO_BYTES = 3.8 * 1024 * 1024; // ~3.8 MB (safe within Vercel 4.5 MB limit)

function getSttConfig() {
  const groqKey = String(process.env.GROQ_API_KEY || "").trim();
  if (groqKey) {
    return {
      provider: "groq",
      apiKey: groqKey,
      url: String(process.env.STT_API_URL || "https://api.groq.com/openai/v1/audio/transcriptions").trim(),
      model: String(process.env.STT_MODEL || "whisper-large-v3-turbo").trim()
    };
  }
  const sttKey = String(process.env.STT_API_KEY || process.env.OPENAI_API_KEY || "").trim();
  if (sttKey) {
    return {
      provider: "openai",
      apiKey: sttKey,
      url: String(process.env.STT_API_URL || "https://api.openai.com/v1/audio/transcriptions").trim(),
      model: String(process.env.STT_MODEL || "whisper-1").trim()
    };
  }
  return { provider: "none", apiKey: "", url: "", model: "" };
}

function extFromMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("ogg")) return "ogg";
  if (m.includes("mp4") || m.includes("m4a")) return "m4a";
  if (m.includes("wav")) return "wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  return "webm";
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const cfg = getSttConfig();

  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      configured: Boolean(cfg.apiKey),
      provider: cfg.provider
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  if (!cfg.apiKey) {
    return res.status(503).json({
      ok: false,
      configured: false,
      error: "Server STT is not configured (set GROQ_API_KEY or STT_API_KEY in Vercel env)."
    });
  }

  try {
    let body = req.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { body = {}; }
    }
    body = body || {};

    const rawB64 = String(body.audioBase64 || "").trim();
    if (!rawB64) {
      return res.status(400).json({ ok: false, error: "Missing audioBase64" });
    }
    const cleanB64 = rawB64.includes(",") ? rawB64.split(",").pop() : rawB64;
    const buf = Buffer.from(cleanB64, "base64");
    if (!buf.length || buf.length < 300) {
      return res.status(400).json({ ok: false, error: "Audio too short" });
    }
    if (buf.length > MAX_AUDIO_BYTES) {
      return res.status(413).json({ ok: false, error: "Audio too large (max ~3.8MB)" });
    }

    const mimeType = String(body.mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
    const ext = extFromMime(mimeType);
    const lang = String(body.lang || "ka").slice(0, 8) || "ka";

    const form = new FormData();
    form.append("file", new Blob([buf], { type: mimeType }), `voice.${ext}`);
    form.append("model", cfg.model);
    form.append("language", lang);
    form.append(
      "prompt",
      "NG Georgia, GTA 5 RP, RP, NonRP, NonRP Cop, NonRP Drive, Bad-Leader, Bad-Cop, GRP, IC, OOC, DM, VDM, PG, MG, RK, SK, TK, DB, NLR, FCK, Demorgan, Warn, GunBan, VehBan, AirDrop, Green Zone, Red Zone, 10-კოდები, ჰამერების ომი, მატარებელი, მანქანების გატაცება, პოლიცია, კრიმინალი, მუხლი, სსკ, ასკ, მირანდა, სუს, სსს, სპს, სსდ, შინაური"
    );

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    let upstream;
    try {
      upstream = await fetch(cfg.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`
        },
        body: form,
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }

    if (!upstream.ok) {
      const errTxt = await upstream.text().catch(() => "");
      return res.status(502).json({
        ok: false,
        error: `STT upstream ${upstream.status}`,
        detail: errTxt.slice(0, 200)
      });
    }

    const data = await upstream.json();
    const text = String((data && data.text) || "").trim();
    return res.status(200).json({ ok: true, text, provider: cfg.provider });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: (err && err.message) || "STT failed"
    });
  }
}
