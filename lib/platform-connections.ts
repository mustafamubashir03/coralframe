/**
 * Platform-managed connections for a single, explicitly designated demo
 * workspace. Secrets stay in the server environment — they are never copied
 * into the credential table or sent to the browser.
 *
 * A node must opt in with `connectionSource: "platform"`, AND the caller must
 * be the demo workspace user. Everything else keeps using the encrypted vault.
 */
export const PLATFORM_CONNECTIONS: Record<string, { env: Record<string, string>; label: string }> = {
  openrouter: { label: "OpenRouter", env: { apiKey: "OPENROUTER_API_KEY" } },
  openai: { label: "OpenAI", env: { apiKey: "OPENAI_API_KEY" } },
  anthropic: { label: "Anthropic", env: { apiKey: "ANTHROPIC_API_KEY" } },
  google: { label: "Google AI (Gemini)", env: { apiKey: "GOOGLE_API_KEY" } },
  github: { label: "GitHub", env: { token: "GITHUB_TOKEN" } },
  notion: { label: "Notion", env: { token: "NOTION_TOKEN" } },
  telegram: { label: "Telegram", env: { botToken: "TELEGRAM_BOT_TOKEN" } },
  "google-calendar": {
    label: "Google Calendar",
    env: { token: "GOOGLE_REFRESH_TOKEN", clientId: "GOOGLE_CLIENT_ID", clientSecret: "GOOGLE_CLIENT_SECRET" },
  },
};

/** True only for the single user designated as the demo workspace. */
export function isDemoWorkspaceUser(userId: string): boolean {
  const demoId = process.env.CORALFRAME_DEMO_USER_ID?.trim();
  return Boolean(demoId && demoId === userId);
}

/**
 * Non-secret metadata for the UI. `configured` means every referenced
 * environment variable is non-empty for the demo workspace — it does NOT mean
 * the secret is valid. Authentication must be checked with a live probe
 * (`validatePlatformConnection` in `lib/resource-validation.ts`).
 */
export function platformConnectionStatus(provider: string, userId: string): { provider: string; label: string; configured: boolean; demoWorkspace: boolean } {
  const spec = PLATFORM_CONNECTIONS[provider];
  const demoWorkspace = isDemoWorkspaceUser(userId);
  const configured = Boolean(spec && demoWorkspace && Object.values(spec.env).every((name) => process.env[name]?.trim()));
  return { provider, label: spec?.label ?? provider, configured, demoWorkspace };
}

/** Server-only. Returns undefined unless the node opted in and the workspace is the demo workspace. */
export function platformSecret(provider: string, userId: string, field: string): string | undefined {
  const spec = PLATFORM_CONNECTIONS[provider];
  if (!spec || !isDemoWorkspaceUser(userId)) return undefined;
  const envName = spec.env[field];
  const value = envName ? process.env[envName]?.trim() : "";
  return value || undefined;
}
