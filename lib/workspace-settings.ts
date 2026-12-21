import { prisma } from "@/lib/prisma";

export const RESOURCE_KEYS = ["githubRepo", "notionDatabaseId", "telegramChatId", "googleCalendarId"] as const;
export type ResourceKey = (typeof RESOURCE_KEYS)[number];

export const RESOURCE_LABELS: Record<ResourceKey, string> = {
  githubRepo: "GitHub repository",
  notionDatabaseId: "Notion database",
  telegramChatId: "Telegram chat",
  googleCalendarId: "Google Calendar",
};

export type VerificationState =
  | "missing"
  | "configured_unverified"
  | "verified"
  | "auth_failed"
  | "permission_denied"
  | "invalid_resource"
  | "provider_unreachable";

export type WorkspaceSettingsView = {
  resources: Partial<Record<ResourceKey, string>>;
  verified: Partial<Record<ResourceKey, VerificationState>>;
};

const EMPTY: WorkspaceSettingsView = { resources: {}, verified: {} };

export async function getWorkspaceSettings(userId: string): Promise<WorkspaceSettingsView> {
  const row = await prisma.workspaceSetting.findUnique({ where: { userId } });
  if (!row) return EMPTY;
  return {
    resources: (row.resources ?? {}) as Partial<Record<ResourceKey, string>>,
    verified: (row.verified ?? {}) as Partial<Record<ResourceKey, VerificationState>>,
  };
}

export async function saveWorkspaceSettings(
  userId: string,
  view: WorkspaceSettingsView,
): Promise<WorkspaceSettingsView> {
  const row = await prisma.workspaceSetting.upsert({
    where: { userId },
    create: { userId, resources: view.resources as never, verified: view.verified as never },
    update: { resources: view.resources as never, verified: view.verified as never },
  });
  return {
    resources: (row.resources ?? {}) as Partial<Record<ResourceKey, string>>,
    verified: (row.verified ?? {}) as Partial<Record<ResourceKey, VerificationState>>,
  };
}
