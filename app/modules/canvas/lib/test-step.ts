/**
 * Pure helpers behind "Test this step" and pinned input. The server action
 * and the inspector share these so precedence and side-effect warnings can be
 * unit-tested without a running workflow.
 */

/** Config key holding a pinned input JSON object. Never read by the engine. */
export const PINNED_INPUT_KEY = "__pinnedInput";

export type SideEffectLevel = "read_only" | "provider_call" | "external_write";

/** What testing this node can do outside Coralframe. */
export function classifyNodeSideEffect(nodeType: string, config: Record<string, unknown>): SideEffectLevel {
    switch (nodeType) {
        case "http-request": {
            const method = String(config.method ?? "GET").trim().toUpperCase() || "GET";
            return method === "GET" || method === "HEAD" ? "read_only" : "external_write";
        }
        case "telegram-send":
        case "github-create-issue":
        case "notion-create-page":
        case "google-calendar-event":
            return "external_write";
        case "ai":
            return "provider_call";
        default:
            return "read_only";
    }
}

export const SIDE_EFFECT_WARNING: Record<Exclude<SideEffectLevel, "read_only">, string> = {
    provider_call: "This test calls your AI provider and uses quota (free model).",
    external_write: "This test performs a REAL external write (message, issue, page or event) in the connected account.",
};

export type ParsedPin =
    | { ok: true; value: Record<string, unknown> }
    | { ok: false; error: string };

/** Validate pinned input: must be a JSON object. Errors are readable, never silent. */
export function parsePinnedInput(raw: unknown): ParsedPin {
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) return { ok: false, error: "Pinned input is empty." };
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        return { ok: false, error: `Invalid JSON: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, error: "Pinned input must be a JSON object, e.g. {\"ticketId\":\"CF-DEMO-001\"}." };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
}

export type TestInputSource = "pinned" | "live" | "none";

/**
 * Precedence: an explicit saved pin wins over the latest execution state; live
 * data is used only when no pin exists. Pins never affect real workflow runs.
 */
export function chooseTestInput(input: {
    pinned?: Record<string, unknown> | null;
    live?: Record<string, unknown> | null;
}): { source: TestInputSource; input: Record<string, unknown> } {
    if (input.pinned) return { source: "pinned", input: input.pinned };
    if (input.live) return { source: "live", input: input.live };
    return { source: "none", input: {} };
}

export const SOURCE_LABEL: Record<TestInputSource, string> = {
    pinned: "Using pinned input",
    live: "Using input from the last execution",
    none: "No input found — pin one to test",
};
