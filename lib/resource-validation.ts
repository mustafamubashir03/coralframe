import { prisma } from "@/lib/prisma";
import { platformSecret } from "@/lib/platform-connections";
import { resolveCredential } from "@/lib/credentials";
import { refreshGoogleAccessToken } from "@/lib/google-oauth";
import type { ResourceKey, VerificationState } from "@/lib/workspace-settings";

export type ResourceOption = { id: string; label: string };

export function providerForResource(key: ResourceKey): string {
  return {
    githubRepo: "github",
    notionDatabaseId: "notion",
    telegramChatId: "telegram",
    googleCalendarId: "google-calendar",
  }[key];
}

/** Server-only secret resolution: platform reference for the demo workspace, otherwise vault. */
async function secretFor(provider: string, userId: string, field: string): Promise<string | undefined> {
  const fromPlatform = platformSecret(provider, userId, field);
  if (fromPlatform) return fromPlatform;
  const row = await prisma.credential.findFirst({ where: { userId, provider }, select: { id: true } });
  if (!row) return undefined;
  const payload = await resolveCredential(userId, row.id);
  const value = payload[field] ?? payload.token ?? payload.apiKey ?? payload.botToken ?? payload.refreshToken;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Pure HTTP → state mapping (exported for tests). */
export function classifyHttpStatus(status: number): VerificationState {
  if (status === 0) return "provider_unreachable";
  if (status === 401) return "auth_failed";
  if (status === 403 || status === 404) return "permission_denied";
  if (status >= 200 && status < 300) return "verified";
  return "configured_unverified";
}

/**
 * Pure Telegram error mapping (exported for tests). Telegram uses HTTP 400 for
 * "chat not found", 403 for a bot that was kicked/blocked, 401 for a bad token.
 */
export function classifyTelegramError(status: number, description: string): VerificationState {
  if (status === 0) return "provider_unreachable";
  if (status === 401) return "auth_failed";
  if (status === 400 && /chat not found|chat_id is empty/i.test(description)) return "invalid_resource";
  if (status === 403) return "permission_denied";
  if (status >= 200 && status < 300) return "verified";
  return "configured_unverified";
}

const CONNECTION_FIELD: Record<string, string> = {
  openrouter: "apiKey",
  openai: "apiKey",
  anthropic: "apiKey",
  google: "apiKey",
  github: "token",
  notion: "token",
  telegram: "botToken",
  "google-calendar": "token",
};

/**
 * Live, read-only authentication probe for a platform connection. Returns an
 * honest state plus an actionable message. Never returns or logs a secret.
 */
export async function validatePlatformConnection(
  provider: string,
  userId: string,
): Promise<{ state: VerificationState; message: string }> {
  const field = CONNECTION_FIELD[provider] ?? "token";
  const secret = await secretFor(provider, userId, field);
  if (!secret) {
    return { state: "missing", message: `No ${provider} secret is configured for the demo workspace.` };
  }

  if (provider === "github") {
    const r = await read("https://api.github.com/user", {
      headers: { authorization: `Bearer ${secret}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    return { state: classifyHttpStatus(r.status), message: `GitHub responded HTTP ${r.status}.` };
  }
  if (provider === "notion") {
    const r = await read("https://api.notion.com/v1/users/me", {
      headers: { authorization: `Bearer ${secret}`, "notion-version": "2022-06-28" },
    });
    return { state: classifyHttpStatus(r.status), message: `Notion responded HTTP ${r.status}.` };
  }
  if (provider === "telegram") {
    const r = await read(`https://api.telegram.org/bot${secret}/getMe`);
    if (r.status === 0) return { state: "provider_unreachable", message: "Telegram could not be reached." };
    let ok = false;
    let description = "";
    try {
      const j = JSON.parse(r.text) as { ok?: boolean; description?: string };
      ok = j.ok === true;
      description = j.description ?? "";
    } catch { /* keep defaults */ }
    return {
      state: ok ? "verified" : classifyTelegramError(r.status, description),
      message: ok ? "Telegram accepted the bot token." : `Telegram rejected the token (HTTP ${r.status}).`,
    };
  }
  if (provider === "openrouter") {
    const r = await read("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${secret}` } });
    if (r.status === 403) {
      return {
        state: "configured_unverified",
        message: "OpenRouter key is present but the management endpoint is restricted (403) — this does not prove the key is invalid.",
      };
    }
    return { state: classifyHttpStatus(r.status), message: `OpenRouter responded HTTP ${r.status}.` };
  }
  if (provider === "google") {
    const r = await read("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": secret },
    });
    return { state: classifyHttpStatus(r.status), message: `Google AI responded HTTP ${r.status}.` };
  }
  if (provider === "google-calendar") {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return { state: "missing", message: "Google OAuth client id/secret are not configured." };
    }
    const exchange = await read("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: secret,
        grant_type: "refresh_token",
      }).toString(),
    });
    let accessToken = "";
    let errorCode = "";
    try {
      const j = JSON.parse(exchange.text) as { access_token?: string; error?: string };
      accessToken = j.access_token ?? "";
      errorCode = j.error ?? "";
    } catch { /* keep defaults */ }
    if (!accessToken) {
      if (/invalid_grant/i.test(errorCode)) {
        return { state: "auth_failed", message: "Google rejected the refresh token (invalid_grant) — it is expired, revoked, or belongs to another client." };
      }
      if (/invalid_client/i.test(errorCode)) {
        return { state: "auth_failed", message: "Google rejected the OAuth client pair (invalid_client) — check GOOGLE_CLIENT_ID/SECRET." };
      }
      return { state: classifyHttpStatus(exchange.status), message: `Google token exchange failed (HTTP ${exchange.status}).` };
    }
    const calendar = await read("https://www.googleapis.com/calendar/v3/users/me/calendarList", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    return { state: classifyHttpStatus(calendar.status), message: `Refresh token accepted; calendarList responded HTTP ${calendar.status}.` };
  }

  return { state: "configured_unverified", message: `No live probe is implemented for ${provider}.` };
}

