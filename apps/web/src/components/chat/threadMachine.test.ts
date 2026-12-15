import { describe, expect, it } from "vite-plus/test";

import { shouldShowEnvironmentIndicator } from "../BranchToolbar.logic";
import { contextStripEnvironments, threadMachinePresentation } from "./threadMachine";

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
  it("offers only personal continuation to an operator of a private conversation", () => {
    const personal = { ...base, handoff: "private" } as const;
    expect(threadMachinePresentation(personal)).toMatchObject({
      canMove: false,
      canContinuePersonal: true,
    });
    expect(threadMachinePresentation({ ...personal, canOperate: false })).toMatchObject({
      canMove: false,
      canContinuePersonal: false,
    });
    expect(threadMachinePresentation(base).canContinuePersonal).toBe(false);
  });

  it("keeps the personal action when a pinned strip would replace it with a locked label", () => {
    const environments = [{ isPrimary: false }, { isPrimary: true }];
    const personal = { ...base, handoff: "private" } as const;
    const indicator = (machine: ReturnType<typeof threadMachinePresentation> | null) => {
      const options = contextStripEnvironments(machine, environments);
      return shouldShowEnvironmentIndicator({
        activeEnvironment: options[0] ?? null,
        canPickEnvironment: options.length > 1,
      });
    };
    expect(indicator(threadMachinePresentation(personal))).toBe(false);
    expect(indicator(threadMachinePresentation({ ...personal, canOperate: false }))).toBe(true);
    expect(indicator(threadMachinePresentation(base))).toBe(true);
    expect(indicator(null)).toBe(true);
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
