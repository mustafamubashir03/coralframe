"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/app/modules/auth/actions";
import { listCredentials } from "@/lib/credentials";
import { platformConnectionStatus } from "@/lib/platform-connections";
import { getWorkspaceSettings, saveWorkspaceSettings, RESOURCE_KEYS, RESOURCE_LABELS, type ResourceKey, type VerificationState } from "@/lib/workspace-settings";
import { discoverResources, validateResource, validatePlatformConnection, providerForResource } from "@/lib/resource-validation";

const DEMO_PROVIDERS = ["openrouter", "github", "notion", "telegram", "google-calendar"];
const PROVIDER_LABELS: Record<string, string> = {
  openrouter: "OpenRouter", github: "GitHub", notion: "Notion", telegram: "Telegram", "google-calendar": "Google Calendar",
};

function assertDemo(userId: string) {
  const demoId = process.env.CORALFRAME_DEMO_USER_ID?.trim();
  if (!demoId || demoId !== userId) throw new Error("Demo workspace settings are available only for the configured demo workspace.");
}

export async function getDemoWorkspaceSettings() {
  const user = await requireAuth();
  assertDemo(user.id);
  const settings = await getWorkspaceSettings(user.id);
  const credentials = await listCredentials(user.id);
  const owned = new Set(credentials.map((c) => c.provider));
  const connections = DEMO_PROVIDERS.map((provider) => {
    const platform = platformConnectionStatus(provider, user.id);
    return {
      provider,
      label: PROVIDER_LABELS[provider],
      source: owned.has(provider) ? "vault" : platform.configured ? "platform" : "missing",
      configured: owned.has(provider) || platform.configured,
    };
  });
  const resources = RESOURCE_KEYS.map((key) => ({
    key,
    label: RESOURCE_LABELS[key],
    provider: providerForResource(key),
    value: settings.resources[key] ?? "",
    state: (settings.verified[key] ?? (settings.resources[key] ? "configured_unverified" : "missing")) as VerificationState,
  }));
  return { connections, resources };
}

/** Live, read-only authentication probe for one connection (never returns a secret). */
export async function testDemoConnection(provider: string) {
  const user = await requireAuth();
  assertDemo(user.id);
  const result = await validatePlatformConnection(provider, user.id);
  return { provider, ok: result.state === "verified", state: result.state, message: result.message };
}

export async function discoverDemoResources(provider: string) {
  const user = await requireAuth();
  assertDemo(user.id);
  return discoverResources(provider, user.id);
}

export async function setDemoWorkspaceResource(key: ResourceKey, value: string) {
  const user = await requireAuth();
  assertDemo(user.id);
  if (!RESOURCE_KEYS.includes(key)) return { ok: false as const, error: "Unknown resource." };
  const target = String(value ?? "").trim();
  if (!target) return { ok: false as const, error: "Enter a resource identifier." };
  const state = await validateResource(key, target, user.id);
  const current = await getWorkspaceSettings(user.id);
  await saveWorkspaceSettings(user.id, {
    resources: { ...current.resources, [key]: target },
    verified: { ...current.verified, [key]: state },
  });
  revalidatePath("/settings");
  return { ok: true as const, state };
}

export async function clearDemoWorkspaceResource(key: ResourceKey) {
  const user = await requireAuth();
  assertDemo(user.id);
  const current = await getWorkspaceSettings(user.id);
  const resources = { ...current.resources } as Record<string, string>;
  const verified = { ...current.verified } as Record<string, VerificationState>;
  delete resources[key];
  delete verified[key];
  await saveWorkspaceSettings(user.id, { resources, verified });
  revalidatePath("/settings");
  return { ok: true as const };
}
