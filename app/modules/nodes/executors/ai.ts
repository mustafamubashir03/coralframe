import { ChatOpenRouter } from "@langchain/openrouter";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { interpolate } from "../../engine/lib/template";
import { resolveCredential } from "@/lib/credentials";
import { platformSecret } from "@/lib/platform-connections";
import type { ExecutorArgs, ExecutorResult } from "./index";

const PROVIDERS = ["openrouter", "openai", "anthropic", "google"] as const;
type Provider = (typeof PROVIDERS)[number];

const DEFAULT_MODEL: Record<Provider, string> = {
    openrouter: "openai/gpt-4o-mini",
    openai: "gpt-4o-mini",
    anthropic: "claude-sonnet-4-5",
    google: "gemini-2.5-flash",
};

const KEY_CREDENTIAL_FIELD: Record<Provider, string> = {
    openrouter: "apiKey",
    openai: "apiKey",
    anthropic: "apiKey",
    google: "apiKey",
};

/**
 * Ordered model candidates: the configured model first, then `fallbackModels`.
 * OpenRouter fallbacks must be free (`:free`) so a fallback can never incur a
 * charge. Exported for unit tests.
 */
export function modelCandidates(
    provider: string,
    configured: string | undefined,
    fallbackRaw: string | undefined,
    defaultModel = "openai/gpt-4o-mini",
): string[] {
    const primary = String(configured ?? "").trim() || defaultModel;
    const fallbacks = String(fallbackRaw ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
        .filter((id) => provider !== "openrouter" || id.endsWith(":free"));
    return [primary, ...fallbacks.filter((id) => id !== primary)];
}

/** Upstream errors worth trying the next free model for. Exported for tests. */
export function isRetryableModelError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /rate.?limit|429|temporarily|overloaded|try again|quota/i.test(message);
}

/**
 * Resolve the provider API key: explicit workspace credential wins; raw inline
 * value is accepted for backward compatibility (redacted everywhere); env var
 * is the deployment-level fallback.
 */
async function resolveProviderKey(
    provider: Provider,
    workflowId: string | undefined,
    userId: string,
    config: Record<string, unknown>,
): Promise<string> {
    if (String(config.connectionSource ?? "") === "platform") {
        const platformValue = platformSecret(provider, userId, KEY_CREDENTIAL_FIELD[provider]);
        if (!platformValue) {
            throw new Error(`AI: platform connection for ${provider} is not configured for this demo workspace.`);
        }
        return platformValue;
    }
    const credentialId = typeof config.credentialId === "string" ? config.credentialId.trim() : "";
    if (credentialId) {
        const payload = await resolveCredential(userId, credentialId, workflowId);
        const value = payload[KEY_CREDENTIAL_FIELD[provider]] ?? payload.token ?? payload.apiKey ?? payload.password ?? payload.secret;
        if (typeof value === "string" && value.trim()) return value.trim();
        throw new Error(`The selected credential does not contain an API key for ${provider}.`);
    }
    const inline = config[KEY_CREDENTIAL_FIELD[provider]];
    if (typeof inline === "string" && inline.trim()) return inline.trim();
    // Deployment-level keys are platform connections: only the demo workspace
    // may spend them. Other users must supply their own credential or inline key.
    const envValue = platformSecret(provider, userId, KEY_CREDENTIAL_FIELD[provider]);
    if (envValue) return envValue;
    throw new Error(
        `AI: no ${provider} credential configured. Add one in Credentials (or inline on the node).`
    );
}

function buildModel(provider: Provider, model: string, apiKey: string): BaseChatModel {
    switch (provider) {
        case "openai":
            return new ChatOpenAI({ apiKey, model });
        case "anthropic":
            return new ChatAnthropic({ apiKey, model });
        case "google":
            return new ChatGoogleGenerativeAI({ apiKey, model });
        case "openrouter":
            return new ChatOpenRouter({ apiKey, model });
    }
}

