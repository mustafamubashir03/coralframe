import { describe, expect, it } from "vitest";
import { TEMPLATES } from "./templates";
import { parseWorkflowGraph } from "@/app/modules/canvas/lib/parse-graph";
import { compileWorkflow } from "@/app/modules/engine/lib/compile-workflow";

describe("template graph validation", () => {
  for (const template of TEMPLATES) {
    it(`${template.id} compiles into a LangGraph`, () => {
      const { nodes, edges } = parseWorkflowGraph(template.nodes, template.edges);
      expect(nodes.length).toBe(template.nodes.length);
      expect(edges.length).toBe(template.edges.length);
      expect(() => compileWorkflow(nodes, edges, "test-exec", "test-user", "test-workflow")).not.toThrow();
    });
  }

  it("flagship template exposes structured AI fields to the IF branch", () => {
    const t = TEMPLATES.find((x) => x.id === "ai-support-triage-incident-coordinator");
    expect(t).toBeDefined();
    const ai = t!.nodes.find((n) => n.data.nodeType === "ai")!;
    const iff = t!.nodes.find((n) => n.data.nodeType === "if")!;
    expect(ai.data.config.jsonOutput).toBe("true");
    expect(ai.data.config.model).toContain(":free");
    expect(iff.data.config.condition).toContain("{{ai_category}}");
    const branches = t!.edges.filter((e) => e.source === iff.id).map((e) => e.sourceHandle);
    expect(branches).toEqual(expect.arrayContaining(["true", "false"]));
  });
});
