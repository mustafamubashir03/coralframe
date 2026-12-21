import { interpolate } from "@/app/modules/engine/lib/template";
import { resolveConnectionSecret } from "@/lib/resolve-connection-secret";
import { placeholderError } from "@/lib/resource-placeholders";
import type { ExecutorArgs, ExecutorResult } from "./index";

const TIMEOUT_MS = 15_000;

export type NotionPropertyMapping = Record<string, { type: string; value: string }>;

export const SUPPORTED_PROPERTY_TYPES = ["title", "rich_text", "select", "email", "url", "date"] as const;

function notionPropertyValue(type: string, value: string): Record<string, unknown> {
    switch (type) {
        case "title":
            return { title: [{ text: { content: value } }] };
        case "rich_text":
            return { rich_text: [{ text: { content: value } }] };
        case "select":
            return { select: { name: value } };
        case "email":
            return { email: value };
        case "url":
            return { url: value };
        case "date":
            return { date: { start: value } };
        default:
            throw new Error(`Notion Create Page: unsupported property type "${type}".`);
    }
}

/**
 * Pure property mapper (exported for tests). Every mapped property is checked
 * against the real database schema; nothing is silently discarded. Optional
 * properties that are absent, mistyped or empty are reported in `skipped`.
 * Missing/invalid required properties fail with every problem listed.
 */
export function buildNotionProperties(
    mapping: NotionPropertyMapping,
    schemaTypes: Record<string, string>,
    item: Record<string, unknown>,
    optional: string[] = [],
): { properties: Record<string, unknown>; skipped: string[] } {
    const optionalSet = new Set(optional);
    const skipped: string[] = [];
    const problems: string[] = [];
    const properties: Record<string, unknown> = {};

    for (const [name, spec] of Object.entries(mapping)) {
        if (!spec || typeof spec.type !== "string" || typeof spec.value !== "string") {
            problems.push(`${name}: expected {"type": "...", "value": "..."}`);
            continue;
        }
        const type = spec.type.trim();
        if (!(SUPPORTED_PROPERTY_TYPES as readonly string[]).includes(type)) {
            problems.push(`${name}: unsupported type "${type}" (use ${SUPPORTED_PROPERTY_TYPES.join(", ")})`);
            continue;
        }
        const schemaType = schemaTypes[name];
        if (!schemaType) {
            if (optionalSet.has(name)) {
                skipped.push(`${name} (not in database schema)`);
                continue;
            }
            problems.push(`${name}: property does not exist in the database schema`);
            continue;
        }
        if (schemaType !== type) {
            if (optionalSet.has(name)) {
                skipped.push(`${name} (schema is ${schemaType}, mapped as ${type})`);
                continue;
            }
            problems.push(`${name}: database schema type is "${schemaType}" but the mapping uses "${type}"`);
            continue;
        }
        const value = interpolate(spec.value, item).trim();
        if (!value) {
            if (optionalSet.has(name)) {
                skipped.push(`${name} (value resolved to empty)`);
                continue;
            }
            problems.push(`${name}: value resolved to empty`);
            continue;
        }
        if (type === "date" && Number.isNaN(Date.parse(value))) {
            problems.push(`${name}: "${value}" is not a valid date`);
            continue;
        }
        if (type === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
            problems.push(`${name}: "${value}" is not a valid email`);
            continue;
        }
        if (type === "url") {
            try {
                new URL(value);
            } catch {
                problems.push(`${name}: "${value}" is not a valid URL`);
                continue;
            }
        }
        properties[name] = notionPropertyValue(type, value);
    }

    if (problems.length > 0) {
        const available = Object.entries(schemaTypes)
            .map(([name, type]) => `${name} (${type || "unknown"})`)
            .join(", ") || "none";
        throw new Error(
            `Notion Create Page: invalid property mapping — ${problems.join("; ")}. Available properties: ${available}.`,
        );
    }
    return { properties, skipped };
}

