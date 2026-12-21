import { describe, expect, it } from "vitest";
import { buildNotionProperties } from "./notion-create-page";
import { calendarEventPayload } from "./google-calendar-event";

const schema = {
  Name: "title",
  Summary: "rich_text",
  Category: "select",
  "Customer email": "email",
  Link: "url",
  Detected: "date",
};

const item = {
  ticketId: "CF-DEMO-001",
  ai_summary: "Checkout 500",
  ai_category: "technical_bug",
  customerEmail: "alex.demo@example.com",
  html_url: "https://example.test/issues/1",
  receivedAt: "2026-12-09T10:00:00Z",
};

describe("buildNotionProperties", () => {
  it("maps title, rich_text, select, email, url and date", () => {
    const { properties, skipped } = buildNotionProperties(
      {
        Name: { type: "title", value: "{{ticketId}} — {{ai_summary}}" },
        Summary: { type: "rich_text", value: "{{ai_summary}}" },
        Category: { type: "select", value: "{{ai_category}}" },
        "Customer email": { type: "email", value: "{{customerEmail}}" },
        Link: { type: "url", value: "{{html_url}}" },
        Detected: { type: "date", value: "{{receivedAt}}" },
      },
      schema,
      item,
    );
    expect(skipped).toEqual([]);
    expect(properties.Name).toEqual({ title: [{ text: { content: "CF-DEMO-001 — Checkout 500" } }] });
    expect(properties.Summary).toEqual({ rich_text: [{ text: { content: "Checkout 500" } }] });
    expect(properties.Category).toEqual({ select: { name: "technical_bug" } });
    expect(properties["Customer email"]).toEqual({ email: "alex.demo@example.com" });
    expect(properties.Link).toEqual({ url: "https://example.test/issues/1" });
    expect(properties.Detected).toEqual({ date: { start: "2026-12-09T10:00:00Z" } });
  });

  it("reports every missing required property instead of discarding it", () => {
    expect(() =>
      buildNotionProperties(
        { Name: { type: "title", value: "{{ticketId}}" }, Missing: { type: "rich_text", value: "x" } },
        schema,
        item,
      ),
    ).toThrow(/Missing: property does not exist in the database schema/);
    expect(() =>
      buildNotionProperties(
        { Name: { type: "title", value: "{{ticketId}}" }, Missing: { type: "rich_text", value: "x" } },
        schema,
        item,
      ),
    ).toThrow(/Available properties: Name \(title\), Summary \(rich_text\)/);
  });

  it("skips missing optional properties explicitly", () => {
    const { skipped } = buildNotionProperties(
      { Name: { type: "title", value: "{{ticketId}}" }, Missing: { type: "rich_text", value: "x" } },
      schema,
      item,
      ["Missing"],
    );
    expect(skipped).toEqual(["Missing (not in database schema)"]);
  });

  it("rejects a schema type mismatch", () => {
    expect(() => buildNotionProperties({ Category: { type: "rich_text", value: "{{ai_category}}" } }, schema, item))
      .toThrow(/schema type is "select"/);
  });

  it("rejects empty required values, bad dates, emails and urls", () => {
    expect(() => buildNotionProperties({ Summary: { type: "rich_text", value: "{{nope}}" } }, schema, item)).toThrow(/resolved to empty/);
    expect(() => buildNotionProperties({ Detected: { type: "date", value: "not-a-date" } }, schema, item)).toThrow(/not a valid date/);
    expect(() => buildNotionProperties({ "Customer email": { type: "email", value: "nope" } }, schema, item)).toThrow(/not a valid email/);
    expect(() => buildNotionProperties({ Link: { type: "url", value: "nope" } }, schema, item)).toThrow(/not a valid URL/);
  });

  it("rejects unsupported types and malformed specs", () => {
    expect(() => buildNotionProperties({ Name: { type: "number", value: "1" } }, schema, item)).toThrow(/unsupported type/);
    expect(() => buildNotionProperties({ Name: { value: "x" } as never }, schema, item)).toThrow(/expected/);
  });
});

describe("calendarEventPayload", () => {
  it("includes an interpolated description when provided", () => {
    expect(calendarEventPayload({ summary: "s", description: "Ticket CF-DEMO-001", start: "2026-12-15T10:00:00Z", end: "2026-12-15T10:30:00Z" }))
      .toEqual({ summary: "s", description: "Ticket CF-DEMO-001", start: { dateTime: "2026-12-15T10:00:00Z" }, end: { dateTime: "2026-12-15T10:30:00Z" } });
  });

  it("omits description for legacy nodes (empty or undefined)", () => {
    expect(calendarEventPayload({ summary: "s", start: "a", end: "b" })).toEqual({ summary: "s", start: { dateTime: "a" }, end: { dateTime: "b" } });
    expect(calendarEventPayload({ summary: "s", description: "  ", start: "a", end: "b" })).not.toHaveProperty("description");
  });
});
