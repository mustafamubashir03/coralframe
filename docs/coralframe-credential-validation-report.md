# Coralframe — Secure Credential Validation Report

**Date:** 2026-12-08 · **Scope:** read-only validation against the live app database and configured provider endpoints.

## Security handling

- No credential value, prefix, suffix, length, URL containing a secret, or environment dump was produced.
- Decryption was performed only in memory by Coralframe's own service; the probe wrote only IDs, names, provider labels, field *names*, HTTP status codes and non-secret error codes to a temporary result file outside the repository.
- No credentials were created, updated, rotated, deleted, or written to any file.
- No provider write operations were attempted: no GitHub issues, Telegram messages, Notion pages, calendar events, webhook changes, or paid model completions.
- The app's `testCredential` action was inspected but **not invoked**, because it requires a stored credential ID and the credential table is empty (see below). Equivalent minimal read-only requests were made with deployment-level environment keys kept in memory.
- Provider error bodies were inspected internally for classification only; raw bodies were never emitted.

---

## 1. Provider inventory (verified from source)

| Provider label in code | Friendly UI label | Canonical field | Where the value is read |
|---|---|---|---|
| `openrouter` | OpenRouter | `apiKey` | `ai.ts` → `resolveCredential` → env `OPENROUTER_API_KEY` |
| `openai` | OpenAI | `apiKey` | `ai.ts` → `resolveCredential` → env `OPENAI_API_KEY` |
| `anthropic` | Anthropic | `apiKey` | `ai.ts` → `resolveCredential` → env `ANTHROPIC_API_KEY` |
| `google` | Google AI (Gemini) | `apiKey` | `ai.ts` → `resolveCredential` → env `GOOGLE_API_KEY` |
| `github` | GitHub | `token` | `github-create-issue.ts` → `resolveConfigSecret` |
| `notion` | Notion | `token` | `notion-create-page.ts` → `resolveConfigSecret` |
| `telegram` | Telegram | `botToken` | `telegram-send.ts` → `resolveConfigSecret` |
| `google-calendar` | Google Calendar | `refreshToken` | `google-calendar-event.ts` → `resolveConfigSecret` → env refresh-token exchange |
| `custom` | Other / custom | `token` | generic fallback |

Resolver fallback ladder: `payload[field] ?? payload.apiKey ?? payload.token ?? payload.secret ?? payload.password`. Validation endpoints live in `lib/credential-validation.ts`; scopes for the Calendar executor are `calendar.events` for writes and `calendar`/`calendar.readonly` for the read-only validation call.

## 2. Credential discovery

The connected Neon database (the same `DATABASE_URL` the dev server uses) contains:

| Item | Result |
|---|---|
| Users | 1 (3 sessions, 2 workflows, 8 executions) |
| Rows in `credential` | **0** |
| `credentialId` references inside workflow graphs | 0 |
| Secret-shaped config keys inside workflow graphs | 0 |

**There are no Coralframe credential IDs to report.** The keys described in the request exist as deployment-level environment variables, not as rows in the vault. A previous test result is **not recorded anywhere**: `testState` is component-local React state and there is no test-result table.

| Credential ID | Display name | Provider label | Configured fields | Required fields present | Previous test recorded |
|---|---|---|---|---|---|
| *(none)* | *(none)* | *(none)* | *(none)* | N/A | N/A |

## 3–5. Live authentication and resource-access results

| Provider | Credential found | Authentication | Resource access | Required permissions / scope | Provider-specific reason | Status | E2E ready |
|---|---|---|---|---|---|---|---|
| GitHub | Env-level key only | `GET /api.github.com/user` → 200 | No test repository is configured in source; granular permissions cannot be read from the API (`x-accepted-github-permissions: allows_permissionless_access=true`, no classic scope header) | Fine-grained PAT with **Issues: write** for Create Issue; repo access to target | Auth succeeded; permission set not machine-verifiable | **VALID** (auth), permissions UNVERIFIED | **No** — executor does not fall back to env; a stored GitHub credential is required |
| Telegram | Env-level token only | `getMe` → request failed (HTTP 0); `https://api.telegram.org/` root also timed out | None | Bot token from BotFather; no extra scope | **NETWORK_ERROR** — provider host unreachable from this environment, not a token rejection | **NETWORK_ERROR** | **No** — reachability plus no stored credential |
| Notion | Env-level token only | `GET /api.notion.com/v1/users/me` → 200 | No test database ID configured in source | Integration token must be shared with the target database/page | Auth succeeded; resource sharing not verifiable without a database id | **VALID** (auth) | **No** — executor does not fall back to env; a stored Notion credential is required |
| Google Calendar | Env-level refresh token + client pair | Refresh exchange → 400, `invalid_grant` | No calendar list read (exchange failed) | Executor: `calendar.events`; validation read: `calendar`/`calendar.readonly`; matching client pair | Refresh token is revoked/expired **or** was issued to a different client pair; the two cannot be distinguished with a safe read-only request | **INVALID** (WRONG_CLIENT_PAIR not ruled out) | **No** |
| OpenRouter | Env-level key only | `GET /api/v1/key` → 200 (key metadata) | `GET /api/v1/models` → 200; default model `openai/gpt-4o-mini` present among 471 models; free-tier key, limit present, usage far below limit | Model access for the selected model; credits for paid models | Management-endpoint 403 would be UNVERIFIED, not INVALID — actual response was 200. No completion was requested | **VALID** | **Yes, with limitations** — AI executor has an env fallback; inference itself was not exercised |
| OpenAI | None | Not attempted | N/A | `apiKey` | No env key and no stored credential | **MISSING** | **No** |
| Anthropic | None | Not attempted | N/A | `apiKey` | No env key and no stored credential | **MISSING** | **No** |
| Google Gemini | None | Not attempted | N/A | `apiKey` (distinct from Calendar OAuth) | No env key and no stored credential | **MISSING** | **No** |