/**
 * Parse a structured JSON reply into namespaced item fields.
 * Exported for unit tests; the executor holds no provider-specific logic here.
 */
export function parseStructuredAIOutput(
    content: string,
    requiredFields: string[],
): Record<string, unknown> {
    const fenced = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    let parsed: unknown;
    try {
        parsed = JSON.parse(fenced);
    } catch {
        throw new Error("AI: JSON output was requested but the model did not return valid JSON.");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("AI: JSON output must be a top-level object.");
    }
    const obj = parsed as Record<string, unknown>;
    const missing = requiredFields.filter((field) => obj[field] === undefined || obj[field] === null || obj[field] === "");
    if (missing.length > 0) {
        throw new Error(`AI: JSON output is missing required field(s): ${missing.join(", ")}.`);
    }
    return obj;
}

/**
 * AI — interpolates the prompt (including {{field}} placeholders), calls the
 * configured chat model, and adds `response` (raw text). When `jsonOutput` is
 * enabled, parsed fields are also exposed as `ai_<field>` and `ai` for
 * downstream IF/Switch routing — no separate JSON-parse node is needed.
 */
export async function aiExecutor({ node, item, userId, workflowId }: ExecutorArgs): Promise<ExecutorResult> {
    const config = node.data.config ?? {};

    const provider = String(config.provider ?? "openrouter").toLowerCase() as Provider;
    if (!PROVIDERS.includes(provider)) {
        throw new Error(`AI: unsupported provider "${config.provider}". Supported: ${PROVIDERS.join(", ")}.`);
    }

    const promptTemplate = String(config.prompt ?? "").trim();
    if (!promptTemplate) {
        throw new Error("AI: prompt is empty — set it in the node config, e.g. \"Summarize: {{text}}\".");
    }
    const systemTemplate = String(config.systemPrompt ?? "").trim();

    const prompt = interpolate(promptTemplate, item);
    const systemPrompt = systemTemplate ? interpolate(systemTemplate, item) : undefined;

    const apiKey = await resolveProviderKey(provider, workflowId, userId, config);

    const messages = [
        ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
        { role: "user" as const, content: prompt },
    ];

    // Free OpenRouter models share an upstream pool and are frequently
    // rate-limited. Try the configured model first, then the configured
    // free fallbacks in order; never fall back to a paid model.
    const candidates = modelCandidates(
        provider,
        config.model as string | undefined,
        config.fallbackModels as string | undefined,
        DEFAULT_MODEL[provider],
    );
    let response: Awaited<ReturnType<ReturnType<typeof buildModel>["invoke"]>> | null = null;
    const failures: string[] = [];
    for (const modelId of candidates) {
        const model = buildModel(provider, modelId, apiKey);
        try {
            response = await model.invoke(messages);
            break;
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            failures.push(`${modelId}: ${detail}`);
            if (!isRetryableModelError(error)) {
                throw new Error(`AI (${provider}/${modelId}): ${detail}`);
            }
        }
    }
    if (!response) {
        throw new Error(`AI (${provider}): every configured model failed (rate-limited or unavailable). ${failures.join(" | ")}`);
    }

    const rawContent = response.content;
    const content = typeof rawContent === "string"
        ? rawContent
        : (Array.isArray(rawContent)
            ? (rawContent as Array<string | { text?: unknown }>)
                .map((part) => (typeof part === "string" ? part : String(part?.text ?? "")))
                .join("")
            : String(rawContent ?? ""));

    const nextItem: Record<string, unknown> = { ...item, response: content };

    if (String(config.jsonOutput ?? "").trim() === "true") {
        const required = String(config.requiredFields ?? "")
            .split(",")
            .map((field) => field.trim())
            .filter(Boolean);
        const structured = parseStructuredAIOutput(content, required);
        for (const [key, value] of Object.entries(structured)) {
            nextItem[`ai_${key}`] = value;
        }
        nextItem.ai = structured;
        return { item: nextItem, output: { response: content, ai: structured } };
    }

    return { item: nextItem, output: { response: content } };
}
