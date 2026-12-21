# Coralframe — Flagship Template Report

Template id: `ai-support-triage-incident-coordinator`
Name: **AI Support Triage & Incident Coordinator**

## Graph and node inventory (10 nodes, 9 edges)

`manual-trigger` → `set-field` → `ai` → `if`;
`if/true` → `notion-create-page` → `github-create-issue` → `telegram-send` → `google-calendar-event`;
`if/false` → `notion-create-page` → `telegram-send`.

Exact node types: `manual-trigger`, `set-field`, `ai`, `if`, `notion-create-page`, `github-create-issue`, `telegram-send`, `google-calendar-event`. No new node types were introduced.

## Structured output (source-level blocker resolved)

Previously the `ai` executor returned only a `response` string; `interpolate` walks dot-paths and cannot parse JSON, so IF could not branch on AI fields. Implemented:

- `ai.ts` exports `parseStructuredAIOutput(content, requiredFields)`, stripping optional fences, parsing JSON, checking required fields, and returning an object.
- When a node sets `jsonOutput: "true"`, parsed fields are exposed to the graph as `ai_<field>` plus an `ai` object; `response` remains the raw text.
- Registry exposes `jsonOutput` and `requiredFields` config fields.
- The flagship IF uses `{{ai_category}} == 'technical_bug'` with real `true`/`false` handles.

Unit tests cover parsing, fences, invalid JSON, non-object output and missing fields. All 10 templates compile into LangGraph in a test; the flagship test asserts the free model and both branch handles.

## Model

`google/gemma-4-26b-a4b-it:free` — a currently listed OpenRouter `:free` model. No completion was requested, so no cost was incurred. Router opt-in uses the platform connection or vault, never an unconditional env fallback.

## Installation experience

`UseTemplateButton` now opens a preflight dialog using `getTemplateSetup`, which lists connection labels with source (`vault`, `platform`, or missing), counts nodes/edges, and names resource slots. It returns no secret values. Installation still uses the supported `createWorkflowFromTemplate` server action.

## Verified / not verified

| Item | Status |
|---|---|
| Template present, graph parses and compiles | Verified by tests |
| Structured output helper and branch wiring | Verified by tests |
| TypeScript / ESLint / production build | Passed |
| Template installed into a workspace | Not performed — requires an authenticated demo workspace |
| AI completion with the free model | Not performed — no execution transport |
| External Notion/GitHub/Telegram/Calendar artifacts | Not created — explicit authorization and resource IDs required |
| Execution status / node-level outputs | None — no execution occurred |

## Quality pass (2026-12-09) — Notion properties and Calendar descriptions

- **Notion property mapping implemented** ([notion-create-page.ts](../app/modules/nodes/executors/notion-create-page.ts)): a node may set `properties` as JSON `{ "<Property>": { "type": "title|rich_text|select|email|url|date", "value": "{{token}}" } }`. The executor reads the real database schema first, requires every mapped property to exist with the same type, validates dates/emails/URLs after interpolation, and fails with **all** problems listed. `optionalProperties` (comma separated) may be skipped, and each skip is returned in `skippedProperties` in the step output. Without `properties`, the original single-title behaviour is unchanged, so existing workflows keep working.
- **Flagship records are now structured**: the incident and support nodes map title, summary, category, priority, customer, customer email (optional), recommended action / reply draft, source and (incident) source URL into separate Notion properties instead of one long title string.
- **Calendar description implemented** ([google-calendar-event.ts](../app/modules/nodes/executors/google-calendar-event.ts)): a new optional `description` field is interpolated and included only when non-empty. The flagship event description carries ticket id, priority, summary, recommended action and the GitHub issue link. Existing calendar nodes without a description produce the exact same request body as before.
- **Tests**: `notion-mapping.test.ts` covers all six property types, missing required properties, explicit optional skips, schema type mismatch, empty values, invalid date/email/URL, unsupported types, and calendar payloads with and without a description. Template graph compilation and inheritance tests remain green.

Verification evidence: TypeScript clean, ESLint clean on changed files, **89/89 tests across 12 files**, production build succeeds. No external API was called and no Notion page, GitHub issue, Telegram message or Calendar event was created.

## Known limitations

- Notion select options must exist or be creatable in the target database; the executor validates property names and types, not select-option policy.
- Resource discovery from connected accounts is not implemented; users enter deliberate resource IDs in the demo workspace settings, which validates them server-side.
- Local Inngest dev server now runs and serves `/api/inngest`, but no workflow was dispatched or executed; no runtime execution evidence was produced for the template.
- No AI completion, Telegram delivery or Google Calendar write has been runtime-verified.

**Assessment: READY WITH LIMITATIONS for template installation and wiring; NOT READY for end-to-end execution.**
