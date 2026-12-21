import { describe, expect, it } from "vitest";
import { getTemplate, substituteTemplateResources, RESOURCE_PLACEHOLDERS } from "./templates";

const flagship = () => getTemplate("ai-support-triage-incident-coordinator")!;

describe("template resource inheritance", () => {
  it("replaces only exact verified placeholders", () => {
    const template = flagship();
    const originalRepo = template.nodes.find((n) => n.data.nodeType === "github-create-issue")!.data.config.repo;
    const { nodes, substituted, missing } = substituteTemplateResources(template.nodes, {
      githubRepo: "demo-org/demo-repo",
      notionDatabaseId: "db-1",
      telegramChatId: "chat-1",
      googleCalendarId: "cal-1",
    });
    expect(substituted).toEqual(expect.arrayContaining(["githubRepo", "notionDatabaseId", "telegramChatId", "googleCalendarId"]));
    expect(missing).toEqual([]);
    expect(nodes.find((n) => n.data.nodeType === "github-create-issue")!.data.config.repo).toBe("demo-org/demo-repo");
    expect(template.nodes.find((n) => n.data.nodeType === "github-create-issue")!.data.config.repo).toBe(originalRepo);
    expect(JSON.stringify(nodes)).not.toContain("SET_TEST_CHAT_ID");
  });

  it("leaves unverified placeholders intact", () => {
    const template = flagship();
    const { nodes, missing } = substituteTemplateResources(template.nodes, { githubRepo: "demo-org/demo-repo" });
    expect(missing).toEqual(expect.arrayContaining(["notionDatabaseId", "telegramChatId", "googleCalendarId"]));
    expect(JSON.stringify(nodes)).toContain("SET_NOTION_TEST_DATABASE_ID");
  });

  it("maps every flagship placeholder to a resource key", () => {
    expect(Object.keys(RESOURCE_PLACEHOLDERS)).toHaveLength(4);
  });
});