## 6. Provider-specific failure reasons

- **GitHub:** no failure. Granular permission inspection is not possible with the public `/user` endpoint; a non-2xx on repository access would be required to confirm repository scope, but no test repository is configured.
- **Telegram:** the failure is transport-level (timeout to `api.telegram.org`), so token validity is **UNVERIFIED**, not INVALID.
- **Notion:** no failure on `/users/me`; a database/page id is required to test resource sharing.
- **Google Calendar:** `invalid_grant` from the token endpoint. This can mean an expired/revoked refresh token or a refresh token issued to a different OAuth client; no safe read-only request distinguishes them.
- **OpenRouter:** no failure. `credits`-style management endpoints can return 403 for ordinary keys and were deliberately not treated as proof of invalidity; key metadata returned 200.
- **OpenAI / Anthropic / Gemini:** absent credentials, not rejected credentials.

## 7. Remediation instructions (no changes were made)

| Provider | Where to obtain/repair | Exact Coralframe provider label | Exact field | Required permissions / scopes | Update or create? |
|---|---|---|---|---|---|
| GitHub | GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens | `github` | `token` | `Issues: write` on the target repository | **Create** a vault credential (none exists to update) |
| Telegram | Telegram → BotFather → `/newbot` | `telegram` | `botToken` | None beyond a valid bot token; network access to `api.telegram.org` must be restored | **Create** a vault credential |
| Notion | Notion → Settings → Integrations → internal integration secret | `notion` | `token` | Share the target database/page with the integration | **Create** a vault credential |
| Google Calendar | Google Cloud Console → OAuth client + a fresh offline refresh token with Calendar scope | `google-calendar` | `refreshToken` | `calendar.events` for event creation; `calendar`/`calendar.readonly` for validation; client pair must match the token | **Create** a vault credential and repair the deployment-level `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REFRESH_TOKEN` pair outside the app |
| OpenRouter | OpenRouter → Keys | `openrouter` | `apiKey` | Model access; credits for paid models | Optional — env fallback already works; **create** a vault credential only if workflow-scoped keys are wanted |
| OpenAI | OpenAI → API keys | `openai` | `apiKey` | Models read | **Create** a vault credential or set env `OPENAI_API_KEY` |
| Anthropic | Anthropic Console → API keys | `anthropic` | `apiKey` | Models read | **Create** a vault credential or set env `ANTHROPIC_API_KEY` |
| Gemini | Google AI Studio → API key | `google` | `apiKey` | Generative Language API enabled | **Create** a vault credential or set env `GOOGLE_API_KEY`; keep separate from Calendar OAuth |

Add vault credentials in **Credentials → Add credential**, or inside a workflow node with **+ Add for this workflow** (scoped to that automation only). Existing env-level keys were left untouched.

## 8. Overall decision

**NOT READY** for the full E2E demonstration.

The vault is empty, so every integration that relies on stored credentials (GitHub, Telegram, Notion) cannot run from the app today, even where an equivalent environment key happens to authenticate. OpenRouter is the single usable integration (valid key, env fallback, model present), and Google Calendar is blocked by `invalid_grant`. Telegram is additionally blocked by network reachability from this environment.

---

## Final summary

| Provider | Credential Found | Authentication | Resource Access | E2E Ready |
|---|---|---|---|---|
| GitHub | Env key only, no vault row | VALID (200) | Not verified (no test repo; permissions not inspectable) | No |
| Telegram | Env token only, no vault row | NETWORK_ERROR (host unreachable) | None | No |
| Notion | Env token only, no vault row | VALID (200) | Not verified (no test database id) | No |
| Google Calendar | Env client pair + refresh token | INVALID (`invalid_grant`) | Denied at exchange | No |
| OpenRouter | Env key only, no vault row | VALID (200) | Model available; quota available | Yes, with limitations |
| OpenAI | No | MISSING | N/A | No |
| Anthropic | No | MISSING | N/A | No |
| Google Gemini | No | MISSING | N/A | No |

**Decision: NOT READY.**
