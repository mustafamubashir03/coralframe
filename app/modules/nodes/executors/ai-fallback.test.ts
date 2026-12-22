import { describe, expect, it } from "vitest";
import { isRetryableModelError, modelCandidates } from "./ai";

describe("modelCandidates", () => {
  it("keeps the configured model first and appends fallbacks", () => {
    expect(modelCandidates("openrouter", "a/free:free", "b/free:free, c/free:free")).toEqual([
      "a/free:free", "b/free:free", "c/free:free",
    ]);
  });

  it("never allows a paid OpenRouter fallback", () => {
    expect(modelCandidates("openrouter", "a/free:free", "paid/model, b/free:free")).toEqual(["a/free:free", "b/free:free"]);
  });

  it("does not restrict fallbacks for non-openrouter providers", () => {
    expect(modelCandidates("openai", "gpt-4o-mini", "gpt-4.1-mini")).toEqual(["gpt-4o-mini", "gpt-4.1-mini"]);
  });

  it("deduplicates and falls back to the default model", () => {
    expect(modelCandidates("openrouter", "", "openai/gpt-4o-mini, openai/gpt-4o-mini", "openai/gpt-4o-mini"))
      .toEqual(["openai/gpt-4o-mini"]);
  });
});

describe("isRetryableModelError", () => {
  it("retries rate limits and transient upstream failures only", () => {
    expect(isRetryableModelError(new Error("429 upstream_provider_shared_pool"))).toBe(true);
    expect(isRetryableModelError(new Error("model is temporarily rate-limited upstream"))).toBe(true);
    expect(isRetryableModelError(new Error("401 invalid api key"))).toBe(false);
    expect(isRetryableModelError(new Error("context_length_exceeded"))).toBe(false);
  });
});
