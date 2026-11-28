import { AcpTransportError } from "@specweave-studio/effect-acp/errors";
import { describe, expect, it } from "vite-plus/test";

import { MuseTurnFailure, museTurnProviderFailure } from "./museTurnFailure.ts";

const wrapped = (failure: MuseTurnFailure) =>
  new AcpTransportError({ detail: failure.message, cause: failure });

const QUOTA_MESSAGE =
  "API error 429 [request_id=fixture]: Subscription quota exhausted. Your usage window resets at 2026-11-30T00:00:00Z. (rate_limit_error)";

describe("museTurnProviderFailure", () => {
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
