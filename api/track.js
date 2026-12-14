// Vercel Serverless Function: POST /api/track
// Privacy-friendly batched analytics collector (no cookies, no PII).

import { recordAnalyticsBatch } from "./_analytics.js";

const BOT_UA_RE = /bot|crawler|spider|headless|lighthouse|pingdom|uptime|curl|wget|python-urllib/i;

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });

  const ua = String(req.headers["user-agent"] || "");
  if (BOT_UA_RE.test(ua)) {
    return res.status(200).json({ ok: true, ignored: "bot" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const vid = String(body.vid || "").trim();
  const events = Array.isArray(body.events) ? body.events : [];
  if (!events.length) {
    return res.status(200).json({ ok: true, recorded: 0 });
  }

  try {
    const out = await recordAnalyticsBatch(vid, events);
    return res.status(200).json({ ok: true, recorded: events.length, backend: out.backend });
  } catch (err) {
    return res.status(200).json({ ok: false, error: err?.message || "track error" });
  }
}
