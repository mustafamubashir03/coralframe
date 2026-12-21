# Coralframe — Integration Readiness

Date: 2026-12-08. No secret values, prefixes, suffixes, lengths or headers are recorded here — only variable names, presence flags and provider status codes.

## Provider matrix

| Provider | Required environment variables | Currently configured (presence only) | Environment fallback supported | Vault support | Resource configuration | Runtime test |
|---|---|---|---|---|---|---|
| OpenRouter | `OPENROUTER_API_KEY` | yes | yes — `ai.ts` env fallback; new platform opt-in | `openrouter` / `apiKey` | model id via node config; free model in flagship template | `/api/v1/key` 200; catalogue 200; **no completion executed** |
| OpenAI | `OPENAI_API_KEY` | no | yes (`ai.ts`) | `openai` / `apiKey` | model id | not run — credential absent |
| Anthropic | `ANTHROPIC_API_KEY` | no | yes (`ai.ts`) | `anthropic` / `apiKey` | model id | not run — credential absent |
| Google Gemini | `GOOGLE_API_KEY` | no | yes (`ai.ts`) | `google` / `apiKey` | model id | not run — credential absent |
| GitHub | `GITHUB_TOKEN` (platform opt-in only) | yes | **no** for ordinary nodes; opt-in platform connection only | `github` / `token` | `repo` (owner/name) | `/user` 200; no test repo verified; no issue created |
| Notion | `NOTION_TOKEN` (platform opt-in only) | yes | **no** for ordinary nodes; opt-in platform connection only | `notion` / `token` | `databaseId` | `/users/me` 200; no test database configured |
| Telegram | `TELEGRAM_BOT_TOKEN` (platform opt-in only) | yes | **no** for ordinary nodes; opt-in platform connection only | `telegram` / `botToken` | `chatId` | `getMe` failed (host unreachable); no test chat configured |
| Google Calendar | `GOOGLE_REFRESH_TOKEN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | all three present | yes — existing exchange, plus platform opt-in | `google-calendar` / `refreshToken` | `calendarId` | exchange 400 `invalid_grant`; no calendar access |
| Inngest (transport) | `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` or `INNGEST_DEV` + local dev server | `INNGEST_DEV` present; cloud keys absent | n/a | n/a | `http://localhost:3000/api/inngest` | Local dev server started after placing CLI binary: `/health` 200, `/api/inngest` 200. **No workflow execution performed.** Production keys still absent |

## Explicit answers

- **Variables actually consumed by app code:** `DATABASE_URL`, `DIRECT_URL` (Prisma CLI), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GITHUB_CLIENT_ID/SECRET`, `GOOGLE_CLIENT_ID/SECRET`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_REFRESH_TOKEN`, `CREDENTIALS_ENCRYPTION_KEY`, `NEXT_PUBLIC_APP_URL` (auth client fallback), `INNGEST_DEV` (SDK). New code consumes `CORALFRAME_DEMO_USER_ID`, `GITHUB_TOKEN`, `NOTION_TOKEN`, `TELEGRAM_BOT_TOKEN` **only** for opted-in platform connections in the demo workspace.
- **Which integrations can already use env values:** AI providers (OpenRouter/OpenAI/Anthropic/Gemini) and Google Calendar. GitHub, Notion and Telegram cannot use env values in ordinary nodes — their executors resolve only from the vault unless a node opts into a platform connection.
- **Which executors require vault credentials:** `github-create-issue`, `notion-create-page`, `telegram-send`, and `google-calendar-event` when no platform connection/access token is available.
- **Missing or invalid credentials:** vault is empty (0 rows). Google Calendar refresh token is invalid (`invalid_grant`); Telegram provider host unreachable; OpenAI/Anthropic/Gemini keys absent.
- **Resources still requiring IDs:** Notion test database, GitHub dedicated test repository, Telegram test chat, Google Calendar test calendar. No ID was invented.
- **Local-only settings missing in production:** `INNGEST_DEV`, `GOOGLE_REFRESH_TOKEN`, `CORALFRAME_DEMO_USER_ID`, `GITHUB_TOKEN`, `NOTION_TOKEN`, `TELEGRAM_BOT_TOKEN` are absent from `.env.example` defaults historically; the new names are now documented but must be provisioned per environment. Production still needs Inngest keys; a healthy local dev server is not proof of production execution.

## Platform connections (implemented)

`lib/platform-connections.ts` maps providers to environment variable **names** and gates use on `CORALFRAME_DEMO_USER_ID === userId`. `lib/resolve-connection-secret.ts` only reads a platform secret when a node sets `connectionSource: "platform"`; all other nodes keep the encrypted vault path. Secrets never enter the database or browser. `getTemplateSetup` returns only labels and availability flags.

## Verification

TypeScript clean, ESLint clean on changed files, 78/78 tests pass (10 files), production build succeeds. No external write was performed.
