import { describe, expect, it } from "vitest";
import { parseNodes } from "./parse-graph";
import {
  chooseTestInput, classifyNodeSideEffect, parsePinnedInput, PINNED_INPUT_KEY,
} from "./test-step";

describe("classifyNodeSideEffect", () => {
  it("separates read-only, provider calls and real external writes", () => {
    expect(classifyNodeSideEffect("set-field", {})).toBe("read_only");
    expect(classifyNodeSideEffect("if", {})).toBe("read_only");
    expect(classifyNodeSideEffect("http-request", { method: "GET" })).toBe("read_only");
    expect(classifyNodeSideEffect("http-request", { method: "post" })).toBe("external_write");
    expect(classifyNodeSideEffect("ai", {})).toBe("provider_call");
    for (const type of ["telegram-send", "github-create-issue", "notion-create-page", "google-calendar-event"]) {
      expect(classifyNodeSideEffect(type, {})).toBe("external_write");
    }
  });
});

describe("parsePinnedInput", () => {
  it("accepts only a JSON object", () => {
    expect(parsePinnedInput('{"ticketId":"CF-DEMO-001"}')).toEqual({ ok: true, value: { ticketId: "CF-DEMO-001" } });
    expect(parsePinnedInput("[1,2]")).toMatchObject({ ok: false });
    expect(parsePinnedInput("null")).toMatchObject({ ok: false });
    expect(parsePinnedInput("")).toMatchObject({ ok: false });
    expect(parsePinnedInput("{bad")).toMatchObject({ ok: false });
  });

  it("returns a readable JSON error", () => {
    const result = parsePinnedInput("{bad");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/^Invalid JSON:/);
  });
});

describe("chooseTestInput", () => {
  it("prefers pinned over live and reports the source", () => {
    expect(chooseTestInput({ pinned: { a: 1 }, live: { b: 2 } })).toEqual({ source: "pinned", input: { a: 1 } });
    expect(chooseTestInput({ live: { b: 2 } })).toEqual({ source: "live", input: { b: 2 } });
    expect(chooseTestInput({})).toEqual({ source: "none", input: {} });
  });
});

describe("pinned input persistence", () => {
  it("survives the canonical graph parser without affecting other fields", () => {
    const nodes = parseNodes([
      {
        id: "n1", type: "workflow", position: { x: 0, y: 0 },
        data: { label: "T", nodeType: "set-field", config: { assignments: "a: b", [PINNED_INPUT_KEY]: '{"ticketId":"X"}' }, status: "idle" },
        selected: true, measured: { width: 1 },
      },
    ]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].data.config[PINNED_INPUT_KEY]).toBe('{"ticketId":"X"}');
    expect(nodes[0].data.config.assignments).toBe("a: b");
    expect((nodes[0] as unknown as { selected?: boolean }).selected).toBeUndefined();
  });
});
