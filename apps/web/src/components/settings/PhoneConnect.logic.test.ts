import { describe, expect, it } from "vite-plus/test";

import type { MachineConnect } from "./machineNextStep.logic";
import { phoneCardSteps } from "./PhoneConnect.logic";

const machine = "Sam's MacBook Pro";
const on: MachineConnect = { kind: "on", account: "sam@example.com" };
const steps = (connect: MachineConnect, phones: number | "loading" | null = 0) =>
  phoneCardSteps({ connect, phones, machine });

describe("phoneCardSteps", () => {
  it("marks every step done with a phone linked, and still offers the code for another", () => {
    const all = steps(on, 2);
    expect(all.map((step) => step.state)).toEqual(["done", "done", "done"]);
    expect(all[1].storeCode).toBe(true);
    expect(all[1].body.text).toContain("To add another phone");
  });

  it("does not call a phone linked while the list is unread", () => {
    expect(steps(on, "loading").map((step) => step.state)).toEqual(["done", "current", "todo"]);
    expect(steps(on, null).map((step) => step.state)).toEqual(["done", "current", "todo"]);
  });
});

