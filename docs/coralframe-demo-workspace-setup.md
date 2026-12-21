# Coralframe — Demo Workspace Setup

Last updated 2026-12-21. This is a setup checklist, not a claim that external integrations are complete. No secret values are recorded here.

## 1. Workspace identity

Set `CORALFRAME_DEMO_USER_ID` to the user id of the dedicated demo workspace (it is configured in Vercel production). Without it, platform connections are disabled for every workspace, `/settings` returns 404, and every demo settings action is rejected server-side.

## 2. Platform connections (configure once)

Set server-side environment variables for the demo workspace only:

- `OPENROUTER_API_KEY` — AI classification.
- `GITHUB_TOKEN` — issue creation; fine-grained token with `Issues: write` on the test repository.
- `NOTION_TOKEN` — integration token shared with the test database.
- `TELEGRAM_BOT_TOKEN` — bot token from BotFather.
- `GOOGLE_REFRESH_TOKEN` + `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` — matching offline OAuth pair with Calendar scopes.

They stay in the environment; they are never copied into the vault or sent to the browser. User-managed connections use **Credentials → Add credential** (or the in-editor scoped dialog).

**Connection status means "configured", not "working".** Open **Demo workspace** and press **Test** on each connection: the read-only probe reports Verified, Authentication failed, Permission denied, Provider unreachable, etc. with an actionable message and no secret material.

## 3. Resource selections (configure once, persisted)

Open **Demo workspace** (`/settings`). Each resource is validated against the provider before it is saved, and only **Verified** resources are inherited by templates:

| Setting | Placeholder in templates | Safe resource |
|---|---|---|
| GitHub repository | `SET_TEST_REPO_OWNER/SET_TEST_REPO` | dedicated test repository with issue-write access |
| Notion database | `SET_NOTION_TEST_DATABASE_ID` | dedicated Notion database shared with the integration |
| Telegram chat | `SET_TEST_CHAT_ID` | explicitly verified internal test chat |
| Google Calendar | `SET_TEST_CALENDAR_ID` | dedicated test calendar on the authorized account |

Selections persist in the `workspace_setting` table (resource IDs and verification states only, never secrets). Installing a template substitutes verified values and leaves unresolved placeholders intact; if a placeholder reaches a run, the executor stops with an actionable error naming **Demo workspace settings** instead of calling the provider.

### Telegram chat ID

1. Add the bot to the intended chat (or start a private chat with it).
2. Send the bot a message.
3. Read the chat id from `getUpdates` (`message.chat.id`) or from `@userinfobot`.
4. Paste it in Demo workspace and press Verify & save (it calls `getChat`).

`api.telegram.org` was unreachable from the development machine during setup, so Telegram verification is unproven until the deployment probe succeeds.

### Google Calendar recovery (offline refresh token)

The stored refresh token was rejected with `invalid_grant` (expired, revoked, or issued to another client). Do **not** overwrite it until the replacement is verified. With the same OAuth client pair:

```
https://accounts.google.com/o/oauth2/v2/auth
  ?client_id=<GOOGLE_CLIENT_ID>
  &redirect_uri=<a URI registered on the client, e.g. https://developers.google.com/oauthplayground>
  &response_type=code
  &scope=https://www.googleapis.com/auth/calendar.events%20https://www.googleapis.com/auth/calendar.readonly
  &access_type=offline
  &prompt=consent
```

Exchange the returned code for tokens (OAuth Playground with "Use your own OAuth credentials" is the smallest flow). Two helper commands make this safer:

```bash
# 1. Print the consent URL (set GOOGLE_OAUTH_REDIRECT_URI to a URI registered on the client)
GOOGLE_OAUTH_REDIRECT_URI=https://developers.google.com/oauthplayground \
  node scripts/verify-google-refresh-token.mjs --auth-url

# 2. Put the NEW refresh token in .env (do not overwrite the old one yet) and verify it
node scripts/verify-google-refresh-token.mjs
```

The verifier prints only `TOKEN_OK` plus calendar names/ids, or a provider error code (`invalid_grant`, `invalid_client`, calendar HTTP status). Replace `GOOGLE_REFRESH_TOKEN` in the environment only after `TOKEN_OK`, then redeploy. Add both scopes to the consent screen and keep the account as a test user while the app is unpublished.

### Notion database schema

`E2E Test Inbox` was extended on 2026-12-21 (schema only; `Name` and all records preserved). Verified via the API: `Name (title)`, `Summary (rich_text)`, `Category (select)`, `Priority (select)`, `Customer (rich_text)`, `Customer email (email)`, `Recommended action (rich_text)`, `Source (select)`, `Source URL (url)`, `Reply draft (rich_text)`.

## 4. Execution transport

Inngest Cloud is configured: the `coralframe` app is synced at `https://coralframe.vercel.app/api/inngest` (function `Execute Workflow`, event `workflow/triggered`), and `INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY` exist in Vercel production. A controlled production smoke run (temporary webhook → set-fields workflow) finished `SUCCESS` with two successful steps and was deleted afterwards. `INNGEST_DEV` must never be set in production.

Vercel Hobby (official limits page, 2026-12-11): **300 s default and maximum function duration** with Fluid Compute, 2 GB / 1 vCPU. `maxDuration = 300` is therefore valid on Hobby. The whole workflow still runs inside a single Inngest step, so a run longer than 300 s is killed and retried as a whole; per-node step boundaries are the minimal future improvement.

## 5. Demo inputs

The flagship template stores a synthetic ticket (`CF-DEMO-001`, "Alex Demo", `alex.demo@example.com`) in the Manual Trigger node. No real customer data is used.

## Current status

Connections configured, resource verification implemented, Notion schema applied, Inngest transport verified with a real smoke execution. Still unproven: Telegram reachability/chat, Google Calendar token validity, AI completion cost/model availability at run time, and a full flagship execution against all four external providers.