async function read(url: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    // Provider list endpoints (e.g. GitHub repos) can exceed 200 KB; a smaller
    // cap would truncate the JSON and make a successful list look empty.
    return { status: res.status, text: (await res.text()).slice(0, 2_000_000) };
  } catch {
    return { status: 0, text: "" };
  }
}

async function calendarAccessToken(userId: string): Promise<string | undefined> {
  const refreshToken = await secretFor("google-calendar", userId, "token");
  if (!refreshToken) return undefined;
  const clientId = platformSecret("google-calendar", userId, "clientId") ?? process.env.GOOGLE_CLIENT_ID;
  const clientSecret = platformSecret("google-calendar", userId, "clientSecret") ?? process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return undefined;
  try {
    const { accessToken } = await refreshGoogleAccessToken({ clientId, clientSecret, refreshToken });
    return accessToken;
  } catch {
    return undefined;
  }
}

/** Read-only verification. Never returns secret material. */
export async function validateResource(
  key: ResourceKey,
  value: string,
  userId: string,
): Promise<VerificationState> {
  const target = value.trim();
  if (!target) return "missing";
  const provider = providerForResource(key);

  if (key === "githubRepo") {
    const match = target.match(/^([^/\s]+)\/([^/\s]+)$/);
    if (!match) return "permission_denied";
    const token = await secretFor(provider, userId, "token");
    if (!token) return "auth_failed";
    const r = await read(`https://api.github.com/repos/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    return r.status === 200 ? "verified" : classifyHttpStatus(r.status);
  }

  if (key === "notionDatabaseId") {
    const token = await secretFor(provider, userId, "token");
    if (!token) return "auth_failed";
    const r = await read(`https://api.notion.com/v1/databases/${encodeURIComponent(target)}`, {
      headers: { authorization: `Bearer ${token}`, "notion-version": "2022-06-28" },
    });
    return r.status === 200 ? "verified" : classifyHttpStatus(r.status);
  }

  if (key === "telegramChatId") {
    const token = await secretFor(provider, userId, "botToken");
    if (!token) return "auth_failed";
    const r = await read(`https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(target)}`);
    let ok = false;
    let description = "";
    try {
      const body = JSON.parse(r.text) as { ok?: boolean; description?: string };
      ok = body.ok === true;
      description = body.description ?? "";
    } catch { /* ignore */ }
    return ok ? "verified" : classifyTelegramError(r.status, description);
  }

  if (key === "googleCalendarId") {
    const accessToken = await calendarAccessToken(userId);
    if (!accessToken) return "auth_failed";
    const r = await read(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(target)}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    return r.status === 200 ? "verified" : classifyHttpStatus(r.status);
  }

  return "configured_unverified";
}

