import { SLACK_USER_SCOPE_NAMES, SLACK_USER_SCOPES } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  SLACK_SCOPE_INFO,
  SLACK_SCOPE_LIST,
  describeSlackAccess,
  isSlackCallbackPaste,
  isSlackScopeGranted,
  safeSlackWorkspaceUrl,
  slackServiceGranted,
  toggleSlackService,
} from "./slackCapabilities";

describe("Slack capabilities", () => {
  it("words every scope the sign-in asks for, in its order, and no other", () => {
    expect(Object.keys(SLACK_SCOPE_INFO).sort()).toEqual([...SLACK_USER_SCOPE_NAMES].sort());
    expect(SLACK_SCOPE_LIST.map((info) => info.scope)).toEqual(SLACK_USER_SCOPE_NAMES);
    expect(SLACK_USER_SCOPES).toHaveLength(7);
    // Only posting belongs to the send switch.
    expect(SLACK_SCOPE_LIST.filter((info) => info.service === "send").map((i) => i.scope)).toEqual([
      "chat:write",
    ]);
  });

  it("lets reading work with any read scope and sending only with chat:write", () => {
    const searchOnly = { grantedScopes: ["search:read"] };
    expect(isSlackScopeGranted(searchOnly, "search:read")).toBe(true);
    expect(isSlackScopeGranted(searchOnly, "chat:write")).toBe(false);
    expect(slackServiceGranted(searchOnly, "read")).toBe(true);
    expect(slackServiceGranted(searchOnly, "send")).toBe(false);
    expect(slackServiceGranted({ grantedScopes: ["chat:write"] }, "read")).toBe(false);
    expect(slackServiceGranted({ grantedScopes: ["chat:write"] }, "send")).toBe(true);
  });

  it("changes one switch and keeps read before send", () => {
    expect(toggleSlackService(["send"], "read", true)).toEqual(["read", "send"]);
    expect(toggleSlackService(["read", "send"], "read", false)).toEqual(["send"]);
    expect(toggleSlackService([], "send", false)).toEqual([]);
  });

  it("says what a project's agents may do", () => {
    expect(describeSlackAccess([])).toBe("No access");
    expect(describeSlackAccess(["read"])).toBe("Search and read");
    expect(describeSlackAccess(["send"])).toBe("Send with approval only");
    expect(describeSlackAccess(["read", "send"])).toBe("Search, read and send with approval");
  });

  it("links a workspace only at an https address", () => {
    expect(safeSlackWorkspaceUrl("https://acme.slack.com/")).toBe("https://acme.slack.com/");
    expect(safeSlackWorkspaceUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeSlackWorkspaceUrl("http://acme.slack.com/")).toBeUndefined();
    expect(safeSlackWorkspaceUrl("data:text/html,x")).toBeUndefined();
    expect(safeSlackWorkspaceUrl("not a url")).toBeUndefined();
    expect(safeSlackWorkspaceUrl(null)).toBeUndefined();
  });

  it("accepts a pasted callback carrying a code or Slack's refusal", () => {
    const base = "http://localhost:3773/api/slack/oauth/callback";
    expect(isSlackCallbackPaste(`${base}?code=abc&state=s`)).toBe(true);
    expect(isSlackCallbackPaste(`${base}?error=access_denied&state=s`)).toBe(true);
    expect(isSlackCallbackPaste(` ${base}?state=s&error=access_denied `)).toBe(true);
    expect(isSlackCallbackPaste(`${base}?state=s`)).toBe(false);
    expect(isSlackCallbackPaste("")).toBe(false);
  });
});
