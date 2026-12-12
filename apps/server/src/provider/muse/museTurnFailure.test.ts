import { AcpTransportError } from "@specweave-studio/effect-acp/errors";
import { describe, expect, it } from "vite-plus/test";

import {
  MuseTurnFailure,
  museTurnProviderFailure,
  sanitizeMuseDiagnostic,
} from "./museTurnFailure.ts";

const wrapped = (failure: MuseTurnFailure) =>
  new AcpTransportError({ detail: failure.message, cause: failure });

const QUOTA_MESSAGE =
  "API error 429 [request_id=fixture]: Subscription quota exhausted. Your usage window resets at 2026-11-30T00:00:00Z. (rate_limit_error)";

describe("museTurnProviderFailure", () => {
  it.each([
    "API error 402 [request_id=fixture]: Payment required.",
    "No credits remaining",
    "API error 403: This Muse model is not available to the signed-in account.",
    "You have no active subscription.",
    "Error: No credits remaining",
    "API error: Insufficient credits",
    "API error 400 [request_id=fixture]: Insufficient credits",
  ])("routes a model refusal to fallback: %s", (message) => {
    const failure = (kind: string) =>
      museTurnProviderFailure(
        wrapped(
          new MuseTurnFailure({
            error: { kind, message, retryable: true },
          }),
        ),
      );
    expect(failure("modelError")).toMatchObject({
      class: "usage_limit",
      retryable: false,
    });
    expect(failure("modelError")?.resetAt).toBeUndefined();
    expect(failure("mcpLinkError")?.class).toBe("provider_error");
  });

  it("reads the typed quota first: usage limit at Muse's reset", () => {
    const failure = museTurnProviderFailure(
      wrapped(
        new MuseTurnFailure({
          error: {
            kind: "modelError",
            message: "Out of quota.",
            quota: { limitKind: "tierLimit", resetsAtMs: Date.parse("2026-12-01T05:00:00Z") },
            retryable: false,
          },
        }),
      ),
    );
    expect(failure).toMatchObject({
      class: "usage_limit",
      message: "Out of quota.",
      code: "tierLimit",
      retryable: false,
      resetAt: "2026-12-01T05:00:00.000Z",
    });
  });

  it("falls back to Muse's refusal wording and its reset when the quota field is missing", () => {
    const failure = museTurnProviderFailure(
      wrapped(
        new MuseTurnFailure({
          error: { kind: "modelError", message: QUOTA_MESSAGE, retryable: false },
        }),
      ),
    );
    expect(failure).toMatchObject({
      class: "usage_limit",
      code: "modelError",
      resetAt: "2026-11-30T00:00:00.000Z",
    });
    expect(failure?.message).toContain("Subscription quota exhausted");
  });

  it("treats a limit kind as a usage limit even without a reset", () => {
    const failure = museTurnProviderFailure(
      new MuseTurnFailure({
        error: { kind: "rateLimited", message: "Slow down.", retryable: true },
      }),
    );
    expect(failure?.class).toBe("usage_limit");
    expect(failure?.resetAt).toBeUndefined();
  });

  it("keeps Muse's message and kind for any other failure", () => {
    expect(
      museTurnProviderFailure(
        wrapped(
          new MuseTurnFailure({
            error: { kind: "configError", message: "Bad profile.", retryable: true },
          }),
        ),
      ),
    ).toMatchObject({
      class: "provider_error",
      message: "Bad profile.",
      code: "configError",
      retryable: true,
    });
    expect(
      museTurnProviderFailure(new MuseTurnFailure({ reason: "crash_inferred" })),
    ).toMatchObject({
      class: "provider_error",
      message: "crash_inferred",
      code: null,
    });
  });

  it("leaves causes without a Muse terminal to the generic mapping", () => {
    expect(museTurnProviderFailure(new Error("Muse turn ended"))).toBeUndefined();
    expect(museTurnProviderFailure(undefined)).toBeUndefined();
  });
});

describe("museTurnProviderFailure never invents a quota stop", () => {
  it("keeps a config error that mentions a limit, and a tool's HTTP 429, as provider errors", () => {
    expect(
      museTurnProviderFailure(
        new MuseTurnFailure({
          error: { kind: "configError", message: "usage limit must be a number", retryable: false },
        }),
      )?.class,
    ).toBe("provider_error");
    expect(
      museTurnProviderFailure(
        new MuseTurnFailure({
          error: {
            kind: "mcpLinkError",
            message: "MCP server answered HTTP 429 (rate_limit_error): quota exhausted",
            retryable: true,
          },
        }),
      )?.class,
    ).toBe("provider_error");
    expect(
      museTurnProviderFailure(
        new MuseTurnFailure({
          error: { kind: "modelError", message: "HTTP 429 from upstream", retryable: true },
        }),
      )?.class,
    ).toBe("provider_error");
    expect(
      museTurnProviderFailure(
        new MuseTurnFailure({
          error: { kind: "notRateLimitedButCalledThat", message: "x", retryable: true },
        }),
      )?.class,
    ).toBe("provider_error");
  });

  it("ignores a quota phrase quoted inside another error", () => {
    expect(
      museTurnProviderFailure(
        new MuseTurnFailure({
          error: {
            kind: "modelError",
            message: "API error 400: Invalid tool definition: unknown enum value 'quota exceeded'",
            retryable: false,
          },
        }),
      )?.class,
    ).toBe("provider_error");
    expect(
      museTurnProviderFailure(
        new MuseTurnFailure({
          error: {
            kind: "modelError",
            message: "API error 429: unknown enum value 'quota exceeded'",
            retryable: false,
          },
        }),
      )?.class,
    ).toBe("provider_error");
  });

  it("settles with no reset when Muse sends an out-of-range or missing instant", () => {
    for (const resetsAtMs of [8.64e15 + 1, Number.NaN, -1, 0]) {
      const failure = museTurnProviderFailure(
        new MuseTurnFailure({
          error: {
            kind: "modelError",
            message: "Out of quota.",
            quota: { limitKind: "tierLimit", resetsAtMs },
            retryable: false,
          },
        }),
      );
      expect(failure?.class).toBe("usage_limit");
      expect(failure?.resetAt).toBeUndefined();
    }
  });
});

describe("sanitizeMuseDiagnostic", () => {
  it("hides home folders and key-shaped credentials in prose, and keeps plain words", () => {
    const failure = museTurnProviderFailure(
      new MuseTurnFailure({
        error: {
          kind: "configError",
          message: "invalid API key SAMPLEKEY in /Users/someone/.config/muse/profile.toml",
          retryable: false,
        },
      }),
    );
    expect(failure?.message).toBe("invalid API key [REDACTED] in ~/.config/muse/profile.toml");
    const wrappedEnvelope = museTurnProviderFailure(
      new MuseTurnFailure({
        error: {
          kind: "configError",
          message: JSON.stringify({
            error: { message: 'invalid API key "SAMPLEKEY99" in C:\\Users\\someone\\muse.toml' },
          }),
          retryable: false,
        },
      }),
    );
    expect(wrappedEnvelope?.message).toBe("invalid API key [REDACTED] in ~\\muse.toml");
    expect(sanitizeMuseDiagnostic("token abc123def456 rejected")).toBe("token [REDACTED] rejected");
    expect(sanitizeMuseDiagnostic("Your access token expired")).toBe("Your access token expired");
    expect(sanitizeMuseDiagnostic("C:\\Users\\someone\\muse.log")).toBe("~\\muse.log");
  });
});
