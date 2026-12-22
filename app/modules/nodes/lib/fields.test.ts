import { describe, expect, it } from "vitest";
import { getConfigField, splitConfigFields } from "./index";

describe("splitConfigFields", () => {
  it("keeps essential fields visible and hides only advanced ones", () => {
    const fields = [
      { key: "a", label: "A", type: "text" as const },
      { key: "b", label: "B", type: "text" as const, advanced: true },
      { key: "c", label: "C", type: "select" as const, options: ["x"] },
    ];
    const { essential, advanced } = splitConfigFields(fields);
    expect(essential.map((f) => f.key)).toEqual(["a", "c"]);
    expect(advanced.map((f) => f.key)).toEqual(["b"]);
  });

  it("keeps the LLM node focused on provider, model and prompt", () => {
    const { essential, advanced } = splitConfigFields(getConfigField("ai"));
    expect(essential.map((f) => f.key)).toEqual(expect.arrayContaining(["provider", "model", "prompt"]));
    expect(advanced.map((f) => f.key)).toEqual(expect.arrayContaining(["fallbackModels", "requiredFields", "connectionSource"]));
    expect(essential.map((f) => f.key)).not.toContain("fallbackModels");
  });
});
