import { describe, expect, it } from "vite-plus/test";

import { threadMachinePresentation } from "./threadMachine";

const base = {
  name: "linuxbox",
  hostLabel: "linuxbox",
  kind: "laptop" as const,
  os: "linux" as const,
  isThisMachine: false,
  phase: "connected" as const,
  error: null,
  canOperate: true,
  handoff: "available" as const,
};

describe("threadMachinePresentation", () => {

  it("says a personal assistant's chat stays on its machine", () => {
    const machine = threadMachinePresentation({ ...base, handoff: "private" });
    expect(machine.tip).not.toContain("Move thread");
    expect(machine.tip).toContain("A personal assistant's chats stay on their machine.");
  });

  it("does not offer a handoff the menu greys out or lacks", () => {
    const continued = threadMachinePresentation({ ...base, handoff: "continued" });
    expect(continued.tip).not.toContain("Move thread");
    expect(continued.tip).toContain("It already moved to another machine");
    expect(
      threadMachinePresentation({ ...base, handoff: "available", canOperate: false }).tip,
    ).toBe("Runs on linuxbox (Linux). Its commands, files and terminal are on that machine.");
    expect(threadMachinePresentation({ ...base, handoff: "none" }).tip).toBe(
      "Runs on linuxbox (Linux). Its commands, files and terminal are on that machine.",
    );
  });

  it("warns when a remote machine cannot be reached", () => {
    const machine = threadMachinePresentation({
      ...base,
      phase: "reconnecting",
      error: "timed out",
    });
    expect(machine.warning).toBe("Not answering");
    expect(machine.tip).toContain("Not answering. Retrying by itself.");
    const now = Date.now();
    const reconnecting = threadMachinePresentation({
      ...base,
      phase: "reconnecting",
      error: "timed out",
      connection: { phase: "reconnecting", error: "timed out", lostAt: now, lastConnectedAt: now },
    });
    expect(reconnecting.warning).toBe("Reconnecting");
  });

  it("does not warn while this machine only catches up", () => {
    const machine = threadMachinePresentation({
      ...base,
      isThisMachine: true,
      phase: "connecting",
    });
    expect(machine.warning).toBeNull();
  });
});
