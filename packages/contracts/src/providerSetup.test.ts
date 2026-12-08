import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  ProviderAuthLogoutInput,
  ProviderAuthResponse,
  ProviderAuthStartInput,
  ProviderAuthState,
} from "./providerSetup.ts";
import { ServerProviderAuth } from "./server.ts";

const decodeResponse = Schema.decodeUnknownSync(ProviderAuthResponse);
const decodeState = Schema.decodeUnknownSync(ProviderAuthState);
const encodeState = Schema.encodeUnknownSync(ProviderAuthState);

describe("provider credential responses", () => {
  it("accepts the advertised field limit and rejects oversized or invalid fields", () => {
    const values = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`field_${i}`, "value"]),
    );
    expect(decodeResponse({ type: "credentials", values })).toEqual({
      type: "credentials",
      values,
    });
    expect(() =>
      decodeResponse({ type: "credentials", values: { ...values, extra: "value" } }),
    ).toThrow();
    expect(() => decodeResponse({ type: "credentials", values: { "": "value" } })).toThrow();
    expect(() =>
      decodeResponse({ type: "credentials", values: { token: "x".repeat(16_385) } }),
    ).toThrow();
  });
});

describe("provider auth state", () => {
  it("drops auth variants from newer servers instead of rejecting the state", () => {
    const method = { id: "browser", name: "Browser", description: null, type: "agent" };
    expect(
      decodeState({
        instanceId: "cursor",
        phase: "waiting",
        flowId: null,
        authorizationUrl: null,
        expiresAt: null,
        message: null,
        methods: [method, { ...method, id: "passkey", type: "passkey" }],
        interaction: { type: "passkey", id: "passkey" },
        credentialOwner: "keychain",
      }),
    ).toEqual({
      instanceId: "cursor",
      phase: "waiting",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
      methods: [method],
    });
  });

  it("decodes only http and https sign-in links and drops the rest without failing the state", () => {
    const state = {
      instanceId: "cursor",
      phase: "waiting",
      flowId: "flow",
      authorizationUrl: null,
      expiresAt: null,
      message: null,
    };
    const script = "javascript:alert(document.domain)";
    expect(
      decodeState({
        ...state,
        interaction: { type: "browser", id: "b", url: script, requiresConsent: true },
      }),
    ).toEqual(state);
    expect(
      decodeState({
        ...state,
        interaction: { type: "deviceCode", id: "d", url: script, userCode: "ABCD" },
      }),
    ).toEqual(state);
    expect(
      decodeState({
        ...state,
        interaction: {
          type: "terminal",
          id: "t",
          output: "",
          deviceCode: { url: "data:text/html,<script>1</script>", userCode: "ABCD" },
        },
      }).interaction,
    ).toEqual({ type: "terminal", id: "t", output: "" });
    expect(decodeState({ ...state, authorizationUrl: script })).toEqual(state);
    expect(decodeState({ ...state, authorizationUrl: "file:///etc/passwd" })).toEqual(state);
    for (const malformed of ["https://", "http:// /path", "https://exa mple.com"]) {
      expect(decodeState({ ...state, authorizationUrl: malformed })).toEqual(state);
      expect(
        decodeState({
          ...state,
          interaction: { type: "browser", id: "b", url: malformed, requiresConsent: true },
        }),
      ).toEqual(state);
    }
    expect(
      decodeState({ ...state, authorizationUrl: "https://example.com/login" }).authorizationUrl,
    ).toBe("https://example.com/login");
    expect(
      decodeState({
        ...state,
        interaction: {
          type: "browser",
          id: "b",
          url: "http://127.0.0.1:4000/cb",
          requiresConsent: false,
        },
      }).interaction,
    ).toEqual({
      type: "browser",
      id: "b",
      url: "http://127.0.0.1:4000/cb",
      requiresConsent: false,
    });
  });

  it("encodes any sign-in link, leaving the decoder to drop one that is not a web address", () => {
    const state = {
      instanceId: "cursor",
      phase: "waiting",
      flowId: "flow",
      expiresAt: null,
      message: null,
    };
    const terminal = {
      ...state,
      authorizationUrl: "  https://example.com/login  ",
      interaction: {
        type: "terminal",
        id: "t",
        output: "",
        deviceCode: { url: "vscode://github.auth/device", userCode: "ABCD" },
      },
    };
    expect(() => encodeState(terminal)).not.toThrow();
    expect(decodeState(encodeState(terminal))).toEqual({
      ...state,
      authorizationUrl: "https://example.com/login",
      interaction: { type: "terminal", id: "t", output: "" },
    });
    const deviceCode = {
      ...state,
      authorizationUrl: "myapp://callback",
      interaction: { type: "deviceCode", id: "d", url: "myapp://device", userCode: "ABCD" },
    };
    expect(() => encodeState(deviceCode)).not.toThrow();
    expect(decodeState(encodeState(deviceCode))).toEqual({ ...state, authorizationUrl: null });
  });
});

describe("fresh sign-in, sign-out and account target", () => {
  const decodeAuth = Schema.decodeUnknownSync(ServerProviderAuth);

  it("carries the fresh intent and the shared-store confirmation", () => {
    expect(
      Schema.decodeUnknownSync(ProviderAuthStartInput)({ instanceId: "gemini", fresh: true }),
    ).toEqual({ instanceId: "gemini", fresh: true });
    expect(
      Schema.decodeUnknownSync(ProviderAuthLogoutInput)({
        instanceId: "gemini",
        clearShared: true,
      }),
    ).toEqual({ instanceId: "gemini", clearShared: true });
    expect(Schema.decodeUnknownSync(ProviderAuthLogoutInput)({ instanceId: "gemini" })).toEqual({
      instanceId: "gemini",
    });
  });

  it("decodes the Vertex target, quota project and sign-out capability", () => {
    const auth = {
      status: "authenticated",
      label: "Vertex AI",
      vertexTarget: {
        project: "example-project",
        projectSource: "instance",
        location: "global",
        locationSource: "machine",
      },
      quotaProject: "example-quota",
      freshSignIn: true,
      signOut: "app",
      sharedCredentialWarning: "Also signs Gemini CLI out in the terminal.",
    };
    expect(decodeAuth(auth)).toEqual(auth);
  });

  it("keeps the state from a newer server whose refusal or sign-out value it does not know", () => {
    expect(decodeAuth({ status: "unauthenticated", refusal: "project_suspended" })).toEqual({
      status: "unauthenticated",
      refusal: "project_suspended",
    });
    expect(
      decodeAuth({ status: "authenticated", refusal: "future_refusal", signOut: "later" }),
    ).toEqual({ status: "authenticated" });
  });
});
