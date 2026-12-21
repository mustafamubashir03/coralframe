/**
 * Templates ship with `SET_...` markers where a workspace resource ID belongs.
 * If one survives into a run, the provider would answer with an opaque 400/404.
 * This pure helper lets each executor fail with an actionable message instead.
 */
export function isResourcePlaceholder(value: string): boolean {
    return /^SET_[A-Z0-9_/]+$/.test(value.trim());
}

/** Returns an actionable error message, or null when the value is a real resource. */
export function placeholderError(
    value: string,
    nodeLabel: string,
    resourceLabel: string,
): string | null {
    if (!isResourcePlaceholder(value)) return null;
    return `${nodeLabel}: ${resourceLabel} is still a template placeholder (${value.trim()}). Open Demo workspace settings, configure and verify it, then reinstall the template or update this node.`;
}
