# CoralFrame — Deep Codebase Documentation

> **AI-written from a full read of the source tree** (every application module, route, server action, executor, lib file, test, migration and config file was inspected; `components/ui/*` vendored primitives and `generated/prisma/*` were treated as boundaries, not analyzed line-by-line). This document replaces a bare README with a verified walkthrough of how CoralFrame actually works. It describes the **current working tree** — including the uncommitted `(editor)` route-group split, the `"use cache"` dashboard-read layer, the consolidated chrome, the simplified XYFlow edges, and the wired credential test action — not just the last commit. A second pass adds three teaching layers: a function-by-function logic ledger (§8.12), a minute-by-minute runtime timeline (§10.10), and an explicit problem → root cause → fix → residue ledger (§24) plus a library call-site map (§25).
>
> Line references like [`lib/ssrf.ts:70`](lib/ssrf.ts#L70) point at the exact implementation. Where the code and the obvious intent diverge, the code wins and the discrepancy is called out. Where a judgment is an architectural interpretation rather than an observed fact, it is tagged:
>
> - **[Doc]** — explicitly documented in source comments, README, or `.env.example`
> - **[Impl]** — directly supported by implementation evidence
> - **[Inf]** — my interpretation / inference, not a documented decision
>
> Nothing in this document exposes secrets. `.env` values were never read into this document; only variable *names* are discussed.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [What This Software Actually Does](#2-what-this-software-actually-does)
3. [Technology Stack and Why Each Technology Exists](#3-technology-stack-and-why-each-technology-exists)
4. [Repository Structure Explained](#4-repository-structure-explained)
5. [Complete System Architecture](#5-complete-system-architecture)
6. [Application Components and Responsibilities](#6-application-components-and-responsibilities)
7. [Module-by-Module Documentation](#7-module-by-module-documentation)
8. [Function and Class Documentation](#8-function-and-class-documentation)
9. [Function Connectivity and Dependency Graphs](#9-function-connectivity-and-dependency-graphs)
10. [Core Execution Lifecycles](#10-core-execution-lifecycles)
11. [API and Communication Flows](#11-api-and-communication-flows)
12. [Database Architecture and Data Relationships](#12-database-architecture-and-data-relationships)
13. [State Management and Data Flow](#13-state-management-and-data-flow)
14. [Authentication and Security Architecture](#14-authentication-and-security-architecture)
15. [Background Jobs and Event Processing](#15-background-jobs-and-event-processing)
16. [External Integrations](#16-external-integrations)
17. [Architectural Decisions and Trade-offs](#17-architectural-decisions-and-trade-offs)
18. [Error Handling and Failure Scenarios](#18-error-handling-and-failure-scenarios)
19. [Important Configuration and Environment Variables](#19-important-configuration-and-environment-variables)
20. [Testing Architecture](#20-testing-architecture)
21. [Build, Startup, and Deployment Lifecycle](#21-build-startup-and-deployment-lifecycle)
22. [Potential Architectural Issues and Technical Debt](#22-potential-architectural-issues-and-technical-debt)
23. [Glossary of Important Concepts](#23-glossary-of-important-concepts)
24. [Problems Encountered, Fixes, and the Reasoning](#24-problems-encountered-fixes-and-the-reasoning)
25. [Library Map — Where Each Library Actually Runs and Why](#25-library-map--where-each-library-actually-runs-and-why)
26. [Appendix A — File Inventory and Analysis Status](#appendix-a--file-inventory-and-analysis-status)
27. [Appendix B — Verification Report](#appendix-b--verification-report)

---

## 1. Project Overview

**CoralFrame** is a visual, no-code builder for backend workflows and AI automations — "n8n built with a ruby-on-charcoal identity" ([README.md](README.md)). A user signs in, drags trigger/transform/AI/action nodes onto a canvas, wires them with edges, configures each node in an inspector panel, and CoralFrame executes the resulting graph server-side when a trigger fires (manual run, inbound webhook, Telegram update, or GitHub event).

The repository is a **single Next.js 16 application** (App Router, Cache Components) with:

- a **React 19 + XYFlow** canvas for graph editing,
- a **LangGraph**-compiled execution engine running inside an **Inngest** background function,
- a **Neon Postgres** database accessed through **Prisma 7**,
- **better-auth** for email/password + OAuth sign-in,
- real-time run telemetry over **Inngest Realtime** with a polling fallback.

It is **not** a monorepo (one deployable, one `package.json`), not a multi-service system, and not a library. The commit history is `cb2be0e` (Create Next App scaffold) → `acb2589` ("feat: CoralFrame — visual builder for backend workflows and AI automations") → `7f12303` ("feat: end-to-end canvas, execution engine, credentials vault, executions and templates UX"). On top of `7f12303` the working tree carries another set of uncommitted changes: the editor moved into its own `(editor)` route group, dashboard reads moved behind Next.js Cache Components (`"use cache"`, `cacheTag`, `cacheLife`, `updateTag`), the shared chrome moved into the `(root)` layout, XYFlow edges were simplified to library-native dotted bezier curves, and the credential "Test" action was wired to the UI. This document describes the **current working tree**, not `HEAD` — where the two differ, the working tree wins and the difference is called out.

What the product does for a user, concretely:

1. Sign in with email/password, Google, or GitHub.
2. Create a workflow from scratch or from one of 10 built-in templates.
3. Visually compose steps; the canvas autosaves (1.5 s debounce) to Postgres as JSON.
4. Activate the workflow; wire a webhook URL into GitHub/Telegram, or hit "Run now".
5. Watch nodes light up live (running → success/error) via realtime events, inspect per-step input/output in the Executions view, and retry failed runs.

## 2. What This Software Actually Does

Strip everything down to verified behavior:

**CoralFrame stores workflows as JSON graphs and interprets them.** There is no workflow "compiler" in the traditional sense — at execution time the stored `{nodes, edges}` JSON is re-parsed (`parseWorkflowGraph`, [app/modules/canvas/lib/parse-graph.ts:66](app/modules/canvas/lib/parse-graph.ts#L66)), compiled into an in-memory [LangGraph](https://langchain-ai.github.io/langgraphjs/) `StateGraph` ([app/modules/engine/lib/compile-workflow.ts:20](app/modules/engine/lib/compile-workflow.ts#L20)), and invoked once per run. Each node becomes one graph step that:

1. opens an `ExecutionStep` row (`RUNNING`) and publishes a realtime `node-status` event,
2. runs the node's executor ([app/modules/nodes/executors/index.ts:55](app/modules/nodes/executors/index.ts#L55)),
3. closes the step (`SUCCESS`/`ERROR`) with redacted-on-read input/output,
4. returns the next payload to the graph.

**The frontend is a faithful mirror of that engine.** The same node-type registry ([app/modules/nodes/lib/index.ts:36](app/modules/nodes/lib/index.ts#L36)) drives the palette, the canvas tiles, the inspector fields, and (indirectly) the executor table — one source of truth for "what steps exist".

**Secrets are designed never to reach the browser.** Node configs stored in Postgres may contain raw API tokens (legacy) or `credentialId` references to AES-256-GCM-encrypted rows in the `credential` table. Every read path that leaves the server — server actions returning graphs, execution snapshots, execution detail pages — passes through `redactValue` ([lib/redact.ts:20](lib/redact.ts#L20)). Decryption happens only inside server-side executors at run time ([lib/credentials.ts:131](lib/credentials.ts#L131)).

**Outbound automation HTTP calls** go through one SSRF-hardened fetch wrapper ([lib/ssrf.ts:121](lib/ssrf.ts#L121)) that validates protocol, resolves DNS and rejects private/link-local/metadata destinations on every redirect hop. Integration calls (Telegram, GitHub, Notion, Google Calendar, LLM providers) use plain `fetch` with explicit timeouts — they are fixed public HTTPS origins, not user-controlled URLs, with one exception noted in §16.

**Inbound triggers** are Webhook routes (`/api/webhooks/[workflowId]`, `…/github`, `…/telegram`) that authenticate the caller (optional shared secret / HMAC), rate-limit per workflow (120 req/min, in-memory), require the workflow to be `active`, find the matching trigger node in the stored graph, and hand a canonical `{body, headers, query}` payload to `dispatchExecution` ([app/modules/workflows/lib/dispatch-execution.ts:13](app/modules/workflows/lib/dispatch-execution.ts#L13)), which creates the `Execution` row and enqueues `workflow/triggered` on Inngest.

**Execution is asynchronous but not independent of the request.** The Inngest function [`executeWorkflow`](app/modules/inngest/functions/execute-workflow.ts#L5) is the only consumer of `workflow/triggered`. It calls `runWorkflow(executionId)` inside `step.run`. Progress is streamed to the canvas's `useExecutionRealtime`/`useExecutionPoll` overlay hooks; the DB (`Execution`, `ExecutionStep`) is the durable source of truth.

**Dashboard reads are cached at the server boundary.** The three read-heavy list queries (workflows, 7-day stats, executions) live in [`cached-queries.ts`](app/modules/workflows/lib/cached-queries.ts) behind `"use cache"`, each tagged per user (`workflows:{userId}`, `stats:{userId}`, `executions:{userId}`) with the `dashboard` `cacheLife` profile (30 s stale / 300 s expire). Mutations call `updateTag` with the same tags so a user sees their own writes immediately. Authentication stays *outside* the cached scope: the server action resolves the session first and passes only `userId` into the cached function, so no cookies or headers enter the cache key. Credential metadata has a parallel cached wrapper in [`credentials-cache.ts`](lib/credentials-cache.ts).

**The editor is a full-screen route group.** `/workflows/[id]` now lives under `(editor)` with a chrome-free layout ([`app/(editor)/layout.tsx`](app/(editor)/layout.tsx)); the editor renders its own `TopNav` with workflow-specific breadcrumbs and controls. The `(root)` group owns the persistent dashboard chrome (`TopNav` + `DashboardRail`) so it stays mounted across client navigations.

## 3. Technology Stack and Why Each Technology Exists

Versions are from [package.json](package.json); "why" is tagged **[Doc]** (stated in code/README), **[Impl]** (evident from usage), or **[Inf]** (inference).

| Layer | Technology | Version | Why it exists (as found) |
|---|---|---|---|
| Framework | Next.js (App Router, Cache Components, `partialPrefetching`, `cacheLife`, `staleTimes`) | 16.4.6 | Single deployable containing UI, server actions, route handlers, proxy. Cache Components + async pages inside `Suspense` is the app's prerender model; `instant = false` opts session-dependent pages out of instant-navigation validation — **[Doc]** ([next.config.ts](next.config.ts), comments in `(root)` pages). A `dashboard` `cacheLife` profile (stale 30 s, revalidate 30 s, expire 300 s) and `experimental.staleTimes.dynamic = 30` (client router-cache reuse) back the cached read layer — **[Impl]** |
| UI runtime | React | 19.3.0 | Server components by default; client components for canvas, editor, forms |
| Language | TypeScript (strict) | 5.x | End-to-end type safety, `@/* → ./` path aliases |
| Canvas | `@xyflow/react` | 12.12.1 | Node graph rendering, connection handling, handles per node (`BaseNode`) |
| Styling | Tailwind CSS v4 + `@tailwindcss/turbopack` + `tw-animate-css` + custom OKLCH theme | 4.3.3 | Utility-first styling; theme tokens in [app/globals.css](app/globals.css) ("ruby on charcoal") |
| Component kit | vendored shadcn/base-ui primitives in `components/ui/` | — | 64 primitives copied into the repo; only 18 are actually imported by app code (see §22) — **[Impl]** |
| Auth | `better-auth` + `@better-auth/prisma-adapter` | 1.7.22 | Email/password + GitHub/Google OAuth; DB-backed sessions; `getSessionCookie` used by the proxy as a cheap gate — **[Doc]** |
| ORM | Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg`) + `pg` | 7.10.1 | Schema-as-code; driver adapter over node-postgres; pooled `DATABASE_URL` at runtime, `DIRECT_URL` for migrations — **[Doc]** ([lib/prisma.ts](lib/prisma.ts), [prisma.config.ts](prisma.config.ts)) |
| Database | Neon (serverless Postgres) | — | Recommended by `.env.example`; not hard-wired — any Postgres works — **[Doc]** |
| Engine | `@langchain/langgraph` + `@langchain/core` + provider chat models | 1.7.4 | `StateGraph` gives conditional edges (IF/Switch) and a reducer-based state channel (`item`, `branch`, `nodeResults`) for free — **[Impl]** |
| AI providers | `@langchain/openai`, `@langchain/anthropic`, `@langchain/google-genai`, `@langchain/openrouter` | latest | One `BaseChatModel` interface for 4 providers, selected per node — **[Impl]** |
| Background jobs | `inngest` (+ `inngest-cli`) | 4.26.2 | Durable function execution, signing/verification, and **Realtime** pub/sub used for live node status — **[Doc]** |
| Realtime client | `useRealtime` from `inngest/react` | — | Subscribes to `execution:{id}` / topic `node-status` in the editor |
| Theming | `next-themes` | 0.4.6 | System/light/dark with class strategy |
| Motion | `gsap` + `@gsap/react` | 3.15.1 | Entrance choreography only (auth rail, list rows, stat counters); respects `prefers-reduced-motion` — **[Doc]** |
| Icons | `lucide-react`, `react-icons/si` (Simple Icons for brand glyphs) | 1.72.0 / 5.7.0 | Node tiles, UI chrome |
| Dates | `date-fns` | 4.4.0 | Formatting in Executions views |
| Highlighting | `shiki` (core, JS regex engine) | 4.6.0 | **Unused by app code** — feeds `lib/highlighter.tsx` → `hooks/use-highlighted-code.ts` → nothing (see §22) — **[Impl]** |
| Tests | `vitest` | 5.1.0 | 7 files, 61 tests, all passing (one default-timeout flake under load — see §20) — **[Impl]** |
| Lint/format | ESLint 9 + `eslint-config-next` | 9 / 16.4.6 | `pnpm lint` |
| Package manager | pnpm | 12.9.1 | `pnpm-workspace.yaml` only allows *build scripts* allow/deny list; no workspace packages |

**Runtime environments:** Node.js 20+ (README). Next.js server on Node runtime (Proxy also defaults to Node runtime in Next 16). The browser runs the canvas, forms, and the realtime subscription; everything else is server-side.

## 4. Repository Structure Explained

```
coralframe/
├── proxy.ts                    # Next.js 16 "Proxy" (renamed middleware): session-cookie gate + security headers
├── next.config.ts              # cacheComponents, partialPrefetching, cacheLife.dashboard, staleTimes.dynamic=30,
│                               #   Turbopack→@tailwindcss/turbopack, agentFeedback
├── prisma.config.ts            # Prisma CLI (DIRECT_URL); prisma7.config.ts is a byte-identical duplicate
├── vitest.config.ts            # node env, @/ and @modules aliases
├── components.json             # shadcn config (base-vega style, zinc base)
├── app/
│   ├── layout.tsx              # root: fonts (Public_Sans/Instrument_Sans/Geist_Mono), metadata, ThemeProvider
│   ├── globals.css             # design tokens: OKLCH palette, aurora blobs, tile-raised, stat cells, keyframes
│   ├── error.tsx               # root client error boundary (reset + "go home")
│   ├── not-found.tsx           # 404
│   ├── (auth)/                 # sign-in route group (own layout: brand rail + aurora)
│   │   └── sign-in/page.tsx    # server component; requireUnAuth gate; Suspense skeleton
│   ├── (root)/                 # the product shell (layout owns TopNav + DashboardRail + skip link)
│   │   ├── page.tsx            # dashboard: workflow list, 7d stats, GSAP counters
│   │   ├── executions/         # runs list + [id] detail (step timeline, redacted IO, retry)
│   │   ├── templates/          # 10 built-in starter workflows
│   │   ├── credentials/        # AES-256-GCM credential vault UI
│   │   └── loading.tsx         # dashboard skeleton (Suspense fallback for Cache Components)
│   ├── (editor)/               # chrome-free full-screen editor route group
│   │   ├── layout.tsx          # h-dvh frame + skip link only; NO shared TopNav/rail
│   │   └── workflows/[id]/     # page.tsx (getWorkflow → editor + builder) + not-found.tsx
│   ├── api/
│   │   ├── auth/[...all]/      # better-auth handler (toNextJsHandler)
│   │   ├── inngest/            # Inngest serve endpoint (executeWorkflow) — maxDuration=300
│   │   ├── realtime-token/     # mints channel-scoped subscribe token for the caller's execution
│   │   ├── webhooks/[workflowId]/{route.ts,github/route.ts,telegram/route.ts}
│   │   └── workflow/[workflowId]/execution-snapshot/route.ts
│   └── modules/                # feature modules (see §7). The unit of organization.
│       ├── auth/               # server actions (getCurrentUser…), sign-in form, user button
│       ├── canvas/             # XYFlow canvas, hooks, graph parse/serialize, contexts
│       ├── credentials/        # credential actions + manager UI
│       ├── engine/             # LangGraph compile + step execution + JSON sanitizers
│       ├── inngest/            # client, event types, functions, realtime channel + publisher
│       ├── nodes/              # node registry, icon tiles, 13 executors
│       ├── openrouter/         # model catalogue (server-cached) + picker
│       ├── templates/          # template gallery + instantiate action
│       └── workflows/          # dashboard components + server actions + webhook/dispatch
│                               #   + cached-queries.ts ("use cache" reads, per-user tags)
├── components/
│   ├── ui/                     # 64 vendored primitives (18 used; see §22)
│   ├── brand-mark.tsx          # BrandMark/BrandWordmark (Flame glyph, ruby gradient)
│   ├── copy-button.tsx         # clipboard copy w/ feedback
│   ├── mode-toggle.tsx         # re-export of components/ui/mode-toggle
│   └── theme-provider.tsx      # next-themes wrapper
├── lib/                        # server-side core: prisma, auth, crypto, redaction, SSRF guard,
│                               #   credentials-cache.ts (cached vault listing), utils
├── hooks/                      # use-mobile (sidebar-only), use-highlighted-code (unused)
├── generated/prisma/           # Prisma 7 client (gitignored; produced by `prisma generate`)
├── prisma/                     # schema.prisma + 4 migrations + migration_lock.toml
└── public/                     # intentionally empty (favicon lives at app/favicon.ico)
```

Notable absences: no `src/` directory; no `middleware.ts` (renamed `proxy.ts`); no `app/api/*` for CRUD — all mutations flow through **server actions**; no separate backend package. The two new untracked files (`app/(editor)/layout.tsx`, `app/modules/workflows/lib/cached-queries.ts`) and `lib/credentials-cache.ts` are first-class parts of the architecture described here even though they are not committed at `HEAD`.

## 5. Complete System Architecture

### 5.1 The whole system in one picture

CoralFrame is one Next.js process serving both the React UI and all backend behavior. Persistence is Neon Postgres (via Prisma, pooled connection). Background execution and realtime fan-out go through Inngest (a separate service the app talks to over HTTPS/WebSocket; in dev, a local `inngest-cli dev` server). LLM calls go to one of four providers, selected per node.

```mermaid
flowchart LR
  subgraph Browser["Browser (client)"]
    UI["Dashboard / Editor / Executions / Credentials / Templates"]
    RT["useRealtime<br/>inngest/react"]
    POLL["useExecutionPoll<br/>(fallback)"]
  end

  subgraph Next["Next.js 16 process"]
    PROXY["proxy.ts<br/>cookie gate + security headers"]
    PAGES["Server Components<br/>(pages)"]
    SA["Server Actions<br/>(workflows, credentials, auth)"]
    API["Route handlers<br/>/api/*"]
    ENG["Engine<br/>compile-workflow → execute-node"]
    INN["Inngest functions<br/>executeWorkflow"]
  end

  DB[("Neon Postgres<br/>user/session/account<br/>Workflow / Execution / ExecutionStep<br/>credential (AES-256-GCM)")]
  INNG["Inngest (cloud or dev server)<br/>event queue + Realtime"]
  LLM["LLM providers<br/>OpenRouter · OpenAI · Anthropic · Google"]
  EXT["External APIs<br/>Telegram · GitHub · Notion · Google Calendar"]

  UI -->|HTTPS + cookies| PROXY --> PAGES
  UI -->|fetch| API
  UI -->|mutation| SA
  PAGES --> DB
  SA --> DB
  SA -->|dispatchExecution| DB
  SA -->|inngest.send<br/>workflow/triggered| INNG
  API -->|webhooks| SA
  API -->|execution-snapshot<br/>redacted| DB
  API -->|realtime-token| INNG
  INNG -->|HTTPS serve| INN --> ENG --> DB
  ENG -->|publish node-status| INNG
  ENG -->|safeFetch| EXT
  ENG -->|Chat*Model| LLM
  INNG -->|WS subscribe| RT
  POLL -->|fetch execution-snapshot| API
```

**Reading the diagram:** the webhook routes and Inngest are the only paths from "outside the session" into the engine. The dashboard never executes a workflow; it only *dispatches* one (`dispatchExecution` creates the `Execution` row, then `inngest.send` hands it to Inngest). Everything that leaves the server toward the browser passes through `redactValue`.

### 5.2 Subsystems and how they communicate

| Subsystem | Responsibility | Talks to |
|---|---|---|
| `app/(auth)` + `modules/auth` | Sign-in/up UI, session lookup, sign-out | proxy, better-auth, DB |
| `app/(root)` | Shell routes: dashboard, editor, executions, templates, credentials | server actions, canvas |
| `modules/canvas` | XYFlow graph editing, autosave, live execution overlay | workflows actions, execution-snapshot API, realtime API |
| `modules/workflows` | Server actions (CRUD, stats, dispatch, retry), list UI | prisma, dispatch-execution, canvas save pipeline, cached-queries (tag-invalidated reads) |
| `modules/nodes` | Node registry + executors | engine, credentials lib, external APIs |
| `modules/engine` | LangGraph compile + per-step execution | nodes executors, prisma, inngest realtime publisher |
| `modules/inngest` | Inngest client, events, functions, realtime channel | Inngest serve route, engine |
| `modules/credentials` + `lib/credentials.ts` | Encrypted vault (AES-256-GCM) | prisma, executors (server-side only), credentials-cache for metadata listing |
| `modules/templates` | 10 curated starter graphs | prisma (workflow create) |
| `modules/openrouter` | Model catalogue cache | OpenRouter public API |
| `lib/*` | prisma singleton, auth config, SSRF guard, redaction, Google OAuth refresh | all server code |

```mermaid
flowchart TD
  subgraph Client["Client-side modules"]
    CB[canvas/*]
    WF[workflows components]
    AUTHUI[auth components]
    CREDUI[credentials manager]
  end
  subgraph ServerOnly["Server-only modules"]
    SA[workflows/credentials/auth actions]
    ENG[engine]
    LIB[lib/prisma · lib/credentials · lib/redact · lib/ssrf]
    EXE[nodes/executors]
  end
  INN[modules/inngest]

  CB -->|run| SA
  CB -->|autosave| SA
  WF --> SA
  CREDUI --> SA
  SA --> LIB
  SA --> INN
  INN --> ENG --> EXE --> LIB
  ENG --> INN
```

**Dependency direction is one-way**: client → server actions → lib / engine → executors → lib. Engine and executors never import client modules. `lib/` never imports from `app/`.

### 5.3 Infrastructure and integration diagram

```mermaid
flowchart LR
  Internet(("Internet<br/>GitHub · Telegram · users")) -->|HTTPS webhooks| WH["app/api/webhooks/*"]
  WH -->|verify + dispatch| DB[(Neon Postgres)]
  WH -->|inngest.send| INN["Inngest<br/>(cloud or inngest-cli dev)"]
  INN -->|invoke over HTTP<br/>signed request| SERVE["app/api/inngest/route.ts<br/>maxDuration = 300"]
  SERVE --> ENGINE[LangGraph run]
  ENGINE -->|SQL| DB
  ENGINE -->|publish node-status| INN
  INN -->|WSS subscribe| Browser
  Browser -->|fallback poll| SNAP["GET /api/workflow/[id]/execution-snapshot"]
  SNAP --> DB
  ENGINE -->|HTTPS| LLM["LLM providers"]
  ENGINE -->|HTTPS| API["Telegram · GitHub · Notion · Google Calendar"]
  ENGINE -->|OAuth refresh<br/>optional| GOOG["oauth2.googleapis.com<br/>(GOOGLE_REFRESH_TOKEN)"]
```

Operational notes:

- **Inngest in dev** needs the dev server (`pnpm dlx inngest-cli dev` or the `inngest-cli` dependency) pointed at `http://localhost:3000/api/inngest`; [.env](.env) carries `INNGEST_DEV` locally (name only, value unstated here). Without it, `inngest.send` fails and `dispatchExecution` closes the `Execution` row as `ERROR` with an explanatory `data.error` ([app/modules/workflows/lib/dispatch-execution.ts:18-40](app/modules/workflows/lib/dispatch-execution.ts#L18)).
- **Inngest in prod** needs `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY`, which are absent from `.env.example` (see §19/§22).
- The webhook routes are deliberately **public** to the proxy (session gate does not apply; webhooks carry no cookies) and rely on per-node secrets + HMAC instead — verified working as coded, see §14.

### 5.4 Data-flow diagram — graph in, run out

```mermaid
flowchart LR
  A["User edits canvas<br/>XYFlow state"] -->|useAutosave<br/>1.5s debounce| B["serializeNodes/serializeEdges<br/>parse-graph.ts:70-78"]
  B -->|saveWorkflowGraph server action| C[("Workflow.nodes / edges<br/>JSONB")]
  C -->|getWorkflow → parseNodes| D["Redacted graph<br/>sent to editor"]
  C -->|fresh run: runWorkflow| E["parseWorkflowGraph"]
  E --> F["compileWorkflow<br/>StateGraph"]
  F --> G["invoke(item)"]
  G --> H["executeCanvasNode per step"]
  H -->|INSERT/UPDATE| I[("ExecutionStep rows")]
  I -->|SELECT for redaction| J["Executions UI<br/>execution-snapshot<br/>execution detail"]
  G -->|final item| K[("Execution.data / status")]
```

Every arrow crossing a trust boundary carries redacted data; the only hop that sees plaintext secrets is the executor inside the engine process.

### 5.5 Server cache and invalidation — the new read path

Dashboard reads no longer hit Postgres on every navigation. The diagram below shows the verified path: the session is resolved *before* the cached call, the cache key is a plain `userId`, and every mutation that changes what the list/stats show calls `updateTag` on the same tags.

```mermaid
flowchart LR
  subgraph Browser
    DASH["Dashboard / Executions / Credentials pages"]
  end
  subgraph Actions["Server actions (uncached shell)"]
    GA["getWorkflows / getWorkflowStats / getExecutions<br/>workflows/actions/index.ts:16/81/143"]
    CA["listWorkspaceCredentials<br/>credentials/actions/index.ts:11"]
    MUT["create · rename · delete · toggle · save · trigger · retry<br/>create/update/delete credential · use template"]
  end
  AUTH["requireAuth()<br/>auth/actions/index.ts:15"] --> GA
  AUTH --> CA
  AUTH --> MUT
  GA -->|userId| CQ["'use cache' cached-queries.ts:16/38/63<br/>cacheTag per user: workflows / stats / executions<br/>cacheLife('dashboard') = 30s stale / 300s expire"]
  CA -->|userId| CC["'use cache' credentials-cache.ts:9<br/>cacheTag per user: credentials"]
  CQ --> DB[("Neon Postgres")]
  CC --> DB
  MUT -->|updateTag workflows/stats/executions/credentials| CACHE["Next.js tag cache<br/>invalidated for that user only"]
  CACHE -.-> CQ
  CACHE -.-> CC
  CQ -->|redacted graph| DASH
  CC -->|metadata only| DASH
```

**Reading the diagram:** cache keys contain only `userId` — never the session cookie or headers — which is what makes the cached functions safe to prerender and share. `redactValue` still runs *inside* the cached workflow-list read ([cached-queries.ts:31-35](app/modules/workflows/lib/cached-queries.ts#L31)), so even a cache hit can only serialize a redacted graph. Mutations invalidate by tag rather than by `revalidatePath` alone; `revalidatePath("/")` is kept for the RSC shell, while `updateTag` handles the cached data. Details and trade-offs are in §17 (D16) and §22.11.

## 6. Application Components and Responsibilities

The app is organized into **three route groups** (`(auth)`, `(root)`, `(editor)`) and **feature modules** (`app/modules/*`). Components are React function components; most are client components (`"use client"`) because the product is interactive.

| Route | Component(s) | Responsibility |
|---|---|---|
| `/` (dashboard) | [app/(root)/page.tsx](app/(root)/page.tsx) | Auth-gated dashboard: stats strip (`StatValue` GSAP counters), `WorkflowList` (client-side search filter + table), `NewWorkflowButton`. `TopNav` + `DashboardRail` are mounted by the `(root)` layout, not the page. |
| `/workflows/[id]` | [app/(editor)/workflows/[id]/page.tsx](app/(editor)/workflows/[id]/page.tsx) → `WorkflowEditor` + `WorkflowBuilder` (with [app/(editor)/layout.tsx](app/(editor)/layout.tsx) as the chrome-free frame) | Loads redacted graph, renders its own `TopNav` (run toggle, activation switch, delete), mounts the canvas |
| `/executions` | [app/(root)/executions/page.tsx](app/(root)/executions/page.tsx) | Latest 25 runs across the workspace (`getExecutions` default limit) |
| `/executions/[id]` | [app/(root)/executions/[id]/page.tsx](app/(root)/executions/[id]/page.tsx) + `RetryExecutionButton` | Step timeline; redacted JSON IO per step; retry |
| `/templates` | [app/(root)/templates/page.tsx](app/(root)/templates/page.tsx) + `TemplateGallery` | 10 starter graphs; `UseTemplateButton` → `createWorkflowFromTemplate` |
| `/credentials` | [app/(root)/credentials/page.tsx](app/(root)/credentials/page.tsx) + `CredentialsClient` | Provider-first vault UI: pick a provider → paste its key → auto-filled executor field → save & test. List/test/delete AES-256-GCM credentials; values never round-trip |
| `/sign-in` | [app/(auth)/sign-in/page.tsx](app/(auth)/sign-in/page.tsx) + `SigninForm` | Email/password + OAuth; `requireUnAuth` gate; `safeCallbackURL` same-origin enforcement |

**Shared UI primitives actually used by the app** (of the 64 vendored ones; verified by import scan): `alert-dialog, avatar, badge, button, card, dialog, dropdown-menu, empty, input, label, mode-toggle, popover, select, separator, spinner, switch, table, textarea` — plus app-local `BrandMark`, `CopyButton`, `ModeToggle` (re-export of the ui primitive), `ThemeProvider`.

**Provider tree (client):** root layout → `ThemeProvider` → route group layout → page. On `/` and the other `(root)` pages, `TopNav` and `DashboardRail` come from the layout; `TopNav` derives breadcrumbs from `usePathname()` ([top-nav.tsx:36-55](app/modules/workflows/components/top-nav.tsx#L36)) unless the editor passes explicit ones. In the `(editor)` group, `ExecutionOverlayProvider` + `SaveStatusProvider` are scoped to the editor only ([workflow-editor.tsx:107-108](app/modules/workflows/components/workflow-editor.tsx#L107)); the provider now takes a `workflowId` prop so it can fetch the snapshot and mint a realtime token for that run.

**Data components vs presentational components:** pages and server actions own data access; everything under `components/` renders passed-in props. There is no client-side data fetching library — mutations are server actions, and the only client polling is the execution-snapshot fallback (§10.6).

## 7. Module-by-Module Documentation

Each entry: why the module exists · responsibility · key exports · upstream users · downstream dependencies.

### 7.1 `app/modules/auth` — sessions, gates, sign-in UI

**Why it exists:** every part of the product is per-user; this module is the only source of "who is calling".

- **`app/modules/auth/actions/index.ts`** — server actions, all wrapped around `auth.api.getSession`:
  - `getCurrentUser` ([:8](app/modules/auth/actions/index.ts#L8)) — `cache()`-deduplicated per request; returns `session?.user ?? null`.
  - `requireAuth` ([:15](app/modules/auth/actions/index.ts#L15)) — redirects to `/sign-in` when anonymous. Used by every other server action.
  - `requireUnAuth` ([:24](app/modules/auth/actions/index.ts#L24)) — inverse; used by the sign-in page.
  - `signIn` ([:32](app/modules/auth/actions/index.ts#L32)) — `disableRedirect: true` OAuth start; returns the provider URL (only caller: sign-in form's social buttons — actually the form calls `authClient.signIn.social` directly; this action is currently unconsumed by app code — see §22).
  - `signOut` ([:44](app/modules/auth/actions/index.ts#L44)) — server sign-out + **explicit deletion of six auth cookies** ([:51-59](app/modules/auth/actions/index.ts#L51)) because the proxy would otherwise keep believing a logged-out user is authenticated ("bounced the sign-in page back to `/` in a loop" — code comment). Ends with `redirect('/sign-in')`.
- **`app/modules/auth/components/sign-in-form.tsx`** — the whole sign-in/up card: GSAP-animated segmented control, error-summary focus management, per-field validation (name/email/password≥8/confirm), social buttons calling `authClient.signIn.social`, email submit calling `authClient.signIn/signUp.email`. Deliberately client-side; server action not needed because better-auth's client talks to `/api/auth/*`.
- **`app/modules/auth/components/user-button.tsx`** — avatar dropdown: account snapshot (initials, verified badge), copyable short user ID, sign-out via the `signOut` action.

**Depends on:** `@/lib/auth` (server), `@/lib/auth-client` (browser), `lib/prisma` (via lib/auth). **Consumed by:** virtually every page and action.

### 7.2 `app/modules/canvas` — the editor

The largest module by interaction complexity. Four sub-areas:

**`lib/`** — framework-free graph logic (unit-testable, reused server-side):
- [types.ts](app/modules/canvas/lib/types.ts) — `WorkflowNode`/`WorkflowEdge` (XYFlow generics), `WorkflowNodeData` (`label`, `nodeType`, `config: Record<string,string>`, `status?`), `WORKFLOW_NODE_TYPE = "workflow"`.
- [parse-graph.ts](app/modules/canvas/lib/parse-graph.ts) — `parseNodes`/`parseEdges` (validate + **strip ephemeral fields** `selected`/`measured`/`zIndex` — rows saved before autosave narrowed its diff could carry them), `parseWorkflowGraph` (engine's entry), `serializeNodes`/`serializeEdges` (canonical autosave comparison targets). Invalid entries are **dropped silently**, never thrown.
- [create-node.ts](app/modules/canvas/lib/create-node.ts#L4) — builds a `WorkflowNode` with `crypto.randomUUID()`; `ai` nodes default `config.provider = "openrouter"`.
- [edge-types.ts](app/modules/canvas/lib/edge-types.ts#L4) — deterministic-ish edge ids `edge-{source}-{target}-{sourceHandle}-{targetHandle}`.

**`hooks/`**:
- [use-autosave.ts](app/modules/canvas/hooks/use-autosave.ts#L17) — debounced (1.5 s) persistence; baseline on first run; saves only when the *canonical serialization* changed; flips `SaveStatus` via callback. Deliberately ignores XYFlow's ephemeral interaction state.
- [use-execution.ts](app/modules/canvas/hooks/use-execution.ts#L58) — `useExecutionRealtime`: subscribes to topic `node-status` on `execution:{id}` via `useRealtime`; token fetched from `/api/realtime-token?executionId=`; merges messages into overlay via `applyNodeStatus` ([:18](app/modules/canvas/hooks/use-execution.ts#L18)). Also exports `overlaysEqual` ([:36](app/modules/canvas/hooks/use-execution.ts#L36)), a structural comparator that returns the *same* overlay object when nothing changed so React can skip re-rendering every consumer.
- [use-execution-poll.ts](app/modules/canvas/hooks/use-execution-poll.ts#L23) — fallback poller: every 1200 ms fetches the snapshot route; merges; stops at terminal status; backs off to 2500 ms on errors; dormant while realtime status is `open`. Its merge now uses `overlaysEqual` to avoid no-op state updates ([:60](app/modules/canvas/hooks/use-execution-poll.ts#L60)).

**`components/`**:
- [workflow-builder.tsx](app/modules/canvas/components/workflow-builder.tsx#L41) — the orchestrator: holds `useNodesState`/`useEdgesState`, palette collapse (localStorage + `useSyncExternalStore`), `addNodeAtCenter` with cascade offset, render-time state reconciliation (selected node deleted → deselect; selection → reopen inspector; run finished → 5 s dismissible terminal chip), layout: palette | canvas (+status chips) | inspector.
- [canvas.tsx](app/modules/canvas/components/canvas.tsx#L39) — the `<ReactFlow>` surface: single `nodeTypes` map (`workflow` → `BaseNode`), single `edgeTypes` map (`workflow` → `WorkflowEdgeComponent`), drop handler for palette drags (`application/x-coralframe-node`), `deleteKeyCode="Backspace"`, minZoom .3 / maxZoom 1.75, minimap. New in the working tree: `defaultEdgeOptions` with library-native animated arrowheads ([:82-93](app/modules/canvas/components/canvas.tsx#L82)), explicit dotted `Background` colors, a `bg-canvas` surface, and a hydration-safe dark-mode check via `useSyncExternalStore` ([:21-25](app/modules/canvas/components/canvas.tsx#L21), [:41-54](app/modules/canvas/components/canvas.tsx#L41)) so server and first client render agree.
- [nodes/base-node.tsx](app/modules/canvas/components/nodes/base-node.tsx#L65) — the one node renderer: icon tile, label, live status glyph (lucide spinner/check/X + `cf-node-pop` animation), hover error tooltip, delete button, per-type source handles (IF: true/false; Switch: one per case + `default`; else registry outputs), target handle hidden for triggers.
- [node-config-panel.tsx](app/modules/canvas/components/node-config-panel.tsx#L42) — the inspector: registry-driven form fields, credential dropdown grouped into **"This workflow"** and **"Workspace (all workflows)"** (filters AI providers for AI nodes), an **"+ Add for this workflow"** button that opens `QuickCredentialDialog` and auto-selects the new key, secret fields become read-only "Provided by credential" when a `credentialId` is set, `{{field}}` token picker fed by **upstream** sample fields, run-error banner from the overlay.
- [execution-context.tsx](app/modules/canvas/components/execution-context.tsx#L37) — `ExecutionOverlayProvider(workflowId)`: owns `executionId` + overlay map; merges realtime + poll; **adopts the latest run on mount** (mid-run refresh survival); `startRun` calls `triggerWorkflow`. The mount fetch deliberately uses a `cancelled` flag instead of `AbortController` — aborting produced an `AbortError` that the dev overlay reported as an unhandled rejection ([:70-103](app/modules/canvas/components/execution-context.tsx#L70)). `useExecutionOverlay` falls back to an inert overlay outside the provider.
- [save-status-context.tsx](app/modules/canvas/components/save-status-context.tsx) / [save-indicator.tsx](app/modules/canvas/components/save-indicator.tsx) — `idle → saving → saved | error` bridge between autosave and the nav pill.
- [node-palette.tsx](app/modules/canvas/components/node-palette.tsx) — searchable, categorized (trigger/transform/AI/action) draggable step library; collapses to a 64 px rail; state persisted in `localStorage` (`coralframe:palette-collapsed`).
- [field-picker.tsx](app/modules/canvas/components/field-picker.tsx), [canvas-empty-state.tsx](app/modules/canvas/components/canvas-empty-state.tsx) — `{{token}}` inserter; empty canvas hero.
- [run-workflow-button.tsx](app/modules/canvas/components/run-workflow-button.tsx) — **dead file**: contains only `"use client"`; no component, no imports (see §22).
- [edges/workflow-edge.tsx](app/modules/canvas/components/edges/workflow-edge.tsx) — **now deliberately thin**: a thin wrapper over XYFlow's stock `BezierEdge` with `strokeDasharray: "5 6"` ([:16-18](app/modules/canvas/components/edges/workflow-edge.tsx#L16)). The previous custom `getSmoothStepPath` renderer, status-derived colors (amber active / emerald done / destructive error), marching-dot overlay and branch-label pill were removed in the working tree. Selection, dragging and theming are delegated to XYFlow's own CSS variables (`--xy-edge-stroke*`, set in [globals.css](app/globals.css)); the animated arrow marker comes from `defaultEdgeOptions` in `canvas.tsx`. **Live run status is therefore shown on nodes only, not on edges** — see §22.11.

### 7.3 `app/modules/nodes` — registry + executors

**`app/modules/nodes/lib/index.ts`** — the single source of truth for "what steps exist" ([:36](app/modules/nodes/lib/index.ts#L36)): `NODE_TYPES` (13 entries — see table in §8.7), `getNode`, `getConfigField`, `getSampleFields`, `CATEGORY_ACCENT`, plus unused aliases `NODE_REGISTRY`/`getNodeDefinition` ([:254-256](app/modules/nodes/lib/index.ts#L254)).

**`app/modules/nodes/components/node-icon.tsx`** + **`node-tile.tsx`** — Lucide glyphs per node type + brand tiles (Simple Icons: Telegram/GitHub/Notion/Google Calendar with official colors) rendered at xs–lg sizes.

**`executors/`** — the runtime half of the registry. `runNode` ([executors/index.ts:55](app/modules/nodes/executors/index.ts#L55)) dispatches by `node.data.nodeType`; unknown types throw (fail-closed, no silent passthrough):

| Node type | Executor | Behavior summary |
|---|---|---|
| `manual-trigger` | `manualTrigger` | Parses configured `testJson` object as the payload; blank → `{}`; invalid → step error |
| `webhook-trigger` / `telegram-trigger` / `github-trigger` | `triggerExecutor` | Identity: pass the ingress payload through |
| `http-request` | `httpRequest` | Method allowlist, interpolated URL, JSON-parsed headers, SSRF-safe fetch, `{status, body, headers}` envelope **replaces** payload; non-2xx → step error with 200-char body excerpt |
| `if` | `ifExecutor` | Interpolates condition, finds first known operator, numeric-aware comparison, `branch` = `true`/`false` |
| `switch` | `switchExecutor` | Exact-match routed `branch`, else `default` |
| `set-field` | `setField` | `field: value` lines, `#` comments, dot-path nesting, `{{tokens}}` interpolated; merged over incoming item |
| `ai` | `aiExecutor` | Provider key resolution (credential → inline → env), LangChain chat model invoke, `{...item, response}` |
| `telegram-send` | `telegramSend` | Bot API `sendMessage`; output `{ok, message_id, chat_id, text}` merged into item |
| `github-create-issue` | `githubCreateIssue` | `owner/repo` parsing (accepts https URL or `owner/name`), POST issue |
| `notion-create-page` | `notionCreatePage` | POST `/v1/pages` with `Name` title property only (minimal) |
| `google-calendar-event` | `googleCalendarEvent` | Token: explicit → credential → env refresh-token exchange (`lib/google-oauth.ts`); validates RFC3339 start/end |

### 7.4 `app/modules/engine` — from JSON to a running graph

- **[state.ts](app/modules/engine/lib/state.ts#L8)** — LangGraph `Annotation.Root`: channels `item` (incoming payload; later wins), `branch` (edge routing key; later wins), `nodeResults` (merged map of per-node outcomes).
- **[compile-workflow.ts](app/modules/engine/lib/compile-workflow.ts#L20)** — finds the trigger (first node whose type is in `TRIGGER_TYPES`), registers **all** nodes in one `addNode(actions)` call (so the node-name union infers as `string`, not `never` — code comment), wires `START → trigger`, conditional edges for `if`/`switch` (branch value → path map from `edge.sourceHandle ?? edge.data?.branch ?? "default"`), plain edges otherwise, and any node without outgoing edges → `END`.
- **[execute-node.ts](app/modules/engine/lib/execute-node.ts#L24)** — `executeCanvasNode`: creates the `ExecutionStep` (RUNNING) → publishes realtime → runs `runNode` → closes step (SUCCESS with sanitized output / ERROR with message truncated to 1000 chars) → returns LangGraph partial state. Any throw fails the whole run.
- **[run-workflow.ts](app/modules/engine/lib/run-workflow.ts#L14)** — loads execution + workflow, parses the graph, compiles, `app.invoke({item: sanitized execution.data …})`, marks `Execution` SUCCESS (storing final item in `data`) or ERROR, and rethrows so Inngest sees the failure.
- **[template.ts](app/modules/engine/lib/template.ts#L1)** — `interpolate("{{a.b}}", item)`: dot-path walk, arrays by index, missing → `""`. Deliberately not an expression evaluator.
- Postgres-JSON hardening (`sanitizeForJson`, duplicated in both engine files): strips U+0000 and lone surrogates so binary-ish payloads can't blow up JSONB writes.

### 7.5 `app/modules/inngest` — events, functions, realtime

- [client.ts](app/modules/inngest/client.ts) — `new Inngest({ id: "coralframe" })`.
- [events.ts](app/modules/inngest/events.ts#L4) — typed event `workflow/triggered`: `{ workflowId, executionId, trigger, input? }`.
- [functions/execute-workflow.ts](app/modules/inngest/functions/execute-workflow.ts#L5) — `inngest.createFunction({id: "execute-workflow", triggers: [workflowTriggered]}, …)` → `step.run("run-workflow", () => runWorkflow(executionId))`.
- [functions/index.ts](app/modules/inngest/functions/index.ts) — barrel; consumed by the serve route.
- [realtime/channels.ts](app/modules/inngest/realtime/channels.ts#L4) — `executionChannel({executionId})` → name `execution:{id}`, one topic `node-status` with a static schema `{nodeId, status: "running"|"success"|"error", output?, error?}`.
- [realtime/publish-node-status.ts](app/modules/inngest/realtime/publish-node-status.ts#L11) — best-effort publish; **failures are swallowed with `console.warn`** — realtime is enhancement, not source of truth.
- [app/api/inngest/route.ts](app/api/inngest/route.ts#L6) — `serve({client, functions: [executeWorkflow]})`, `maxDuration = 300`.

### 7.6 `app/modules/workflows` — server actions + dashboard

**[actions/index.ts](app/modules/workflows/actions/index.ts)** — every mutation/query the UI uses. Pattern: `requireAuth()` → owner-scoped Prisma query or cached read → `redactValue` on graph/IO for any data that leaves the server:
- Queries: `getWorkflows` ([:16](app/modules/workflows/actions/index.ts#L16), with last execution; now delegates to the cached, redacting `getWorkflowsByUserId`), `getWorkflow` ([:22](app/modules/workflows/actions/index.ts#L22)), `getWorkflowStats` ([:81](app/modules/workflows/actions/index.ts#L81), cached), `getExecutions` ([:143](app/modules/workflows/actions/index.ts#L143), cached, default 25), `getExecution` ([:149](app/modules/workflows/actions/index.ts#L149), redacted steps + retries).
- Mutations: `createWorkflow` ([:42](app/modules/workflows/actions/index.ts#L42), redirects into editor), `renameWorkflow` ([:53](app/modules/workflows/actions/index.ts#L53)), `deleteWorkflow` ([:69](app/modules/workflows/actions/index.ts#L69)), `toggleActive` ([:107](app/modules/workflows/actions/index.ts#L107)), `saveWorkflowGraph` ([:86](app/modules/workflows/actions/index.ts#L86)); all use `updateMany`/`deleteMany` scoped to `{id, userId}` and now invalidate the per-user tag cache with `updateTag` (see §5.5).
- `triggerWorkflow` ([:125](app/modules/workflows/actions/index.ts#L125)) → `dispatchExecution(workflowId, "MANUAL")`; `retryExecution` ([:178](app/modules/workflows/actions/index.ts#L178)) → dispatch with the stored `execution.data` + original trigger, **linked via `retryOfId`** (self-FK), then redirect to the new run. Both invalidate `executions`/`stats` tags.

**[lib/cached-queries.ts](app/modules/workflows/lib/cached-queries.ts)** *(new, untracked)* — the server cache layer. `getWorkflowsByUserId` ([:16](app/modules/workflows/lib/cached-queries.ts#L16)) and `getWorkflowStatsByUserId` ([:38](app/modules/workflows/lib/cached-queries.ts#L38)) mirror the old action queries but are keyed only by `userId`, tagged, and cached with `cacheLife("dashboard")`; the workflow list redacts `nodes`/`edges` **inside** the cached function ([:31-35](app/modules/workflows/lib/cached-queries.ts#L31)). `getExecutionsByUserId` ([:63](app/modules/workflows/lib/cached-queries.ts#L63)) selects only non-secret metadata (`id`, `status`, `trigger`, timestamps, `retryOfId`, workflow id/name), so no redaction is needed.

**[lib/dispatch-execution.ts](app/modules/workflows/lib/dispatch-execution.ts#L13)** — creates `Execution(RUNNING)` **then** `inngest.send`; on send failure closes it `ERROR` with a human hint and returns `{error}` (never throws) — callers translate to 502/UI error.

**[lib/webhook.ts](app/modules/workflows/lib/webhook.ts)** — the ingress toolkit: `safeEqual` (length-then-`timingSafeEqual`), `sign256` (HMAC-SHA256 hex, `sha256=`-prefixed), `readJsonBody` (256 KB cap → `"Webhook body too large"`), `checkRateLimit` (fixed-window 120/min, per key, in-memory), `headerMap`/`queryMap` (secret-stripping header whitelist), `webhookItem` (canonical `{body, headers, query}`), `findTriggerNode`.

**Components:** `workflow-list` (search + empty states), `workflow-row` (toggle, delete confirm, last-run badge), `workflow-editor` (nav shell: run button, activation `Switch` with `useOptimistic`, delete dialog), `top-nav`, `dashboard-rail` (icon nav: Workflows/Templates/Executions/Credentials), `rename-workflow` (inline edit, optimistic), `new-workflow-button` (dialog → server action), `stat-value` (GSAP count-up).

### 7.7 `app/modules/credentials` — the vault

- **`app/modules/credentials/actions/index.ts`** — `listWorkspaceCredentials(workflowId?)` ([:11](app/modules/credentials/actions/index.ts#L11), reads through `listCredentialsCached`; with an id it returns workspace keys **plus** that workflow's own keys), `createWorkspaceCredential(name, provider, payload, workflowId?)` ([:16](app/modules/credentials/actions/index.ts#L16), trims, drops empty key/values, requires ≥1 secret, verifies workflow ownership before creating a scoped row), `updateWorkspaceCredential` ([:43](app/modules/credentials/actions/index.ts#L43), partial re-encrypt), `deleteWorkspaceCredential` ([:58](app/modules/credentials/actions/index.ts#L58), deleteMany scoped to owner), `testWorkspaceCredential` ([:66](app/modules/credentials/actions/index.ts#L66), thin wrapper over `lib/credential-validation.ts` — **now wired to the UI**), `redactWorkflowGraph` ([:72](app/modules/credentials/actions/index.ts#L72), helper; unused — see §22). Every write invalidates `credentials:{userId}` with `updateTag`. `lib/credentials-cache.ts` (new) is the cached listing wrapper. Provider metadata (labels, canonical field, placeholder, token-shape detection) lives in [`app/modules/credentials/lib/providers.ts`](app/modules/credentials/lib/providers.ts); [`quick-credential-dialog.tsx`](app/modules/credentials/components/quick-credential-dialog.tsx) is the inline scoped-credential form used from the node inspector.
- **`app/modules/credentials/components/credentials-manager.tsx`** — `CredentialsClient`: list (metadata only), **guided create dialog** (friendly provider picker that auto-fills the executor field name and a suggested label, show/hide secret input, provider-specific hint/placeholder, "advanced" override for the field key, a summary line, and advisory warnings when the pasted token shape or the label disagrees with the selected provider — with one-click "Switch to GitHub/OpenRouter/…"), save & auto-test, delete confirmation. The value input is `type="password"`; **the value is never rendered back**. See §24 W27.

### 7.8 `app/modules/openrouter` — model catalogue

- **`app/modules/openrouter/lib/catalogue.ts`** ([:46](app/modules/openrouter/lib/catalogue.ts#L46)) — server-only fetch of `https://openrouter.ai/api/v1/models` (public); 5-minute module-level cache; on failure serves stale with `stale: true`, else error. Free models first, newest first.
- **`app/modules/openrouter/actions/index.ts`** — `getOpenRouterCatalogue` (auth-gated).
- **`app/modules/openrouter/components/openrouter-model-select.tsx`** — searchable/ filterable (all/free/paid) popover picker; degrades offline with retry; used by the AI node's `model` field (openrouter provider only).

### 7.9 `app/modules/templates` — starter graphs

- **`app/modules/templates/lib/templates.ts`** ([:52](app/modules/templates/lib/templates.ts#L52)) — 10 templates (GitHub→AI→Telegram, issue triage, webhook→AI→issue/Telegram, digest, Notion capture, changelog, supervisor patterns, IF fan-out, Switch router). Built with the same `getNode` registry; ids are static.
- **`app/modules/templates/actions/index.ts`** ([:14](app/modules/templates/actions/index.ts#L14)) — `createWorkflowFromTemplate`: copies template nodes/edges verbatim into a new `Workflow` row (owner-scoped), redirects to the editor. Template content is compiled into the app, never taken from the request.
- **Components:** `template-gallery` (tabs + search + cards), `use-template-button` (instantiate + redirect).

### 7.10 `lib/` — server-side foundation

| File | Exports | Role |
|---|---|---|
| [prisma.ts](lib/prisma.ts) | `prisma` | Singleton `PrismaClient` over `@prisma/adapter-pg` (`PrismaPg`) on pooled `DATABASE_URL`; cached on `globalThis` in dev to survive HMR |
| [auth.ts](lib/auth.ts) | `auth` | better-auth instance; Prisma adapter; `session.cookieCache` (5 min); email+password; GitHub/Google with placeholder fallbacks |
| [auth-client.ts](lib/auth-client.ts) | `authClient`, `signIn`, `signUp`, `useSession`, `signOut` | Browser better-auth client; baseURL from `window.location.origin` |
| [credentials.ts](lib/credentials.ts) | `encryptCredential`, `decryptCredential`, `listCredentials`, `createCredential`, `updateCredential`, `deleteCredential`, `resolveCredential`, `resolveConfigSecret`, `getEncryptionKey` | AES-256-GCM vault; see §8.5 |
| [redact.ts](lib/redact.ts) | `redactValue`, `redactGraph` (unused), `redactJson` | Recursive masking of secret-shaped keys/values; depth cap 12 |
| [ssrf.ts](lib/ssrf.ts) | `checkUrlSafety`, `safeFetch` | SSRF guard + per-hop redirect re-validation; see §8.6 |
| [google-oauth.ts](lib/google-oauth.ts) | `refreshGoogleAccessToken` | Refresh-token → access-token exchange (10 s timeout) |
| [credential-validation.ts](lib/credential-validation.ts) | `testCredential` (server action) | Owner-scoped "Test" button backend: decrypts the payload server-side then pings each provider's lightest read endpoint (GitHub `/user`, Notion `/users/me`, Telegram `getMe`, OpenRouter `/credits`, OpenAI `/models`, Anthropic `/models`, Google `models`, Google Calendar refresh+calendarList). Never returns secret material. **Now wired**: called by `testWorkspaceCredential` ([credentials/actions:66](app/modules/credentials/actions/index.ts#L66)) from the manager's Test button ([credentials-manager.tsx:121-128](app/modules/credentials/components/credentials-manager.tsx#L121)) |
| [credentials-cache.ts](lib/credentials-cache.ts) *(new)* | `listCredentialsCached` | `"use cache"` wrapper over `listCredentials`, tagged `credentials:{userId}`, `cacheLife("dashboard")`; keeps the cache-free vault module directly testable |
| [highlighter.tsx](lib/highlighter.tsx) | `loadHighlighter`, `highlightCode` | Shiki wrapper — **unused by app code** (see §22) |
| [utils.ts](lib/utils.ts) | `cn` | Re-exports `cn` from the `cn` package |

### 7.11 Special files at the root

- **[proxy.ts](proxy.ts)** — Next.js 16 Proxy (formerly middleware). Regex-gated session-cookie check for `/`, `/dashboard*`, `/settings*`, `/profile*`, `/admin*` + security headers on every matched response. **Measured behavior: it matches almost nothing in this app** (see §14.4 and §22.1 — this is the single most surprising finding of the analysis).
- **`generated/prisma/`** — Prisma 7 `prisma-client` output (gitignored). `lib/prisma.ts` imports from here, not from `@prisma/client`.
- **`.env` / `.env.bak`** — local secrets, gitignored (`.env*` pattern). Only names are documented here (§19).
- **`skills-lock.json`, `.agents/`, `.claude/`, `.codex/`, `.opencode/`, `.windsurf/`** — AI coding-agent tooling; explicitly gitignored, not part of the product.

## 8. Function and Class Documentation

### 8.1 `compileWorkflow` — graph compilation, block by block

[app/modules/engine/lib/compile-workflow.ts:20-62](app/modules/engine/lib/compile-workflow.ts#L20)

```ts
export function compileWorkflow(
    nodes: WorkflowNode[],
    edges: WorkflowEdge[],
    executionId: string,
    userId: string,
) {
    const trigger = findTrigger(nodes);
    if (!trigger) throw new Error("Workflow need a trigger node")
```

The function signature tells you the trust model immediately: it needs the parsed graph, the `executionId` (for step bookkeeping), and `userId` (for credential resolution). First line: find the trigger — `nodes.find(n => TRIGGER_TYPES.includes(n.data.nodeType))` ([:14](app/modules/engine/lib/compile-workflow.ts#L14)). Only the four trigger node types qualify. If there is none, compilation fails and `runWorkflow` marks the execution `ERROR` — there is no half-run.

```ts
    const actions: Record<string, (state) => Promise<Partial<WorkflowStateType>>> = {};
    for (const node of nodes) {
        actions[node.id] = async (state) => executeCanvasNode(state, node, executionId, userId);
    }
    const graph = new StateGraph(WorkflowState).addNode(actions);
```

Every node — trigger or not — becomes a no-argument closure over its own `executeCanvasNode`. Why one `addNode` call instead of chained `.addNode()`s: the comment at [:33-35](app/modules/engine/lib/compile-workflow.ts#L33) explains that chaining would leave the node-name union as `never`, which would make `addEdge(START, trigger.id)` a type error. Single call → union infers as `string`.

```ts
    graph.addEdge(START, trigger.id);
    const conditionalSources = new Set<string>();
    for (const node of nodes) {
        if (!CONDITIONAL_TYPES.has(node.data.nodeType)) continue;
        const outgoing = edges.filter((edge) => edge.source === node.id);
        const pathMap: Record<string, string> = {};
        for (const edge of outgoing) {
            const branch = edge.sourceHandle ?? edge.data?.branch ?? "default";
            pathMap[branch] = edge.target;
        }
        graph.addConditionalEdges(node.id, (state) => state.branch || "false", pathMap)
        conditionalSources.add(node.id);
    }
```

Conditional nodes (`if`, `switch`) are special: each outgoing edge's `sourceHandle` (the IF/Switch handle id: `true`, `false`, or a case label) becomes the routing key. LangGraph evaluates the router function — `state.branch || "false"` — and follows `pathMap[branch]`. Note the asymmetry: `if` without an explicit "false" edge keys off `"false"`, matching the executor's `branch: result ? "true" : "false"` exactly. If a branch has no edge, LangGraph routes to that key's (missing) mapping — i.e., the run silently takes no branch and ends at END via the missing-outgoing rule below. (LangGraph throws on an unknown path key mapped to undefined; treat unmapped branches as terminal.)

```ts
    for (const edge of edges) {
        if (conditionalSources.has(edge.source)) continue;
        graph.addEdge(edge.source, edge.target)
    }
    for (const node of nodes) {
        const hasOutgoing = edges.some((edge) => edge.source === node.id);
        if (!hasOutgoing) graph.addEdge(node.id, END)
    }
    return graph.compile()
```

Plain edges become static edges; conditional sources are skipped because their routing is handled by `addConditionalEdges`. Terminals (no outgoing edges) connect to `END`. **Cycles are permitted** — nothing prevents a workflow that loops back forever; each pass creates fresh step rows. LangGraph has no step budget here (see §22).

**Error handling:** `graph.compile()` itself throws on malformed input (e.g., dangling edge targets, duplicate conditional keys). That propagates to `runWorkflow`'s catch → `ERROR`.

### 8.2 `executeCanvasNode` — the unit of execution

[app/modules/engine/lib/execute-node.ts:24-72](app/modules/engine/lib/execute-node.ts#L24)

```ts
    const input = (state.item ?? {}) as Record<string, unknown>;
    const step = await prisma.executionStep.create({ ... status: "RUNNING", error: "", startedAt });
    await publishNodeStatus(executionId, { nodeId: node.id, status: "running" });
```

1. Snapshot the incoming payload — note this **shares the object reference** with `state.item` (no clone). Executors mutate `next = { ...item }` (shallow copies) rather than the input itself, so the next node sees a *copy-on-write* view.
2. Create the step row **before** running anything, with `error: ""` (required by schema — `error String` is non-nullable).
3. Announce `running` — realtime is fire-and-forget; a missing Inngest dev server only logs a warning.

```ts
    try {
        const result = await runNode({ node, item: input, executionId, userId });
        const output = result.output ?? result.item ?? {};
        const nextItem = (result.item ?? input) as Record<string, unknown>;
        await prisma.executionStep.update({ where: { id: step.id }, data: {
            status: "SUCCESS", output: sanitizeForJson(output) as never, finishedAt } });
        await publishNodeStatus(executionId, { nodeId: node.id, status: "success", output });
        return { item: nextItem, branch: result.branch ?? state.branch, nodeResults: { ... } };
    } catch (error) {
        ...status: "ERROR", error: message.slice(0, 1000)...   // truncated, DB-safe
        await publishNodeStatus(executionId, { nodeId: node.id, status: "error", error: message });
        throw error;   // fail the whole run
    }
```

Key subtleties:

- `branch: result.branch ?? state.branch` — a non-conditional node preserves the incoming branch key. This is what lets an IF node route *through* a chain of action nodes: the branch value set at the IF node flows until an END. (Worth noting: downstream action nodes can technically overwrite `branch` if they return one — none do.)
- `nodeResults` merges `{ ...state.nodeResults, [node.id]: {status, output} }` — the full run's per-node outputs are accumulated in the final LangGraph state, though `runWorkflow` only persists `result.item` into `Execution.data` — **nodeResults are not stored on the execution row**; per-node IO lives exclusively on `ExecutionStep`.
- `sanitizeForJson` ([:11-19](app/modules/engine/lib/execute-node.ts#L11)) strips NUL and lone surrogates (Postgres `json` rejects them) before every JSONB write.
- Any executor throw → step row marked `ERROR` with a truncated message → `throw` → LangGraph aborts → `runWorkflow`'s catch marks `Execution` `ERROR`. Partial progress remains inspectable via steps.

### 8.3 `runWorkflow` — the Inngest entry point

[app/modules/engine/lib/run-workflow.ts:14-46](app/modules/engine/lib/run-workflow.ts#L14)

1. `prisma.execution.findUniqueOrThrow({ include: { workflow: true } })` — the workflow is loaded **fresh at run time**, so mid-run edits apply to the next run, not this one. Actually since `app.invoke` happens microseconds later, "mid-run" mostly means: whatever was committed when the function reached the DB.
2. `parseWorkflowGraph(workflow.nodes, workflow.edges)` — stored JSON → typed graph; invalid fragments silently dropped.
3. `compileWorkflow(...)` then `app.invoke({ item: execution.data ?? {}, branch: "", nodeResults: {} })` — the original trigger payload is the run's seed. A manual run seeded with the retry button's `execution.data` re-feeds the original input.
4. On success: `Execution.status = SUCCESS`, `finishedAt`, `data` ← final item. On failure: `ERROR` + rethrow (Inngest records the failure; `execute-workflow` step fails).

### 8.4 Server actions — workflows

All in [app/modules/workflows/actions/index.ts](app/modules/workflows/actions/index.ts). Pattern: `requireAuth()` → owner-scoped Prisma query *or* cached read keyed by `userId` → `redactValue` on any graph/IO leaving the server → `updateTag` on writes. Line numbers below are for the **current working tree** (they differ from `HEAD` because the cache layer was inserted).

| Function | Line | Notes |
|---|---|---|
| `getWorkflows` | [:16](app/modules/workflows/actions/index.ts#L16) | Delegates to cached `getWorkflowsByUserId` (last `Execution` take:1; redacted inside the cache) |
| `getWorkflow(id)` | [:22](app/modules/workflows/actions/index.ts#L22) | `findFirst` scoped `{id, userId}` — cross-user access returns null → 404 page |
| `createWorkflow(name?)` | [:42](app/modules/workflows/actions/index.ts#L42) | `create` → `revalidatePath("/")` + `updateTag(workflows\|stats)` → `redirect('/workflows/{id}')` (NEXT_REDIRECT is not an error) |
| `renameWorkflow` | [:53](app/modules/workflows/actions/index.ts#L53) | `updateMany` scoped; `ok:false` on throw; empty name → `"untitled workflow"`; invalidates `workflows:{userId}` |
| `deleteWorkflow` | [:69](app/modules/workflows/actions/index.ts#L69) | `deleteMany` scoped; invalidates `workflows`/`stats`; redirects home |
| `getWorkflowStats` | [:81](app/modules/workflows/actions/index.ts#L81) | Cached `getWorkflowStatsByUserId`; two `groupBy`s in `Promise.all`, 7-day window |
| `saveWorkflowGraph` | [:86](app/modules/workflows/actions/index.ts#L86) | `updateMany({id, userId})`; data cast `as never` (JSONB); logs errors → `{ok:false}`; invalidates `workflows:{userId}` |
| `toggleActive` | [:107](app/modules/workflows/actions/index.ts#L107) | Boolean flag only — **no side effects** (webhooks resolve `active` at dispatch); invalidates `workflows`/`stats` |
| `triggerWorkflow` | [:125](app/modules/workflows/actions/index.ts#L125) | Manual run; throws if workflow missing; invalidates `executions`/`stats`; returns `executionId` |
| `getExecutions(limit=25)` | [:143](app/modules/workflows/actions/index.ts#L143) | Cached `getExecutionsByUserId`; metadata-only select |
| `getExecution(id)` | [:149](app/modules/workflows/actions/index.ts#L149) | Scoped; redacted `data`, steps and `error`; returns `retries` |
| `retryExecution` | [:178](app/modules/workflows/actions/index.ts#L178) | Re-dispatch with stored `execution.data` + original trigger; links chain via `retryOfId`; invalidates `executions`/`stats`; redirect to new run |

**`dispatchExecution`** ([dispatch-execution.ts](app/modules/workflows/lib/dispatch-execution.ts)) — the single funnel every run passes through:

```
create Execution(status: RUNNING, retryOfId: retryOfId ?? undefined)
try   inngest.send(workflowTriggered.create({workflowId, executionId, trigger, input}))
      → { executionId }
catch → update Execution { status: ERROR, finishedAt: now, data: { error: "Execution transport unreachable …" } }
      → { error: "Couldn't start the run — is the Inngest dev server running?" }
```

Why return an object instead of throwing: webhook callers need to translate failure into 502; the manual-run UI catches and shows the message; neither wants an unhandled exception. The row is never left RUNNING (fail-closed).

### 8.5 Credentials — encrypt, decrypt, resolve

[lib/credentials.ts](lib/credentials.ts)

**Key handling** — `getEncryptionKey` ([:19-39](lib/credentials.ts#L19)): reads `CREDENTIALS_ENCRYPTION_KEY`; accepts a 64-char hex string, 32-byte base64, else **SHA-256-hashes whatever you gave it** (a deliberate passphrase fallback). The derived key is cached module-locally (`cachedKey`). Missing → throws with the fix instructions in the message.

**Encryption** — `encryptCredential` ([:43-52](lib/credentials.ts#L43)): random 12-byte IV; AES-256-GCM; layout `iv || tag || ciphertext` as one `Bytes` blob. Random IV ⇒ identical payloads encrypt differently (test asserts this).

**Decryption** — `decryptCredential` ([:54-70](lib/credentials.ts#L54)): length sanity check (≥29 B) → split iv/tag/ct → GCM verify → JSON.parse → must be a plain object (not array/null) else throw.

**CRUD** — `listCredentials`/`createCredential`/`updateCredential`/`deleteCredential` ([:85](lib/credentials.ts#L85)/[:93](lib/credentials.ts#L93)/[:106](lib/credentials.ts#L106)/[:125](lib/credentials.ts#L125)): all owner-scoped (`userId` in `where`), selects exclude `encryptedData` (metadata only). `listCredentials(userId, workflowId?)` includes workspace keys plus the given workflow's keys; `createCredential(..., workflowId?)` verifies the workflow belongs to the user before storing a scoped row. `updateCredential` re-encrypts only when `payload` provided; `deleteCredential` uses `deleteMany` (returns bool) — never throws on missing row.

**Resolution at run time** — `resolveCredential` ([:135-148](lib/credentials.ts#L135)): owner-scoped `findFirst`, narrowed by `OR: [{workflowId: null}, {workflowId}]` when the engine passes a workflow id; throws `"Credential not found for this workflow or workspace"` if absent, foreign, or belonging to a different workflow. Decrypted payloads **must not** leave the server.

**Field fallback ladder** — `resolveConfigSecret` ([:147-162](lib/credentials.ts#L147)):

```
if (config.credentialId) → resolveCredential → payload[field] ?? payload.apiKey ?? payload.token ?? payload.secret ?? payload.password
else                     → raw config[field] (trimmed string) or ""
```

The fallback ladder is why one AI credential can back all providers (`apiKey`) and a Telegram credential can use any key name. Missing values resolve to `""` for raw fields (callers validate), but a referenced credential missing the field throws.

### 8.6 SSRF guard and redaction

**`checkUrlSafety(rawUrl)`** ([lib/ssrf.ts:70-113](lib/ssrf.ts#L70)) — decision pipeline: parse URL → protocol must be http/https → hostname normalization → blocklist (`metadata.google.internal`, AWS/GCP/Azure metadata IPs, `localhost`, `host.docker.internal`, K8s/Consul/Vault/Nomid defaults) → IP-literal fast path → **DNS resolution with every answer checked** (defeats rebind-to-private). IPv4 rules: `0/8`, `10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `100.64/10`, `192.0.2/24`, `198.18/15`, `≥224/8`. IPv6: `::1`, `::`, `fc00::/7`, `fe80::/10`, `::ffff:`-mapped v4. Unparseable/unresolved → deny.

**`safeFetch(url, init, signal?)`** ([lib/ssrf.ts:121-164](lib/ssrf.ts#L121)) — follows at most **5 redirects**, re-running `checkUrlSafety` on every hop (so a public URL can't 302 to an internal one), `redirect: "manual"`, default `AbortSignal.timeout(15_000)`. Returns the raw `Response`; callers decide non-2xx semantics.

**Residual risk [Impl]:** the DNS answer is checked, but Node's `fetch` re-resolves at connect time — a fast-flip DNS can theoretically still land on a private address (TOCTOU rebinding). Also, `userinfo` in the URL (`http://u:p@host`) is not stripped before fetch. Both are documented here as hardening opportunities, not known exploits (§22).

**`redactValue(value, depth=0)`** ([lib/redact.ts:20-41](lib/redact.ts#L20)) — key-based primary defense (`SENSITIVE_KEY` regex: `secret|token|password|api[-_]?key|authorization|credential|bot[-_]?token|client[-_]?secret|access[-_]?token|refresh[-_]?token|id[-_]?token|private[-_]?key|webhook[-_]?secret|hub[-_]?signature`), value-based backstop for known token shapes (`sk-…`, `ghp_…`, `Bearer …`, `sk-or-…`, `AIza…`, Slack `xox…`). Plain objects recurse (depth cap 12), arrays recurse, everything else passes through. The `REDACTED` marker is a fixed mask string (see [lib/redact.ts:7](lib/redact.ts#L7)); `redactValue(7) === 7`, primitives untouched. Note: the mask is **not** key-specific, so redacted output is indistinguishable from a genuinely blank value except by key context.

Applied at: workflow retrieval (`getWorkflows`, `getWorkflow`), execution retrieval (`getExecution`, snapshot route), and wherever `redactValue` appears in §7.10. **Verified:** nothing in client bundles receives an unredacted graph — the server always slices before serializing.

### 8.7 The node registry — data, not code

[app/modules/nodes/lib/index.ts](app/modules/nodes/lib/index.ts) exports `NODE_TYPES: NodeType[]`. Full inventory (accent = tile tint; `isTrigger` hides the target handle):

| type | category | label | outputs | branch handles |
|---|---|---|---|---|
| `manual-trigger` | trigger | Manual Trigger | `out` (Payload) | — |
| `webhook-trigger` | trigger | Webhook Trigger | `out` | — |
| `telegram-trigger` | trigger | Telegram Trigger | `out` | — |
| `github-trigger` | trigger | GitHub Trigger | `out` | — |
| `set-field` | transform | Set Fields | `out` | — |
| `if` | transform | IF | `true`, `false` | True/False |
| `switch` | transform | Switch | (dynamic: one per case line) + `default` | case ids + Default |
| `http-request` | action | HTTP Request | `out` (Response) | — |
| `ai` | ai | LLM | `out` (Output) | — |
| `telegram-send` | action | Telegram Send | `out` | — |
| `github-create-issue` | action | GitHub Create Issue | `out` | — |
| `notion-create-page` | action | Notion Create Page | `out` | — |
| `google-calendar-event` | action | Google Calendar Event | `out` | — |

`getNode(type)` is a linear find; called constantly (palette render, tile render, config panel) — fine at 13 entries. `NodeType` also carries `sampleFields` (drives the inspector's `{{token}}` picker) and optional `brand` (Telegram/GitHub/Notion/Google-Calendar glyphs).

### 8.8 Client-side hooks and contexts

**`useAutosave({nodes, edges, workflowId, enabled, delay=1500, onStatusChange})`** ([use-autosave.ts:17-66](app/modules/canvas/hooks/use-autosave.ts#L17))

1. Canonicalize: `serializeNodes(nodes)`/`serializeEdges(edges)` → `JSON.stringify` → compare against `serialized` refs.
2. **First run establishes the baseline and returns without saving** — the server already has this graph; nothing to do.
3. On change: clear any pending debounce, flip status to `saving`, and after `delay` call `saveWorkflowGraph` with the *canonical* (not live) objects; status → `saved`/`error`.
4. Empty graph disables saving (`enabled: nodes.length > 0 || edges.length > 0`) — deleting your last node does not persist `[]`.

**`overlaysEqual(a, b)`** ([use-execution.ts:36-46](app/modules/canvas/hooks/use-execution.ts#L36)) — new in the working tree. Compares overlay key sets and each `{status, errorMessage}` pair; both the realtime handler ([:85-88](app/modules/canvas/hooks/use-execution.ts#L85)) and the poller ([:60-64](app/modules/canvas/hooks/use-execution-poll.ts#L60)) return the *previous* object when nothing changed. This stops a live run from re-rendering the canvas, inspector and palette on every duplicated event/tick — a real performance fix, not cosmetics.

**`useExecutionRealtime(executionId, setOverlay)`** ([use-execution.ts:58-93](app/modules/canvas/hooks/use-execution.ts#L58))
Builds `executionChannel({executionId})`; `useRealtime({ enabled, channel, topics: ["node-status"], token: () => fetch("/api/realtime-token?executionId=…"), key: executionId })`. When no id exists it subscribes to the inert `execution:idle` channel. On every delta message of topic `node-status`, `applyNodeStatus` merges into the overlay (`errorMessage` preserved across status transitions). Returns `{ connectionStatus, runStatus }`.

**`useExecutionPoll({executionId, workflowId, enabled, setOverlay})`** ([use-execution-poll.ts:23-85](app/modules/canvas/hooks/use-execution-poll.ts#L23))
While `enabled` (no realtime connection): immediate `tick()`, then re-arm every 1200 ms; on non-OK response or thrown error, back off to 2500 ms; stops permanently on terminal status (`SUCCESS|ERROR`). Merges steps into the same overlay shape with `overlaysEqual` bail-out. **Note:** realtime keys are per-node as events arrive; the poller spreads `next` over `current`, so realtime data is not clobbered.

**`ExecutionOverlayProvider({workflowId})`** ([execution-context.tsx:37-140](app/modules/canvas/components/execution-context.tsx#L37))
Owns `executionId | null`; wires realtime + poll; computes `runState` — poll wins when not `idle`, else maps `realtimeStatus.runStatus` (`running→running`, `completed→success`, `failed|cancelled→error`). On mount, GETs the snapshot **without** `executionId` and adopts the latest run — so a refresh mid-run restores visuals. If that latest run is `RUNNING`, the provider subscribes to it; otherwise it only paints the terminal state. The mount effect now uses a `cancelled` flag instead of aborting the fetch: an `AbortController` produced an `AbortError` that the dev overlay flagged as unhandled (source comment at [:70-72](app/modules/canvas/components/execution-context.tsx#L70)). `startRun(id)` calls `triggerWorkflow`, clears the overlay and sets the new `executionId`.

**`useSaveStatus` / `SaveStatusProvider`** — minimal `"idle" | "saving" | "saved" | "error"` context; `useSaveStatus` throws outside the provider (intentional — fail loud on misuse).

### 8.9 Executor internals worth knowing

**`ifExecutor`** ([if.ts:23-64](app/modules/nodes/executors/if.ts#L23))

```
raw condition (config.if) ──interpolate──► expr
expr.includes(op) for op in ["!contains","contains","==","!=",">=","<=",">","<"]  (first match wins)
split on operator → [left, right]
stripQuotes → trim → numeric coercion (both must be finite numbers)
switch(operator) → boolean result
branch = result ? "true" : "false";  output = { condition: expr, result }
```

Decisions evident in the code: **no `eval`** — comparison is hand-rolled; `!contains` is listed first so it wins over `contains`; `==` tolerates numeric coercion (`{{status}} == 200` works on the string "200"); relational operators (`>=`, `<=`, `>`, `<`) silently yield `false` when either side isn't numeric rather than erroring.

Concrete limitations [Impl]: `String.prototype.includes` scans the *whole interpolated string* — an interpolated URL containing `==` (e.g. `?a=1==2`) will match `==` first and parse wrongly; `split(operator)` with more than one occurrence silently drops trailing segments (`a == b == c` evaluates `a == b`). Empty condition → throw; unknown operator → throw listing supported operators.

**`switchExecutor`** ([switch.ts:11-25](app/modules/nodes/executors/switch.ts#L11)) — interpolate `expression`; split `cases` on newlines; first exact match (after trim) wins; no match → `"default"`. Missing expression → throw. Deliberately does not trim the *expression result*? — it does: `interpolate(rawExpression, item).trim()`.

**`setField`** ([set-field.ts:29-52](app/modules/nodes/executors/set-field.ts#L29)) — shallowest-copy the item, apply `field: value` lines with dot-path creation (`a.b.c` creates nested objects), `#` comments allowed, values are interpolated strings only (no type coercion). Unparseable line or empty assignment list → throw.

**`httpRequest`** ([http-request.ts:29-74](app/modules/nodes/executors/http-request.ts#L29)) — method allowlist `GET|POST|PUT|PATCH|DELETE|HEAD`; interpolates URL and body; headers from JSON (string coercion per value); GET/HEAD send no body; safeFetch; response **replaces** payload with `{status, body, headers}`; JSON-parse body when possible else raw text; non-2xx throws with a 200-char excerpt of the body.

**`aiExecutor`** ([ai.ts:83-130](app/modules/nodes/executors/ai.ts#L83))

```
provider ← config.provider (lowercase; must be one of openrouter|openai|anthropic|google) else throw
promptTemplate ← config.prompt (required, else throw); systemTemplate optional
prompt ← interpolate(promptTemplate, item)   // {{field}} support
apiKey ← resolveProviderKey(provider, userId, config)
         credentialId? → resolveCredential (owner-scoped) → payload[field] ?? token ?? apiKey ?? password ?? secret
         else inline config[apiKey|…] → else process.env[KEY_ENV[provider]] → else throw with instructions
model   ← buildModel(provider, model || DEFAULT_MODEL[provider], apiKey)   // ChatOpenAI | ChatAnthropic | ChatGoogleGenerativeAI | ChatOpenRouter
messages ← [system?], user
response ← model.invoke(messages)             // wrapped, on throw → Error("AI (provider/model): detail")
content ← response.content, stringified (handles string | parts[] content)
out ← { ...item, response: content }          // downstream nodes read {{response}}
output ← { response: content }
```

**Design intent [Doc in source comments]:** "explicit workspace credential wins; raw inline value is accepted for backward compatibility (redacted everywhere); env var is the deployment-level fallback" — comment above `resolveProviderKey`. The UI nudges this further (credential picker + read-only inline secrets when a credential is attached).

**`manualTrigger`** ([manual-trigger.ts:8-25](app/modules/nodes/executors/manual-trigger.ts#L8)) — blank testJson → `{}`; must parse to a **plain object** (arrays rejected); invalid JSON throws with the raw parse error embedded.

**`triggerExecutor`** ([trigger.ts:7-9](app/modules/nodes/executors/trigger.ts#L7)) — identity. The webhook/telegram/github routes have already done auth, verification and shaping; the "trigger" exists so the graph has one entry node and so the executor table stays complete.

**`telegramSend`** ([telegram-send.ts:8-41](app/modules/nodes/executors/telegram-send.ts#L8)) — resolves bot token via `resolveConfigSecret(userId, config, "botToken")`; interpolates `chatId` and `text`; POSTs `sendMessage` with 15 s timeout; non-OK or `ok:false` → throw with Telegram's `description`; output merged into item as `{ok, message_id, chat_id, text}`.

**`githubCreateIssue`** ([github-create-issue.ts:12-56](app/modules/nodes/executors/github-create-issue.ts#L12)) — repo parsing accepts `owner/name` or `https://github.com/owner/name[.git]`; `issues:write`-scoped token expected; sends `x-github-api-version: 2022-11-28`; title required; body optional.

**`notionCreatePage`** ([notion-create-page.ts:11-55](app/modules/nodes/executors/notion-create-page.ts#L11)) — posts a page under `parent.database_id` with a single `Name: title` property — the minimal viable Notion write. Token via credential/inline.

**`googleCalendarEvent`** ([google-calendar-event.ts:13-73](app/modules/nodes/executors/google-calendar-event.ts#L13)) — token ladder: explicit `token` (credential/inline) → env refresh-token exchange (`GOOGLE_REFRESH_TOKEN` + `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`, via [lib/google-oauth.ts](lib/google-oauth.ts)). Validates `Date.parse(start/end)` before any network call. `calendarId` defaults to `primary`. Note: `GOOGLE_REFRESH_TOKEN` is read from env but **absent from `.env.example`** (§19).

### 8.10 State machines and decision flows

**Execution status lifecycle** (`ExecutionStatus` enum: `RUNNING | SUCCESS | ERROR | WAITING`). `WAITING` is declared in the schema and styled in the UI but **nothing writes it** — all runs are created `RUNNING` and closed `SUCCESS|ERROR`.

```mermaid
stateDiagram-v2
  [*] --> RUNNING: dispatchExecution creates row
  RUNNING --> SUCCESS: runWorkflow completes invoked graph
  RUNNING --> ERROR: any node throws / compile fails / dispatch transport fails
  SUCCESS --> [*]: finishedAt set; shown in Executions
  ERROR --> [*]: finishedAt set; retryable via retryExecution (NEW execution row)
```

Step lifecycle is the same shape per node (`ExecutionStep`: `RUNNING → SUCCESS | ERROR`).

**Webhook decision flow** (generic route; GitHub/Telegram add signature checks first):

```mermaid
flowchart TD
  A[Request arrives] --> B{checkRateLimit<br/>webhooks.ts:45}
  B -->|no| R429[429 + Retry-After]
  B -->|yes| C{workflow exists?}
  C -->|no| R404[404]
  C -->|yes| D{workflow.active?}
  D -->|no| R403[403 inactive]
  D -->|yes| E{findTriggerNode?}
  E -->|no| R400[400 no trigger node]
  E -->|yes| F{secret configured?}
  F -->|yes| G{safeEqual x-webhook-secret}
  G -->|mismatch| R401[401]
  G -->|match| H
  F -->|no| H{method matches node config?}
  H -->|no| R405[405]
  H -->|yes| I{body ≤ 256 KB?}
  I -->|no| R413[413]
  I -->|yes| J["webhookItem: {body, headers, query}"]
  J --> K["dispatchExecution → inngest.send"]
  K -->|transport down| R502[502 + row closed ERROR]
  K -->|ok| R200["200 { ok, executionId }"]
```

**Realtime vs poll fallback** (client, editor chrome):

```mermaid
flowchart TD
  S[execution-snapshot on mount] --> L{Latest run exists?}
  L -->|no| Idle["overlay = {}"]
  L -->|yes| P["Paint steps from snapshot<br/>status → overlay"]
  P --> R{status == RUNNING?}
  R -->|yes| Sub["setExecutionId → subscribe realtime + poll eligible"]
  R -->|no| Term[terminal chip only, no subscription]
  Sub --> RT{realtime connection open?}
  RT -->|yes| Live["node-status events drive overlay<br/>poller dormant"]
  RT -->|no/blocked| Poll[poll every 1.2 s until terminal]
```

### 8.11 Class-style view of the engine state

```mermaid
classDiagram
  class WorkflowState {
    +item: Record~string, unknown~  // payload; later-writes-win
    +branch: string                 // edge routing key; later-writes-win
    +nodeResults: Record~string, NodeRunResult~  // merged per node
  }
  class NodeRunResult {
    +status: "success"|"error"
    +output: unknown
  }
  class WorkflowNode
  class WorkflowEdge
  class ExecutorArgs {
    +node: WorkflowNode
    +item: Record~string, unknown~
    +executionId: string
    +userId: string
  }
  class ExecutorResult {
    +item?: Record~string, unknown~
    +branch?: string
    +output?: unknown
  }
  WorkflowState --> NodeRunResult
  WorkflowNode --> ExecutorArgs
  ExecutorArgs --> ExecutorResult
  note for WorkflowState "Annotation.Root — item/branch keep the last writer;<br/>nodeResults shallow-merges"
```

LangGraph merges `nodeResults` across parallel/sequential nodes via `{...prev, ...next}` ([state.ts:13-17](app/modules/engine/lib/state.ts#L13)); `item`/`branch` use `next ?? prev` — so an executor returning a falsy `branch` keeps the previous one (this is what preserves IF routing across intervening nodes).


### 8.12 Function-by-function logic ledger — where it runs, why it exists, what it does

Everything below was read directly from the current source. For each function the table answers three questions: **where** it executes (RSC, server action, route handler, client component, or engine), **why** it exists (the concrete problem it solves), and **what it actually does** (steps, callees, side effects, guards). Functions that already have a full line-by-line walkthrough in §8.1–8.9 are cross-referenced instead of repeated. Where a function contains its own fix for an earlier problem, the ledger points to §24.

#### 8.12.1 Identity and route gates — `app/modules/auth/actions`, `app/(auth)`

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `getCurrentUser` ([auth/actions:8](app/modules/auth/actions/index.ts#L8)) | RSC pages and every server action; the single identity source for ~20 callers. | Calls `auth.api.getSession({ headers: await headers() })` and returns `session?.user ?? null`. It is wrapped in React `cache()`, so a render tree that asks five times reads the session **once per request**. It never redirects — policy lives in the two guards below. |
| `requireAuth` ([:15](app/modules/auth/actions/index.ts#L15)) | Entry guard of every mutation/query action; converts "maybe logged in" into a typed user. | `await getCurrentUser()`; if null, `redirect('/sign-in')` — which *throws* `NEXT_REDIRECT` rather than returning an error value. With a user it returns the object so the caller can scope Prisma queries by `user.id`. |
| `requireUnAuth` ([:24](app/modules/auth/actions/index.ts#L24)) | `/sign-in` only; stops a signed-in user from seeing the auth card. | Inverse guard: `redirect('/')` when a session exists, otherwise returns `undefined`. |
| `signIn` ([:32](app/modules/auth/actions/index.ts#L32)) | Server action that starts OAuth without navigating away from the action itself. | `auth.api.signInSocial({ provider, callbackURL, disableRedirect: true, headers })` → returns `result.url` for the client to follow. **No app caller today** — the form uses `authClient.signIn.social` directly (§22.4). |
| `signOut` ([:44](app/modules/auth/actions/index.ts#L44)) | Server action; session revocation **plus** browser cookie cleanup. | `auth.api.signOut({headers})` deletes the DB session row; then `cookies().delete(name)` runs for six names (three cookie names × plain/`__Secure-` variants); then `redirect('/sign-in')`. The explicit sweep fixes a redirect loop — see §24 W1. |
| `firstParam` / `safeCallbackURL` ([sign-in/page:14](app/(auth)/sign-in/page.tsx#L14), [:18](app/(auth)/sign-in/page.tsx#L18)) | RSC, inside the sign-in Suspense gate. `searchParams` is typed `string \| string[] \| undefined`; `callbackURL` is attacker-controlled query data. | `firstParam` unwraps arrays to `value[0]`. `safeCallbackURL` accepts only values beginning with a single `/` and rejects `//host` (protocol-relative open redirect); anything else becomes `/`. |
| `SigninPage` / `SigninGate` / `SignInSkeleton` ([:49](app/(auth)/sign-in/page.tsx#L49), [:63](app/(auth)/sign-in/page.tsx#L63), [:26](app/(auth)/sign-in/page.tsx#L26)) | RSC; Cache Components forbid request-dependent data outside Suspense. | The page is synchronous and renders `<Suspense fallback={<SignInSkeleton/>}>`. The async `SigninGate` awaits `requireUnAuth()` and `searchParams`, sanitizes the callback, and renders `SigninForm`. |
| `SigninForm`, `validate`, `handleSocialSignIn`, `handleEmailSubmit`, `switchMode` ([sign-in-form:86](app/modules/auth/components/sign-in-form.tsx#L86), [:201](app/modules/auth/components/sign-in-form.tsx#L201), [:180](app/modules/auth/components/sign-in-form.tsx#L180), [:219](app/modules/auth/components/sign-in-form.tsx#L219), [:172](app/modules/auth/components/sign-in-form.tsx#L172)) | Client; owns all auth UI state and all better-auth browser calls. | `validate` checks name on sign-up, `email.includes("@")`, password ≥ 8, confirm match. `handleEmailSubmit` prevents default, records field errors, focuses the error summary (accessibility fix at [:157-161](app/modules/auth/components/sign-in-form.tsx#L157)), calls `authClient.signIn.email` or `.signUp.email`, then `router.push(callbackURL)`. `handleSocialSignIn` calls `authClient.signIn.social` with a per-provider spinner. Two `useGSAP` effects animate the segmented pill and card entrance and short-circuit on `prefers-reduced-motion`. |

#### 8.12.2 Graph plumbing — `app/modules/canvas/lib`

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `isPlainObject`, `isValidNode`, `isValidEdge` ([parse-graph:3](app/modules/canvas/lib/parse-graph.ts#L3), [:7](app/modules/canvas/lib/parse-graph.ts#L7), [:21](app/modules/canvas/lib/parse-graph.ts#L21)) | Client and engine. Trust boundary for JSON read from Postgres. | Structural type guards: plain object = object, non-null, non-array; a valid node needs string `id`/`type`, numeric `position.x/y`, and a data object with string `nodeType`; a valid edge needs string `id`/`source`/`target`. Invalid entries are **filtered out**, never thrown. |
| `parseNodes` ([:30](app/modules/canvas/lib/parse-graph.ts#L30)) | Editor mount + engine start. Reconstructs a canonical graph from stored JSON. | Filters with `isValidNode`, then rebuilds each node from scratch — only `id`, `type`, `position`, and a sanitized `data` (`label`, `nodeType`, string-only `config`, `status`). This deliberately drops XYFlow interaction fields (`selected`, `dragging`, `measured`, `zIndex`) left by older saves — see §24 W5. |
| `parseEdges` / `parseWorkflowGraph` ([:52](app/modules/canvas/lib/parse-graph.ts#L52), [:66](app/modules/canvas/lib/parse-graph.ts#L66)) | Editor + engine. | `parseEdges` filters and re-emits the seven edge fields with `type` defaulting to `"workflow"`. `parseWorkflowGraph` simply pairs both parsers for `runWorkflow`. |
| `serializeNodes` / `serializeEdges` ([:70](app/modules/canvas/lib/parse-graph.ts#L70), [:74](app/modules/canvas/lib/parse-graph.ts#L74)) | Autosave diff gate. | Project live XYFlow objects down to exactly the persisted shape; `useAutosave` stringifies these and compares to a baseline, so clicking/selecting never writes. |
| `createWorkflowNode` ([create-node:4](app/modules/canvas/lib/create-node.ts#L4)) | Palette click / canvas drop. | Builds a fresh `WorkflowNode` with `crypto.randomUUID()`, the given XYFlow position, and registry defaults; `ai` nodes default `config.provider = "openrouter"` so the model picker works immediately. |
| `createWorkflowEdge` ([edge-types:4](app/modules/canvas/lib/edge-types.ts#L4)) | XYFlow `onConnect`. | Builds an edge with id `edge-{source}-{target}-{sourceHandle}-{targetHandle}` and `type: "workflow"`; the handle in the id is what makes IF/Switch routing survive a save/reload. |

#### 8.12.3 Canvas orchestration and live status — `app/modules/canvas`

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `subscribePaletteCollapsed`, `getPaletteCollapsedSnapshot`, `getPaletteCollapsedServerSnapshot` ([workflow-builder:22](app/modules/canvas/components/workflow-builder.tsx#L22), [:31](app/modules/canvas/components/workflow-builder.tsx#L31), [:39](app/modules/canvas/components/workflow-builder.tsx#L39)) | Client; React `useSyncExternalStore` bridge for a localStorage preference. | Subscribe to a custom `coralframe:palette-collapsed-change` event **and** the native `storage` event (cross-tab sync); snapshot reads localStorage with a try/catch for private mode; server snapshot is always `false` so SSR/hydration agree. |
| `WorkflowBuilderInner` + `addNodeAtCenter`, `updateNode`, `removeNode`, `togglePaletteCollapsed` ([workflow-builder:41](app/modules/canvas/components/workflow-builder.tsx#L41), [:105](app/modules/canvas/components/workflow-builder.tsx#L105), [:127](app/modules/canvas/components/workflow-builder.tsx#L127), [:138](app/modules/canvas/components/workflow-builder.tsx#L138), [:163](app/modules/canvas/components/workflow-builder.tsx#L163)) | Client orchestrator; owns XYFlow state and all editor interactions. | `addNodeAtCenter` computes the visible canvas center from rail widths (64/288 left, 320 right), adds a deterministic 28 px cascade per drop so nodes never stack invisibly. `updateNode` shallow-merges `data`; `removeNode` deletes the node **and** every edge touching it, then deselects. `togglePaletteCollapsed` writes localStorage and dispatches the custom event. Selection deletion and inspector reopening use render-time `prev*` state reconciliation instead of `setState` in effects (§24 W7). |
| `Canvas`, `onConnect`, `onDrop`, `handleSelectionChange`, theme snapshots ([canvas.tsx:39](app/modules/canvas/components/canvas.tsx#L39), [:51](app/modules/canvas/components/canvas.tsx#L51), [:59](app/modules/canvas/components/canvas.tsx#L59), [:69](app/modules/canvas/components/canvas.tsx#L69), [:23](app/modules/canvas/components/canvas.tsx#L23)) | Client; the XYFlow surface. | `onConnect` appends an edge from `createWorkflowEdge`; `onDrop` reads the `application/x-coralframe-node` drag payload and converts screen → flow coordinates; `handleSelectionChange` reports a single selection or null to the builder. `useSyncExternalStore` snapshots make dark mode hydration-safe (first render always light; flips after mount). `defaultEdgeOptions` supplies the animated arrow marker that the now-thin edge component relies on. |
| `NodeStatus`, `resolveSourceHandles`, `BaseNode.removeNode` ([base-node.tsx:11](app/modules/canvas/components/nodes/base-node.tsx#L11), [:44](app/modules/canvas/components/nodes/base-node.tsx#L44), [:79](app/modules/canvas/components/nodes/base-node.tsx#L79)) | Client; one renderer for all 13 node types. | `NodeStatus` maps `running/success/error/idle` to spinner/check/X/dot icons with `aria-label`s. `resolveSourceHandles` is the one place that knows IF has `true`/`false`, Switch derives handles from `config.cases` plus `default`, and everything else uses registry `outputs`. `BaseNode` prefers the live overlay status over persisted `data.status` and shows a hover error tooltip; its delete button calls `onPointerDown stopPropagation` so XYFlow doesn't start a drag while deleting. |
| `upstreamSampleFields`, `setCredentialId`, `setConfigValue`, `insertToken`, credential-list effect ([node-config-panel:27](app/modules/canvas/components/node-config-panel.tsx#L27), [:86](app/modules/canvas/components/node-config-panel.tsx#L86), [:96](app/modules/canvas/components/node-config-panel.tsx#L96), [:100](app/modules/canvas/components/node-config-panel.tsx#L100), [:72](app/modules/canvas/components/node-config-panel.tsx#L72)) | Client inspector; bridges registry metadata, secret handling, and `{{token}}` insertion. | `upstreamSampleFields` walks incoming edges and collects `sampleFields` of upstream node types — so the token picker offers fields that actually exist at that point in the graph. `setCredentialId` **strips all secret-looking keys and any old `credentialId`** before attaching the new reference; that's how switching credentials cannot leave a stale inline token behind. `insertToken` appends `{{token}}` to the current value. The credential list is fetched with a `cancelled` flag and failure is deliberately swallowed (inline secrets still work). |
| `useAutosave` ([use-autosave:17](app/modules/canvas/hooks/use-autosave.ts#L17)) | Client hook; the *only* writer of graph changes. | First effect run records the canonical baseline and returns. Later runs compare serialized nodes/edges; on change they clear the pending debounce, set `saving`, and after 1.5 s call `saveWorkflowGraph` with canonical objects, then set `saved`/`error`. Full walkthrough and trade-off in §8.8 / §17 D10 / §24 W5. |
| `applyNodeStatus`, `overlaysEqual`, `useExecutionRealtime`, `useExecutionPoll`, `ExecutionOverlayProvider`, `useExecutionOverlay` | Client; live run telemetry. Full details in §8.8. | `applyNodeStatus` merges a realtime payload; `overlaysEqual` suppresses no-op re-renders (§24 W8); `useExecutionRealtime` subscribes over WSS, `useExecutionPoll` is the 1.2 s/2.5 s DB fallback; the provider adopts the latest run on mount so a refresh keeps the live picture, and outside a provider the hook returns an inert overlay rather than throwing. |

#### 8.12.4 Dashboard, navigation and controls — `app/modules/workflows/components`

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `deriveCrumbs`, `TopNav` ([top-nav:36](app/modules/workflows/components/top-nav.tsx#L36), [:45](app/modules/workflows/components/top-nav.tsx#L45)) | Client; one nav instance in `(root)/layout`, another hand-configured in the editor. | `deriveCrumbs` looks up an exact path in `PATH_CRUMBS`, then falls back to prefix entries (e.g. `/executions/[id]`), else `[]` — so the editor's custom crumbs don't need a route-table entry. `TopNav` renders brand wordmark, breadcrumb trail (links for ancestors, `aria-current="page"` for the last), mode toggle, separator and `UserButton`. |
| `NewWorkflowButton.submit` ([new-workflow-button:38](app/modules/workflows/components/new-workflow-button.tsx#L38)) | Client dialog; creates a workflow. | Guards on trimmed name, runs `createWorkflow(trimmed)` in a transition, then closes and resets the dialog. It does not navigate — the server action's `redirect` does. |
| `WorkflowList`, `WorkflowRowItem`, `lastRun`, `relativeTime`, `absoluteTime`, `handleToggle`, `handleDelete` ([workflow-list:31](app/modules/workflows/components/workflow-list.tsx#L31), [workflow-row:72](app/modules/workflows/components/workflow-row.tsx#L72), [:60](app/modules/workflows/components/workflow-row.tsx#L60), [:64](app/modules/workflows/components/workflow-row.tsx#L64), [:84](app/modules/workflows/components/workflow-row.tsx#L84)) | Client; dashboard table. | `WorkflowList` filters rows by name in local state (no server round-trip). `lastRun` reads `executions[0]` (the action already ordered take:1). `relativeTime`/`absoluteTime` use `date-fns` (`formatDistanceToNow`, `format("PPpp")`) for hover titles. Toggle and delete run in `useTransition`; `useOptimistic` flips the switch instantly and the error banner appears if `toggleActive` returns `ok:false`. |
| `RenameWorkflow`, `commit`, `cancel` ([rename-workflow:11](app/modules/workflows/components/rename-workflow.tsx#L11), [:49](app/modules/workflows/components/rename-workflow.tsx#L49), [:64](app/modules/workflows/components/rename-workflow.tsx#L64)) | Client; inline name editing in both dashboard and editor nav. | A render-time `prevName` check syncs local input when the server prop changes; `commit` trims, skips no-op saves, applies an optimistic name, calls `renameWorkflow`, and shows a banner on failure. `cancel` restores the prop name. |
| `StatValue` ([stat-value.tsx:10](app/modules/workflows/components/stat-value.tsx#L10)) | Client; dashboard counters. | `gsap.registerPlugin(useGSAP)` at module scope; a `gsap.to` tween animates a plain `{n:0}` object to `value` over 0.9 s with staggered delay, writing `el.textContent` in `onUpdate`. Reduced-motion users get the final number immediately. Direct DOM writes bypass React intentionally (a counter is presentational). |
| `WorkflowRunButton`, `WorkflowEditor` ([workflow-editor.tsx:31](app/modules/workflows/components/workflow-editor.tsx#L31), [:75](app/modules/workflows/components/workflow-editor.tsx#L75)) | Client; editor chrome and run control. | `WorkflowRunButton` calls `startRun` from the overlay context inside `useTransition`, catches transport errors into a banner. `WorkflowEditor` owns activation (`useOptimistic`), delete confirmation dialog, `SaveIndicator`, and passes explicit breadcrumbs + right-side controls to `TopNav`. Providers wrap everything (§6). |
| `RetryExecutionButton` ([retry-button.tsx:10](app/(root)/executions/[id]/retry-button.tsx#L10)) | Client; execution detail page. | Calls `retryExecution(id)` in a transition; the action redirects to the new run, so there is no local navigation logic. |
| `DashboardRail`, `SaveIndicator`, `SaveStatusProvider`, `FieldPicker`, `CanvasEmptyState` | Client chrome/helpers; see §7.2/§7.6 for responsibilities. | Rail maps `usePathname()` to active icon; `SaveIndicator` subscribes to `useSaveStatus()` (which throws outside its provider by design); `FieldPicker` inserts tokens; empty state offers "Add a trigger". |

#### 8.12.5 Server actions, cached reads and credential actions

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `getWorkflows`, `getWorkflowStats`, `getExecutions` ([workflows/actions:16](app/modules/workflows/actions/index.ts#L16), [:81](app/modules/workflows/actions/index.ts#L81), [:143](app/modules/workflows/actions/index.ts#L143)) | Server actions; dashboard reads. Resolve auth outside the cache, then delegate. | Each calls `requireAuth()` and passes **only `user.id`** into a `"use cache"` helper. No cookies/headers cross into the cache key. Return shapes are already redacted (graph inside the cached helper; metadata-only select for executions). |
| `getWorkflowsByUserId`, `getWorkflowStatsByUserId`, `getExecutionsByUserId` ([cached-queries:16](app/modules/workflows/lib/cached-queries.ts#L16), [:38](app/modules/workflows/lib/cached-queries.ts#L38), [:63](app/modules/workflows/lib/cached-queries.ts#L63)) | Cached server reads; per-user tags, 30 s stale/300 s expire. | Workflows: `findMany` with latest execution, then `redactValue` on `nodes`/`edges` **inside the cache**. Stats: two `groupBy`s in `Promise.all` over a 7-day window. Executions: `findMany` selecting metadata plus `retryOfId` and workflow name. |
| `getWorkflow`, `getExecution` ([workflows/actions:22](app/modules/workflows/actions/index.ts#L22), [:149](app/modules/workflows/actions/index.ts#L149)) | Server actions; single-record reads with ownership. | Uncached `findFirst` with `{id, userId}` or `{id, workflow: {userId}}`, including last execution / steps + retries. Both return `null` for foreign ids, which pages turn into `notFound()`. `getExecution` redacts `data`, each step's `input`/`output`/`error`. |
| `createWorkflow`, `renameWorkflow`, `deleteWorkflow`, `toggleActive`, `saveWorkflowGraph` ([workflows/actions:42](app/modules/workflows/actions/index.ts#L42), [:53](app/modules/workflows/actions/index.ts#L53), [:69](app/modules/workflows/actions/index.ts#L69), [:107](app/modules/workflows/actions/index.ts#L107), [:86](app/modules/workflows/actions/index.ts#L86)) | Server actions; all workflow mutations. | Owner-scoped `create`/`updateMany`/`deleteMany`. Names are trimmed and empty becomes `"untitled workflow"`. Saves cast graph JSON with `as never` and log failures into `{ok:false}`. Every mutation calls `revalidatePath` for the shell and `updateTag` for the cached data (§5.5). `deleteWorkflow` and `createWorkflow` redirect; `toggleActive` has no side effects beyond the flag. |
| `triggerWorkflow`, `retryExecution` ([workflows/actions:125](app/modules/workflows/actions/index.ts#L125), [:178](app/modules/workflows/actions/index.ts#L178)) | Server actions; the two human-initiated run starts. | Both verify ownership, then funnel through `dispatchExecution`. `triggerWorkflow` uses `"MANUAL"`; `retryExecution` reuses stored `data` + original trigger and passes `execution.id` as `retryOfId`, then redirects to the new detail page. Both invalidate `executions`/`stats` tags. |
| `dispatchExecution` ([dispatch-execution:13](app/modules/workflows/lib/dispatch-execution.ts#L13)) | Server-only funnel for **every** run (manual, 3 webhooks, retry). | Creates `Execution(RUNNING, data: input)` then `inngest.send(workflowTriggered.create(...))`. On transport failure it closes the row `ERROR` with a human-readable `data.error` and returns `{error}` — never leaves a zombie RUNNING row, never throws (§24 W18). |
| `listWorkspaceCredentials`, `createWorkspaceCredential`, `updateWorkspaceCredential`, `deleteWorkspaceCredential`, `testWorkspaceCredential`, `redactWorkflowGraph` ([credentials/actions:11](app/modules/credentials/actions/index.ts#L11) … [:72](app/modules/credentials/actions/index.ts#L72)) | Server actions; the vault UI's whole API. | Listing goes through the cached wrapper. Create trims name/provider and drops empty payload entries (no half-secret bags), requires ≥1 value. Update re-encrypts only when a payload is present. Delete uses owner-scoped `deleteMany`. Test delegates to `lib/credential-validation.ts`. Every write calls `updateTag('credentials:{userId}')`. `redactWorkflowGraph` has no caller (§22.4). |
| `listCredentialsCached` ([credentials-cache:9](lib/credentials-cache.ts#L9)) | Cached metadata listing. | `"use cache"`, `cacheTag('credentials:{userId}')`, `cacheLife("dashboard")` → `listCredentials(userId)`. The vault module itself stays cache-free so unit tests can import it directly. |
| `createWorkflowFromTemplate` ([templates/actions:14](app/modules/templates/actions/index.ts#L14)) | Server action; template instantiation. | Resolves the template id from a **static compiled registry**, creates a workflow with its nodes/edges, invalidates `workflows`/`stats`, redirects to the editor. The request supplies only the id — template content cannot be injected. |

#### 8.12.6 Webhook ingress and API handlers

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `safeEqual` / `sign256` ([webhook.ts:4](app/modules/workflows/lib/webhook.ts#L4), [:11](app/modules/workflows/lib/webhook.ts#L11)) | Ingress security helpers. | `safeEqual` checks byte length first, then `crypto.timingSafeEqual` — constant-time for equal-length secrets (§24 W10). `sign256` HMAC-SHA256s the **raw** body and prefixes `sha256=` to match GitHub's header format. |
| `readJsonBody` ([webhook.ts:23](app/modules/workflows/lib/webhook.ts#L23)) | Ingress body guard. | Checks `content-length` early and then the real UTF-8 byte length after `request.text()` (defeats lying headers), throws `"Webhook body too large"` past 256 KB, best-effort `JSON.parse` with raw text fallback. |
| `checkRateLimit` ([webhook.ts:45](app/modules/workflows/lib/webhook.ts#L45)) | Ingress abuse damping. | Fixed 60 s window per key (`generic:{id}`, `github:{id}`, `telegram:{id}`), keeps a `Map<string, number[]>` of timestamps, trims old ones, returns `{allowed, retryAfter}` used for `429 + Retry-After`. Per-process only (§14.6). |
| `headerMap`, `queryMap`, `webhookItem`, `findTriggerNode` ([webhook.ts:63](app/modules/workflows/lib/webhook.ts#L63), [:72](app/modules/workflows/lib/webhook.ts#L72), [:85](app/modules/workflows/lib/webhook.ts#L85), [:94](app/modules/workflows/lib/webhook.ts#L94)) | Ingress shaping. | `headerMap` drops the `SENSITIVE_HEADERS` list so secrets never reach JSONB; `queryMap` flattens the URL query; `webhookItem` combines them into the canonical `{body, headers, query}` n8n-style payload; `findTriggerNode` linearly scans stored nodes for the requested `nodeType` and returns `{id, data}` or null. |
| `handleWebhook` + five method exports ([workflow webhook route:20](app/api/webhooks/[workflowId]/route.ts#L20), [:75](app/api/webhooks/[workflowId]/route.ts#L75)) | Generic public webhook endpoint. | Rate limit → workflow lookup → `active` gate → `webhook-trigger` node → optional `x-webhook-secret` (via `resolveConfigSecret`) → optional method check → body cap → `webhookItem` → `dispatchExecution`. Returns 429/404/403/400/401/405/413/502/200. All five verbs call the same function. |
| GitHub `POST` ([github route:13](app/api/webhooks/[workflowId]/github/route.ts#L13)) | GitHub events. | Same gates, then requires `x-github-event`, filters `config.events` and returns **204** for unsubscribed events *before* reading the body (so GitHub doesn't retry — §24 W12), verifies `X-Hub-Signature-256` on the raw body, flattens the payload with `event` + `delivery`, dispatches as `"GITHUB"`. |
| Telegram `POST` ([telegram route:14](app/api/webhooks/[workflowId]/telegram/route.ts#L14)) | Telegram updates. | Same gates, `x-telegram-bot-api-secret-token` compare, then flattens `message ?? edited_message ?? channel_post ?? edited_channel_post ?? callback_query` into `chat_id` and `text` so downstream `{{chat_id}}`/`{{text}}` work (§16.3). |
| `GET` ([realtime-token route:11](app/api/realtime-token/route.ts#L11)) | Browser realtime auth; mints a subscribe-only token. | Session check → `executionId` query param → ownership check `execution.findFirst({id, workflow: {userId}})` → `getClientSubscriptionToken` for `execution:{id}` / `node-status` → 401/400/404/503 JSON. |
| `GET` ([execution-snapshot route:9](app/api/workflow/[workflowId]/execution-snapshot/route.ts#L9)) | Browser poll + mid-run refresh. | Session + workflow ownership → latest or `?executionId=` execution → steps with lowercased status and `redactValue` on input/output/error. Returns `steps: []` when no run exists. |
| Inngest `serve` ([api/inngest/route.ts:6](app/api/inngest/route.ts#L6)) | The only background entry point. | `serve({ client, functions: [executeWorkflow] })` with `maxDuration = 300`; Inngest calls it over signed HTTPS in prod. |

#### 8.12.7 Executor helpers — the small functions inside big executors

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `parseHeaders` ([http-request.ts:5](app/modules/nodes/executors/http-request.ts#L5)) | HTTP node. | JSON-parses the header text, coerces every value to string; malformed JSON throws an actionable error instead of silently sending no headers. |
| `stripQuotes` / `ifExecutor` ([if.ts:6](app/modules/nodes/executors/if.ts#L6), [:23](app/modules/nodes/executors/if.ts#L23)) | IF node; no `eval` by design. | Hand-rolled operator search (`!contains` before `contains`), split, quote stripping, numeric coercion, comparison, `branch = "true" \| "false"`. Limitations in §8.9. |
| `parseRepo` ([github-create-issue.ts:7](app/modules/nodes/executors/github-create-issue.ts#L7)) | GitHub node. | Accepts `owner/repo` or a full `https://github.com/owner/repo[.git]` URL and returns `{owner, repo}`; both forms feed the same API call. |
| `setByPath` / `setField` ([set-field.ts:4](app/modules/nodes/executors/set-field.ts#L4), [:31](app/modules/nodes/executors/set-field.ts#L31)) | Set Fields node. | Creates nested objects for dotted paths (`a.b.c`), ignores `#` comments, interpolates `{{tokens}}`, and merges over a shallow copy of the incoming item. |
| `pickModel`, `resolveProviderKey`, `buildModel`, `aiExecutor` ([ai.ts:34](app/modules/nodes/executors/ai.ts#L34), [:44](app/modules/nodes/executors/ai.ts#L44), [:65](app/modules/nodes/executors/ai.ts#L65), [:83](app/modules/nodes/executors/ai.ts#L83)) | AI node; four providers behind one interface. | `pickModel` validates/selects the configured model or a per-provider default. `resolveProviderKey` implements the credential → inline → env ladder (never logs the key). `buildModel` returns the matching LangChain `BaseChatModel`. `aiExecutor` interpolates prompt/system, invokes, stringifies string-or-parts content, returns `{...item, response}` with `output: {response}` — full trace in §8.9. |
| `interpolate` ([template.ts:1](app/modules/engine/lib/template.ts#L1)) | Every executor that reads `{{field}}`. | Dot-path walk with array indices; missing path → `""`; deliberately not an expression evaluator. Tested in `template.test.ts`. |
| `sanitizeForJson` ([execute-node.ts:11](app/modules/engine/lib/execute-node.ts#L11), [run-workflow.ts:8](app/modules/engine/lib/run-workflow.ts#L8)) | Both engine files, duplicated. | Strips NUL and lone surrogates before JSONB writes — Postgres `json` rejects them (§24 W15). Duplication is debt (§22.8). |

#### 8.12.8 Catalogue, validation, templates and OAuth helpers

| Function (source) | Where & why it exists | What it actually does |
|---|---|---|
| `parsePrice`, `isFree`, `fetchOpenRouterModels` ([catalogue.ts:35](app/modules/openrouter/lib/catalogue.ts#L35), [:43](app/modules/openrouter/lib/catalogue.ts#L43), [:48](app/modules/openrouter/lib/catalogue.ts#L48)) | Server-only model picker backend. | `parsePrice` avoids scientific notation for tiny per-token prices via `toFixed(12)` + trailing-zero trim. `isFree` checks the `:free` id suffix or both prices being zero. `fetchOpenRouterModels` serves a 5-minute module cache, fetches the public catalogue with a 15 s timeout, normalizes entries, sorts free-first/newest-first, and on failure serves stale data with `stale:true` or a typed error (§24 W22). |
| `getOpenRouterCatalogue` ([openrouter/actions:10](app/modules/openrouter/actions/index.ts#L10)) | Auth-gated server action wrapping the catalogue. | Calls `requireAuth()`, then `fetchOpenRouterModels()`. |
| `formatPrice`, `providerFromId`, `formatContext`, `OpenRouterModelSelect` ([openrouter-model-select.tsx:15](app/modules/openrouter/components/openrouter-model-select.tsx#L15), [:23](app/modules/openrouter/components/openrouter-model-select.tsx#L23), [:28](app/modules/openrouter/components/openrouter-model-select.tsx#L28), [:39](app/modules/openrouter/components/openrouter-model-select.tsx#L39)) | Client picker for the AI node's `model` field. | Formats prices/context lengths for display, derives a provider label from the model id, filters all/free/paid, and degrades to a retry state when the catalogue action fails. |
| `testCredential`, `describeGithubError` ([credential-validation.ts:15](lib/credential-validation.ts#L15)) | Server action behind the vault's Test button. | Owner-scoped row lookup → decrypt → flexible token field ladder (`apiKey ?? token ?? botToken ?? …`) → 10 s `AbortSignal.timeout` → provider-specific light read (GitHub `/user`, Notion `/users/me`, Telegram `getMe`, OpenRouter `/credits`, OpenAI/Anthropic/Google models, Google Calendar refresh+`calendarList`). Returns only `{ok}` or `{ok:false,error}` — never secret material. |
| `refreshGoogleAccessToken` ([google-oauth.ts:10](lib/google-oauth.ts#L10)) | Calendar node and credential test. | POSTs client id/secret/refresh token to Google's token endpoint with a 10 s timeout, tolerates malformed error JSON, throws `Google token refresh failed — detail`, returns `{accessToken, expiresIn}`. |
| `getTemplate`, `requiredProviders`, `providerLabel` ([templates.ts:277](app/modules/templates/lib/templates.ts#L277), [:282](app/modules/templates/lib/templates.ts#L282), [:305](app/modules/templates/lib/templates.ts#L305)) | Static registry; gallery + instantiate action. | `getTemplate` is a linear find over 10 compiled templates. `requiredProviders` derives needed credential providers from node types plus each AI node's configured provider — the gallery uses it to show what a template needs. `providerLabel` maps ids to human names. Template content is compiled into the app, never read from the request. |

---

## 9. Function Connectivity and Dependency Graphs

### 9.1 Engine call graph (verified, not guessed)

```mermaid
flowchart TD
  RUN["runWorkflow<br/>run-workflow.ts:14"] --> FIND["prisma.execution.findUniqueOrThrow"]
  RUN --> PARSE["parseWorkflowGraph<br/>parse-graph.ts:66"]
  PARSE --> PN["parseNodes :30"] & PE["parseEdges :52"]
  RUN --> COMP["compileWorkflow<br/>compile-workflow.ts:20"]
  COMP --> FT["findTrigger :14"]
  COMP --> GN["getNode (registry)<br/>nodes/lib/index.ts:242"]
  COMP --> EXN["executeCanvasNode<br/>execute-node.ts:24"]
  EXN --> PUB["publishNodeStatus<br/>publish-node-status.ts:11"]
  EXN --> RN["runNode<br/>executors/index.ts:55"]
  RN --> EXECUTORS["manualTrigger · triggerExecutor<br/>ifExecutor · switchExecutor · setField<br/>httpRequest · aiExecutor · telegramSend<br/>githubCreateIssue · notionCreatePage<br/>googleCalendarEvent"]
  EXECUTORS --> TPL["interpolate<br/>engine/lib/template.ts:1"]
  EXECUTORS --> CRED["resolveConfigSecret / resolveCredential<br/>lib/credentials.ts:131/147"]
  EXECUTORS --> SSRF["safeFetch<br/>lib/ssrf.ts:121"]
  EXECUTORS --> GOOGLEOAUTH["refreshGoogleAccessToken<br/>lib/google-oauth.ts:10"]
  EXN --> SANI["sanitizeForJson<br/>(local, duplicated)"]
```

### 9.2 Client → server call graph

```mermaid
flowchart LR
  subgraph editor["Editor (client)"]
    BUILDER["WorkflowBuilder"]
    CANVAS["Canvas"]
    PANEL["NodeConfigPanel"]
    AUTO["useAutosave"]
    OVERLAY["ExecutionOverlayProvider"]
  end
  WF_ACT["workflows/actions<br/>saveWorkflowGraph · triggerWorkflow"]
  CRED_ACT["credentials/actions<br/>listWorkspaceCredentials"]
  SNAP["GET /api/workflow/:id/execution-snapshot"]
  RTK["GET /api/realtime-token"]

  BUILDER --> CANVAS
  BUILDER --> PANEL
  BUILDER --> AUTO --> WF_ACT
  BUILDER --> OVERLAY
  OVERLAY -->|triggerWorkflow| WF_ACT
  OVERLAY -->|fetch| SNAP
  OVERLAY -->|fetch token| RTK
  PANEL --> CRED_ACT
```

### 9.3 Module dependency matrix (server side)

| Module ↓ depends on → | prisma | engine | nodes | inngest | lib | workflows |
|---|---|---|---|---|---|---|
| `workflows/actions` | ✓ | — | — | via dispatch | redact, auth | ✓ (dispatch) |
| `workflows/lib/dispatch-execution` | ✓ | — | — | ✓ (client, events) | — | — |
| `engine/*` | ✓ | self | `executors/index` | publish-node-status | credentials, ssrf | — |
| `nodes/executors/*` | — | template.ts | index | — | credentials, ssrf, google-oauth | — |
| `api/webhooks/*` | ✓ | — | — | via dispatch | credentials, ssrf? no — webhook lib | webhook lib, dispatch |
| `api/inngest` | — | — | — | ✓ (client, functions, serve) | — | — |

No cycles across modules at the file level. Within a module there are re-exports but no import cycles (engine imports nodes executors; nodes executors import engine `template.ts` — that is a **two-way edge between `engine` and `nodes/executors`**: `nodes/executors/*.ts` import `interpolate` from `app/modules/engine/lib/template.ts`, and `app/modules/engine/lib/execute-node.ts` imports `runNode` from `app/modules/nodes/executors/index.ts`. It is not a cycle at the *file-import* level (template.ts doesn't import executors), but the modules are mutually coupled — §22).

**Cache edges (working tree):** `workflows/actions` → `workflows/lib/cached-queries` → `prisma` + `lib/redact`; `credentials/actions` → `lib/credentials-cache` → `lib/credentials`. Both cached wrappers import only `next/cache`, Prisma/vault functions and `redactValue` — they never import route handlers, cookies or client modules. Every mutation edge back to the cache is an `updateTag` call (verified list in §5.5).

### 9.4 Event/notification graph

```mermaid
flowchart LR
  subgraph producers
    DISP["dispatchExecution"]
    EXN["executeCanvasNode"]
  end
  INN["Inngest<br/>workflow/triggered"]
  RT["Realtime topic<br/>execution:{id} / node-status"]
  EXN -->|publishNodeStatus<br/>(best-effort)| RT
  DISP -->|inngest.send| INN -->|serve → step.run| RUN["runWorkflow"] --> EXN
  RT -->|WSS| SUB["useExecutionRealtime"]
  DB[("ExecutionStep rows")] -->|poll| POL["useExecutionPoll"]
  SUB --> OVERLAY["overlay state"]
  POL --> OVERLAY
  OVERLAY --> NODES["BaseNode ring · Edge flow<br/>builder chips · panel banner"]
```

## 10. Core Execution Lifecycles

### 10.1 Application startup

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as proxy.ts
  participant R as RootLayout
  participant G as root-group-layout
  participant Pg as page-async
  participant DB as Neon Postgres

  B->>P: GET / (no/with cookie)
  Note over P: matcher excludes static assets;<br/>only /, /dashboard… match PROTECTED regex
  alt has session cookie
    P->>R: NextResponse.next() + security headers
  else no cookie on protected path
    P-->>B: 307 → /sign-in?callbackURL=/
  end
  R->>G: ThemeProvider → DOM
  G->>Pg: h-dvh shell, skip link
  Note over Pg: getCurrentUser() → auth.api.getSession(headers())<br/>(wrapped in React cache())
  Pg->>DB: SELECT session/user (cached)
  Pg->>DB: workflows + stats (Promise.all)
  Pg-->>B: streamed RSC payload + Suspense skeleton
```

Details:

- `app/layout.tsx` fonts/metadata run before any page code; `app/(root)/layout.tsx` is deliberately **synchronous** so Cache Components can prerender the shell; the dynamic data lives in pages under `loading.tsx`'s Suspense boundary — see the comment in [app/(root)/layout.tsx:1-6](app/(root)/layout.tsx#L1).
- Pages that depend on the session declare `export const instant = false` ([credentials page:6](app/(root)/credentials/page.tsx#L6), executions pages, templates, editor page at [(editor)/workflows/[id]/page.tsx:12](app/(editor)/workflows/[id]/page.tsx#L12)) — they are allowed to block navigation; the home page does not declare it (observed inconsistency, §22).
- **Chrome ownership moved:** `(root)/layout.tsx` now mounts `TopNav` and `DashboardRail` once for the whole group (comment at [layout.tsx:5-9](app/(root)/layout.tsx#L5)); pages are only their content column. The `(editor)` group deliberately uses its own chrome-free layout ([app/(editor)/layout.tsx:3-5](app/(editor)/layout.tsx#L3)) because the editor renders a `TopNav` with workflow-specific breadcrumbs, save indicator and run controls. `loading.tsx` is now a page-only skeleton — the shared chrome stays mounted above its Suspense boundary.
- The proxy's security headers (`X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-DNS-Prefetch-Control`) are applied via `applySecurityHeaders` ([proxy.ts:76](proxy.ts#L76)).

### 10.2 Authentication (email/password) and session lifecycle

```mermaid
sequenceDiagram
  participant U as User
  participant F as SigninForm-client
  participant BA as api-auth-sign-in-email<br/>better-auth handler
  participant DB as Postgres
  participant PX as proxy.ts

  U->>F: submit email+password
  F->>F: validate (email present, pw ≥ 8)
  F->>BA: authClient.signIn.email({email, password, callbackURL})
  BA->>DB: verify credential (scrypt hash), create session row
  BA-->>F: 200 + Set-Cookie better-auth.session_token (HttpOnly)
  F->>U: router.push(callbackURL) + "Signed in…"
  Note over PX: next nav: cookie present → passes; pages still<br/>call getCurrentUser() (defense in depth)
```

- **OAuth** (`signIn.social`, or server action `signIn` at [auth/actions:32](app/modules/auth/actions/index.ts#L32) with `disableRedirect: true`): better-auth generates the provider URL; the browser is redirected to GitHub/Google; callback hits `/api/auth/callback/{provider}`; session created; `requireUnAuth` in `/sign-in` would now redirect home.
- **Session transport:** HTTP-only cookie `better-auth.session_token` (or `__Secure-` variant on HTTPS). `session.cookieCache.maxAge = 300` (5 min) means **a revoked session can remain valid up to 5 minutes** against cached-cookie checks ([lib/auth.ts:10-14](lib/auth.ts#L10)) — the source comment acknowledges this trade; the proxy only checks cookie *presence* regardless.
- **Sign-out:** `signOut` action → server deletes session row → six cookies force-deleted ([auth/actions:51-59](app/modules/auth/actions/index.ts#L51)) → `redirect('/sign-in')`. The explicit cookie deletion exists because the proxy would otherwise bounce `/sign-in` → `/` → `/sign-in` in a loop.

### 10.3 Creating a workflow

1. Dialog `NewWorkflowButton` → `createWorkflow(name)` server action ([actions:42](app/modules/workflows/actions/index.ts#L42)).
2. `prisma.workflow.create({ data: { name, userId } })` — `nodes`/`edges` default to `[]`, `active=false`.
3. `revalidatePath("/")` then **`redirect(`/workflows/${id}`)`** — control never returns to the client for a thrown NEXT_REDIRECT; the editor route renders.
4. Editor page: `getWorkflow(id)` → ownership-scoped fetch → `redactValue` on the graph → `<WorkflowEditor><WorkflowBuilder …/>`.
5. Empty canvas → `CanvasEmptyState` → "Add a trigger" button → `addNodeAtCenter("manual-trigger")`.

### 10.4 Editing and autosave

```mermaid
sequenceDiagram
  participant U as User
  participant XY as XYFlow state
  participant AU as useAutosave
  participant SA as saveWorkflowGraph-server-action
  participant DB as Workflow row

  U->>XY: drag/connect/edit node
  loop every render
    AU->>AU: serialize → compare vs baseline
  end
  U-->>XY: (quiet for 1.5 s)
  AU->>SA: canonical {nodes, edges}<br/>(debounced)
  SA->>DB: UPDATE … WHERE id=? AND userId=?<br/>(updateMany — no throw on 0 rows)
  SA->>CACHE: updateTag(workflows:{userId})<br/>(dashboard list cache invalidated)
  SA-->>AU: { ok: true } | { ok: false, error }
  AU-->>U: nav pill: "Saving…" → "All changes saved" | "Couldn't save"
```

`onStatusChange` flows through `SaveStatusContext` into `SaveIndicator`. If the tab crashes between debounce and server commit, the edit is lost — no `beforeunload` flush exists (§22).

### 10.5 Manual run — end to end (the most important flow in the app)

```mermaid
sequenceDiagram
  participant U as User
  participant B as WorkflowRunButton<br/>workflow-editor.tsx:31
  participant SA as triggerWorkflow-action
  participant DISP as dispatchExecution
  participant DB as Postgres
  participant INN as Inngest
  participant F as executeWorkflow-serve
  participant E as runWorkflow / LangGraph
  participant RT as Realtime

  U->>B: click ▶ "Run workflow"
  B->>SA: startRun(workflowId) → triggerWorkflow(id)
  SA->>DB: findFirst workflow {id, userId}
  SA->>DISP: dispatchExecution(workflowId, "MANUAL")
  DISP->>DB: INSERT Execution(status=RUNNING, trigger=MANUAL, data=input∥null)
  DISP->>INN: inngest.send(workflow/triggered{…})
  alt send fails
    DISP->>DB: UPDATE Execution → ERROR + finishedAt + data.error
    DISP-->>SA: { error } → 502/UI error
  else sent
    DISP-->>SA: { executionId }
    SA-->>B: executionId (redirect/refresh NOT done for manual)
  end
  B->>B: overlay = {}; setExecutionId(id)
  INN->>F: POST /api/inngest (signed)
  F->>E: step.run("run-workflow", () => runWorkflow(executionId))
  E->>DB: execution.findUniqueOrThrow + workflow
  E->>E: parse → compile → invoke(item)
  loop each node
    E->>DB: INSERT ExecutionStep(RUNNING)
    E->>RT: publish node-status{running}
    RT-->>B: WSS event → BaseNode spinner appears
    E->>E: runNode(...)
    E->>DB: UPDATE step → SUCCESS|ERROR + output/error
    E->>RT: publish node-status{success|error}
    RT-->>B: BaseNode ✓/✗ (edges stay uniform — see §22.11)
  end
  E->>DB: UPDATE Execution → SUCCESS|ERROR + finishedAt + data=item
  B-->>U: chips "Running… done n" → terminal chip 5 s
```

Where the run actually starts: **the Inngest function**, not the click. If Inngest is unreachable, no steps exist and the row is closed `ERROR` by `dispatchExecution` — the user sees "Couldn't start the run — is the Inngest dev server running?".

### 10.6 Mid-run refresh and the snapshot adoption path

1. `ExecutionOverlayProvider` mounts → `GET /api/workflow/{id}/execution-snapshot` (no `executionId`) → latest run.
2. Steps come back redacted; overlay painted immediately — finished nodes show ✓/✗ before realtime connects.
3. If latest run `status == "RUNNING"`, `setExecutionId` → `useExecutionRealtime` subscribes (token from `/api/realtime-token`) **and** `useExecutionPoll` becomes eligible (enabled only while realtime not open); poll backs off 2.5 s on errors.
4. Node IO is never in the realtime payload (`output` is published but the overlay only stores `status`/`errorMessage` — the payload's `output` is currently ignored by `applyNodeStatus`); step details are fetched from the snapshot/detail pages.

### 10.7 Webhook-triggered run (GitHub push)

```mermaid
sequenceDiagram
  participant GH as GitHub
  participant WH as /api/webhooks/[workflowId]/github
  participant DB as Postgres
  participant DISP as dispatchExecution → Inngest → Engine
  participant UI as Open-editor-any-session

  GH->>WH: POST push event<br/>x-github-event: push · x-hub-signature-256<br/>(secret from node config)
  WH->>WH: rate-limit 120/min/key(github:WF)
  WH->>DB: workflow.findUnique (no user scoping — public endpoint)
  WH-->>GH: 403 if inactive | 400 if no github-trigger node
  WH->>WH: events config filter (e.g. push only) → 204 otherwise
  WH->>WH: readJsonBody (≤256 KB) · sign256(secret, raw) vs header
  Note over WH: timing-safe compare; mismatch → 401
  WH->>DISP: dispatchExecution(WF, "GITHUB", { ...payload, event, delivery })
  DISP-->>GH: 200 { ok, executionId }
  UI-->>UI: (if viewing that workflow) overlay updates via realtime/poll
```

GitHub accepts 2xx and 204 (filtered) as delivered; anything else triggers retries — so a `403` for inactive workflows will retry from GitHub's side (documented limitation, §22).

### 10.8 Retry of a failed execution

`retryExecution` ([actions:178](app/modules/workflows/actions/index.ts#L178)) finds the execution, re-dispatches with the stored `execution.data` and the original `execution.trigger`, and passes **`execution.id` as the new run's `retryOfId`** — so retries form a first-class linked chain (`Execution.retryOfId`, a self-relation added by migration `20261115210441_add_execution_retry_of`). It is a fresh whole-graph replay, not a resume: all steps re-execute, and the new row records its provenance.

Plumbings added for this: `dispatchExecution` accepts an optional 4th argument `retryOfId` ([dispatch-execution.ts](app/modules/workflows/lib/dispatch-execution.ts)), `getExecutions` selects `retryOfId` for the list, and `getExecution` now also returns `execution.retries` (recent retries, status/startedAt). **As of this analysis the chain is not yet rendered in the Executions UI** — the schema, plumbing and redacted shape are in place; the surface work is pending. Behavioral note that still applies: after a SUCCESS, `execution.data` holds the final payload — retrying a *succeeded* run re-feeds that final item as input (after a failure, `data` is untouched and holds the trigger input). This asymmetry survives the retry-of work.

### 10.9 Template instantiation

`UseTemplateButton` → `createWorkflowFromTemplate(templateId)` ([templates/actions:14](app/modules/templates/actions/index.ts#L14)) → `getTemplate(id)` (static registry) → `prisma.workflow.create` with the template's node/edge JSON → `revalidatePath("/")` → redirect to the editor. No credentials travel; templates carry placeholder config only.


### 10.10 Minute-by-minute: what actually runs, in order

The sequence diagrams above show *who* talks to whom. This table shows the same manual run as a **timeline of execution** — the order in which real functions fire, with the data handed from one to the next. Offsets are illustrative human-time, not measured benchmarks; the ordering is verified from the call graph in §9.

| Moment | Layer / module | Function that executes | Data passed in → out |
|---|---|---|---|
| T+0.0 s | Client editor | `WorkflowRunButton.handleRun` → `startRun(workflowId)` ([workflow-editor.tsx:36](app/modules/workflows/components/workflow-editor.tsx#L36)) | click → `startTransition` with the workflow id |
| T+0.01 s | Client overlay | `ExecutionOverlayProvider.startRun` ([execution-context.tsx:105](app/modules/canvas/components/execution-context.tsx#L105)) | clears overlay, sets local `executionId` after the action resolves |
| T+0.02 s | Server action | `triggerWorkflow` → `requireAuth()` → owner-scoped `findFirst` ([workflows/actions:125](app/modules/workflows/actions/index.ts#L125)) | cookie → `user.id` → workflow row or `Error("Workflow not found")` |
| T+0.05 s | Dispatch | `dispatchExecution(workflowId, "MANUAL")` ([dispatch-execution.ts:13](app/modules/workflows/lib/dispatch-execution.ts#L13)) | creates `Execution(RUNNING)` → row id |
| T+0.06 s | Inngest client | `inngest.send(workflowTriggered.create(...))` | `{workflowId, executionId, trigger, input}` → event enqueued; on failure the row is closed `ERROR` and a message bubbles to the banner |
| T+0.1 s | Invalidation | `updateTag('executions:{userId}')`, `updateTag('stats:{userId}')` | tags only — no user data crosses the cache boundary |
| T+0.2 s | Inngest serve | `executeWorkflow` → `step.run("run-workflow", () => runWorkflow(executionId))` ([execute-workflow.ts:5](app/modules/inngest/functions/execute-workflow.ts#L5)) | execution id → LangGraph run |
| T+0.25 s | Engine load | `prisma.execution.findUniqueOrThrow({include:{workflow:true}})` ([run-workflow.ts:14](app/modules/engine/lib/run-workflow.ts#L14)) | id → `{data, workflow.nodes, workflow.edges}` |
| T+0.26 s | Parse | `parseWorkflowGraph` → `parseNodes`/`parseEdges` | raw JSON → canonical typed graph (bad entries dropped) |
| T+0.27 s | Compile | `compileWorkflow` → `findTrigger`, `addNode(actions)`, conditional/static edges, terminals → `END` | graph → runnable `StateGraph` |
| T+0.3 s | Invoke | `app.invoke({item: execution.data ?? {}, branch: "", nodeResults: {}})` | trigger payload seeds `item` |
| Per node | Engine step | `executeCanvasNode` → INSERT `ExecutionStep(RUNNING)` → `publishNodeStatus(running)` → `runNode` → UPDATE step → `publishNodeStatus(success\|error)` | `state.item` → executor `{item, branch, output}` → next `state.item` |
| Live | Client overlay | `useExecutionRealtime` delta → `applyNodeStatus` → `overlaysEqual` guard → `BaseNode` glyph | `{nodeId,status,error}` → canvas repaint; edges stay uniform (§22.11) |
| Fallback | Client poll | `useExecutionPoll` snapshot fetch every 1.2 s (2.5 s on error) | `ExecutionStep` rows → same overlay; stops at terminal |
| End | Engine | `runWorkflow` UPDATE `Execution(SUCCESS\|ERROR, finishedAt, data=final item)` | final payload → durable record for Executions UI / retry |
| End +5 s | Client | terminal chip auto-dismiss ([workflow-builder.tsx:70](app/modules/canvas/components/workflow-builder.tsx#L70)) | `runState` → chip removed |

**Autosave, minute by minute:** edit → XYFlow mutates node objects → each render `useAutosave` canonicalizes and compares → 1.5 s of quiet → `saveWorkflowGraph` → owner-scoped `updateMany` → `updateTag('workflows:{userId}')` → nav pill shows `saved`. A second edit inside the 1.5 s window cancels the first timer; only the final canonical graph is written. The full per-line explanation is in §8.8, the diff-gate rationale in §17 D10.


## 11. API and Communication Flows

### 11.1 Route handler inventory

| Route | Methods | Auth model | Purpose |
|---|---|---|---|
| [`/api/auth/[...all]`](app/api/auth/[...all]/route.ts) | GET, POST | none (public by design) | better-auth handler: sign-in/up, OAuth callbacks, session, sign-out |
| [`/api/inngest`](app/api/inngest/route.ts) | GET, POST, PUT | Inngest request signing (prod) / open in dev | Inngest serve endpoint; `maxDuration = 300` (5 min run cap) |
| [`/api/realtime-token`](app/api/realtime-token/route.ts) | GET | session + execution ownership | Mint subscribe-only channel token `execution:{id}`, topic `node-status` |
| [`/api/webhooks/[workflowId]`](app/api/webhooks/[workflowId]/route.ts) | GET, POST, PUT, PATCH, DELETE | per-node secret header (optional) | Generic webhook ingress; n8n-compatible `{body, headers, query}` |
| [`/api/webhooks/[workflowId]/github`](app/api/webhooks/[workflowId]/github/route.ts) | POST | `X-Hub-Signature-256` HMAC (optional) | GitHub events; event-type filter; 204 for unsubscribed events |
| [`/api/webhooks/[workflowId]/telegram`](app/api/webhooks/[workflowId]/telegram/route.ts) | POST | `x-telegram-bot-api-secret-token` (optional) | Telegram updates; extracts `chat_id`/`text` for downstream `{{chat_id}}` |
| [`/api/workflow/[workflowId]/execution-snapshot`](app/api/workflow/[workflowId]/execution-snapshot/route.ts) | GET | session + ownership | Redacted latest/specified execution + steps for the overlay |

**There is no REST CRUD API for workflows.** All dashboard mutations are server actions (better type-safety, no serialization layer); the API surface exists only for machine callers (GitHub/Telegram/OpenAI-compatible) and realtime.

### 11.2 Auth matrix

| Caller | Path | Credential |
|---|---|---|
| Browser user | Server actions | session cookie; `requireAuth()` inside each |
| Browser user | `/api/realtime-token`, `execution-snapshot` | session cookie; ownership check |
| GitHub | `/api/webhooks/[id]/github` | `X-Hub-Signature-256: sha256=` HMAC-SHA256 of raw body |
| Telegram | `/api/webhooks/[id]/telegram` | `x-telegram-bot-api-secret-token` header, timing-safe compare |
| Any HTTP client | `/api/webhooks/[id]` | optional `x-webhook-secret` header |
| Inngest platform | `/api/inngest` | signed request verification (signing key) in prod |
| Stripe-like future callers | `/api/webhooks/[id]` | same as generic |

### 11.3 Realtime wire protocol

- Channel: `execution:{executionId}` ([channels.ts:4-18](app/modules/inngest/realtime/channels.ts#L4))
- Topic: `node-status` with static schema `{ nodeId: string; status: "running"|"success"|"error"; output?: unknown; error?: string }`.
- Publisher: `publishNodeStatus` — wraps `inngest.realtime.publish(channel["node-status"], payload)` in try/catch (best-effort).
- Subscriber: `useRealtime` → delta messages; `applyNodeStatus` merges into overlay; error messages preserved.

### 11.4 Request lifecycle — POST webhook to finished run (all layers)

```mermaid
flowchart LR
  R[HTTP POST] --> P["proxy: not matched → passthrough<br/>(webhooks aren't session-gated)"]
  P --> RL[rate limit 120/min]
  RL --> WK[find workflow + trigger node]
  WK --> AUTH[verify secret/HMAC]
  AUTH --> SIZE[256 KB cap]
  SIZE --> ROW[create Execution]
  ROW --> EVT[inngest.send]
  EVT --> R200["200 response"]
  EVT -.-> SERVE["/api/inngest serve"]
  SERVE --> INVOKE[graph.invoke]
  INVOKE --> STEPS[("ExecutionStep per node")]
  STEPS --> PUB[realtime publish]
  PUB -.WSS.-> CANVAS[Open canvas]
```

## 12. Database Architecture and Data Relationships

### 12.1 ER diagram (Prisma schema: [prisma/schema.prisma](prisma/schema.prisma))

```mermaid
erDiagram
  user ||--o{ session : "has"
  user ||--o{ account : "has"
  user ||--o{ workflow : "owns"
  user ||--o{ credential : "owns"
  workflow ||--o{ credential : "scopes (nullable)"
  workflow ||--o{ execution : "runs as"
  execution ||--o{ executionStep : "records"
  execution ||--o{ execution : "retryOf (self-link)"

  user {
    string id PK
    string email UK
    string name "nullable"
    boolean emailVerified
    string image "nullable"
    datetime createdAt
    datetime updatedAt
  }
  session {
    string id PK
    string token UK
    datetime expiresAt
    string ipAddress "nullable"
    string userAgent "nullable"
    string userId FK
  }
  account {
    string id PK
    string accountId
    string providerId
    string password "nullable (hash)"
    string accessToken "nullable"
    string refreshToken "nullable"
    string userId FK
  }
  verification {
    string id PK
    string identifier
    string value
    datetime expiresAt
  }
  workflow {
    string id PK
    string name
    boolean active "default false"
    json nodes "default []"
    json edges "default []"
    string userId FK
  }
  execution {
    string id PK
    string status "RUNNING|SUCCESS|ERROR|WAITING"
    string trigger "MANUAL|WEBHOOK|TELEGRAM|GITHUB|SCHEDULE"
    json data "nullable; final payload or trigger input"
    datetime startedAt
    datetime finishedAt "nullable"
    string workflowId FK
    string retryOfId "nullable, self-FK (Retry)"
  }
  executionStep {
    string id PK
    string nodeId "canvas id, e.g. n1"
    string nodeName
    string nodeType
    string status "RUNNING|SUCCESS|ERROR|WAITING"
    json input
    json output
    string error "non-null; '' when OK"
    datetime startedAt
    datetime finishedAt "nullable"
    string executionId FK
  }
  credential {
    string id PK
    string name
    string provider
    bytes encryptedData "iv‖tag‖ct (AES-256-GCM)"
    string userId FK
    string workflowId FK "nullable; null = workspace-wide"
  }
```

### 12.2 Table-by-table notes

- **`user` / `session` / `account` / `verification`** — better-auth tables with lowercase `@@map`. `account.password` stores the better-auth hash (scrypt) for the email/password provider. Session tokens unique-indexed; session cascades on user delete.
- **`workflow`** — the graph *is* the row: `nodes`/`edges` JSONB with `[]` defaults. `@@index([userId, updatedAt(sort: Desc)])` serves the dashboard sort; `@@index([userId])` serves isolation checks. No optimistic-concurrency column — autosave is last-write-wins (§22).
- **`execution`** — denormalized run record. `data` starts as the trigger payload (set at dispatch) and is **overwritten** with the final payload at completion ([run-workflow.ts:29-36](app/modules/engine/lib/run-workflow.ts#L29)) — the original input is only recoverable if the final item equals it or via retry history. Indexes: `[workflowId]`, `[workflowId, startedAt Desc]` (added by `20261114000002_add_workflow_indexes`).
- **`executionStep`** — per-node IO. `input` is the payload *as seen by the node* (full item, pre-node), `output` the node's `output` (falls back to `item`). `error` is `TEXT NOT NULL` — empty string means OK; truncated to 1000 chars on failure.
- **`credential`** — single blob `encryptedData` (`iv‖tag‖ct`), never selected into the UI; provider is a free string (registry: `openrouter|openai|anthropic|google|github|notion|telegram|custom`). `workflowId` is **nullable**: `NULL` means the key is visible to every workflow in the workspace, a value scopes it to one workflow and is enforced on every resolution path (§14.3).

### 12.3 Migrations (6)

| Migration | Contents |
|---|---|
| `20261114000000_baseline` | `user`, `session`, `account`, `verification` + indexes/FKs |
| `20261114000001_add_workflow_models` | `ExecutionStatus`/`TriggerType` enums; `Workflow`, `Execution`, `ExecutionStep` + FKs |
| `20261114000002_add_workflow_indexes` | Composite `userId+updatedAt`, `workflowId+startedAt` indexes (re-created replacement for a deleted `20261113231927_add_workflow_indexes` — see §21) |
| `20261115115752_add_credentials` | `credential` table (`BYTEA encryptedData`) |
| `20261115210441_add_execution_retry_of` | `Execution.retryOfId` TEXT + self-FK `Execution_retryOfId_fkey` (ON DELETE SET NULL) |
| `20261208000000_add_credential_workflow_scope` | `credential.workflowId` TEXT (nullable) + self-scoping FK to `Workflow` (ON DELETE CASCADE) + `@@index([userId, workflowId])`. NULL preserves old workspace-wide behaviour |

Prisma 7 doesn't use `url = env(...)` in the datasource block; connection comes from the **driver adapter** (`@prisma/adapter-pg`) at runtime and from `datasource.url` in [prisma.config.ts](prisma.config.ts) for CLI. `DIRECT_URL` falls back to `DATABASE_URL` — on pooled Neon, prefer setting `DIRECT_URL` (migrations through pgBouncer cause advisory-lock pain — [Doc] comment in prisma.config.ts).

### 12.4 Why JSON-in-Postgres instead of a node/edge table

**[Impl, likely deliberate]** — the graph is edited as a unit, loaded as a unit, autosaved as a unit; querying *inside* the graph is never needed except `findTriggerNode` (a linear scan in JS, acceptable at 13 node types and small graphs). A normalized `workflow_node` table would buy integrity constraints but cost a join on every page load and every run, for zero observed query benefit. Trade-off: **no DB-level integrity on graph shape** — corrupt JSON, unreachable edges, duplicate ids are all possible; the engine mitigates with strict parse + LangGraph compile errors → `ERROR` status, not corruption.

## 13. State Management and Data Flow

CoralFrame uses **five** distinct state systems, deliberately kept disjoint (plus a cached server-read layer that is a *view* of system #1, not a sixth source of truth):

```mermaid
flowchart TB
  A["1. Server state<br/>(Postgres via RSC + server actions)"]
  B["2. Canvas state<br/>(useNodesState/useEdgesState)"]
  C["3. Persisted-graph mirror<br/>(autosave canonical serialization)"]
  D["4. Ephemeral run overlay<br/>(ExecutionOverlayContext)"]
  E["5. UI chrome state<br/>(panel open, palette collapsed, theme)"]
  F["Cached read layer<br/>'use cache' + tags (view of #1)"]

  A -->|initialNodes/edges props| B
  B -->|canonical serialize, 1.5s debounce| C -->|UPDATE| A
  D -->|node status glyphs| B
  E -->|localStorage / contexts| B
  A -->|userId-keyed tagged reads| F -->|redacted props| A
```

1. **Server state** — the source of truth. Pages fetch via `prisma` (RSC) or server actions; redaction applied at the boundary; `revalidatePath` controls shell freshness after mutations and `updateTag` controls cached-data freshness (both used by rename/toggle/create/delete; **neither is used by autosave on the RSC path** — the editor keeps its own client state and only invalidates the workflow-list tag). Read-heavy lists are served from the cached layer (§5.5) with a 30 s stale window and per-user tags.
2. **Canvas state** — XYFlow's `useNodesState`/`useEdgesState`. Ephemeral interaction fields (`selected`, `dragging`, `measured`) live here and never persist (strip on serialize/parse).
3. **Autosave mirror** — refs `serialized`/`serializedEdges` hold the last-known-server JSON; the diff gate is `!==` on strings. This is the entire consistency mechanism between #1 and #2: no CRDT, no versioning, no conflict detection — last tab to save wins.
4. **Execution overlay** — `useState` in `ExecutionOverlayProvider`, Context-distributed. Written by realtime handler and poller; read by nodes/edges/panel/builder-chips. **Never persisted** (by design: it'd thrash autosave, and it's reconstructible from `ExecutionStep`).
5. **Chrome** — `useSyncExternalStore` for palette collapse (localStorage, custom event + `storage` listener for cross-tab), `next-themes` for theme, plain `useState` elsewhere.

**Cross-boundary rules enforced by code:** server → client data passes only through redacting selects; client → server only through typed server actions (`saveWorkflowGraph` accepts `unknown[]` but doesn't trust it — it persists after client-side canonicalization and server-side JSONB cast; ownership re-checked server-side).

## 14. Authentication and Security Architecture

### 14.1 Identity stack

```mermaid
flowchart LR
  U[User] --> CF[Sign-in UI]
  CF -->|HTTPS| APP[better-auth<br/>/api/auth/*]
  APP -->|adapter| PR[("Postgres<br/>user/session/account/verification")]
  subgraph Security layers, outermost first
    PX["1. proxy.ts<br/>cookie presence + security headers"]
    RSC["2. Pages<br/>getCurrentUser() / requireAuth()"]
    SA["3. Server actions<br/>requireAuth() + ownership-scoped queries"]
    DB["4. Prisma queries<br/>{ id, userId } predicates"]
    RED["5. Redaction<br/>redactValue before client serialization"]
  end
```

**better-auth** ([lib/auth.ts](lib/auth.ts)):

- `emailAndPassword: { enabled: true }` — works out of the box (scrypt hashing, email verification **not required** by default; `emailVerified` stored but not enforced anywhere in this codebase).
- `socialProviders.github/google` — **placeholder fallbacks when env vars are missing** (`"github_client_id_placeholder"`), so `/api/auth` never crashes at init; the OAuth dance itself then fails at the provider. Email/password always works.
- `session.cookieCache: { enabled: true, maxAge: 300 }` — session payload cached client-side in a signed cookie for 5 min; revocation latency up to 5 min. [Doc] the source comment says exactly this.
- Sessions are DB rows (not JWT-only) — revocation is a row delete; `signOut` also force-clears six cookie names including `__Secure-` variants.

### 14.2 Layer-by-layer behavior

**Layer 1 — `proxy.ts` ([measured])** — the Next.js 16 Proxy. What it *intends* (per its regexes) vs what it *does*:

| Path | Intended | Actual (verified by executing the regex) |
|---|---|---|
| `/` | protected | **protected** (exact match) |
| `/dashboard…`, `/settings…`, `/profile…`, `/admin…` | protected | protected (these routes don't exist in the app) |
| `/sign-in` (+ sign-up, forgot/reset) | redirect-if-authed | works |
| `/api/auth/*` | public | public |
| `/api/webhooks/*`, `/api/inngest`, `/api/realtime-token`, `/api/workflow/*` | matched by `api\/(?!auth)` branch → protected | **NOT matched** — the branch requires a further `$` or `/` after `api/`, which no real API path satisfies (verified: all return false) |
| `/credentials`, `/executions`, `/templates`, `/workflows/[id]` | — (not in any regex) | **NOT matched — public at this layer** |

So the proxy protects only `/`. Every other protected page still enforces auth **server-side** via `getCurrentUser()` + `redirect("/sign-in")` in the page body (all `(root)` pages do this; the workflow editor does so via `getWorkflow` → `requireAuth`). API routes each check `getCurrentUser()` themselves (401 JSON). **The application is not broken — but the proxy is doing far less than its comments imply.** [Impl, verified by executing the regexes — see Appendix B].

**Layer 2 — Pages:** every `(root)` page starts with `getCurrentUser()`; false → `redirect("/sign-in")`. The `(auth)/sign-in` page inverse-gates via `requireUnAuth` and sanitizes `callbackURL` to same-origin paths ([sign-in/page.tsx — `safeCallbackURL`](app/(auth)/sign-in/page.tsx)).

**Layer 3 — Server actions:** `requireAuth()` at handler entry; **ownership predicates in the query itself** (`where: { id, userId }`) rather than post-hoc checks — a foreign id simply yields `null`/zero rows. `updateMany`+`deleteMany` patterns everywhere (never `update({ where: { id } })` without `userId`).

**Layer 4 — Webhook ingress:** unauthenticated *by design*; trust comes from (a) per-workflow in-memory rate limit (120/min; single-instance only), (b) optional per-node secret, (c) HMAC verification for GitHub (`X-Hub-Signature-256`, timing-safe), (d) Telegram secret-token compare, (e) 256 KB body cap, (f) `active`-workflow gate, (g) secret-stripping header whitelist before persistence.

**Layer 5 — Redaction at egress:** `redactValue` applied in `getWorkflows`, `getWorkflow`, `getExecution(s)`, snapshot route, execution detail rendering. Input/output shown in the UI never contains secret-typed keys/values in clear.

### 14.3 Credential vault

Covered in §8.5. Additional properties:

- Ownership enforced at `resolveCredential` — one workspace cannot spend another's credential. Workflow scoping is additionally enforced at run time: `runWorkflow` passes `workflow.id` → `compileWorkflow` → `executeCanvasNode` → `runNode` → each secret-using executor → `resolveConfigSecret`/`resolveCredential`; webhook routes pass the same id from their path parameter. A key created for workflow A cannot be spent by workflow B even if a node in B carries its id.
- Ciphertext blob is opaque (`Bytes`); swapping envelopes between rows fails GCM verify (authentication tag mismatch) — test asserts round-trip tamper failure ([lib/credentials.test.ts](lib/credentials.test.ts)).
- The vault has **no rotate/re-encrypt-all function** — key rotation = manual (documented as limitation; re-encrypt per credential via update).
- `CREDENTIALS_ENCRYPTION_KEY` **is** in `.env.example` (with the `openssl rand -hex 32` hint) and is called out by the README's "Security & credentials" section. One gap: `.env.example` omits `GOOGLE_REFRESH_TOKEN` and the `INNGEST_*` keys — see §19/§22.7.

### 14.4 SSRF and outbound requests

Only **user-defined URLs** pass through the SSRF guard (the `http-request` node). Fixed integration endpoints (Telegram, GitHub, Notion, Google, OpenRouter, Google OAuth) use plain `fetch` — their destinations are constants, not user input, so SSRF doesn't apply. Consequences: an attacker who can change the constant… can't (server-side code). The one dynamic URL in plain fetch is the Google Calendar `calendarId` (path-segment encoded via `encodeURIComponent`) — safe from path injection.

### 14.5 Security headers

Proxy applies to *matched* responses only: `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-DNS-Prefetch-Control: on`. Next.js itself sets `X-Powered-By` removal? (Not configured — `poweredByHeader` default is on; minor.) CSP is **not** set anywhere (see §22).

### 14.6 What is NOT protected (explicit)

- `.env` handling is manual (gitignored, `.env.bak` sits in working dir untracked).
- Rate limiter is per-process; serverless/multi-instance deployments get per-instance buckets (120/min × N instances effective).
- No CSRF token machinery is needed for server actions (Next Origin-check + SameSite cookies); webhook endpoints are POST-from-third-parties by design and rely on HMAC/secrets, not cookies.
- `useOptimistic` toggles activation before server confirmation — a failed toggle shows an error but the switch reverts only on re-render with server state (acceptable UX trade).
- Availability of `generateStaticParams`-style caching could leak? No caching of authed pages is configured (`instant=false`, dynamic).

## 15. Background Jobs and Event Processing

### 15.1 Inngest topology

```mermaid
sequenceDiagram
  participant App as Next.js process
  participant INN as Inngest-cloud-dev
  participant F as executeWorkflow

  App->>INN: PUT/GET/POST /api/inngest (serve)
  INN->>F: invoke fn "execute-workflow"<br/>event workflow/triggered
  F->>F: step.run("run-workflow", …)
  F-->>INN: { ok, workflowId, executionId }
```

- **Client:** [app/modules/inngest/client.ts](app/modules/inngest/client.ts) `new Inngest({ id: "coralframe" })`.
- **Function:** [functions/execute-workflow.ts](app/modules/inngest/functions/execute-workflow.ts#L5) — triggers on `workflow/triggered`; the whole `runWorkflow` is one `step.run` so Inngest memoizes it — **a retry of the step re-executes the entire workflow, creating a duplicate set of `ExecutionStep` rows** (steps are not keyed by Inngest step ids). See §22 — biggest correctness wart in the async layer.
- **Serve:** [api/inngest/route.ts](app/api/inngest/route.ts#L6) — `maxDuration = 300`; Vercel/Node long-limit dependency.
- **Dev:** requires `inngest-cli dev` (dependency present); failure mode is handled (dispatch marks ERROR).

### 15.2 Realtime as a job side-channel

Publisher: `executeCanvasNode` → `publishNodeStatus` → `inngest.realtime.publish(executionChannel(executionId)["node-status"], …)`.

- Not awaited semantically — `await`ed in code, but errors are swallowed to `console.warn` ([publish-node-status.ts:16-19](app/modules/inngest/realtime/publish-node-status.ts#L16)) so a realtime outage never fails a run.
- Channel name embeds the execution id — **unguessable** (cuid), and token minting is ownership-checked, so cross-workspace snooping is blocked at the token endpoint.
- `output` is sent over realtime but **dropped by the client** (`applyNodeStatus` reads only `status`/`error`) — a conscious size/privacy choice (output may contain secrets pre-redaction!). Detail pages fetch outputs via the redacting snapshot route instead.

### 15.3 No other background processing exists

No cron/scheduled sweep, no outbox, no queue for webhook retries (GitHub retries on non-2xx at its own layer), and `SCHEDULE` trigger type is **unimplemented** (enum reserved; no node type, executor, or dispatcher).

### 15.4 Failure & retry semantics

| Failure point | Behavior |
|---|---|
| `inngest.send` throws (dev server down / bad keys) | Execution row → `ERROR`, explanatory `data.error`; caller gets `{error}` → 502 (webhook) / thrown message (UI) |
| Inngest function throws (compile error, node exception) | `step.run` fails → `runWorkflow` catch → Execution `ERROR` + finishedAt; Inngest may retry the *function* (config: none specified — Inngest default retry policy applies; each retry re-runs all steps) |
| Step DB write fails mid-run | `executeCanvasNode` catch → tries to mark step ERROR (may itself fail) → run aborts → Execution ERROR |
| Realtime publish fails | swallowed; poller + snapshot still render truth |

## 16. External Integrations

### 16.1 Integration matrix

| Integration | Entry point | Auth | Direction | Failure semantics |
|---|---|---|---|---|
| **OpenRouter / OpenAI / Anthropic / Google** (LLM) | [ai.ts](app/modules/nodes/executors/ai.ts) via LangChain | API key: credential → inline → env | outbound | Step error w/ provider message; run → ERROR |
| **OpenRouter catalogue** | [catalogue.ts](app/modules/openrouter/lib/catalogue.ts) | none (public endpoint) | outbound | 5 min cache → stale-on-error → else error UI |
| **Telegram Bot API** | [telegram-send.ts](app/modules/nodes/executors/telegram-send.ts), [telegram webhook](app/api/webhooks/[workflowId]/telegram/route.ts) | bot token; webhook `x-telegram-bot-api-secret-token` | both | Send: throw on non-OK. Hook: 401/403/429/502 |
| **GitHub** | [github-create-issue.ts](app/modules/nodes/executors/github-create-issue.ts), [github webhook](app/api/webhooks/[workflowId]/github/route.ts) | token / `X-Hub-Signature-256` | both | Verify → 401; filter → 204; else dispatch |
| **Notion** | [notion-create-page.ts](app/modules/nodes/executors/notion-create-page.ts) | integration token `secret_…` | outbound | Step error w/ Notion message |
| **Google Calendar** | [google-calendar-event.ts](app/modules/nodes/executors/google-calendar-event.ts), [google-oauth.ts](lib/google-oauth.ts) | access token, or refresh-token exchange (`GOOGLE_REFRESH_TOKEN`) | outbound | Token exchange failure → step error |
| **Inngest** | [api/inngest](app/api/inngest/route.ts), [client](app/modules/inngest/client.ts) | dev: open; prod: signing key | both | Dispatch-time failure handled (§15.4); function failures surface in Inngest dashboard |
| **Neon Postgres** | [lib/prisma.ts](lib/prisma.ts) | `DATABASE_URL` / `DIRECT_URL` | — | Any DB error → page error boundary / action `{ok:false}` / run ERROR |

### 16.2 Credential → integration mapping

| Integration | Field read from credential payload | Fallback |
|---|---|---|
| OpenRouter / OpenAI / Anthropic / Google | `apiKey` (fallback `token`/`password`/`secret`) | env `OPENROUTER_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_API_KEY` |
| Telegram send | `botToken` | inline node config |
| GitHub create issue | `token` | inline node config |
| Notion | `token` | inline node config |
| Google Calendar | `token` | env `GOOGLE_REFRESH_TOKEN` + client pair |
| Generic webhook / GitHub / Telegram triggers | `secret` | inline node config |

### 16.3 Telegram specifics

The webhook route flattens `message ?? edited_message ?? channel_post ?? edited_channel_post ?? callback_query` into `{...update, message, chat_id, text}` — this is what makes `{{chat_id}}` and `{{text}}` work in the Telegram Send node after a Telegram trigger without extra mapping steps. `callback_query.data` is mapped to `text` so button presses behave like messages.

### 16.4 Credential validation endpoints (now wired in the working tree)

`lib/credential-validation.ts` (server action `testCredential`) validates stored credentials against the lightest official read endpoint per provider — GitHub `GET /user`, Notion `GET /v1/users/me`, Telegram `getMe`, OpenRouter `GET /credits`, OpenAI `GET /models`, Anthropic `GET /v1/models` (with `anthropic-version: 2023-06-01`), Google `models?key=`, and Google Calendar (exchange refresh token, then `calendarList` read). Owner-scoped, decrypts server-side, returns only ok/error text — no secret values ever leave the server. **Now wired in the working tree:** `testWorkspaceCredential` ([credentials/actions:66](app/modules/credentials/actions/index.ts#L66)) calls it, and `CredentialsClient`'s Test button ([credentials-manager.tsx:121-128](app/modules/credentials/components/credentials-manager.tsx#L121)) calls that action with a running/ok/error state per row.

### 16.5 GitHub specifics

Event filter (`config.events`, comma-separated, default empty = all) runs *before* signature verification? — No: **after** workflow/trigger-node checks but **before** body read? — Precisely: after `x-github-event` presence check and before reading the body ([github/route.ts:23-31](app/api/webhooks/[workflowId]/github/route.ts#L23)) — unsubscribed events get **204** (ack, no run) and never touch the signature/body machinery. Signature is verified on the **raw body** read with a 256 KB cap.

## 17. Architectural Decisions and Trade-offs

Each entry: approach **(A)** · what it solves **(P)** · evidence **[tags]** · alternatives **(Alt)** · trade-offs **(T)**.

**D1 — Workflow graphs as JSONB in Postgres, not a normalized node table.**
(P) One-unit load/save; schema-free evolution of node configs; cheap autosave. (A) [Impl] `Workflow.nodes/edges Json`. (Alt) `workflow_node`/`workflow_edge` tables; document store; dedicated graph DB. (T) No DB-enforced integrity, no partial updates, no cross-graph queries; `findTriggerNode` is a JS scan per webhook. Right call for an editor whose primary operation is whole-graph read/write at human edit speed. Parse-time validation (`parseNodes` drops bad entries) is the compensating control.

**D2 — LangGraph at execution time, not a custom walker.**
(P) Conditional edges (IF/Switch) with battle-tested semantics; reducer channels give last-write-wins `item`/`branch` semantics for free. (A) [Impl] `StateGraph` in compile-workflow. (Alt) Topological walker with explicit stack; n8n-style hand-rolled runner; Temporal workflows. (T) `@langchain/langgraph` is heavyweight on the serverless cold path; step rows are not idempotent across retries (§22); LangGraph error surfaces (thrown `Error`) are opaque to users except via `ExecutionStep.error`. No parallelism yet — sequential `.invoke` only, despite LangGraph's super-step model (nodes here are wired linearly/conditionally; LangGraph could run independent branches concurrently but the wiring doesn't exploit it).

**D3 — Inngest for background execution + Realtime for telemetry, DB as truth.**
(P) Durable invoke, signed serve endpoint, and a managed pub/sub — no bespoke socket server; client gets best-effort liveness without correctness risk. (A) [Doc] comments: "Realtime is best-effort telemetry — polling and DB are the source of truth" ([publish-node-status.ts](app/modules/inngest/realtime/publish-node-status.ts)). (Alt) WS gateway (e.g. custom Socket.IO), SSE route per run, pure polling. (T) Two transports to reason about; realtime adds an Inngest account dependency; poll fallback doubles the snapshot route's importance (hence its ownership check + redaction).

**D4 — Redact at the server boundary, never "trust the client".**
(P) Node configs may contain live API tokens; UI must see a runnable graph minus secrets. (A) [Doc+Impl] `redactValue` everywhere graphs exit; `redactGraph` unused because inlining was simpler. (T) Redaction is key/value *pattern* matching — a secret stored under a non-matching key (e.g. `config.foo = "ghp_…"`) is caught by value; a secret under `config.note = "hunter2"` is not. Depth cap 12 can truncate exotic graphs. False positives possible (`"token"` as a *label*, e.g. field named `tokenize`).

**D5 — One `NodeType` registry consumed by palette, canvas, inspector and (implicitly) executors.**
(P) "What steps exist" defined exactly once; adding a step = registry entry + executor + (optional) UI tweaks. (A) [Impl] `app/modules/nodes/lib/index.ts` + `app/modules/nodes/executors/index.ts`; comment: "Unknown node types fail with an actionable error". (T) Three maps to keep in sync (registry, executor dispatch, icon tiles/brand) — drift shows up as runtime "No executor for node type". Registry `switch` outputs say `[{id:"default"}]` while the canvas renders per-case handles dynamically — two sources of truth for Switch handles ([base-node.tsx:49-62](app/modules/canvas/components/nodes/base-node.tsx#L49) vs registry) — inconsistent but functional because the canvas — not the registry — renders handles. Documented here because it confused readers during analysis.

**D6 — better-auth with DB sessions + 5-minute cookie cache.**
(P) Revocable sessions without JWT blindness; cheap nav-time checks. (A) [Doc] `session.cookieCache.maxAge` comment (revocation lag). (T) Revocation lag ≤ 5 min; DB read per uncached request; sign-out needs manual cookie sweep (implemented, [auth/actions:51-59](app/modules/auth/actions/index.ts#L51)).

**D7 — Proxy exists but is nearly vestigial; auth enforced at data layer.**
(P) Next 16 pushes auth into the data layer (its own docs recommend not relying on proxy alone); pages/actions already call `requireAuth`. (A) [Impl] measured regexes — see §14.2. (T) The proxy *looks* authoritative but isn't — a reader auditing "where is the auth boundary" must land on server actions, not `proxy.ts`. Keeping it is harmless (headers + `/` gate + `/sign-in` bounce); fixing or deleting it is a §22 item.

**D8 — §23-driven persistent secrets beside the graph (`credentialId`) instead of inside it.**
(P) AES-256-GCM at rest; rotation without rewriting graphs; one vault for all providers. (A) [Doc] README "Security & credentials" + code comments. (T) Migration burden — raw inline secrets remain executable (by design, backward compat); the redactor hides them but the DB still holds them; only rotation actually purges them.

**D9 — Rate limiting per-process, in-memory, fixed window.**
(P) Zero-dependency abuse damping on webhook ingress. (A) [Impl] `checkRateLimit` Map of arrays. (T) Not shared across instances; unbounded `Map` growth across distinct workflow ids; no cleanup of idle buckets beyond window trimming.

**D10 — Autosave diff on canonical serialization strings.**
(P) XYFlow mutates node objects constantly (selection/drag); persisting live state would write noise every frame. (A) [Doc] long comment in use-autosave. (T) O(n) stringify per render cycle on large graphs (memo isn't used — each relevant render re-serializes everything; fine at palette scale, quadratic-ish at 100+ nodes); 1.5 s debounce loses work on tab crash; no `beforeunload` flush.

**D11 — Live overlay as separate context, never part of the graph.**
(P) Run telemetry must not trigger autosave or pollute persistence; nodes merge `overlay[id]` with `data.status` at render. (A) [Doc] execution-context comment: "The overlay is ephemeral context — it never reaches the persisted graph, so autosave stays quiet while a run is live." (T) Two sources of status (`data.status` legacy vs overlay) — nodes prefer overlay, fall back to `data.status`; `data.status` is never cleared on the server, so a stale `"error"` could render if overlay is empty and the node ran with an older failure (actually `parseNodes` preserves whatever `status` was persisted — inspect: `status: node.data?.status as …` — yes, persisted statuses are kept; relying on overlay is what makes current status correct).

**D12 — All graph mutations are server actions; APIs only for machines.**
(P) Type-safe mutations with no hand-written fetch layer; revalidation hooks. (T) Server actions aren't directly callable by external scripts/CI without the action protocol; bulk operations (rename 50 workflows) have no API by design.

**D13 — Redaction-then-persist for webhook headers.**
(P) Secret-looking headers never touch Postgres. (A) [Doc] `headerMap` comment "Secrets are stripped". (Impl) §11. (T) Signature headers are dropped even when they'd be useful for debugging — by design.

**D14 — Single-flight engine: `app.invoke` once per run, sequential steps.**
(P) Deterministic debugging; per-step DB rows make post-mortems trivial. (T) No fan-out concurrency within a run (LangGraph could); latency bound = Σ node latencies; long AI calls hold the function (maxDuration 300).

**D15 — `instant = false` opt-outs instead of disabling Cache Components.**
(P) Keep prerendered shells for navigations, exempt only session-dependent pages — [Doc] comment in `(root)/layout` and `instant` docs. The working tree also moved `TopNav`/`DashboardRail` into that layout so the prerendered shell stays mounted across navigations. (T) The home page missed the opt-out (§22); CI-time validation would catch drift (framework has level `'warning'` only today).

**D16 — Tag-based server caching for dashboard reads, session resolved outside the cache.**
(P) The dashboard reads the same three list queries on every navigation; hitting Postgres each time is wasteful, but caching session-dependent data by cookie is both unsafe and impossible during prerender. Solution: the server action authenticates first, then calls `"use cache"` functions keyed only by `userId`; each is tagged per tenant, uses the `dashboard` `cacheLife` profile, and mutations call `updateTag` with the same tags. (A) [Impl] [`cached-queries.ts`](app/modules/workflows/lib/cached-queries.ts), [`credentials-cache.ts`](lib/credentials-cache.ts), `updateTag` calls in workflow/credential/template actions, `cacheLife.dashboard` + `staleTimes.dynamic` in [`next.config.ts`](next.config.ts). Comments in the new files state the intent explicitly ("the cached scope never sees cookies/headers", "the vault module stays cache-free — tests import it directly"). (Alt) `unstable_cache`/`revalidateTag` (older API), caching whole RSC pages, React `cache()` per request only (no cross-request reuse), or no cache at all. (T) Up to 30 s of staleness is accepted for reads that didn't originate from this user's own mutation; any new write path that forgets `updateTag` leaves stale UI; per-user tags multiply cache entries and invalidation fan-out. Redaction was deliberately kept *inside* the cached workflow-list function so a cache hit cannot leak a raw graph — a subtle but important correctness detail.

**Architectural reading — what kind of system this is:** CoralFrame is an *interpreter*, not a compiler. Its correctness invariants live in three places: the parse layer (drops garbage), the executor contracts (`ExecutorResult`), and the DB constraint set (FKs + enums). Everything else is convention. That's an appropriate architecture for a product whose graph language is growing a node type at a time.

## 18. Error Handling and Failure Scenarios

### 18.1 Error propagation map

```mermaid
flowchart TD
  subgraph Node executor throws
    E1["step marked ERROR<br/>message ≤ 1000 chars"] --> E2[publish node-status error]
    E2 --> E3[LangGraph aborts<br/>throw propagates]
    E3 --> E4["runWorkflow catch:<br/>Execution → ERROR + finishedAt<br/>rethrown to Inngest"]
  end
  E4 --> E5{Inngest retry?}
  E5 -->|yes| E6[Whole run re-executes<br/>DUPLICATE step rows]
  E5 -->|no/gives up| E7[Execution remains ERROR]
```

### 18.2 Failure table

| Scenario | Detection | User-facing result | Recovery |
|---|---|---|---|
| Inngest dev server down; `.env` missing signing keys | `inngest.send` rejects | "Couldn't start the run — is the Inngest dev server running?" | Start dev server / set keys |
| Webhook for unknown workflow id | `findUnique` → null | 404 JSON | Verify URL / workflow id |
| Webhook for inactive workflow | `workflow.active == false` | 403 JSON | Activate workflow |
| Webhook HMAC/secret mismatch | timingSafeEqual false | 401 JSON | Re-copy secret |
| Body > 256 KB | `readJsonBody` | 413 JSON | Reduce payload |
| Rate limit exceeded | bucket ≥ 120 | 429 + `Retry-After` | Wait 60 s |
| Node config invalid (empty condition, bad JSON, missing URL) | executor throws | step ERROR with actionable message; run ERROR | Fix node, retry |
| Credential missing / not owned | `resolveCredential` throw | step ERROR "Credential not found for this workspace" | Add credential |
| LLM provider outage / bad key | LangChain invoke throws | step ERROR "AI (provider/model): …" | Fix key/provider |
| Target URL private/metadata (SSRF) | `checkUrlSafety` deny | step ERROR with reason | Use public URL |
| Non-2xx from target API | executor checks `response.ok` | step ERROR w/ body excerpt | Fix upstream |
| JSON-write of binary junk | `sanitizeForJson` pre-strip | (prevented — sanitized pre-write) | — |
| Postgres down | Prisma throw | page error boundary / action `{ok:false}` / run ERROR | Restart DB |
| Refresh token expired (Google) | exchange returns non-OK | step ERROR "Google token refresh failed" | Re-mint refresh token |
| Save graph fails (DB down) | action catch | nav pill "Couldn't save" | Retry on next edit |

### 18.3 Failure philosophy

[Inf] The codebase treats **errors as data at the boundary**: error text is truncated, redacted on read, persisted on the step, and surfaced in four places (step banner, node tooltip, execution pages, action results). It treats **errors as exceptional in the engine**: a throwing node fails the run — there is no `continueOnFail` node setting (unlike n8n), so one bad node aborts everything downstream. Branch nodes route on *values*, not on *errors*. This is simpler and more debuggable; the cost is that bulk workflows can't tolerate partial failure.

### 18.4 Not caught (bypasses)

- `publishNodeStatus` — swallowed by design.
- `JSON.stringify` of cyclic objects in `sanitizeForJson` — would throw inside it; the executors produce plain objects, so cycles are theoretical (a cycle from an LLM response? provider SDKs return plain JSON; safe enough to note).
- `crypto.randomUUID` in `createWorkflowNode`/`edge-types` — unavailable only in non-secure contexts/ancient browsers; acceptable.
- OAuth `signIn` action failure (`auth.api.signInSocial` throws) — propagates to the form's catch → error message shown.

## 19. Important Configuration and Environment Variables

**Never commit these.** `.env*` is gitignored (`.gitignore`). `.env.example` documents the intended set; the code reads a few **extra** ones — marked ⚠️ as gaps.

| Variable | Where read | Required? | Notes |
|---|---|---|---|
| `DATABASE_URL` | [lib/prisma.ts:5](lib/prisma.ts#L5) | yes | Pooled endpoint (Neon pooler) at runtime |
| `DIRECT_URL` | [prisma.config.ts](prisma.config.ts) / `prisma7.config.ts` | migrations | Unpooled; `?? DATABASE_URL` fallback |
| `BETTER_AUTH_SECRET` | better-auth | yes | Session signing; rotation invalidates sessions |
| `BETTER_AUTH_URL` | auth-client, better-auth | yes | `http://localhost:3000` in dev |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | [lib/auth.ts:16-20](lib/auth.ts#L16) | optional | Placeholder fallback allows boot without GitHub OAuth |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | [lib/auth.ts:21-25](lib/auth.ts#L21), [google-oauth.ts](lib/google-oauth.ts) | optional / for Calendar | Same pair reused for refresh-token exchange |
| `OPENROUTER_API_KEY` | [ai.ts:24](app/modules/nodes/executors/ai.ts#L24) | ≥1 LLM key | Also env fallback for OpenRouter provider |
| `OPENAI_API_KEY` | [ai.ts:22](app/modules/nodes/executors/ai.ts#L22) | optional | env fallback |
| `ANTHROPIC_API_KEY` | [ai.ts:23](app/modules/nodes/executors/ai.ts#L23) | optional | env fallback |
| `GOOGLE_API_KEY` | [ai.ts:25](app/modules/nodes/executors/ai.ts#L25) | optional | env fallback |
| `CREDENTIALS_ENCRYPTION_KEY` | [lib/credentials.ts:21](lib/credentials.ts#L21) | for vault | 64-hex (`openssl rand -hex 32`) or 32-byte base64 or passphrase (sha256'd) |
| `GOOGLE_REFRESH_TOKEN` | [google-calendar-event.ts:30](app/modules/nodes/executors/google-calendar-event.ts#L30) | optional | ⚠️ **not in .env.example**; enables env-level Calendar access without a credential |
| `INNGEST_DEV` | (local `.env`) | dev | ⚠️ not in `.env.example`; dev-server wiring expected by docs |
| `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` | inngest sdk | prod | ⚠️ **absent from .env.example** — deployments must discover these from Inngest docs |

`NODE_ENV` — gates the prisma singleton caching (dev only). `NEXT_PUBLIC_APP_URL` — auth-client baseURL fallback.

**Config constants (not env vars) worth knowing:** `cacheLife.dashboard = { stale: 30, revalidate: 30, expire: 300 }` and `experimental.staleTimes.dynamic = 30` ([next.config.ts:5-17](next.config.ts#L5)) — 30 s client router-cache reuse plus a 30 s stale / 300 s hard-expire server cache for tagged dashboard reads. Webhook body cap 256 KB (`webhook.ts:17`), rate limit 120/min (`webhook.ts:43`), snapshot poll 1.2 s / 2.5 s backoff (`use-execution-poll.ts`), autosave 1.5 s (`use-autosave.ts`), terminal chip 5 s (`workflow-builder.tsx:70-74`), `maxDuration = 300` (Inngest route), OpenRouter catalogue TTL 5 min (`catalogue.ts:33`), cookie cache 300 s (`lib/auth.ts:12`), `getExecutions` default `limit = 25`.

**Missing from `.env.example` (gaps):** `GOOGLE_REFRESH_TOKEN`, `INNGEST_*`, `NEXT_PUBLIC_APP_URL`. Present but unused by code: **none observed** (all example vars are consumed).

## 20. Testing Architecture

### 20.1 Layout and tooling

[vitest.config.ts](vitest.config.ts) — `environment: "node"`, includes `**/*.test.ts(x)`, aliases `@` → repo root and `@modules` → `app/modules`; `generated/` excluded. **61 tests across 7 files — all passing.** Verified during this analysis: a plain `pnpm test` run hit a 5 s default timeout on `lib/credentials.test.ts > round-trips a payload` under machine load (7.5 s wall time); re-running with `vitest run --testTimeout=20000` passed 61/61 in ≈ 5.8 s. The suite is functionally green but the one slow crypto test is timing-fragile on loaded machines (§22).

| Test file | Subject | Notable assertions |
|---|---|---|
| [lib/credentials.test.ts](lib/credentials.test.ts) | AES-256-GCM round-trip | Random IV ⇒ different ciphertexts; wrong key → throw; tampered tag → throw; plaintext absent from blob; missing key → clear error; `resolveConfigSecret` raw fallback |
| [lib/redact.test.ts](lib/redact.test.ts) | Key/value redaction | Recursive, arrays, case/separator-insensitive keys, `sk-…`/`Bearer`/`ghp_…`/`sk-or-…` values |
| [lib/ssrf.test.ts](lib/ssrf.test.ts) | URL safety | Loopback/RFC1918/metadata/IPv6-ULA denied; DNS-rebind answers denied; first-public-then-private denied; protocol allowlist; decimal-IP bypass denied |
| [app/modules/workflows/lib/webhook.test.ts](app/modules/workflows/lib/webhook.test.ts) | Ingress helpers | Header secret stripping; query last-wins; HMAC shape; **120-allowed-then-denied**; per-key buckets |
| [app/modules/engine/lib/template.test.ts](app/modules/engine/lib/template.test.ts) | `interpolate` | Nested paths, array indices, missing → "", whitespace |
| [app/modules/nodes/executors/executors.test.ts](app/modules/nodes/executors/executors.test.ts) | if/switch/set-field/trigger/manual | Branch routing, `!contains`, empty-config throws, nested path creation, trigger passthrough, manual-trigger JSON rules |
| [app/modules/openrouter/lib/catalogue.test.ts](app/modules/openrouter/lib/catalogue.test.ts) | Catalogue + template helpers (missed by the earlier 6-file inventory) | `:free`/zero-price classification, free-first sort, typed error on HTTP 503 with no cache; `requiredProviders` derives providers from node types + AI config, `providerLabel` maps ids to display names |

### 20.2 What is *not* tested

- **The graph compiler** (`compileWorkflow`) — no test constructs a StateGraph. A wire-up regression (e.g. conditional edge map keyed on wrong field) would compile fine and only fail at runtime.
- **`executeCanvasNode`** — no step-row assertions; redaction of stored steps only verified at the `redactValue` unit level.
- **Webhook routes** — no request-level tests through the route handlers (status codes 200/204/400/401/403/404/405/413/429/502 are documented behavior, not pinned).
- **Server actions** — no tests for auth scoping (`getWorkflow` cross-user access returns null) — the most security-critical invariant in the app is only conventionally enforced.
- **Component tests** — none (no jsdom/testing-library); canvas interactions untested.
- **E2E** — none (no Playwright config).

**[Inf]** Test strategy follows risk-in-lib-files: pure, deterministic logic is pinned; framework-bound behavior is not. Adding `@testing-library/react` + a Playwright smoke (sign-up → create workflow → run manual-trigger → see green step) would cover the product's critical path; both are absent.

## 21. Build, Startup, and Deployment Lifecycle

### 21.1 Local development (preserved from README; verified against package.json)

```bash
pnpm install
cp .env.example .env        # DATABASE_URL, DIRECT_URL, BETTER_AUTH_SECRET required;
                            # CREDENTIALS_ENCRYPTION_KEY for the vault; 1+ LLM key for AI steps
pnpm prisma migrate dev     # applies prisma/migrations/* to DIRECT_URL
pnpm dev                    # next dev (Turbopack) → http://localhost:3000
```

In parallel (same terminal or second): the Inngest dev server, typically `pnpm dlx inngest-cli dev` — not a package.json script; required for any run to reach the engine. `pnpm test` runs vitest; `pnpm lint` runs ESLint 9 (flat config, `eslint-config-next` core-web-vitals + typescript). No `postinstall`, no prepare hooks.

### 21.2 Migration discipline observed

`prisma/migrations/` holds 4 migrations; the index migration was renamed/recreated (`20261113231927_add_workflow_indexes` **deleted**, `20261114000002_add_workflow_indexes` added in the working tree). If a production DB already applied the `20261113…` version, the new migration will attempt to create duplicate indexes — **migration history inconsistency between HEAD and working tree**. Fix before deploying: either restore the old migration under its original name, or `prisma migrate resolve` — flagged for the owner; do not deploy this tree blindly.

### 21.3 Production build

```bash
pnpm build   # next build: Cache Components validation; /sign-in prerenders; dynamic pages stream
pnpm start   # next start — Node server, proxy enabled, /api/inngest capped at 300 s
```

The working tree's [next.config.ts](next.config.ts) adds two build/runtime-relevant options: `experimental.staleTimes.dynamic = 30` (client router cache reuse for dynamic segments; revisits within 30 s can skip the server round-trip) and `cacheLife.dashboard` (stale/revalidate 30 s, expire 300 s) for the `"use cache"` reads described in §5.5. Both are safe with Cache Components, but they mean a freshly deployed build can serve up-to-30-second-old dashboard data to a user who did not trigger the change themselves. Build-time validation (`instant`, `use cache` boundaries) is the main gate; no E2E smoke test exists (§20).

Deployment targets per Next 16 docs: Node server, Docker, or platform adapters — **not static export** (proxy + route handlers + server actions make this a server app). Vercel works but `maxDuration=300` for the Inngest function implies fluid/long-function support; Railway/Render/Fly work the same. Multi-instance caveats from §14 (rate limiter) and §22 (autosave conflicts) apply.

### 21.4 Lifecycle states of the product

```mermaid
flowchart LR
  A[pnpm install] --> B[cp .env.example .env<br/>fill secrets]
  B --> C[prisma migrate dev<br/>schema live]
  C --> D[next dev<br/>HMR + Cache Components]
  D --> E[sign up → create workflow<br/>→ run → inspect]
  E -->|build gate| F[next build<br/>type-check + lint]
  F --> G[next start / deploy<br/>+ inngest cloud sync]
  G --> H[webhooks live<br/>GitHub/Telegram → runs]
```

**Startup order matters:** Postgres reachable → Prisma connects lazily (first query; failures surface per-request, not at boot — no fail-fast). Inngest reachable → verified only at first dispatch. OAuth providers → only when the button is clicked.

## 22. Potential Architectural Issues and Technical Debt

Ordered by severity (highest first). "Confirmed" = verified in this analysis; "Inferred" = strong signal, not executed.

**22.1 Proxy route protection is ineffective (confirmed by executing the regexes).** `PROTECTED_ROUTE_REGEX` matches `/` exactly and `/dashboard|settings|profile|admin` prefixes — none of which exist — and its `api\/(?!auth)` branch can never match a real API path (requires `/` immediately after `api/`). Net effect: every app route is publicly reachable *at this layer*; security depends entirely on server-side `requireAuth()`/ownership queries. Fix: rewrite the regex (e.g. `^\/(?!sign-in|api/auth|api/inngest|api/webhooks|_next|favicon)` → protect everything else) or delete the proxy and keep data-layer auth deliberate. The current state is safe only because of the second layer — but it isn't obviously safe to a reader, which is itself a defect.

**22.2 Inngest retries duplicate step rows (inferred, high confidence).** One `step.run("run-workflow")` wraps the whole engine; a retry re-executes every node, creating a second full set of `ExecutionStep`s for the same `Execution` (steps carry no idempotency key). Fix: per-node `step.run` boundaries, or idempotent step creation keyed by `(executionId, nodeId, attempt)`. Related: `Execution` status could be "SUCCESS" while a retry is in flight; and `retryExecution` deliberately creates *new* rows rather than resume — fine.

**22.3 `AGENTS.md`/`next dev` rewrites + uncommitted tree.** The working tree contains a full feature (engine, credentials, templates, realtime) never committed; `AGENTS.md` is modified by `next dev`; `.env.bak` sits in the repo root (gitignored, but worth deleting). Commit hygiene debt.

**22.4 Dead/unused code inventory (confirmed via import scan):**

| Item | Evidence |
|---|---|
| `app/modules/canvas/components/run-workflow-button.tsx` | Contains only `"use client"`; zero imports |
| `hooks/use-highlighted-code.ts` + `lib/highlighter.tsx` + `components/ui/code-block.tsx` + `shiki` dep | Reference each other; nothing in app imports them; ~300 LoC of unused highlight pipeline |
| `components/ui/*` | **46 of 64 vendored primitives unused** (accordion, calendar, chart, carousel, sidebar, tabs…) — dead weight inflating audits and dependency surface |
| `hooks/use-mobile.ts` | Consumed only by unused `components/ui/sidebar.tsx` |
| `auth/actions:signIn` | No app caller (form uses `authClient.signIn.social`) |
| `nodes/lib: NODE_REGISTRY`, `getNodeDefinition` | Aliases, zero imports |
| `lib/redact.ts: redactGraph` | Zero imports (credentials action inlines its own) |
| `credentials/actions: redactWorkflowGraph` | Zero imports |
| `schema: TriggerType.SCHEDULE`, `ExecutionStatus.WAITING` | Reserved/unused by code paths (WAITING in UI legends only) |
| `prisma7.config.ts` | Byte-identical to `prisma.config.ts` — one is dead config |
| `components/copy-button` — actually used (user-button); `ModeToggle` re-export — used by auth rail + top-nav | keep |

**22.5 Concurrency & data-integrity gaps (inferred).**
- Workflow graph updates are last-write-wins; no version field/ETag; two editors clobber silently.
- `execution-snapshot` route allows *unredacted-adjacent* data flow only through `redactValue` — correct today; any future field added to steps must remember to redact.
- Rate limiter unbounded Map growth; no eviction beyond window filter.
- `saveWorkflowGraph` accepts arbitrary JSON `nodes`/`edges` — validated only by shape on *read*; a crafted graph with a remote-URL `nodeType`… `getNode` miss → BaseNode renders with fallback accent; executors unknown-type → error on run. No stored-XSS sink found (no `dangerouslySetInnerHTML` in app code), but graph labels render as text — safe.

**22.6 Missing security hardening:** no Content-Security-Policy; `poweredByHeader` not disabled; `X-Frame-Options` present but frame-ancestors-equivalent only; no `Strict-Transport-Security` (set at platform layer typically); session cookie default better-auth (SameSite=Lax) — fine for OAuth redirects.

**22.7 Config drift:** `.env.example` missing `GOOGLE_REFRESH_TOKEN`, `INNGEST_DEV`, `INNGEST_*`; `README.md` claims "pnpm dev → Turbopack" (true in Next 16 default); README "Project structure" is stale (doesn't mention `modules/engine`, `openrouter`, `templates`, api routes) — this document supersedes it.

**22.8 Consistency nits (confirmed):**
- Home page missing `export const instant = false` while all sibling dynamic pages have it.
- Duplicate `sanitizeForJson` in two engine files (copy drift risk — e.g. surrogate handling already identical, but nothing enforces that).
- Duplicate Switch-handle logic (registry vs base-node).
- `execution` overwrite of `data` loses the original trigger payload post-completion. `retryExecution` re-dispatches with the stored `execution.data`; after a SUCCESS that is the *final* item, not the original trigger input, so retrying a succeeded run feeds the final output back as input (after a failure `data` still holds the trigger payload). Behavior differs between retrying succeeded vs failed runs with no comment or dedicated `input` column — flagged for the owner.
- `dispatch-execution` marks ERROR row but returns `{error}` — webhook correctly 502s; manual-run UI throws — two UX paths for one failure.
- `parseNodes` drops invalid entries but leaves dangling edges; the engine's `graph.compile()` then throws on an unknown target → the run fails `ERROR` with a LangGraph-internal message. Acceptable, but the error text won't mention "dangling edge" — flagged.
- `Redacted` constant glyph is mojibake in some files (encoding drift in repo — the `REDACTED` string and several comments show U+FFFD artifacts) — cosmetic, but means editors may have mis-saved as non-UTF-8 at some point.
- `cn` re-export: `lib/utils.ts` re-exports the `cn` package — unusual inlining of a helper package as a module, but consistent across the codebase.
- `StatValue` writes `el.textContent` directly — bypasses React; fine for a counter, but breaks if value prop changes mid-animation (it re-runs effect, ok).
- `useExecutionPoll` and realtime both write overlay; merge order poll-over-realtime could resurrect stale `running` after realtime said `success`? No — both spread over previous; a poll response reflects DB truth; terminal statuses stop polls. Churn is bounded.

**22.9 Documentation debt:** pre-existing README is decent for ops but lacks architecture; this file fixes that. Some comments reference removed flows (e.g. "Executors UI" in README for credential migration — there *is* a credentials UI, consistent).

**22.11 Working-tree changes with their own trade-offs (confirmed).**
- **Cache staleness is now a product behavior.** `cacheLife("dashboard")` allows 30 s stale data and `staleTimes.dynamic = 30` reuses the client router cache. `updateTag` coverage was added to every mutation found (create/rename/delete/toggle/save/trigger/retry workflow, create/update/delete credential, template instantiation), but any *future* write path that skips it will show stale data for up to 30 s. The `credentials-cache` wrapper deliberately sits outside `lib/credentials.ts` so unit tests import the cache-free module — a good separation, but it means callers must remember to use the cached wrapper. The redaction-inside-the-cache detail (§5.5) must survive future refactors or a cache hit could serialize a raw graph.
- **Edges no longer visualize run state (behavior regression, confirmed).** The custom status-colored `WorkflowEdgeComponent` was replaced with a stock `BezierEdge` + dashed stroke. Node glyphs still show running/success/error; edges are uniform. Diagrams and UI copy in this document were updated accordingly. If live path tracing matters, this is the piece to restore (ideally driven by `overlay[source]` as before).
- **Chrome consolidation is a deliberate UX improvement**, not a defect: `TopNav`/`DashboardRail` now live in `(root)/layout.tsx` so they stay mounted across navigations, and the editor gets its own chrome-free `(editor)` layout. The `not-found.tsx` under `(editor)/workflows/[id]` renders its own `TopNav` with explicit breadcrumbs because it is outside the `(root)` group.
- **Credential validation is no longer dead code** — `testWorkspaceCredential` wires `testCredential` to a per-row Test button. It still performs live network calls on demand and has no timeout wrapper beyond each provider's own fetch behavior; a hung provider can hold the server action open.
- **One flaky test under load:** `lib/credentials.test.ts > round-trips a payload` exceeded Vitest's default 5 s timeout once during verification (7.5 s wall time) but passed 61/61 with `--testTimeout=20000`. Treat it as a slow-machine flake, not a logic failure; raise the test timeout rather than ignoring the suite.

**22.10 What I would do next (in order):** fix the proxy regex (or delete), add step idempotency keys, delete dead code (UI kit + highlighter + stub), unify `sanitizeForJson`, add Playwright critical-path smoke, add `INNGEST_*` to `.env.example`, restore/repair the renamed migration, pin `instant=false` parity across dynamic pages, add step.run boundaries in the Inngest function, add a cache-invalidation regression test (assert each mutation calls `updateTag` for every tag its read depends on), decide whether to restore status-colored edges, and raise Vitest's default timeout for the slow crypto test.

## 23. Glossary of Important Concepts

| Term | Meaning in this codebase |
|---|---|
| **Node / step** | A box on the canvas. `WorkflowNode` — one unit of the graph. At run time each becomes an `ExecutionStep` row |
| **Edge / handle** | Connection between nodes; `sourceHandle` (e.g. `true`/`false`/case id) selects the branch at runtime |
| **Graph** | The `{nodes, edges}` JSON stored on the `Workflow` row; source of truth for runs |
| **Run / Execution** | One invocation of a workflow; `Execution` row (`RUNNING→SUCCESS|ERROR`) |
| **Run overlay** | Client-side map `nodeId → {status, errorMessage}` painting canvas during a run |
| **Canvas state** | XYFlow's in-memory nodes/edges; ephemeral |
| **Canonical serialization** | `serializeNodes/Edges` output — the autosave comparison target |
| **Trigger node** | Entry node (`manual-trigger`, `webhook-trigger`, `telegram-trigger`, `github-trigger`); required by `compileWorkflow` |
| **Executor** | Server-side function per node type (`NodeExecutor`); resolved by `runNode` |
| **Item / payload / `{{ }}`** | The JSON object threaded node-to-node; `interpolate` resolves `{{dot.path}}` placeholders against it |
| **Branch key** | `state.branch`; set by IF/Switch; consumed by LangGraph conditional edges; preserved by other nodes |
| **Redaction** | `redactValue`: recursive masking of secret-shaped keys/values before anything reaches the client |
| **retryOfId** | Self-FK on `Execution` recording which run a retry descends from; set by `retryExecution` via the 4th `dispatchExecution` parameter |
| **Credential / vault** | AES-256-GCM-encrypted secret in `credential` table; referenced by `credentialId`; decrypted only server-side at run time |
| **SSRF guard** | `checkUrlSafety`/`safeFetch` — protocol allowlist + blocklist + DNS answer checks + per-hop redirect re-validation |
| **Dispatch** | Create `Execution(RUNNING)` + `inngest.send(workflow/triggered)`; the single funnel for all run starts |
| **Realtime vs poll** | Two paths feeding the overlay; poll is the guaranteed fallback |
| **Proxy** | Next.js 16 file convention (`proxy.ts`), successor to `middleware.ts`; see §14.2 before trusting it |
| **Cache Components** | `cacheComponents: true` — dynamic pages prerender a static shell and stream the rest; `instant=false` opts out of instant-navigation validation |
| **`instant`** | Route-segment config; `false` = "this page may block navigation" (session-dependent pages) |
| **`useOptimistic`** | React 19 hook used for activation toggle & rename — UI updates before server ack, reverts on error |
| **`updateMany` scoping** | The ownership pattern: `where: { id, userId }` — foreign ids are silent no-ops or nulls, never errors |
| **LangGraph StateGraph** | The engine's compiled form of the workflow; `Annotation.Root` channels carry `item`, `branch`, `nodeResults` |
| **`(editor)` route group** | Chrome-free route group (`app/(editor)`) holding `/workflows/[id]`; renders its own `TopNav` instead of inheriting the `(root)` shell |
| **`"use cache"` / `cacheTag` / `cacheLife` / `updateTag`** | Next.js Cache Components APIs used for dashboard reads: cache a function keyed by `userId`, tag it per tenant, assign the `dashboard` freshness profile, and invalidate the tag on writes |
| **`dashboard` cacheLife profile** | Stale 30 s / revalidate 30 s / expire 300 s, defined in `next.config.ts` and used by all tagged cached queries |
| **`overlaysEqual`** | Structural comparator for run overlays; returns the previous object when nothing changed so React skips no-op re-renders during live runs |
| **`BezierEdge` / `--xy-edge-stroke`** | XYFlow's stock edge renderer and CSS variables; the working tree uses these instead of a custom status-colored edge component |
| **Inspector / palette / rail / builder** | Canvas UI regions: right panel, left step library, icon nav, orchestrating component |
| **Template** | Static starter graph in `app/modules/templates/lib/templates.ts` (10 of them) |


## 24. Problems Encountered, Fixes, and the Reasoning

This is the "war stories" ledger: each entry is a problem that the **code itself** records — in a comment, a defensive branch, or a shape that only makes sense as a fix. The format is deliberately uniform: **symptom → root cause (evidence) → fix (file) → what remains**. Entries tagged *[Doc]* quote a source comment; *[Impl]* is inferred from defensive code; *[Debt]* is a problem the code acknowledges but does **not** fix. Nothing here claims an undocumented developer intention.

```mermaid
flowchart LR
  subgraph AUTH["Identity problems"]
    A1["sign-out bounce loop"] --> A2["delete 6 cookies<br/>auth/actions:48-61"]
    A3["open redirect via callbackURL"] --> A4["same-origin path only<br/>sign-in/page:18-24"]
  end
  subgraph CANVAS["Canvas / realtime problems"]
    C1["XYFlow interaction fields"] --> C2["canonical serialize + parse<br/>parse-graph / use-autosave"]
    C3["AbortError in dev overlay"] --> C4["cancelled flag<br/>execution-context:70"]
    C5["duplicate live events re-render"] --> C6["overlaysEqual bail-out<br/>use-execution:36"]
  end
  subgraph ENGINE["Engine / infra problems"]
    E1["NUL / lone surrogates in JSONB"] --> E2["sanitizeForJson<br/>execute-node:11"]
    E2 --> E3["debt: duplicated in run-workflow"]
    E4["inngest.send down leaves RUNNING row"] --> E5["close row ERROR + return error<br/>dispatch-execution:39"]
    E6["realtime outage"] --> E7["swallow publish + DB poll<br/>publish-node-status / use-execution-poll"]
  end
  subgraph INGRESS["Ingress problems"]
    I1["timing attack / oversized body / secret headers"] --> I2["timingSafeEqual + 256KB + strip<br/>webhook.ts:4-70"]
    I3["GitHub retries non-2xx"] --> I4["204 for filtered events<br/>github route:52"]
  end
```

**W1 — Sign-out bounced between `/sign-in` and `/`** *[Doc]*. Symptom: after sign-out the user could not reach the sign-in page. Cause: `auth.api.signOut` deleted the DB session but left the browser cookie, and the proxy's cookie-presence check kept treating the user as authenticated → `/sign-in` redirected to `/`, which redirected back. Fix: `signOut` explicitly deletes all six auth cookie names ([auth/actions:48-61](app/modules/auth/actions/index.ts#L48)). Residue: none observed, but the proxy still relies on cookie *presence*, not validity (§14.2).

**W2 — Request data outside Suspense broke prerendering** *[Doc]*. Cause: `headers()` via the auth gate and `searchParams` are request-dependent; Cache Components require them under a boundary. Fix: `SigninPage` is synchronous, wraps `SigninGate` in `<Suspense fallback={<SignInSkeleton/>}>` ([sign-in/page:54-59](app/(auth)/sign-in/page.tsx#L54)). Residue: every dynamic page must opt out with `instant = false`; the home page does not (§22.8).

**W3 — Open redirect through `callbackURL`** *[Impl]*. A query value like `//evil.example` would send a freshly signed-in user off-origin. Fix: `safeCallbackURL` accepts only a single leading `/`, never `//` ([sign-in/page:18](app/(auth)/sign-in/page.tsx#L18)). Residue: `router.push(callbackURL)` trusts the sanitized value; any future caller bypassing this helper would reopen the hole.

**W4 — TypeScript inferred `never` for LangGraph node names** *[Doc]*. Chaining `.addNode(nameA).addNode(nameB)` left the node-name union as `never`, so `addEdge(START, trigger.id)` failed to type-check. Fix: register every node in one `addNode(actions)` call ([compile-workflow.ts:36](app/modules/engine/lib/compile-workflow.ts#L36); source comment at [:29-30](app/modules/engine/lib/compile-workflow.ts#L29)). Residue: the map is `Record<string, ...>` — static type safety on node names is intentionally traded away.

**W5 — Clicking a node autosaved the graph** *[Impl]*. XYFlow constantly toggles `selected`, `dragging`, `measured`, `zIndex`; persisting live objects would write on every interaction. Fix: two halves — `parseNodes` rebuilds canonical objects from stored JSON ([parse-graph:32-49](app/modules/canvas/lib/parse-graph.ts#L32)), and `useAutosave` compares canonical serialization strings ([use-autosave:38-49](app/modules/canvas/hooks/use-autosave.ts#L38)). Residue *[Debt]*: 1.5 s debounce loses the last edit if the tab dies; no `beforeunload` flush; last writer wins across tabs.

**W6 — `AbortController` produced unhandled rejections in the dev overlay** *[Doc]*. Cancelling the mount snapshot fetch rejected the promise with `AbortError`, which React/dev tooling reported as unhandled. Fix: replace the controller with a `cancelled` boolean plus a belt-and-braces `.catch()` ([execution-context.tsx:70-103](app/modules/canvas/components/execution-context.tsx#L70)). Residue: the in-flight fetch is not actually cancelled — harmless for a small JSON read.

**W7 — `setState` inside effects caused extra render passes** *[Impl]*. Selection changes, node deletion, and terminal-chip dismissal needed reconciliation; doing it in effects produced a visible extra frame and React warnings. Fix: render-time `prev*` comparisons in `WorkflowBuilderInner` and `RenameWorkflow` ([workflow-builder.tsx:62-69](app/modules/canvas/components/workflow-builder.tsx#L62), [rename-workflow.tsx:34-40](app/modules/workflows/components/rename-workflow.tsx#L34)). Residue: the pattern is unusual and needs a comment for future readers; it is correct because React re-renders immediately on the setState call.

**W8 — Every duplicate realtime event re-rendered the whole editor** *[Impl]*. Both WSS events and poll ticks called `setOverlay` with a fresh object even when statuses were unchanged. Fix: `overlaysEqual` returns the previous object when nothing changed ([use-execution.ts:36](app/modules/canvas/hooks/use-execution.ts#L36)), used by both handlers. Residue: shallow comparison only compares `status`/`errorMessage`, which is exactly the overlay shape.

**W9 — Realtime publish outage could fail a run** *[Impl]*. Progress events are enhancement, not correctness. Fix: `publishNodeStatus` wraps the publish in try/catch and logs `console.warn`; poll + DB remain authoritative ([publish-node-status.ts:16](app/modules/inngest/realtime/publish-node-status.ts#L16)). Residue: an editor with both WSS and snapshot route down shows no live status at all.

**W10 — Webhook secret comparison leaked timing information** *[Impl]*. Plain `===` on secrets short-circuits on the first differing byte. Fix: length check then `crypto.timingSafeEqual` ([webhook.ts:4](app/modules/workflows/lib/webhook.ts#L4)); GitHub signatures use the same helper on a raw-body HMAC. Residue: the length check itself is public — acceptable, it does not reveal secret bytes.

**W11 — Oversized or lying webhook bodies** *[Impl]*. `content-length` is attacker-controlled, and buffering an unbounded body invites memory exhaustion. Fix: reject the declared size early *and* re-check actual UTF-8 bytes after reading ([webhook.ts:23-31](app/modules/workflows/lib/webhook.ts#L23)). Residue: 256 KB is a product limit, not a per-node setting.

**W12 — GitHub retried unsubscribed events** *[Impl]*. Returning an error status for "event not in config" makes GitHub redeliver it. Fix: return **204** before reading/verifying the body ([github route:47-54](app/api/webhooks/[workflowId]/github/route.ts#L47)). Residue *[Debt]*: the inverse case (inactive workflow → 403) *does* cause retries from GitHub — documented in §10.7.

**W13 — Secret headers would be stored in execution payloads** *[Impl]*. Webhook headers are persisted as JSON for downstream `{{headers}}` access; copying them verbatim would write `x-webhook-secret`, `authorization`, etc. into Postgres. Fix: `SENSITIVE_HEADERS` allowlist exclusion in `headerMap` ([webhook.ts:59-70](app/modules/workflows/lib/webhook.ts#L59)). Residue: a new secret-shaped header added by a provider must be added to the regex.

**W14 — Raw secrets in stored node configs leaked to the browser** *[Doc]*. README and code comments establish the vault design. Fix: three layers — AES-256-GCM `credential` table with `credentialId` references ([lib/credentials.ts](lib/credentials.ts)), recursive `redactValue` on every egress path ([lib/redact.ts:20](lib/redact.ts#L20)), and redaction *inside* the cached workflow read ([cached-queries.ts:31](app/modules/workflows/lib/cached-queries.ts#L31)). Residue *[Debt]*: inline legacy secrets remain executable and are only hidden, not purged; rotation is manual.

**W15 — Postgres `json` rejects NUL bytes and lone surrogates** *[Impl]*. Arbitrary webhook/LLM payloads can contain them, which would blow up an `ExecutionStep` write. Fix: `sanitizeForJson` strips them before every JSONB write ([execute-node.ts:11](app/modules/engine/lib/execute-node.ts#L11), [run-workflow.ts:8](app/modules/engine/lib/run-workflow.ts#L8)). Residue *[Debt]*: the helper is duplicated in two files — drift risk (§22.8).

**W16 — `ExecutionStep.error` is non-nullable** *[Impl]*. Creating a RUNNING step with no error text would violate the schema. Fix: `error: ""` on create, real message on failure ([execute-node.ts:41](app/modules/engine/lib/execute-node.ts#L41)). Residue: the UI must treat empty string as "no error".

**W17 — A node failure had to stop the run** *[Impl, deliberate]*. There is no `continueOnFail` setting; a throwing executor marks the step `ERROR`, rethrows, and `runWorkflow` closes the execution `ERROR`. Fix is the design itself: per-step rows preserve partial progress for post-mortems. Residue: one bad node aborts everything downstream — a product limitation (§18.3).

**W18 — Inngest transport failure left zombie RUNNING rows** *[Impl]*. `inngest.send` rejects when the dev server is absent or keys are wrong. Fix: `dispatchExecution` catches, closes the row `ERROR` with a human hint, and returns `{error}` so webhooks answer 502 and the UI shows a banner ([dispatch-execution.ts:39-49](app/modules/workflows/lib/dispatch-execution.ts#L39)). Residue: two UX paths for one failure (throw vs `{error}`) — §22.8.

**W19 — Unstable `fitView` identity re-triggered zoom effects** *[Doc]*. XYFlow does not guarantee a stable `fitView` function identity. Fix: hold it in a ref written from an effect, and make the re-fit effect depend only on `nodes.length` ([workflow-builder.tsx:76-82](app/modules/canvas/components/workflow-builder.tsx#L76)). Residue: a `fitView` implementation change during a session would not be picked up.

**W20 — Credential Test button could hang on a dead provider** *[Impl]*. Fix: a shared 10 s `AbortSignal.timeout` for every validation fetch ([credential-validation.ts:36](lib/credential-validation.ts#L36)); malformed provider error bodies are tolerated. Residue: 10 s is still a long server action; no retry/backoff.

**W21 — Tiny OpenRouter prices rendered as `1.5e-7`** *[Impl]*. Fix: `parsePrice` uses `toFixed(12)` and trims trailing zeros ([catalogue.ts:35-41](app/modules/openrouter/lib/catalogue.ts#L35)); free models are detected by `:free` suffix **or** zero prices and sorted first. Residue: the module-level cache is per process with no invalidation API beyond the 5-minute TTL.

**W22 — Dashboard reads got slower with every navigation** *[Impl]*. Fix: tagged `"use cache"` helpers keyed by `userId`, `cacheLife("dashboard")`, and `updateTag` on every mutation (§5.5). *Critical detail:* redaction runs inside the cached function, so a cache hit cannot serialize a raw graph. Residue *[Debt]*: any future write path that forgets its `updateTag` shows stale data for up to 30 s.

**W23 — Proxy protection is weaker than it looks** *[Debt, confirmed]*. The regex matches `/` and non-existent `/dashboard|settings|profile|admin` paths; the `api/(?!auth)` branch can never match a real API path. Fix applied by the *architecture*, not the proxy: every page/action does its own auth and owner scoping (§14.2, §22.1). Residue: a reader auditing `proxy.ts` alone would wrongly conclude the app is unprotected.

**W24 — Inngest retries duplicate step rows** *[Debt, high confidence]*. The whole engine sits in one `step.run`; an Inngest retry re-executes every node and writes a second set of `ExecutionStep`s. Fix: not implemented. Recommended: per-node `step.run` boundaries or an idempotency key on `(executionId, nodeId, attempt)` (§22.2).

**W25 — Renamed migration history** *[Debt]*. A `20261113231927_add_workflow_indexes` migration was deleted and replaced with `20261114000002_add_workflow_indexes`. A production DB that already applied the old name may hit duplicate-index errors. Fix: not implemented — restore the original name or `prisma migrate resolve` before deploying (§21.2).

**W26 — Retrying a succeeded run re-feeds its final output** *[Debt]*. `Execution.data` is overwritten with the final payload at success, so `retryExecution` seeds that value as input. After a failure, `data` still holds the trigger input. Fix: not implemented — a dedicated `input` column on `Execution` would remove the asymmetry (§10.8, §22.8).

**W28 — All credentials were workspace-wide** *[Impl]*. Symptom: a key added for one automation appeared in every workflow's node inspector and could be spent from anywhere in the workspace — no way to keep a token private to one flow. Fix: nullable `Credential.workflowId` (migration `20261208000000`), owner-verified create, scoped listing, and resolution-time enforcement threaded from `runWorkflow` through every secret-using executor and all three webhook routes (§12, §14.3). A new inline "Add for this workflow" dialog in the inspector creates and auto-selects a scoped key. Residue: `workflowId` is optional on `ExecutorArgs`, so direct unit calls without it keep the legacy workspace-wide behaviour; tests do not yet assert cross-workflow rejection.

**W27 — Credential creation was technically correct but confusing** *[Impl]*. Symptom: a user named a credential "Github token", selected provider `openrouter`, was shown field name `token` with the cryptic note "Matches the executor field convention", and pasted an `sk-or-v1-...` key — a GitHub/OpenRouter mismatch that still saved and could mislead later node wiring. Cause: the dialog defaulted provider to `openrouter` but field key to `token`, exposed the raw field name as a required-looking input, required a manually typed name, and gave no provider-specific guidance or verification. Fix in [credentials-manager.tsx](app/modules/credentials/components/credentials-manager.tsx): provider-first flow with friendly labels; selecting a provider auto-fills its canonical field (`apiKey`/`token`/`botToken`/`refreshToken`) and suggested name; the field key is hidden behind an Advanced disclosure with a plain-language summary; the secret input has show/hide and a provider-shaped placeholder; token-shape detection warns on a mismatch and offers one-click provider switching (also warns when the *name* mentions a different provider); name is optional; saving runs the credential test immediately so the row shows Connected/Not working. Residue: token detection is advisory only (non-standard keys still save), and the Test action still uses each provider's light read endpoint with a 10 s timeout (§20/W20).

---

## 25. Library Map — Where Each Library Actually Runs and Why

Section 3 explains *which* technologies are installed. This table explains **where the code actually calls them** and what would be missing without them. "Unused" means the import chain exists but no application code reaches it.

| Library | Real call sites (current tree) | What it does there | Why this one / what the alternative would be |
|---|---|---|---|
| `next` | `app/layout.tsx`, all pages, `"use server"` actions, `proxy.ts`, `next/cache` in cached-queries/actions | RSC rendering, server actions, route handlers, Proxy, `"use cache"`/`cacheTag`/`updateTag`, cookies/headers, redirects | One framework for UI + backend keeps the graph JSON and its mutations in one type system; a separate REST backend would need a serialization layer |
| `react` | every component; `cache()` in auth actions; `useOptimistic` in rename/activation; `useSyncExternalStore` in canvas/palette/theme | Deduped per-request session reads, instant toggles, hydration-safe external state | `cache()` avoids ~20 session reads per render; `useOptimistic` avoids waiting for the server on a switch |
| `@xyflow/react` | `canvas.tsx`, `base-node.tsx`, `workflow-edge.tsx`, `workflow-builder.tsx` | Node/edge rendering, handles, connection/drag events, viewport | The whole canvas is a graph editor; a hand-rolled SVG editor would reimplement handles, zoom, minimap and hit-testing |
| `@langchain/langgraph` | `engine/lib/state.ts`, `compile-workflow.ts`, `run-workflow.ts` | `Annotation.Root` reducers + `StateGraph` conditional edges | IF/Switch routing and last-writer-wins state channels come free; a hand-written walker would need to reproduce super-step semantics |
| `@langchain/core` + provider packages | `nodes/executors/ai.ts` | One `BaseChatModel` interface for OpenAI/Anthropic/Google/OpenRouter | Swapping providers is a `buildModel` switch, not four different SDK integrations |
| `inngest` / `inngest/react` | `modules/inngest/*`, `api/inngest`, `use-execution.ts`, `api/realtime-token` | Durable `step.run`, signed serve endpoint, event queue, realtime pub/sub | Managed queue + pub/sub without running our own worker/socket server; alternative: polling-only and a bespoke task runner |
| `better-auth` + adapter | `lib/auth.ts`, `lib/auth-client.ts`, `auth/actions`, `api/auth/[...all]` | Email/password + OAuth, DB sessions, signed cookie cache | Revocable DB sessions and a ready-made Next handler; rolling our own auth would mean hashing, cookies, OAuth callbacks and CSRF by hand |
| `prisma` 7 + `@prisma/adapter-pg` + `pg` | `lib/prisma.ts`, `prisma.config.ts`, every action/route | Schema-as-code, typed queries over a pooled Neon connection | Generated client from `prisma/schema.prisma`; raw SQL would lose the owner-scoping type safety that `where: {id, userId}` gives |
| `tailwindcss` 4 + turbopack plugin | `app/globals.css`, every `className` | OKLCH design tokens, `bg-canvas`, `--xy-edge-stroke`, utility styles | One token set drives light/dark; CSS variables let XYFlow be themed without forking its renderer |
| `components/ui/*` (shadcn/base-ui, vendored) | 18 of 64 primitives imported by app code | Dialogs, switches, tables, dropdowns, buttons, etc. | Copied source, not a package — applications can edit the primitive; 46 unused files are debt (§22.4) |
| `gsap` + `@gsap/react` | `stat-value.tsx`, `sign-in-form.tsx`, `rail-entrance.tsx`, `workflow-row.tsx` | Counter tweens, pill slide, entrance choreography; all check `prefers-reduced-motion` | `useGSAP` scopes animations to component lifecycles; CSS transitions could not animate a numeric counter cleanly |
| `lucide-react` | node status glyphs, nav icons, buttons everywhere | Consistent icon set with `aria-label`s | One stroke weight and sizing convention across the app |
| `react-icons/si` | `nodes/components/node-tile.tsx`, `template-gallery.tsx` | Official brand glyphs (Telegram/GitHub/Notion/Google Calendar) with brand colors | Recognizable integration tiles without shipping logo images |
| `date-fns` | executions list/detail, `workflow-row.tsx` | `format`, `formatDistanceToNow` for human timestamps | Small, tree-shakeable date helpers; no locale/moment weight |
| `next-themes` | `components/theme-provider.tsx`, `components/ui/mode-toggle.tsx` | System/light/dark with class strategy + hydration-safe toggle | Themes survive reloads without custom localStorage plumbing |
| `class-variance-authority` + `cn` | vendored `components/ui/*`, `lib/utils.ts` | Variant props and class merging | Standard shadcn composition; keeps 64 primitives consistent |
| `crypto` (Node built-in) | `webhook.ts`, `lib/credentials.ts` | HMAC-SHA256, timing-safe compare, AES-256-GCM, random UUIDs/IVs | No third-party crypto needed; WebCrypto/Node crypto covers all secret operations |
| `vitest` | 7 `*.test.ts` files | Unit tests for pure logic (crypto, redaction, SSRF, template, executors, webhook helpers, catalogue) | Fast node-env runner with `@`/`@modules` aliases matching the app |
| `dotenv` | `lib/prisma.ts`, `prisma.config.ts`, `prisma7.config.ts` (`import "dotenv/config"`) | Loads `.env` before Prisma connects | No app code imports it — Next loads `.env` itself; it exists for CLI/Prisma paths |
| `cmdk`, `@base-ui/react`, `embla-carousel-react`, `recharts`, `shiki` | only through vendored `components/ui/command`, `combobox`, `carousel`, `chart`, and `lib/highlighter.tsx` | Power those primitives / the highlighter | **Unreachable from app code today** — either the primitive is unused or the highlighter chain has no caller (§22.4); removing them would shrink the dependency surface |

---

## Appendix A — File Inventory and Analysis Status

Scope conventions: `node_modules/`, `.next/`, `generated/prisma/`, `*.tsbuildinfo` — excluded from deep analysis (generated/dependency boundaries). `.agents/`, `.claude/`, `.codex/`, `.opencode/`, `.windsurf/` — AI tooling, not product code. `components/ui/` (64 files) — enumerated and usage-scanned, not read line-by-line (vendored shadcn/base-ui primitives; 18 used, 46 unused).

| Area | Files | Status |
|---|---|---|
| Root configs (next.config.ts, tsconfig.json, prisma*.config.ts, vitest.config.ts, package.json, pnpm-workspace.yaml, components.json, eslint.config.mjs, .gitignore, .env.example) | 11 | fully analyzed |
| `proxy.ts` | 1 | fully analyzed + regex behavior verified by execution |
| `app/layout.tsx`, `app/globals.css`, `app/error.tsx`, `app/not-found.tsx`, `app/favicon.ico` | 5 | fully analyzed (globals.css skimmed: design tokens) |
| Route groups `(auth)` (3) + `(root)` (9) + `(editor)` (3) | 15 | fully analyzed (editor layout + not-found are new in the working tree) |
| API routes (`auth/[...all]`, `inngest`, `realtime-token`, `webhooks/×3`, `workflow/execution-snapshot`) | 7 | fully analyzed |
| `modules/auth` (3) | 3 | fully analyzed |
| `modules/canvas` (17 files: components 11, hooks 3, lib 4, dead stub 1) | 19 | fully analyzed |
| `modules/credentials` | 2 | fully analyzed |
| `modules/engine` (5 + test) | 6 | fully analyzed |
| `modules/inngest` (6) | 6 | fully analyzed |
| `modules/nodes` (executors 12 + test, lib 1, components 2) | 15 | fully analyzed |
| `modules/openrouter` | 3 | fully analyzed |
| `modules/templates` | 5 | fully analyzed |
| `modules/workflows` (actions, webhook lib+test, dispatch, cached-queries, 8 components) | 12 | fully analyzed |
| `lib/` (prisma, auth, auth-client, credentials, credentials-cache, credential-validation, redact, ssrf, google-oauth, highlighter, utils + 3 tests) | 14 | fully analyzed |
| `hooks/` (use-mobile, use-highlighted-code) | 2 | analyzed (both effectively unused) |
| `components/` (brand-mark, copy-button, mode-toggle, theme-provider + 64 ui) | 68 | analyzed via usage scan |
| `prisma/` (schema + 6 migrations + lock) | 8 | fully analyzed |
| README.md, AGENTS.md, skills-lock.json | 3 | read (README preserved in §21; AGENTS.md per repo instructions) |
| **Total deep-analyzed** | **≈ 154 source files** | plus 64-file UI kit scan; includes the 3 new untracked files |

**Working-tree delta re-analyzed in this pass:** `app/(editor)/layout.tsx`, `app/(editor)/workflows/[id]/{page,not-found}.tsx`, `app/modules/workflows/lib/cached-queries.ts`, `lib/credentials-cache.ts`, plus 19 modified files (layouts, pages, canvas/edge/hooks, workflow/credential/template actions, `next.config.ts`, `globals.css`) and the previously missed `app/modules/openrouter/lib/catalogue.test.ts`. All line references in this document were re-derived from the current working tree, not from `HEAD`.

**Uninspected / not applicable:** none excluded silently. `.env`/`.env.bak` — never read (only key names observed and reported). `skills-lock.json` — read as JSON (agent tooling manifest), not treated as product. `public/` — intentionally empty (favicon lives at `app/favicon.ico`).

## Appendix B — Verification Report

### B.1 Documented paths exist
All file paths cited in this document were checked with the working filesystem; 100% resolve. Line references for files changed after the first analysis pass (`workflows/actions`, canvas hooks/context/components, pages/layouts, config) were re-derived from the current working tree via exact line scans; references to unchanged files retain their original verification. `app/(root)/workflows/[id]/*` no longer exists — the editor is at `app/(editor)/workflows/[id]/*`.

### B.2 Functions documented — existence confirmed
`dispatchExecution`, `runWorkflow`, `compileWorkflow`, `executeCanvasNode`, `runNode`, `interpolate`, `createWorkflowNode`, `createWorkflowEdge`, `parseNodes/parseEdges/parseWorkflowGraph/serializeNodes/serializeEdges`, `useAutosave`, `useExecutionRealtime`/`applyNodeStatus`, `useExecutionPoll`, `ExecutionOverlayProvider`, `getCurrentUser`/`requireAuth`/`requireUnAuth`/`signOut`, all 13 executors, `getOpenRouterCatalogue`/`fetchOpenRouterModels`, `getTemplate`, `checkUrlSafety`/`safeFetch`/`isPrivateIPv4|6`, `redactValue`/`redactGraph`/`redactJson`, `getEncryptionKey`/`encryptCredential`/`decryptCredential`/`resolveConfigSecret`, `readJsonBody`/`checkRateLimit`/`safeEqual`/`sign256`/`headerMap`/`queryMap`/`webhookItem`/`findTriggerNode`, `refreshGoogleAccessToken`, `PublishNodeStatus`. From the working-tree delta: `getWorkflowsByUserId`, `getWorkflowStatsByUserId`, `getExecutionsByUserId`, `listCredentialsCached`, `overlaysEqual`, `testWorkspaceCredential`, `deriveCrumbs`, `testCredential`, `createWorkflowEdge`. Verified present at the cited lines.

### B.3 Mermaid diagrams
25 fenced `mermaid` blocks (§5.5 cache/invalidation + §24 problem/fix topology were added across the passes). All use stable diagram types (flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram) with GitHub-safe syntax: quoted labels where punctuation could break parsing, `<br/>` for multi-line labels, no `{}` in node ids. The cache diagram uses a colon inside a `cacheTag(...)` label; it is inside a quoted node label, which is valid Mermaid. Spot-checked the state/er/class blocks against GitHub's parser expectations.

### B.4 Behavior verified by execution
- Proxy regexes run through Node — confirmed only `/`, `/dashboard*`, `/settings*`, `/profile*`, `/admin*` and the (unmatchable) `api/(?!auth)` branch are gated; `/credentials`, `/executions`, `/templates`, `/workflows/x`, `/api/*` are **not**.
- `pnpm test` — 7 files, 61 tests exist. One default-timeout flake observed under load; `vitest run --testTimeout=20000` → 61/61 pass.
- No application source file was modified by this work. Only `DOCUMENTATION.md` was updated.

### B.5 Diagram ↔ implementation fidelity
Each diagram was derived from imports/calls traced above, not from filenames. Known approximations: (1) LangGraph internal scheduling is abstracted (`app.invoke`), (2) the ER diagram omits better-auth's internal indexes, (3) §15.4 retry behavior describes Inngest defaults, not measured retries, (4) the §5.5 cache diagram groups several `updateTag` calls into one node — the exact per-mutation tag list is in the source, (5) edge colors were removed from the implementation, so no diagram should depict status-colored edges any more (the older canvas diagram was corrected in this pass).

### B.6 Coverage statement
Fully documented: routes (including the new `(editor)` group), actions, cached read layer, engine, executors, canvas core, credentials + validation, auth, webhooks, realtime, migrations, tests, configs. Partially: `components/ui/*` (usage-scanned, not read), `globals.css` (token changes reviewed via diff, full file not re-read line-by-line), agent/skill files (excluded by design), `generated/prisma` internals (out of scope), mobile-specific behavior of `use-mobile` (sidebar unused). No silent omissions. Runtime execution of the Next.js app, Inngest function, and deployment was not performed; conclusions are static-analysis- and test-suite-verified.

**Repository drift (disclosed):** the document's first pass matched `HEAD` (`7f12303`) exactly. A second, larger drift was detected and fully incorporated in this pass: commit `7f12303` itself landed the retry-linkage feature (`Execution.retryOfId`, migration `20261115210441`, `dispatchExecution`'s 4th parameter, `retryExecution`), and the current uncommitted working tree adds the `(editor)` route split, the `"use cache"` dashboard layer (`cached-queries.ts`, `credentials-cache.ts`, `updateTag` in actions), `staleTimes`/`cacheLife` config, chrome consolidation into `(root)/layout.tsx`, simplified XYFlow edges, `overlaysEqual`, and the wired credential Test button. All affected sections, line references and diagrams were re-verified. If the tree keeps moving, prefer re-deriving line references over trusting them. No application source file was modified by this work; only `DOCUMENTATION.md` was edited. The final pass added §8.12, §10.10, §24 and §25 from direct reads of the source listed in those sections.

### B.7 Counts for the report
- Source files discovered (excl. deps/generated/agent tooling): **~193**; deep-analyzed: **~154**; usage-scanned: **64** + hooks 2; **7** test files / **61** tests (was 6 / 57 in the first pass).
- Modules documented: **11 application modules + `lib/*` + `proxy.ts`**; the app ships **49 application `.tsx` files** (pages, components, client modules) plus 4 root-level shared components, all cataloged by responsibility in §6–§7.
- Functions/hooks documented in detail: **~170** — §8.1–8.9 walk the core line-by-line and the §8.12 ledger covers ~70 more with where/why/what logic (13 executors + their helpers, 12 workflow actions, cached reads, 6 auth + 6 credential actions, route handlers, canvas callbacks, dashboard components, catalogue/validation/template helpers).
- Diagrams: **25** (10 flowcharts — including §5.5 cache invalidation and §24 problem/fix topology — 8 sequence diagrams, 1 state diagram, 1 ER, 1 class, 4 numbered decision/data-flow charts within §8–§17).
- Execution flows documented end-to-end: startup, email auth, OAuth dance, workflow create, autosave, manual run (with the §10.10 minute-by-minute timeline), webhook run (GitHub), execution snapshot adoption, retry, template instantiation, credential resolution, cached dashboard read/invalidation — **11 flows**.
- Uninspected/unverifiable: none withheld; limitations listed in B.6. Runtime behavior (build, dev server, actual Inngest invocation) was not executed — documentation is static-analysis-verified plus test-suite-verified.

---

*Generated by deep codebase analysis — CoralFrame at the current working tree of `main` (commits `cb2be0e` → `acb2589` → `7f12303`, plus uncommitted work-in-progress). Keep this document updated when modules change: most invariants here are enforced by convention, not by the type system, so drift is silent.*
