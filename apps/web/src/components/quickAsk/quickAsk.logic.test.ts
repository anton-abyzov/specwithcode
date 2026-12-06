import { describe, expect, it } from "vite-plus/test";

import {
  isQuickAskPath,
  parseQuickAskOpenAction,
  quickAskMachineChoices,
  resolveQuickAskStart,
} from "./quickAsk.logic";

const mac = {
  environmentId: "mac",
  label: "Mac",
  connected: true,
  assistantProjectId: "percy",
  chatAvailable: true,
};
const linux = {
  environmentId: "linux",
  label: "Linux",
  connected: true,
  assistantProjectId: null,
  chatAvailable: true,
};
const away = {
  environmentId: "away",
  label: "Away",
  connected: true,
  assistantProjectId: "p2",
  chatAvailable: false,
};

describe("resolveQuickAskStart", () => {
  const base = {
    target: "assistant" as const,
    machine: null,
    primaryEnvironmentId: "mac",
    assistantEnabled: true,
    machines: [mac, linux, away],
  };

  it("starts with the personal assistant on this machine by default", () => {
    expect(resolveQuickAskStart(base)).toEqual({
      kind: "assistant",
      environmentId: "mac",
      projectId: "percy",
    });
  });

  it("uses the machine the settings name", () => {
    expect(resolveQuickAskStart({ ...base, machine: "away" })).toEqual({
      kind: "assistant",
      environmentId: "away",
      projectId: "p2",
    });
  });

  it("falls back to a plain chat where the assistant has not joined, and never joins it", () => {
    expect(resolveQuickAskStart({ ...base, machine: "linux" })).toEqual({
      kind: "chat",
      environmentId: "linux",
      insteadOfAssistant: true,
    });
  });

  it("falls back to a plain chat when the assistant is turned off", () => {
    expect(resolveQuickAskStart({ ...base, assistantEnabled: false })).toEqual({
      kind: "chat",
      environmentId: "mac",
      insteadOfAssistant: false,
    });
  });

  it("starts a plain chat when asked, with no word about the assistant", () => {
    expect(resolveQuickAskStart({ ...base, target: "chat" })).toEqual({
      kind: "chat",
      environmentId: "mac",
      insteadOfAssistant: false,
    });
  });

  it("returns to this machine when the saved machine is gone", () => {
    expect(resolveQuickAskStart({ ...base, machine: "sold" })).toMatchObject({
      kind: "assistant",
      environmentId: "mac",
    });
  });

  it("moves a plain chat to this machine when the named one cannot start one", () => {
    expect(resolveQuickAskStart({ ...base, target: "chat", machine: "away" })).toEqual({
      kind: "chat",
      environmentId: "mac",
      insteadOfAssistant: false,
    });
  });

  it("starts nothing when no machine can take a message", () => {
    expect(
      resolveQuickAskStart({
        ...base,
        target: "chat",
        primaryEnvironmentId: null,
        machines: [away],
      }),
    ).toEqual({ kind: "none" });
  });
});

describe("quickAskMachineChoices", () => {
  const reasons = (
    target: "assistant" | "chat",
    machines: Parameters<typeof quickAskMachineChoices>[1],
  ) =>
    quickAskMachineChoices(target, machines).map(
      (choice) => `${choice.machine.environmentId}:${choice.unavailable ?? "ok"}`,
    );

  it("lists every machine and says why a target cannot start on one", () => {
    expect(reasons("assistant", [mac, linux, away])).toEqual([
      "mac:ok",
      "linux:no-assistant",
      "away:ok",
    ]);
    expect(reasons("chat", [mac, linux, away])).toEqual(["mac:ok", "linux:ok", "away:no-chat"]);
  });

  it("offers nothing on a machine this window is not connected to", () => {
    const offline = { ...mac, environmentId: "off", connected: false };
    expect(reasons("assistant", [offline])).toEqual(["off:offline"]);
    expect(reasons("chat", [offline])).toEqual(["off:offline"]);
  });
});

describe("isQuickAskPath", () => {
  it("keeps the pop-up on its start page and one conversation", () => {
    expect(isQuickAskPath("/quick")).toBe(true);
    expect(isQuickAskPath("/draft/abc")).toBe(true);
    expect(isQuickAskPath("/env-1/thread-1")).toBe(true);
    expect(isQuickAskPath("/")).toBe(false);
    expect(isQuickAskPath("/settings/general")).toBe(false);
    expect(isQuickAskPath("/projects/key")).toBe(false);
    expect(isQuickAskPath("/welcome")).toBe(false);
  });
});

describe("parseQuickAskOpenAction", () => {
  it("reads the conversation and refuses anything else", () => {
    expect(parseQuickAskOpenAction("quick-ask-open:env%2F1/thread-1")).toEqual({
      environmentId: "env/1",
      threadId: "thread-1",
    });
    expect(parseQuickAskOpenAction("open-settings")).toBeNull();
    expect(parseQuickAskOpenAction("quick-ask-open:env")).toBeNull();
    expect(parseQuickAskOpenAction("quick-ask-open:a/b/c")).toBeNull();
    expect(parseQuickAskOpenAction("quick-ask-open:%E0%A4%A/x")).toBeNull();
  });
});
