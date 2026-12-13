import { describe, expect, it } from "vite-plus/test";

import {
  PERSONAL_ACCOUNT_UNSUPPORTED_MESSAGE,
  providerAccountRefusal,
  providerAccountRefusalInText,
  providerAccountRefusalMessage,
  suspendedProject,
} from "./providerAccountRefusal.ts";
import { makeProviderFailure } from "../orchestration-v2/ProviderFailure.ts";

const GOOGLE_REFUSAL =
  "This client is no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite of products: https://antigravity.google";

describe("provider account refusal", () => {
  it("recognizes Google's refusal by message or by code beside Gemini's name", () => {
    expect(providerAccountRefusalInText(GOOGLE_REFUSAL)).toBe("personal_account_unsupported");
    expect(providerAccountRefusalInText("Gemini Code Assist: UNSUPPORTED_CLIENT")).toBe(
      "personal_account_unsupported",
    );
    // The bare code from any other provider is not Google's refusal.
    expect(providerAccountRefusalInText("status UNSUPPORTED_CLIENT")).toBeUndefined();
    for (const error of [
      "UNSUPPORTED_CLIENT",
      { errorMessage: "UNSUPPORTED_CLIENT" },
      { cause: { detail: "UNSUPPORTED_CLIENT" } },
    ]) {
      expect(providerAccountRefusal(error, "gemini")).toBe("personal_account_unsupported");
      expect(providerAccountRefusal(error, "other")).toBeUndefined();
    }
    expect(providerAccountRefusalInText("login required")).toBeUndefined();
    expect(providerAccountRefusalInText(undefined)).toBeUndefined();
  });

  it("finds it in an ACP error, its data and nested causes", () => {
    expect(providerAccountRefusal({ errorMessage: GOOGLE_REFUSAL })).toBe(
      "personal_account_unsupported",
    );
    expect(
      providerAccountRefusal({
        message: "Gemini request failed",
        data: { reason: "UNSUPPORTED_CLIENT" },
      }),
    ).toBe("personal_account_unsupported");
    expect(
      providerAccountRefusal({ message: "failed", data: { reason: "UNSUPPORTED_CLIENT" } }),
    ).toBeUndefined();
    expect(providerAccountRefusal({ message: "outer", cause: new Error(GOOGLE_REFUSAL) })).toBe(
      "personal_account_unsupported",
    );
    const loop: { message: string; cause?: unknown } = { message: "loop" };
    loop.cause = loop;
    expect(providerAccountRefusal(loop)).toBeUndefined();
    const throwing = {
      get message(): string {
        throw new Error("unreadable");
      },
    };
    expect(providerAccountRefusal(throwing)).toBeUndefined();
  });

  it("turns a refused turn into one plain sentence", () => {
    const failure = makeProviderFailure({
      message: `Error: ${GOOGLE_REFUSAL}`,
      class: "provider_error",
    });
    expect(failure.message).toBe(PERSONAL_ACCOUNT_UNSUPPORTED_MESSAGE);
    expect(failure.code).toBe("provider_account_refused");
    expect(failure.retryable).toBe(false);
    expect(
      makeProviderFailure({ message: "Network down", class: "provider_error" }).code,
    ).toBeNull();
    // An open failure keeps its own code so the track fallback still moves on.
    const open = makeProviderFailure({
      message: GOOGLE_REFUSAL,
      code: "provider_open_failed",
      retryable: true,
    });
    expect(open.message).toBe(PERSONAL_ACCOUNT_UNSUPPORTED_MESSAGE);
    expect(open.code).toBe("provider_open_failed");
    expect(open.retryable).toBe(true);
  });
});

describe("suspended Google Cloud project", () => {
  // A placeholder number; the real one stays out of the repository.
  const SUSPENDED =
    "[API Error: Permission denied: Consumer 'projects/123456789012' has been suspended.] status PERMISSION_DENIED aiplatform.googleapis.com";

  it("names the refusal and the masked project, never guessing where it came from", () => {
    expect(providerAccountRefusalInText(SUSPENDED)).toBe("project_suspended");
    expect(providerAccountRefusalInText("reason: CONSUMER_SUSPENDED")).toBe("project_suspended");
    expect(providerAccountRefusal({ message: "outer", cause: { errorMessage: SUSPENDED } })).toBe(
      "project_suspended",
    );
    expect(suspendedProject({ data: { message: SUSPENDED } })).toBe("123…012");
    expect(suspendedProject("Consumer 'projects/my-project-1' has been suspended")).toBe("my-…t-1");
    expect(suspendedProject("Permission denied")).toBeUndefined();
    const message = providerAccountRefusalMessage("project_suspended", SUSPENDED);
    expect(message).toContain("projects/123…012");
    expect(message).not.toContain("123456789012");
    expect(message).toContain("Pick another Vertex AI project");
    expect(providerAccountRefusalMessage("project_suspended")).not.toContain("projects/");
  });

  it("turns a suspended-project turn into one plain sentence that is not retried", () => {
    const failure = makeProviderFailure({ message: SUSPENDED, class: "provider_error" });
    expect(failure.message).toContain("projects/123…012");
    expect(failure.message).not.toContain("123456789012");
    expect(failure.code).toBe("provider_account_refused");
    expect(failure.retryable).toBe(false);
  });
});
