// Vercel Serverless Function: /api/server-intake
// GET  ?schema=1&game=gta5rp|minecraft -> JSON schema & extraction instructions for external AI agents
// GET  ?live_servers=1                 -> Published dynamic servers list for main Hub auto-rendering
// GET  ?server=<slug>                  -> Full live published data for universal server.html?s=<slug>
// GET  ?public_feed=1                  -> Non-sensitive feed for Discord bot notifications (new + updates)
// POST (Header: X-Intake-Key)          -> Accepts initial upload OR mode:"update" with automatic diff & optional auto-publish

import {
  getIntakeConfig,
  getIntakeSchema,
  hashIntakeKey,
  slugifyServer,
  computeSubmissionDiff,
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
    if (query.live_servers === "1") {
      const { store } = await readIntakeStore();
      const live = (store.submissions || [])
        .filter((s) => s.published && (s.publishedData || s.server))
        .map((s) => {
          const d = s.publishedData || s;
          const srv = d.server || s.server || {};
          const cnt = d.counts || s.counts || { categories: 0, docs: 0, advice: 0 };
          const isMc = srv.game === "minecraft";
          return {
            slug: s.slug || s.id,
            name: srv.name || s.label || s.slug,
            game: srv.game || "other",
            tagline: srv.tagline || "",
            ip: srv.ip || "",
            version: srv.version || "",
            discordUrl: srv.discordUrl || "",
            websiteUrl: srv.websiteUrl || "",
            accent: isMc ? "#38bdf8" : "#2ee6d6",
            badge: `${isMc ? "🟢 Minecraft" : "🟢 GTA 5 RP"} · ${cnt.docs || 0} გაიდი${srv.ip ? " · " + srv.ip : ""}`,
            href: `server.html?s=${encodeURIComponent(s.slug || s.id)}`,
            updatedAt: s.updatedAt || s.createdAt || "",
            live: true,
          };
        });
      const hiddenBuiltins = Array.isArray(store.hiddenBuiltins) ? store.hiddenBuiltins : [];
      return res.status(200).json({ ok: true, servers: live, hiddenBuiltins });
    }

    if (query.server) {
      const slug = String(query.server || "").trim().toLowerCase();
      const { store } = await readIntakeStore();
      const found = (store.submissions || []).find(
        (s) => s.published && (String(s.slug || "").toLowerCase() === slug || String(s.id || "").toLowerCase() === slug)
      );
      if (!found) {
        return res.status(404).json({ ok: false, error: "სერვერი ვერ მოიძებნა ან ჯერ არ არის გამოქვეყნებული" });
      }
      const d = found.publishedData || found;
      return res.status(200).json({
        ok: true,
        slug: found.slug || found.id,
        version: found.publishedVersion || found.version || 1,
        updatedAt: found.publishedAt || found.updatedAt || found.createdAt || "",
        server: d.server || found.server,
        categories: d.categories || found.categories || [],
        docs: d.docs || found.docs || [],
        advice: d.advice || found.advice || [],
        counts: d.counts || found.counts || { categories: 0, docs: 0, advice: 0 },
      });
    }

    if (query.public_feed === "1") {
      const { store, backend } = await readIntakeStore();
      const items = (store.submissions || []).map((s) => ({
        id: s.id,
        slug: s.slug || s.id,
        version: Number(s.version || 1),
        serverName: s.server?.name || "",
        game: s.server?.game || "other",
        ip: s.server?.ip || "",
        tagline: s.server?.tagline || "",
        counts: s.counts || { categories: 0, docs: 0, advice: 0 },
        status: s.status || "ready",
        published: Boolean(s.published),
        autoPublish: Boolean(s.autoPublish),
        hasPendingUpdate: Boolean(s.pendingUpdate),
        changelog: s.changelog || "",
        diffSummary: s.diffSummary || "",
        createdAt: s.createdAt || "",
        updatedAt: s.updatedAt || s.createdAt || "",
      }));
      return res.status(200).json({ ok: true, backend, items });
    }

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

  let rawKey = String(req.headers["x-intake-key"] || "").trim();
  if (!rawKey && req.headers.authorization) {
    rawKey = String(req.headers.authorization).trim().replace(/^Bearer\s+/i, "").trim();
  }
  if (!rawKey && body.apiKey) {
    rawKey = String(body.apiKey).trim();
  }
  if (!rawKey) {
    return res.status(401).json({
      ok: false,
      error: "აკლია X-Intake-Key ჰედერი. გამოიყენე ადმინის მიერ გამოგზავნილი გასაღები.",
    });
  }

  const normalized = validateAndNormalizeSubmission(body);
  if (!normalized.ok) {
    return res.status(400).json({ ok: false, error: normalized.error });
  }

  const keyHash = hashIntakeKey(rawKey);
  const cfg = getIntakeConfig();

  try {
    let savedSub = null;
    let isUpdateEvent = false;
    let appliedLive = false;

    const out = await mutateIntakeStore(
      (store) => {
        const keyRec = (store.keys || []).find((k) => k.keyHash === keyHash);
        if (!keyRec) {
          return { abort: true, status: 401, error: "არასწორი X-Intake-Key გასაღები" };
        }
        if (keyRec.status !== "active") {
          return { abort: true, status: 403, error: "ეს გასაღები გაუქმებულია" };
        }
        const maxUses = Number(keyRec.maxUses || (keyRec.updateMode === "once" ? 3 : 500));
        const used = Number(keyRec.uses || 0);
        if (used >= maxUses) {
          return { abort: true, status: 403, error: "ამ გასაღების ლიმიტი ამოიწურა — მოითხოვე ახალი გასაღები" };
        }

        const nowIso = new Date().toISOString();
        keyRec.uses = used + 1;
        keyRec.lastUsedAt = nowIso;
        keyRec.lastServerName = normalized.data.server.name;

        const subs = store.submissions || [];
        const existingIdx = subs.findIndex((s) => s.keyId === keyRec.id);
        const keyAutoPublish = Boolean(keyRec.autoPublish);

        if (existingIdx !== -1) {
          // UPDATE existing server record in place!
          isUpdateEvent = true;
          const prev = subs[existingIdx];
          const baseCompare = prev.publishedData || {
            server: prev.server,
            categories: prev.categories,
            docs: prev.docs,
            advice: prev.advice,
          };
          const diffSummary = computeSubmissionDiff(baseCompare, normalized.data);
          const nextVer = Number(prev.version || 1) + 1;
          const shouldAuto = Boolean(prev.autoPublish ?? keyAutoPublish);

          prev.version = nextVer;
          prev.updatedAt = nowIso;
          prev.changelog = normalized.changelog || "";
          prev.diffSummary = diffSummary;
          prev.server = normalized.data.server;
          prev.categories = normalized.data.categories;
          prev.docs = normalized.data.docs;
          prev.advice = normalized.data.advice;
          prev.counts = normalized.counts;
          prev.autoPublish = shouldAuto;

          if (shouldAuto) {
            prev.published = true;
            prev.status = "published";
            prev.publishedAt = nowIso;
            prev.publishedVersion = nextVer;
            prev.publishedData = {
              server: normalized.data.server,
              categories: normalized.data.categories,
              docs: normalized.data.docs,
              advice: normalized.data.advice,
              counts: normalized.counts,
            };
            prev.pendingUpdate = null;
            appliedLive = true;
          } else if (prev.published) {
            prev.status = "update_pending";
            prev.pendingUpdate = {
              version: nextVer,
              receivedAt: nowIso,
              changelog: normalized.changelog || "",
              diffSummary,
              counts: normalized.counts,
              server: normalized.data.server,
              categories: normalized.data.categories,
              docs: normalized.data.docs,
              advice: normalized.data.advice,
            };
          } else {
            prev.status = "ready";
          }

          // Move updated server to top
          subs.splice(existingIdx, 1);
          subs.unshift(prev);
          store.submissions = subs;
          savedSub = prev;
          return { submission: prev };
        }

        // NEW server submission
        const existingSlugs = new Set(subs.map((s) => s.slug).filter(Boolean));
        const slug = slugifyServer(normalized.data.server.name, existingSlugs);
        const subId = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const diffSummary = computeSubmissionDiff(null, normalized.data);

        const created = {
          id: subId,
          slug,
          keyId: keyRec.id,
          keyPrefix: keyRec.prefix,
          label: keyRec.label || normalized.data.server.name,
          updateMode: keyRec.updateMode || "manual_update",
          autoPublish: keyAutoPublish,
          published: keyAutoPublish,
          status: keyAutoPublish ? "published" : "ready",
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
          changelog: normalized.changelog || "",
          diffSummary,
          counts: normalized.counts,
          server: normalized.data.server,
          categories: normalized.data.categories,
          docs: normalized.data.docs,
          advice: normalized.data.advice,
          publishedAt: keyAutoPublish ? nowIso : null,
          publishedVersion: keyAutoPublish ? 1 : null,
          publishedData: keyAutoPublish
            ? {
                server: normalized.data.server,
                categories: normalized.data.categories,
                docs: normalized.data.docs,
                advice: normalized.data.advice,
                counts: normalized.counts,
              }
            : null,
          pendingUpdate: null,
        };
        appliedLive = keyAutoPublish;
        store.submissions = [created, ...subs];
        trimStoreLimits(store);
        savedSub = created;
        return { submission: created };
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

    const webhookSent = savedSub ? await notifyDiscordWebhookIfConfigured(savedSub, cfg) : false;

    return res.status(200).json({
      ok: true,
      submissionId: savedSub.id,
      slug: savedSub.slug,
      version: savedSub.version,
      isUpdate: isUpdateEvent,
      appliedLive,
      liveUrl: savedSub.published ? `https://www.jamer.live/server.html?s=${savedSub.slug}` : null,
      diffSummary: savedSub.diffSummary,
      serverName: normalized.data.server.name,
      game: normalized.data.server.game,
      counts: normalized.counts,
      backend: out.backend,
      webhookSent,
      message: appliedLive
        ? `⚡ ${normalized.data.server.name} (v${savedSub.version}) ავტომატურად განახლდა საიტზე! (${savedSub.diffSummary})`
        : `✅ ${normalized.data.server.name} (v${savedSub.version}) წარმატებით მიღებულია (${savedSub.diffSummary}) და გაიგზავნა ადმინის დასადასტურებლად!`,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || "Server intake error" });
  }
}
