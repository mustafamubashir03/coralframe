import { interpolate } from "@/app/modules/engine/lib/template";
import { resolveConnectionSecret } from "@/lib/resolve-connection-secret";
import { platformSecret } from "@/lib/platform-connections";
import { placeholderError } from "@/lib/resource-placeholders";
import { refreshGoogleAccessToken } from "@/lib/google-oauth";
import type { ExecutorArgs, ExecutorResult } from "./index";

const TIMEOUT_MS = 15_000;

/** Pure event body builder (exported for tests). `description` is optional. */
export function calendarEventPayload(input: {
    summary: string;
    description?: string;
    start: string;
    end: string;
}): Record<string, unknown> {
    const description = input.description?.trim();
    return {
        summary: input.summary,
        ...(description ? { description } : {}),
        start: { dateTime: input.start },
        end: { dateTime: input.end },
    };
}

/**
 * Google Calendar Event — POST to the Calendar v3 events endpoint.
 * Requires an OAuth access token with calendar.events scope.
 */
export async function googleCalendarEvent({ node, item, userId, workflowId }: ExecutorArgs): Promise<ExecutorResult> {
    const config = node.data.config ?? {};
    // Priority: vault/inline access token > platform refresh-token exchange (demo workspace).
    let token = "";
    if (String(config.connectionSource ?? "") !== "platform") {
        token = await resolveConnectionSecret({ provider: "google-calendar", userId, config, field: "token", workflowId });
    }
    if (!token) {
        // The refresh token is a user-owned secret: the deployment-level one is
        // a platform connection available only to the demo workspace. The OAuth
        // client pair is application-level configuration (not a user secret).
        const refreshToken = platformSecret("google-calendar", userId, "token");
        const clientId = process.env.GOOGLE_CLIENT_ID;
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
        if (refreshToken && clientId && clientSecret) {
            const { accessToken } = await refreshGoogleAccessToken({
                clientId,
                clientSecret,
                refreshToken,
            });
            token = accessToken;
        }
    }
    if (!token) {
        throw new Error(
            "Google Calendar Event: no access token available. Configure a Google Calendar credential or an inline token on the node."
        );
    }
    const calendarId = interpolate(String(config.calendarId ?? ""), item).trim() || "primary";
    const placeholder = placeholderError(calendarId, "Google Calendar Event", "calendar ID");
    if (placeholder) throw new Error(placeholder);
    const summary = interpolate(String(config.summary ?? ""), item).trim();
    if (!summary) {
        throw new Error("Google Calendar Event: summary is empty — set it on the node (e.g. {{title}}).");
    }
    const start = interpolate(String(config.start ?? ""), item).trim();
    if (!start) {
        throw new Error("Google Calendar Event: start time is required — set it on the node (e.g. {{start}}).");
    }
    const end = interpolate(String(config.end ?? ""), item).trim();
    if (!end) {
        throw new Error("Google Calendar Event: end time is required — set it on the node (e.g. {{end}}).");
    }
    // Light validation: Google accepts RFC3339 / ISO8601 strings.
    if (Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) {
        throw new Error("Google Calendar Event: start/end must be valid RFC3339 timestamps (e.g. 2026-11-15T10:00:00Z).");
    }
    const description = interpolate(String(config.description ?? ""), item).trim();

    let response: Response;
    try {
        response = await fetch(
            `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
            {
                method: "POST",
                headers: {
                    authorization: `Bearer ${token}`,
                    "content-type": "application/json",
                },
                body: JSON.stringify(calendarEventPayload({ summary, description, start, end })),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            },
        );
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Google Calendar Event: request failed — ${detail}`);
    }

    const payload = (await response.json().catch(() => null)) as { id?: string; htmlLink?: string; error?: { message?: string } } | null;
    if (!response.ok) {
        throw new Error(`Google Calendar Event: ${response.status} — ${payload?.error?.message ?? "request rejected by Google"}`);
    }

    const output = { id: payload?.id, htmlLink: payload?.htmlLink, calendarId, hasDescription: Boolean(description) };
    return { item: { ...item, ...output }, output };
}
