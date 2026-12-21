"use server";

import { redirect } from "next/navigation";
import { revalidatePath, updateTag } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/app/modules/auth/actions";
import { getTemplate, providerLabel, requiredProviders, substituteTemplateResources } from "../lib/templates";
import { listCredentials } from "@/lib/credentials";
import { platformConnectionStatus } from "@/lib/platform-connections";
import { getWorkspaceSettings, RESOURCE_KEYS, RESOURCE_LABELS, type ResourceKey } from "@/lib/workspace-settings";
import { validateResource, providerForResource } from "@/lib/resource-validation";

/** Verified workspace resources that a template may inherit. */
async function verifiedResources(userId: string): Promise<Partial<Record<ResourceKey, string>>> {
  const settings = await getWorkspaceSettings(userId);
  const result: Partial<Record<ResourceKey, string>> = {};
  for (const key of RESOURCE_KEYS) {
    if (settings.verified[key] === "verified" && settings.resources[key]) result[key] = settings.resources[key]!;
  }
  return result;
}

/**
 * Instantiate a built-in template. Verified demo-workspace resources are
 * substituted automatically; the original template is never modified.
 */
export async function createWorkflowFromTemplate(
  templateId: string,
  overrides: Partial<Record<ResourceKey, string>> = {},
) {
  const user = await requireAuth();
  const template = getTemplate(templateId);
  if (!template) throw new Error("Template not found.");

  const resources = await verifiedResources(user.id);
  // Workflow-specific overrides are validated before use — never trusted raw.
  for (const key of RESOURCE_KEYS) {
    const value = overrides[key];
    if (!value?.trim()) continue;
    const state = await validateResource(key, value, user.id);
    if (state === "verified") resources[key] = value.trim();
  }

  const { nodes } = substituteTemplateResources(template.nodes, resources);
  const workflow = await prisma.workflow.create({
    data: { name: template.name, userId: user.id, nodes: nodes as never, edges: template.edges as never },
  });

  revalidatePath("/");
  updateTag(`workflows:${user.id}`);
  updateTag(`stats:${user.id}`);
  redirect(`/workflows/${workflow.id}`);
}

/** Non-secret installation preflight: connections plus verified workspace resource defaults. */
export async function getTemplateSetup(templateId: string) {
  const user = await requireAuth();
  const template = getTemplate(templateId);
  if (!template) return null;

  const credentials = await listCredentials(user.id);
  const owned = new Set(credentials.map((c) => c.provider));
  const needed = requiredProviders(template);
  const connections = needed.map((provider) => {
    const platform = platformConnectionStatus(provider, user.id);
    const fromVault = owned.has(provider);
    return {
      provider,
      label: providerLabel(provider),
      source: fromVault ? "vault" : platform.configured ? "platform" : "missing",
      available: fromVault || platform.configured,
    };
  });

  const settings = await getWorkspaceSettings(user.id);
  const markerToKey: Record<string, ResourceKey> = {
    "SET_TEST_REPO_OWNER/SET_TEST_REPO": "githubRepo",
    SET_NOTION_TEST_DATABASE_ID: "notionDatabaseId",
    SET_TEST_CHAT_ID: "telegramChatId",
    SET_TEST_CALENDAR_ID: "googleCalendarId",
  };
  const resourceSlots = [...new Set(
    template.nodes.flatMap((node) => Object.values(node.data.config ?? {})
      .filter((value): value is string => typeof value === "string")
      .map((value) => markerToKey[value])
      .filter((key): key is ResourceKey => Boolean(key))),
  )];

  const resources = RESOURCE_KEYS.map((key) => {
    const value = settings.resources[key] ?? "";
    const state = settings.verified[key] ?? (value ? "configured_unverified" : "missing");
    return { key, label: RESOURCE_LABELS[key], provider: providerForResource(key), value: Boolean(value), state };
  });

  return {
    connections,
    missingConnections: connections.filter((c) => !c.available).map((c) => c.label),
    resourceSlots,
    resources,
    missingResources: resources.filter((r) => r.state !== "verified" && resourceSlots.length > 0).map((r) => r.label),
    nodeCount: template.nodes.length,
    edgeCount: template.edges.length,
  };
}
