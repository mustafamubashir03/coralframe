# Coralframe — Demo Workspace Setup

This is a setup checklist, not a claim that the demo is complete. Nothing here created external artifacts.

## 1. Workspace identity

Set `CORALFRAME_DEMO_USER_ID` to the user id of the dedicated demo workspace. Without it, platform connections are disabled for every workspace. The value is an internal id, not a secret.

## 2. Platform connections (configure once)

For the demo workspace only, set server-side environment variables (names only shown):

- `OPENROUTER_API_KEY` — AI classification.
- `GITHUB_TOKEN` — issue creation; fine-grained token with `Issues: write` on the test repository.
- `NOTION_TOKEN` — integration token shared with the test database.
- `TELEGRAM_BOT_TOKEN` — bot token from BotFather.
- `GOOGLE_REFRESH_TOKEN` + `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` — matching offline OAuth pair with `calendar.events`.

These stay in the environment. They are never copied into the credential vault and never sent to the browser. User-managed connections continue to use **Credentials → Add credential** (or the in-editor scoped dialog).

## 3. Resource selections (configure once per demo)

Credentials are not destinations. The flagship template contains explicit placeholder markers that must be replaced in the installed workflow:

| Setting | Placeholder | Safe resource required |
|---|---|---|
| `databaseId` | `SET_NOTION_TEST_DATABASE_ID` | dedicated Notion test database shared with the integration |
| `repo` | `SET_TEST_REPO_OWNER/SET_TEST_REPO` | dedicated test repository with issue-write access |
| `chatId` | `SET_TEST_CHAT_ID` | explicitly verified internal test chat |
| `calendarId` | `SET_TEST_CALENDAR_ID` | dedicated test calendar on the authorized account |

Do not replace these with guessed or production identifiers. Resource discovery from connected accounts is not implemented in this pass because no vault credentials are available to query provider APIs; selections must be entered deliberately in the editor.

## 4. Execution transport

Production requires `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY`. Locally, `inngest-cli dev` was started after moving its downloaded binary into the package's `bin/` directory; `/health` returned 200 and the app's `/api/inngest` returned 200, and the dev server reported apps synced. **No workflow was dispatched or executed**, so execution success is not claimed. `INNGEST_DEV` presence alone is not sufficient.

## 5. Demo inputs

The flagship template stores a synthetic ticket (`CF-DEMO-001`, "Alex Demo", `alex.demo@example.com`) inside the Manual Trigger node. No real customer data is used.

## Current status

Template defined and graph-validated; connection UI and structured output implemented; external resources and execution transport not configured. **Demonstration is not yet repeatable end to end.**
