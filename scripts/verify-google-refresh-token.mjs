#!/usr/bin/env node
/**
 * Google Calendar refresh-token helper.
 *
 *   node scripts/verify-google-refresh-token.mjs --auth-url
 *     Prints the offline consent URL (client id + redirect URI, never a secret).
 *     Set GOOGLE_OAUTH_REDIRECT_URI to a redirect registered on your OAuth client.
 *
 *   node scripts/verify-google-refresh-token.mjs
 *     Exchanges GOOGLE_REFRESH_TOKEN and lists calendars. Prints only calendar
 *     names/ids and provider error codes (invalid_grant, invalid_client, ...).
 *     Exits non-zero on failure. Never prints tokens or client secrets.
 */
import "dotenv/config";

const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
];

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

if (process.argv.includes("--auth-url")) {
  const redirect = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  if (!clientId || !redirect) {
    console.error("Set GOOGLE_CLIENT_ID and GOOGLE_OAUTH_REDIRECT_URI (a URI registered on the OAuth client).");
    process.exit(1);
  }
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  console.log(url.toString());
  process.exit(0);
}

if (!clientId || !clientSecret || !refreshToken) {
  console.error("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN must be set.");
  process.exit(1);
}

const exchange = await fetch("https://oauth2.googleapis.com/token", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  }),
  signal: AbortSignal.timeout(15000),
}).catch(() => null);

if (!exchange) {
  console.error("NETWORK_ERROR: could not reach oauth2.googleapis.com");
  process.exit(1);
}

const body = await exchange.json().catch(() => null);
if (!exchange.ok || !body?.access_token) {
  const code = body?.error ?? `HTTP_${exchange.status}`;
  console.error(`TOKEN_REJECTED: ${code}${code === "invalid_grant" ? " (expired, revoked, or issued to another client)" : ""}`);
  if (code === "invalid_client") console.error("The client id/secret pair does not match the token.");
  process.exit(1);
}

const list = await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList", {
  headers: { authorization: `Bearer ${body.access_token}` },
  signal: AbortSignal.timeout(15000),
}).catch(() => null);

if (!list || !list.ok) {
  console.error(`TOKEN_OK_BUT_CALENDAR_HTTP_${list?.status ?? "NETWORK"} (missing calendar scope?)`);
  process.exit(1);
}

const calendars = await list.json();
console.log("TOKEN_OK");
for (const calendar of calendars.items ?? []) {
  console.log(`  ${calendar.summary ?? "(unnamed)"} :: ${calendar.id}`);
}
