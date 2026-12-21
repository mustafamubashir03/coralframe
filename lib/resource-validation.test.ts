import { afterEach, describe, expect, it } from "vitest";
import { classifyHttpStatus, classifyTelegramError, validatePlatformConnection } from "./resource-validation";

const originalDemo = process.env.CORALFRAME_DEMO_USER_ID;
const originalKey = process.env.OPENROUTER_API_KEY;

afterEach(() => {
  if (originalDemo === undefined) delete process.env.CORALFRAME_DEMO_USER_ID;
  else process.env.CORALFRAME_DEMO_USER_ID = originalDemo;
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalKey;
});

describe("classifyHttpStatus", () => {
  it("maps success, auth, permission and transport failures distinctly", () => {
    expect(classifyHttpStatus(200)).toBe("verified");
    expect(classifyHttpStatus(401)).toBe("auth_failed");
    expect(classifyHttpStatus(403)).toBe("permission_denied");
    expect(classifyHttpStatus(404)).toBe("permission_denied");
    expect(classifyHttpStatus(0)).toBe("provider_unreachable");
    expect(classifyHttpStatus(500)).toBe("configured_unverified");
  });
});

describe("classifyTelegramError", () => {
  it("distinguishes invalid chat id, missing bot access, bad token and network failure", () => {
    expect(classifyTelegramError(400, "Bad Request: chat not found")).toBe("invalid_resource");
    expect(classifyTelegramError(403, "Forbidden: bot was kicked from the group chat")).toBe("permission_denied");
    expect(classifyTelegramError(401, "Unauthorized")).toBe("auth_failed");
    expect(classifyTelegramError(0, "")).toBe("provider_unreachable");
    expect(classifyTelegramError(200, "")).toBe("verified");
  });
});

describe("validatePlatformConnection isolation", () => {
  it("reports missing (never probes) for a user outside the demo workspace", async () => {
    process.env.CORALFRAME_DEMO_USER_ID = "demo-user";
    process.env.OPENROUTER_API_KEY = "unit-test-only";
    const result = await validatePlatformConnection("openrouter", "other-user");
    expect(result.state).toBe("missing");
  });
});
