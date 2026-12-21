export type ProviderSpec = {
  id: string;
  label: string;
  field: string;
  defaultName: string;
  placeholder: string;
  help: string;
};

/**
 * One place that owns "what does a secret for this provider look like".
 * The field is the key the executors actually read, so the user never has to
 * guess it — selecting a provider fills it in automatically.
 */
export const PROVIDERS: ProviderSpec[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    field: "apiKey",
    defaultName: "OpenRouter API key",
    placeholder: "sk-or-v1-...",
    help: "Find this under OpenRouter → Keys. Starts with sk-or-v1-.",
  },
  {
    id: "openai",
    label: "OpenAI",
    field: "apiKey",
    defaultName: "OpenAI API key",
    placeholder: "sk-...",
    help: "Find this under OpenAI → API keys. Starts with sk-.",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    field: "apiKey",
    defaultName: "Anthropic API key",
    placeholder: "sk-ant-...",
    help: "Find this under Anthropic Console → API keys. Starts with sk-ant-.",
  },
  {
    id: "google",
    label: "Google AI (Gemini)",
    field: "apiKey",
    defaultName: "Google AI API key",
    placeholder: "AIza...",
    help: "Create a key in Google AI Studio. Starts with AIza.",
  },
  {
    id: "github",
    label: "GitHub",
    field: "token",
    defaultName: "GitHub token",
    placeholder: "ghp_...",
    help: "A fine-grained personal access token with Issues: write for the Create Issue node.",
  },
  {
    id: "notion",
    label: "Notion",
    field: "token",
    defaultName: "Notion integration token",
    placeholder: "secret_...",
    help: "An internal integration token from Notion → Integrations. Starts with secret_ or ntn_.",
  },
  {
    id: "telegram",
    label: "Telegram",
    field: "botToken",
    defaultName: "Telegram bot token",
    placeholder: "123456789:AA...",
    help: "The token BotFather gives you with /newbot. Looks like <numbers>:<letters>.",
  },
  {
    id: "google-calendar",
    label: "Google Calendar",
    field: "refreshToken",
    defaultName: "Google Calendar refresh token",
    placeholder: "1//...",
    help: "An offline refresh token. We exchange it for an access token at run time.",
  },
  {
    id: "custom",
    label: "Other / custom",
    field: "token",
    defaultName: "API credential",
    placeholder: "Paste your secret",
    help: "Use this when none of the above fit. Open the advanced option to set the field name.",
  },
];

/** Recognisable token shapes — used only for a friendly advisory, never to block saving. */
export const TOKEN_SHAPES: Array<{ test: RegExp; specId: string; label: string }> = [
  { test: /^sk-or-v1-/, specId: "openrouter", label: "OpenRouter" },
  { test: /^sk-ant-/, specId: "anthropic", label: "Anthropic" },
  { test: /^gh[pousr]_|^github_pat_/, specId: "github", label: "GitHub" },
  { test: /^secret_|^ntn_/, specId: "notion", label: "Notion" },
  { test: /^AIza/, specId: "google", label: "Google AI" },
  { test: /^\d{6,}:[\w-]{30,}$/, specId: "telegram", label: "Telegram" },
  { test: /^sk-/, specId: "openai", label: "OpenAI" },
  { test: /^1\/\//, specId: "google-calendar", label: "Google" },
];

export function detectToken(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return TOKEN_SHAPES.find((shape) => shape.test.test(trimmed)) ?? null;
}

export function providerLabel(id: string) {
  return PROVIDERS.find((spec) => spec.id === id)?.label ?? id;
}

export function providerField(id: string) {
  return PROVIDERS.find((spec) => spec.id === id)?.field ?? "token";
}