export type DiscoveryState = "ok" | "auth_failed" | "permission_denied" | "provider_unreachable";
export type DiscoveryResult = { supported: boolean; options: ResourceOption[]; hint?: string; state?: DiscoveryState };

/** HTTP status → discovery state (exported for tests). */
export function discoveryStateForStatus(status: number): DiscoveryState {
  if (status === 0) return "provider_unreachable";
  if (status === 401) return "auth_failed";
  return "permission_denied";
}

/**
 * Read-only resource listing for supported providers. No secret is returned.
 * `state` distinguishes an empty account from an auth/permission/network
 * failure so the inspector never shows a misleading "no resources".
 */
export async function discoverResources(provider: string, userId: string): Promise<DiscoveryResult> {
  if (provider === "telegram") {
    return { supported: false, options: [], hint: "Telegram has no chat-list API. Add the bot to a chat, then enter and verify the chat id." };
  }
  if (provider === "openrouter") {
    return { supported: false, options: [], hint: "OpenRouter has no resource IDs — only the API connection is needed." };
  }

  if (provider === "github") {
    const token = await secretFor(provider, userId, "token");
    if (!token) return { supported: true, options: [], state: "auth_failed", hint: "No GitHub credential is available." };
    const r = await read("https://api.github.com/user/repos?per_page=100&sort=updated", {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    if (r.status !== 200) return { supported: true, options: [], state: discoveryStateForStatus(r.status), hint: `GitHub responded HTTP ${r.status}.` };
    try {
      const rows = JSON.parse(r.text) as Array<{ full_name?: string }>;
      return { supported: true, state: "ok", options: rows.filter((x) => x.full_name).map((x) => ({ id: x.full_name!, label: x.full_name! })) };
    } catch { return { supported: true, options: [], state: "ok" }; }
  }

  if (provider === "notion") {
    const token = await secretFor(provider, userId, "token");
    if (!token) return { supported: true, options: [], state: "auth_failed", hint: "No Notion credential is available." };
    const r = await read("https://api.notion.com/v1/search", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "notion-version": "2022-06-28", "content-type": "application/json" },
      body: JSON.stringify({ filter: { property: "object", value: "database" }, page_size: 100 }),
    });
    if (r.status !== 200) return { supported: true, options: [], state: discoveryStateForStatus(r.status), hint: `Notion responded HTTP ${r.status}.` };
    try {
      const j = JSON.parse(r.text) as { results?: Array<{ id?: string; title?: Array<{ plain_text?: string }> }> };
      return {
        supported: true,
        state: "ok",
        options: (j.results ?? []).filter((x) => x.id).map((x) => ({ id: x.id!, label: x.title?.map((t) => t.plain_text ?? "").join("") || x.id! })),
      };
    } catch { return { supported: true, options: [], state: "ok" }; }
  }

  if (provider === "google-calendar") {
    const accessToken = await calendarAccessToken(userId);
    if (!accessToken) return { supported: true, options: [], state: "auth_failed", hint: "No usable Google Calendar token." };
    const r = await read("https://www.googleapis.com/calendar/v3/users/me/calendarList", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (r.status !== 200) return { supported: true, options: [], state: discoveryStateForStatus(r.status), hint: `Google Calendar responded HTTP ${r.status}.` };
    try {
      const j = JSON.parse(r.text) as { items?: Array<{ id?: string; summary?: string }> };
      return { supported: true, state: "ok", options: (j.items ?? []).filter((x) => x.id).map((x) => ({ id: x.id!, label: x.summary ?? x.id! })) };
    } catch { return { supported: true, options: [], state: "ok" }; }
  }

  return { supported: false, options: [], hint: "No discovery endpoint configured for this provider." };
}
