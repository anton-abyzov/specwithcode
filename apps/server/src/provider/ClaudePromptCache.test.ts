import { describe, expect, it } from "@effect/vitest";

import {
  CLAUDE_PROMPT_CACHE_1H_TTL_MS,
  CLAUDE_PROMPT_CACHE_5M_TTL_MS,
  claudeMainThreadPromptCacheTtl,
  claudePromptCacheTtlMs,
  withMainThreadPromptCache,
} from "./ClaudePromptCache.ts";

describe("withMainThreadPromptCache", () => {
  it("asks for the 1-hour cache on the main conversation by default", () => {
    expect(withMainThreadPromptCache({ PATH: "/bin" })).toEqual({
      PATH: "/bin",
      CLAUDE_CODE_PROMPT_CACHE_TTL: "1h",
    });
  });

  it("asks for the 5-minute cache when requested for ephemeral sessions", () => {
    expect(withMainThreadPromptCache({ PATH: "/bin" }, "5m")).toEqual({
      PATH: "/bin",
      CLAUDE_CODE_PROMPT_CACHE_TTL: "5m",
    });
  });

  it.each([
    ["CLAUDE_CODE_PROMPT_CACHE_TTL", "5m"],
    ["CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL", "5m"],
    ["ENABLE_PROMPT_CACHING_1H", "1"],
    ["FORCE_PROMPT_CACHING_5M", "1"],
    ["DISABLE_PROMPT_CACHING", "1"],
  ])("keeps a TTL the environment already sets with %s", (name, value) => {
    const environment = { [name]: value };
    expect(withMainThreadPromptCache(environment)).toBe(environment);
    expect(withMainThreadPromptCache(environment, "5m")).toBe(environment);
  });
});

describe("claudePromptCacheTtlMs", () => {
  it("returns the lifetime in milliseconds for each TTL mode", () => {
    expect(claudePromptCacheTtlMs("1h")).toBe(CLAUDE_PROMPT_CACHE_1H_TTL_MS);
    expect(claudePromptCacheTtlMs("5m")).toBe(CLAUDE_PROMPT_CACHE_5M_TTL_MS);
    expect(claudePromptCacheTtlMs("off")).toBe(0);
  });
});

describe("claudeMainThreadPromptCacheTtl", () => {
  it("follows Claude Code's order of precedence", () => {
    expect(claudeMainThreadPromptCacheTtl({})).toBe("1h");
    expect(claudeMainThreadPromptCacheTtl(withMainThreadPromptCache({}))).toBe("1h");
    expect(claudeMainThreadPromptCacheTtl({ CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" })).toBe("5m");
    expect(claudeMainThreadPromptCacheTtl({ ENABLE_PROMPT_CACHING_1H: "1" })).toBe("1h");
    expect(claudeMainThreadPromptCacheTtl({ ENABLE_PROMPT_CACHING_1H: "false" })).toBe("5m");
    expect(
      claudeMainThreadPromptCacheTtl({
        CLAUDE_CODE_PROMPT_CACHE_TTL: "1h",
        FORCE_PROMPT_CACHING_5M: "1",
      }),
    ).toBe("5m");
    expect(
      claudeMainThreadPromptCacheTtl({
        CLAUDE_CODE_PROMPT_CACHE_TTL: "1h",
        CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL: "5m",
      }),
    ).toBe("5m");
    expect(claudeMainThreadPromptCacheTtl({ DISABLE_PROMPT_CACHING: "true" })).toBe("off");
    expect(claudeMainThreadPromptCacheTtl({ FORCE_PROMPT_CACHING_5M: "0" })).toBe("1h");
  });
});
