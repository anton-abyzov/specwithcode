import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  SLACK_CLIENT_ID_PATTERN,
  SLACK_REFRESH_TOKEN_PATTERN,
  SLACK_USER_SCOPE_NAMES,
  SLACK_USER_SCOPES,
  SLACK_USER_TOKEN_PATTERN,
  SlackConfigureClientInput,
  SlackStatus,
  scrubSlackTokens,
} from "./slack.ts";

describe("Slack scopes (1769 D-02)", () => {
  it("asks for exactly the seven user scopes, each with a reason", () => {
    expect(SLACK_USER_SCOPE_NAMES).toEqual([
      "search:read",
      "channels:history",
      "groups:history",
      "channels:read",
      "groups:read",
      "users:read",
      "chat:write",
    ]);
    for (const entry of SLACK_USER_SCOPES) {
      expect(entry.reason.trim(), entry.scope).not.toBe("");
    }
  });

  it("asks for no direct-message scope", () => {
    expect(SLACK_USER_SCOPE_NAMES.filter((scope) => /^(?:im|mpim):/u.test(scope))).toEqual([]);
  });
});

describe("Slack Client ID and tokens", () => {
  it("accepts a Client ID of two dot-separated numbers and nothing else", () => {
    const decode = Schema.decodeUnknownExit(SlackConfigureClientInput);
    expect(decode({ clientId: "1234567890.9876543210" })._tag).toBe("Success");
    for (const clientId of ["", "1234567890", "12.34.56", "abc.123", " 1.2", "1.2 ", "xoxp-1.2"]) {
      expect(decode({ clientId })._tag, clientId).toBe("Failure");
      expect(SLACK_CLIENT_ID_PATTERN.test(clientId), clientId).toBe(false);
    }
  });

  it("knows a plain and a rotating user token, and a refresh token", () => {
    expect(SLACK_USER_TOKEN_PATTERN.test("xoxp-1234-5678-abcdEF")).toBe(true);
    expect(SLACK_USER_TOKEN_PATTERN.test("xoxe.xoxp-1-Mi0yLTEy")).toBe(true);
    expect(SLACK_USER_TOKEN_PATTERN.test("xoxb-1234-5678-abcdEF")).toBe(false);
    expect(SLACK_REFRESH_TOKEN_PATTERN.test("xoxe-1-My0xLTEyMzQ")).toBe(true);
    expect(SLACK_REFRESH_TOKEN_PATTERN.test("xoxp-1234-5678-abcdEF")).toBe(false);
  });

  it("scrubs anything shaped like a token from error text", () => {
    expect(
      scrubSlackTokens("refused xoxp-1234-5678-abcd and xoxe.xoxp-1-Mi0y, refresh xoxe-1-My0x"),
    ).toBe("refused [redacted] and [redacted], refresh [redacted]");
  });
});

describe("Slack status", () => {
  it("has no field that could carry a token, secret, code or verifier", () => {
    expect(
      Object.keys(SlackStatus.fields).filter((name) => /token|secret|verifier|code/iu.test(name)),
    ).toEqual([]);
  });
});
