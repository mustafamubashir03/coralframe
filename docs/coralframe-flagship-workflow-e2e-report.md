# Coralframe — Flagship AI Workflow E2E Report

**Workflow:** AI Support Triage & Incident Coordinator
**Date:** 2026-12-08
**Outcome:** **NOT READY — stopped at credential/resource preflight blocker. No workflow was created, no execution was started, and no external artifacts were produced.**

This report records verified source facts and observed preflight state. It does **not** report any execution result, node output, or artifact ID, because none exist.

---

## 1–2. Intended workflow graph and exact node types (design only — NOT created)

Verified node types come from [`app/modules/nodes/lib/index.ts`](../app/modules/nodes/lib/index.ts) and their executors under `app/modules/nodes/executors/`.

| # | Node type (exact) | Purpose | Real config keys |
|---|---|---|---|
| 1 | `manual-trigger` | Synthetic ticket as trigger payload | `testJson` (must be a JSON object) |
| 2 | `set-field` | Normalize/preserve fields | `assignments` (`field: value` per line, `{{token}}` interpolation) |
| 3 | `ai` | Structured triage via OpenRouter | `provider`, `model`, `systemPrompt`, `prompt` |
| 4 | `if` (or `switch`) | Route by AI output | `condition` (`{{path}} == 'value'`) / `expression`, `cases` |
| 5 | `notion-create-page` | Incident record | `token`, `databaseId`, `title` |
| 6 | `github-create-issue` | Engineering issue | `token`, `repo`, `title`, `body` |
| 7 | `telegram-send` | Internal notification | `botToken`, `chatId`, `text` |
| 8 | `google-calendar-event` | Follow-up event | `token`, `calendarId`, `summary`, `start`, `end` |

Intended edges: `1→2→3→4`; `4/true → 5→6→7→8→END`; `4/false → Notion support record → Telegram routine notice → END`.

**Verified engine semantics:** `parseWorkflowGraph` validates/drops malformed nodes and edges; `compileWorkflow` registers all nodes in one `addNode(actions)` call, uses `sourceHandle` as the conditional branch key (`true`/`false` for IF, case id for Switch), and connects node-less-outgoing nodes to `END`. `executeCanvasNode` opens an `ExecutionStep(RUNNING)`, runs `runNode`, stores sanitized output/error, and publishes realtime status. `runWorkflow` loads the execution fresh, invokes the compiled graph once, and writes final `Execution.status`/`data`. Dispatch is `dispatchExecution` → `inngest.send(workflow/triggered)` → `executeWorkflow` function → `runWorkflow`. Supported creation path is the `createWorkflow` / `saveWorkflowGraph` server actions — **not used** because the preflight blockers below prevent a safe end-to-end run.

## 3. Credential and resource preflight (verified)

Inspected without printing any value, prefix, suffix, length, or header:

| Check | Result |
|---|---|
| Rows in `credential` in the connected database | **0** — no credential IDs exist to report |
| Stored credentials for OpenRouter / Notion / GitHub / Telegram / Google Calendar | **None** |
| Configured Notion test database (`databaseId` in any graph or env name) | **None** |
| Configured Telegram test chat (`chatId` / chat env name) | **None** |
| Configured Google Calendar test calendar (`calendarId` / calendar env name) | **None** |
| Configured GitHub repository in node configs | 1 existing workflow has a `repo` value; it is **not** labeled as a dedicated E2E test repository, and no credential exists to write to it |
| Env-level presence (names only) | OpenRouter, GitHub, Notion, Telegram, Google OAuth client pair/refresh token and `INNGEST_DEV` are present; `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` are absent |
| Env-level auth checks (previous read-only validation report) | GitHub `/user` 200, Notion `/users/me` 200, OpenRouter `/key` 200 — but GitHub/Notion executors have **no env fallback**; Telegram host unreachable; Google refresh exchange 400 `invalid_grant` |
| Inngest transport | `INNGEST_DEV` present, no cloud keys, **no listener on 8288** — `inngest.send` would fail and close the execution as `ERROR` |

