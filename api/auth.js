// Vercel Serverless Function: /api/auth
// Discord OAuth2 login, callback, session profile (/api/auth?action=me) and logout for /mypanel.html.

import crypto from "node:crypto";
import {
  DISCORD_COOKIE_NAME,
  DISCORD_STATE_COOKIE,
  getDiscordAuthConfig,
  parseCookies,
  appendSetCookie,
  makeCookieHeader,
  signDiscordSession,
  verifyDiscordSession,
  publicDiscordUser,
  findDiscordUserById,
  upsertDiscordUser,
} from "./_discord_users.js";

function redirectTo(res, location) {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const action = String(req.query?.action || "me").trim().toLowerCase();
  const cfg = getDiscordAuthConfig(req);

  // 1) Current logged-in Discord profile (+ live role from discord_users.json)
  if (action === "me") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    const sess = verifyDiscordSession(req, cfg);
    if (!sess) {
      return res.status(200).json({
        ok: true,
        configured: cfg.configured,
        authenticated: false,
        redirectUri: cfg.redirectUri,
        user: null,
      });
    }
    const stored = await findDiscordUserById(sess.did, cfg);
    const userObj = stored
      ? publicDiscordUser(stored)
      : publicDiscordUser({
          discordId: sess.did,
          username: sess.u,
          globalName: sess.gn || sess.u,
          avatarUrl: sess.av,
          role: "user",
        });
    return res.status(200).json({
      ok: true,
      configured: cfg.configured,
      authenticated: true,
      user: userObj,
    });
  }

  // 2) Logout
  if (action === "logout") {
    appendSetCookie(res, makeCookieHeader(req, DISCORD_COOKIE_NAME, "", 0, "Lax"));
    appendSetCookie(res, makeCookieHeader(req, DISCORD_STATE_COOKIE, "", 0, "Lax"));
    if (req.method === "GET" && req.query?.redirect !== "0") {
      return redirectTo(res, "/mypanel.html");
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.status(200).json({ ok: true });
  }

  // 3) Start Discord OAuth2 flow
  if (action === "login") {
    if (!cfg.configured) {
      return redirectTo(res, "/mypanel.html?err=not_configured");
    }
    const state = crypto.randomBytes(18).toString("base64url");
    appendSetCookie(res, makeCookieHeader(req, DISCORD_STATE_COOKIE, state, 600, "Lax"));
    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      response_type: "code",
      scope: "identify",
      state,
      prompt: "consent",
    });
    return redirectTo(res, `https://discord.com/oauth2/authorize?${params.toString()}`);
  }

  // 4) Discord OAuth2 callback
  if (action === "callback") {
    if (!cfg.configured) {
      return redirectTo(res, "/mypanel.html?err=not_configured");
    }
    if (req.query?.error) {
      return redirectTo(res, "/mypanel.html?err=cancelled");
    }
    const code = String(req.query?.code || "").trim();
    const state = String(req.query?.state || "").trim();
    const cookies = parseCookies(req);
    const expectedState = String(cookies[DISCORD_STATE_COOKIE] || "").trim();

    // Always clear state cookie after callback
    appendSetCookie(res, makeCookieHeader(req, DISCORD_STATE_COOKIE, "", 0, "Lax"));

    if (!code || !state || !expectedState || state !== expectedState) {
      return redirectTo(res, "/mypanel.html?err=invalid_state");
    }

    try {
      const tokenBody = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: cfg.redirectUri,
      });

      const tokRes = await fetch("https://discord.com/api/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenBody.toString(),
      });
      if (!tokRes.ok) {
        return redirectTo(res, "/mypanel.html?err=token_failed");
      }
      const tokData = await tokRes.json();
      const accessToken = String(tokData?.access_token || "").trim();
      if (!accessToken) {
        return redirectTo(res, "/mypanel.html?err=token_failed");
      }

      const userRes = await fetch("https://discord.com/api/users/@me", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!userRes.ok) {
        return redirectTo(res, "/mypanel.html?err=profile_failed");
      }
      const profile = await userRes.json();
      if (!profile || !profile.id) {
        return redirectTo(res, "/mypanel.html?err=profile_failed");
      }

      const saved = await upsertDiscordUser(profile, cfg);
      const token = signDiscordSession(saved, cfg.sessionSecret, 14 * 24 * 3600);
      appendSetCookie(res, makeCookieHeader(req, DISCORD_COOKIE_NAME, token, 14 * 24 * 3600, "Lax"));
      return redirectTo(res, "/mypanel.html");
    } catch {
      return redirectTo(res, "/mypanel.html?err=server_error");
    }
  }

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(400).json({ ok: false, error: "Unknown auth action" });
}
