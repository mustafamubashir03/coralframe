import { afterEach, describe, expect, it } from "vitest";
import { platformConnectionStatus, platformSecret } from "@/lib/platform-connections";

const originalDemo = process.env.CORALFRAME_DEMO_USER_ID;
const originalKey = process.env.OPENROUTER_API_KEY;
const originalGoogleRefresh = process.env.GOOGLE_REFRESH_TOKEN;

afterEach(() => {
  if (originalDemo === undefined) delete process.env.CORALFRAME_DEMO_USER_ID;
  else process.env.CORALFRAME_DEMO_USER_ID = originalDemo;
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalKey;
  if (originalGoogleRefresh === undefined) delete process.env.GOOGLE_REFRESH_TOKEN;
  else process.env.GOOGLE_REFRESH_TOKEN = originalGoogleRefresh;
});

describe("platform connections", () => {
  it("never exposes a platform secret outside the demo workspace", () => {
    process.env.CORALFRAME_DEMO_USER_ID = "demo-user";
    process.env.OPENROUTER_API_KEY = "unit-test-only";
    expect(platformSecret("openrouter", "other-user", "apiKey")).toBeUndefined();
    expect(platformConnectionStatus("openrouter", "other-user").configured).toBe(false);
    expect(platformSecret("openrouter", "demo-user", "apiKey")).toBe("unit-test-only");
    expect(platformConnectionStatus("openrouter", "demo-user").configured).toBe(true);
  });

  it("disables platform connections entirely when no demo workspace is configured", () => {
    delete process.env.CORALFRAME_DEMO_USER_ID;
    process.env.OPENROUTER_API_KEY = "unit-test-only";
    expect(platformSecret("openrouter", "any-user", "apiKey")).toBeUndefined();
  });

  it("restricts the deployment Google refresh token to the demo workspace", () => {
    process.env.GOOGLE_REFRESH_TOKEN = "unit-test-only";
    process.env.CORALFRAME_DEMO_USER_ID = "demo-user";
    expect(platformSecret("google-calendar", "other-user", "token")).toBeUndefined();
    expect(platformSecret("google-calendar", "demo-user", "token")).toBe("unit-test-only");
  });
});
