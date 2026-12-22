import { describe, expect, it } from "vitest";
import { composeCondition, parseCondition } from "./condition";

describe("condition builder", () => {
  it("parses canonical conditions the executor understands", () => {
    expect(parseCondition("{{ai_category}} == 'technical_bug'")).toEqual({ field: "ai_category", operator: "==", value: "technical_bug" });
    expect(parseCondition("{{status}} >= 200")).toEqual({ field: "status", operator: ">=", value: "200" });
    expect(parseCondition("{{message}} !contains 'error'")).toEqual({ field: "message", operator: "!contains", value: "error" });
  });

  it("returns null for custom expressions so the raw editor stays available", () => {
    expect(parseCondition("")).toBeNull();
    expect(parseCondition("someFunction({{x}})")).toBeNull();
    expect(parseCondition("{{x}} ~ 1")).toBeNull();
    expect(parseCondition("plain text")).toBeNull();
  });

  it("round-trips composed conditions", () => {
    const parts = { field: "ai_priority", operator: "==" as const, value: "urgent" };
    expect(parseCondition(composeCondition(parts))).toEqual(parts);
  });

  it("keeps an empty value representable", () => {
    expect(composeCondition({ field: "x", operator: "==", value: "" })).toBe("{{x}} == ''");
    expect(parseCondition("{{x}} == ''")).toEqual({ field: "x", operator: "==", value: "" });
  });
});