/**
 * Notion Create Page — POST https://api.notion.com/v1/pages
 *
 * Two modes:
 * - Legacy: `title` → single `Name` title property (existing workflows unchanged).
 * - Mapped: `properties` JSON `{ "<Property>": { "type": "...", "value": "{{token}}" } }`.
 *   The database schema is read first and every mapped property is validated
 *   against it; `optionalProperties` (comma separated) may be skipped, and any
 *   skip is returned in the step output instead of being silently dropped.
 */
export async function notionCreatePage({ node, item, userId, workflowId }: ExecutorArgs): Promise<ExecutorResult> {
    const config = node.data.config ?? {};
    const token = await resolveConnectionSecret({ provider: "notion", userId, config, field: "token", workflowId });
    if (!token) {
        throw new Error("Notion Create Page: integration token is required — configure a credential or an inline token on the node.");
    }
    const databaseId = interpolate(String(config.databaseId ?? ""), item).trim();
    if (!databaseId) {
        throw new Error("Notion Create Page: database ID is required — configure it on the node.");
    }
    const placeholder = placeholderError(databaseId, "Notion Create Page", "database ID");
    if (placeholder) throw new Error(placeholder);

    const notionHeaders = {
        authorization: `Bearer ${token}`,
        "notion-version": "2022-06-28",
        "content-type": "application/json",
    };

    const mappingRaw = String(config.properties ?? "").trim();
    let properties: Record<string, unknown>;
    let skipped: string[] = [];

    if (mappingRaw) {
        let mapping: NotionPropertyMapping;
        try {
            mapping = JSON.parse(mappingRaw) as NotionPropertyMapping;
        } catch {
            throw new Error('Notion Create Page: "properties" must be valid JSON, e.g. {"Name":{"type":"title","value":"{{ticketId}}"}}.');
        }
        if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) {
            throw new Error("Notion Create Page: \"properties\" must be a JSON object keyed by property name.");
        }

        let schemaResponse: Response;
        try {
            schemaResponse = await fetch(`https://api.notion.com/v1/databases/${encodeURIComponent(databaseId)}`, {
                headers: notionHeaders,
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new Error(`Notion Create Page: could not read the database schema — ${detail}`);
        }
        const schemaPayload = (await schemaResponse.json().catch(() => null)) as {
            properties?: Record<string, { type?: string }>;
            message?: string;
        } | null;
        if (!schemaResponse.ok) {
            throw new Error(`Notion Create Page: could not read the database schema (${schemaResponse.status}) — ${schemaPayload?.message ?? "request rejected by Notion"}`);
        }
        const schemaTypes: Record<string, string> = {};
        for (const [name, prop] of Object.entries(schemaPayload?.properties ?? {})) {
            schemaTypes[name] = String(prop?.type ?? "");
        }
        const optional = String(config.optionalProperties ?? "")
            .split(",")
            .map((entry) => entry.trim())
            .filter(Boolean);
        const built = buildNotionProperties(mapping, schemaTypes, item, optional);
        properties = built.properties;
        skipped = built.skipped;
        if (Object.keys(properties).length === 0) {
            throw new Error("Notion Create Page: the property mapping produced no writable properties — check the database schema.");
        }
    } else {
        const title = interpolate(String(config.title ?? ""), item).trim();
        if (!title) {
            throw new Error("Notion Create Page: title is empty — set it on the node (e.g. {{title}}), or configure a property mapping.");
        }
        properties = { Name: { title: [{ text: { content: title } }] } };
    }

    let response: Response;
    try {
        response = await fetch("https://api.notion.com/v1/pages", {
            method: "POST",
            headers: notionHeaders,
            body: JSON.stringify({ parent: { database_id: databaseId }, properties }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Notion Create Page: request failed — ${detail}`);
    }

    const payload = (await response.json().catch(() => null)) as { id?: string; url?: string; message?: string } | null;
    if (!response.ok) {
        throw new Error(`Notion Create Page: ${response.status} — ${payload?.message ?? "request rejected by Notion"}`);
    }

    const output = {
        id: payload?.id,
        url: payload?.url,
        propertiesWritten: Object.keys(properties),
        skippedProperties: skipped,
    };
    return { item: { ...item, ...output }, output };
}
