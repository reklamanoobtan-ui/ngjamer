// Vercel Serverless Function: /api/server-intake
// GET  ?schema=1&game=gta5rp|minecraft -> Returns exact extraction instructions & JSON schema for external AI agents
// GET  ?public_feed=1                  -> Returns non-sensitive list of ready server submissions for our Discord bot
// POST (Header: X-Intake-Key)          -> Accepts scrubbed server wiki/rules JSON, stores on no-deploy branch, notifies boss

import {
  getIntakeConfig,
  getIntakeSchema,
  hashIntakeKey,
  readIntakeStore,
  mutateIntakeStore,
  validateAndNormalizeSubmission,
  trimStoreLimits,
  notifyDiscordWebhookIfConfigured,
} from "./_intake.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Intake-Key, Authorization");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  if (req.method === "OPTIONS") return res.status(204).end();

  const query = req.query || {};

  if (req.method === "GET") {
    if (query.public_feed === "1") {
      const { store, backend } = await readIntakeStore();
      const items = (store.submissions || []).map((s) => ({
        id: s.id,
        serverName: s.server?.name || "",
        game: s.server?.game || "other",
        ip: s.server?.ip || "",
        version: s.server?.version || "",
        tagline: s.server?.tagline || "",
        counts: s.counts || { categories: 0, docs: 0, advice: 0 },
        status: s.status || "ready",
        createdAt: s.createdAt || "",
      }));
      return res.status(200).json({ ok: true, backend, items });
    }
    // Default GET (or ?schema=1): return full schema + example for AI agents
    return res.status(200).json(getIntakeSchema(query.game || "gta5rp"));
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ ok: false, error: "არასწორი JSON ფორმატი" });
    }
  }
  body = body || {};

  // Accept key in X-Intake-Key, Authorization: Bearer <key>, or body.apiKey
  let rawKey = String(req.headers["x-intake-key"] || "").trim();
  if (!rawKey && req.headers.authorization) {
    const auth = String(req.headers.authorization).trim();
    rawKey = auth.replace(/^Bearer\s+/i, "").trim();
  }
  if (!rawKey && body.apiKey) {
    rawKey = String(body.apiKey).trim();
  }
  if (!rawKey) {
    return res.status(401).json({
      ok: false,
      error: "აკლია X-Intake-Key ჰედერი. გამოიყენე ადმინის მიერ გამოგზავნილი ერთჯერადი გასაღები.",
    });
  }

  const normalized = validateAndNormalizeSubmission(body);
  if (!normalized.ok) {
    return res.status(400).json({ ok: false, error: normalized.error });
  }

  const keyHash = hashIntakeKey(rawKey);
  const cfg = getIntakeConfig();

  try {
    const subId = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    let createdSub = null;

    const out = await mutateIntakeStore(
      (store) => {
        const keyRec = (store.keys || []).find((k) => k.keyHash === keyHash);
        if (!keyRec) {
          return { abort: true, status: 401, error: "არასწორი X-Intake-Key გასაღები" };
        }
        if (keyRec.status !== "active") {
          return { abort: true, status: 403, error: "ეს გასაღები გაუქმებულია ან უკვე ამოწურულია" };
        }
        const maxUses = Number(keyRec.maxUses || 3);
        const used = Number(keyRec.uses || 0);
        if (used >= maxUses) {
          return { abort: true, status: 403, error: "ამ გასაღების ლიმიტი ამოიწურა — მოითხოვე ახალი გასაღები" };
        }

        keyRec.uses = used + 1;
        keyRec.lastUsedAt = new Date().toISOString();
        keyRec.lastServerName = normalized.data.server.name;

        createdSub = {
          id: subId,
          keyId: keyRec.id,
          keyPrefix: keyRec.prefix,
          label: keyRec.label || normalized.data.server.name,
          status: "ready",
          createdAt: new Date().toISOString(),
          counts: normalized.counts,
          server: normalized.data.server,
          categories: normalized.data.categories,
          docs: normalized.data.docs,
          advice: normalized.data.advice,
        };
        store.submissions = [createdSub, ...(store.submissions || [])];
        trimStoreLimits(store);
        return { submission: createdSub };
      },
      `intake: ${normalized.data.server.name}`,
      cfg
    );

    if (out.abort) {
      return res.status(out.status || 400).json({ ok: false, error: out.error });
    }
    if (!out.ok) {
      return res.status(500).json({ ok: false, error: out.error || "შენახვის შეცდომა" });
    }

    const webhookSent = createdSub ? await notifyDiscordWebhookIfConfigured(createdSub, cfg) : false;

    return res.status(200).json({
      ok: true,
      submissionId: subId,
      serverName: normalized.data.server.name,
      game: normalized.data.server.game,
      counts: normalized.counts,
      backend: out.backend,
      webhookSent,
      message: `✅ ${normalized.data.server.name} წარმატებით აიტვირთა (${normalized.counts.categories} კატეგორია, ${normalized.counts.docs} გაიდი/წესი, ${normalized.counts.advice} „რა ვქნა?“ რჩევა). ჯამერის ადმინისტრაცია შეტყობინებას მიიღებს!`,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || "Server intake error" });
  }
}
