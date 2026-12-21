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

function stateFromStatus(status: number): VerificationState {
  if (status === 0) return "provider_unreachable";
  if (status === 401) return "auth_failed";
  if (status === 403 || status === 404) return "permission_denied";
  return "configured_unverified";
}

async function read(url: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    return { status: res.status, text: (await res.text()).slice(0, 200_000) };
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
    return r.status === 200 ? "verified" : stateFromStatus(r.status);
  }

  if (key === "notionDatabaseId") {
    const token = await secretFor(provider, userId, "token");
    if (!token) return "auth_failed";
    const r = await read(`https://api.notion.com/v1/databases/${encodeURIComponent(target)}`, {
      headers: { authorization: `Bearer ${token}`, "notion-version": "2022-06-28" },
    });
    return r.status === 200 ? "verified" : stateFromStatus(r.status);
  }

  if (key === "telegramChatId") {
    const token = await secretFor(provider, userId, "botToken");
    if (!token) return "auth_failed";
    const r = await read(`https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(target)}`);
    if (r.status === 0) return "provider_unreachable";
    let ok = false;
    try { ok = (JSON.parse(r.text) as { ok?: boolean }).ok === true; } catch { /* ignore */ }
    return ok ? "verified" : stateFromStatus(r.status);
  }

  if (key === "googleCalendarId") {
    const accessToken = await calendarAccessToken(userId);
    if (!accessToken) return "auth_failed";
    const r = await read(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(target)}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    return r.status === 200 ? "verified" : stateFromStatus(r.status);
  }

  return "configured_unverified";
}

/** Read-only resource listing for supported providers. No secret is returned. */
export async function discoverResources(provider: string, userId: string): Promise<{ supported: boolean; options: ResourceOption[]; hint?: string }> {
  if (provider === "telegram") {
    return { supported: false, options: [], hint: "Telegram has no chat-list API. Add the bot to a chat, then enter and verify the chat id." };
  }
  if (provider === "openrouter") {
    return { supported: false, options: [], hint: "OpenRouter has no resource IDs — only the API connection is needed." };
  }

  if (provider === "github") {
    const token = await secretFor(provider, userId, "token");
    if (!token) return { supported: true, options: [] };
    const r = await read("https://api.github.com/user/repos?per_page=100&sort=updated", {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    });
    try {
      const rows = JSON.parse(r.text) as Array<{ full_name?: string }>;
      return { supported: true, options: rows.filter((x) => x.full_name).map((x) => ({ id: x.full_name!, label: x.full_name! })) };
    } catch { return { supported: true, options: [] }; }
  }

  if (provider === "notion") {
    const token = await secretFor(provider, userId, "token");
    if (!token) return { supported: true, options: [] };
    const r = await read("https://api.notion.com/v1/search", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "notion-version": "2022-06-28", "content-type": "application/json" },
      body: JSON.stringify({ filter: { property: "object", value: "database" }, page_size: 100 }),
    });
    try {
      const j = JSON.parse(r.text) as { results?: Array<{ id?: string; title?: Array<{ plain_text?: string }> }> };
      return {
        supported: true,
        options: (j.results ?? []).filter((x) => x.id).map((x) => ({ id: x.id!, label: x.title?.map((t) => t.plain_text ?? "").join("") || x.id! })),
      };
    } catch { return { supported: true, options: [] }; }
  }

  if (provider === "google-calendar") {
    const accessToken = await calendarAccessToken(userId);
    if (!accessToken) return { supported: true, options: [] };
    const r = await read("https://www.googleapis.com/calendar/v3/users/me/calendarList", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    try {
      const j = JSON.parse(r.text) as { items?: Array<{ id?: string; summary?: string }> };
      return { supported: true, options: (j.items ?? []).filter((x) => x.id).map((x) => ({ id: x.id!, label: x.summary ?? x.id! })) };
    } catch { return { supported: true, options: [] }; }
  }

  return { supported: false, options: [], hint: "No discovery endpoint configured for this provider." };
}
