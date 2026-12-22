/**
 * Structured condition parsing/composition for the IF node inspector.
 * The engine executor still receives one `{{field}} op value` string, so no
 * engine change is involved: this only makes the string easier to author.
 *
 * Operator order matches the executor's own search order, so parsing a
 * condition always agrees with how it will be evaluated.
 */

export const CONDITION_OPERATORS = ["!contains", "contains", "==", "!=", ">=", "<=", ">", "<"] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export const OPERATOR_LABELS: Record<ConditionOperator, string> = {
    "==": "equals",
    "!=": "does not equal",
    contains: "contains",
    "!contains": "does not contain",
    ">": "is greater than",
    ">=": "is at least",
    "<": "is less than",
    "<=": "is at most",
};

export type ParsedCondition = { field: string; operator: ConditionOperator; value: string };

function stripQuotes(value: string): string {
    const trimmed = value.trim();
    if (trimmed.length >= 2) {
        const first = trimmed[0];
        const last = trimmed[trimmed.length - 1];
        if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
            return trimmed.slice(1, -1);
        }
    }
    return trimmed;
}

/** Parse a canonical `{{field}} op value` condition, or null for custom text. */
export function parseCondition(raw: string): ParsedCondition | null {
    const text = String(raw ?? "").trim();
    if (!text) return null;
    const operator = CONDITION_OPERATORS.find((op) => text.includes(op));
    if (!operator) return null;
    const [rawLeft, rawRight] = text.split(operator);
    const left = rawLeft.trim().match(/^\{\{\s*([^{}]+?)\s*\}\}$/);
    if (!left) return null;
    return { field: left[1], operator, value: stripQuotes(rawRight ?? "") };
}

/** Compose the exact string the IF executor evaluates. */
export function composeCondition(parts: ParsedCondition): string {
    const field = parts.field.trim();
    const value = parts.value === "" ? "''" : parts.value;
    return `{{${field}}} ${parts.operator} ${value}`;
}
