import { describe, expect, it } from "vitest";
import { isResourcePlaceholder, placeholderError } from "./resource-placeholders";

describe("resource placeholders", () => {
  it("detects template markers but not real ids", () => {
    expect(isResourcePlaceholder("SET_NOTION_TEST_DATABASE_ID")).toBe(true);
    expect(isResourcePlaceholder("SET_TEST_REPO_OWNER/SET_TEST_REPO")).toBe(true);
    expect(isResourcePlaceholder("41989f20-6bc4-81e2-8b59-e84112532c5d")).toBe(false);
    expect(isResourcePlaceholder("mustafamubashir03/coralframe-e2e-scratch")).toBe(false);
    expect(isResourcePlaceholder("")).toBe(false);
  });

  it("returns an actionable, placeholder-naming error", () => {
    const message = placeholderError("SET_TEST_CHAT_ID", "Telegram Send", "chat ID");
    expect(message).toContain("Telegram Send");
    expect(message).toContain("chat ID");
    expect(message).toContain("Demo workspace settings");
    expect(placeholderError("123456", "Telegram Send", "chat ID")).toBeNull();
  });
});
