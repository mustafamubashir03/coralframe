import { describe, expect, it } from "vitest";
import { parseStructuredAIOutput } from "./ai";

describe("parseStructuredAIOutput", () => {
  it("parses plain JSON and plain fenced JSON", () => {
    expect(parseStructuredAIOutput('{"category":"general"}', [])).toEqual({ category: "general" });
    expect(parseStructuredAIOutput('```json\n{"category":"technical_bug"}\n```', [])).toEqual({ category: "technical_bug" });
  });
  it("rejects invalid JSON and non-objects", () => {
    expect(() => parseStructuredAIOutput("not json", [])).toThrow(/valid JSON/);
    expect(() => parseStructuredAIOutput("[1,2]", [])).toThrow(/top-level object/);
  });
  it("reports missing required fields by name", () => {
    expect(() => parseStructuredAIOutput('{"summary":"s"}', ["category", "priority"])).toThrow(/category, priority/);
  });
});
