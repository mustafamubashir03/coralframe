/**
 * Which node fields are provider resources (not secrets), and how to filter
 * discovered options. Pure so the inspector's behaviour is unit-tested.
 */

export type ResourceSpec = { provider: string; label: string };

const NODE_RESOURCE_SPECS: Record<string, Record<string, ResourceSpec>> = {
    "github-create-issue": { repo: { provider: "github", label: "Repository" } },
    "notion-create-page": { databaseId: { provider: "notion", label: "Database" } },
    "telegram-send": { chatId: { provider: "telegram", label: "Chat" } },
    "google-calendar-event": { calendarId: { provider: "google-calendar", label: "Calendar" } },
};

export function resourceSpecFor(nodeType: string, field: string): ResourceSpec | null {
    return NODE_RESOURCE_SPECS[nodeType]?.[field] ?? null;
}

export function filterResourceOptions<T extends { id: string; label: string }>(options: T[], query: string): T[] {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((option) => option.id.toLowerCase().includes(q) || option.label.toLowerCase().includes(q));
}