**Required resource targets that are missing:** a dedicated Notion test database ID, a dedicated GitHub test repository with issue-write access, an explicitly verified Telegram test chat ID, a dedicated Google Calendar ID, and a valid Google Calendar refresh token/client pair. No resource ID was guessed and no external record was created.

## 4–10. Execution and artifact results

| Item | Actual result |
|---|---|
| Execution ID | **None — no execution was started** |
| Execution status | **N/A** (not `RUNNING`, not `SUCCESS`, not `ERROR`) |
| AI model used | **None** — no completion was requested |
| AI free/paid | The default OpenRouter model is `openai/gpt-4o-mini`, which is **not free**; free `:free` models exist in the catalogue but none is configured. Per constraints, no paid request was made without approval |
| Node 1–8 outputs | **None executed** — no node statuses or outputs were produced |
| Notion page reference | **None** |
| GitHub issue reference | **None** |
| Telegram delivery | **Not attempted** |
| Calendar event reference | **None** |
| Credential redaction | No secret was printed, logged, or written to any artifact during inspection |

No execution rows were inserted and no node outputs were fabricated.

## 11. Branching test results

No branch was executed. Additionally, a **structural limitation was confirmed in source**: the `ai` executor returns only `{...item, response}` where `response` is a stringified model content; it has no structured-output / `response_format` / `max_tokens` option. `interpolate` only walks dot-paths on the in-memory item; it does not parse JSON strings, and there is no JSON-parse node in the registry. Therefore an `IF` condition such as `{{category}} == 'technical_bug'` cannot read fields out of the AI's JSON string. Routing on *actual structured AI output* is not supported by the current node set without an engine or executor change, which this task forbids.

## 12. Failures, limitations, and exact remediation

| Blocker | Evidence | Required remediation before E2E |
|---|---|---|
| Vault empty | `credential` count = 0 | Add credentials via **Credentials → Add credential** (or inside a node: **+ Add for this workflow**) with labels/fields: `openrouter`/`apiKey`, `notion`/`token`, `github`/`token`, `telegram`/`botToken`, `google-calendar`/`refreshToken`. Do not rely on env values for these executors. |
| No verified Notion test database | no `databaseId` configured | Create/share a dedicated Notion test database with the integration; configure its ID on the Notion node. |
| No verified GitHub test repo | one unlabeled `repo` config, no credential | Create or designate a dedicated test repository, grant the stored token `Issues: write`, configure `owner/name`. |
| No verified Telegram test chat / network failure | no `chatId`; `api.telegram.org` timed out | Configure an explicit test chat ID and restore network access to Telegram; verify with read-only `getMe` before any send. |
| Google Calendar auth invalid | refresh exchange HTTP 400 `invalid_grant` | Mint a fresh offline refresh token with `calendar.events` scope, ensure the client pair matches, designate a test calendar ID. |
| No execution transport | no port 8288 listener, no Inngest cloud keys | Start `pnpm dlx inngest-cli dev` (with `INNGEST_DEV`) or configure `INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY`, then confirm `inngest.send` succeeds. |
| Paid AI model / no free configured model | default `openai/gpt-4o-mini` is paid | Configure a free OpenRouter model (e.g. an available `:free` id) or explicitly approve a paid completion. No completion was made. |
| Cannot branch on structured AI output | AI executor has no structured output; no JSON-parse node; `interpolate` does not parse strings | Either add supported structured output/parsing capability (separate, approved change) or design branching on a top-level field produced by an existing node (e.g. a `set-field` value) rather than AI JSON. |

Remediation must be performed by the operator; this task did not create, rotate, or modify credentials, resources, source code, schema, or execution infrastructure.

## 13. Assessment

**NOT READY.** The workflow engine, node registry, credential resolver, and execution-history model were verified as implemented, but every prerequisite for a safe full E2E run is missing: stored credentials, verified demo resource targets, a working execution transport, a validated Calendar token, Telegram reachability, an approved free AI model, and a supported way to branch on structured AI output. The correct action was to stop at the blocker rather than write to unknown destinations or fabricate results.

No commits or pushes were made in this task.

**Overall decision: NOT READY.**
