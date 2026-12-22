import { describe, expect, it } from "vitest";
import { filterResourceOptions, resourceSpecFor } from "./resource-selector";

describe("resourceSpecFor", () => {
  it("maps only resource-bearing node fields", () => {
    expect(resourceSpecFor("github-create-issue", "repo")).toEqual({ provider: "github", label: "Repository" });
    expect(resourceSpecFor("notion-create-page", "databaseId")).toEqual({ provider: "notion", label: "Database" });
    expect(resourceSpecFor("telegram-send", "chatId")).toEqual({ provider: "telegram", label: "Chat" });
    expect(resourceSpecFor("google-calendar-event", "calendarId")).toEqual({ provider: "google-calendar", label: "Calendar" });
  });

  it("returns null for secrets, unknown fields and nodes without resources", () => {
    expect(resourceSpecFor("github-create-issue", "token")).toBeNull();
    expect(resourceSpecFor("set-field", "assignments")).toBeNull();
    expect(resourceSpecFor("unknown", "repo")).toBeNull();
  });
});

describe("filterResourceOptions", () => {
  const options = [
    { id: "mustafamubashir03/coralframe-e2e-scratch", label: "coralframe-e2e-scratch" },
    { id: "mustafamubashir03/Coinforge", label: "Coinforge" },
  ];

  it("matches id or label, case-insensitively", () => {
    expect(filterResourceOptions(options, "coin")).toHaveLength(1);
    expect(filterResourceOptions(options, "E2E")).toHaveLength(1);
    expect(filterResourceOptions(options, "mustafamubashir03")).toHaveLength(2);
  });

  it("returns everything for an empty query and nothing for a miss", () => {
    expect(filterResourceOptions(options, "  ")).toHaveLength(2);
    expect(filterResourceOptions(options, "zzz")).toEqual([]);
  });
});
