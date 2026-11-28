import { MACHINE_COLOR_IDS, type MachineNicknames } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { linkedMachineOf, type LinkedMachineRecords } from "./linkedMachineNames.ts";

const OWN = "env-this-machine";
const OFFICE = "env-office";
const records = (over: Partial<LinkedMachineRecords> = {}): LinkedMachineRecords => ({
  ownEnvironmentId: OWN,
  machines: [{ environmentId: OFFICE, label: "Office MacBook Pro" }],
  nicknames: {},
  ...over,
});
const nicknames = (value: Record<string, { name: string; color?: string }>) =>
  value as unknown as MachineNicknames;

describe("how this machine names a machine a device was linked to", () => {
  it("uses the owner's nickname, with the fleet label as the detail", () => {
    const named = linkedMachineOf(
      records({ nicknames: nicknames({ [OFFICE]: { name: "  M5  ", color: "teal" } }) }),
      OFFICE,
    );
    expect(named).toEqual({
      environmentId: OFFICE,
      name: "M5",
      detail: "Office MacBook Pro",
      color: "teal",
    });
  });

  it("uses the fleet label alone when the owner gave no nickname", () => {
    const named = linkedMachineOf(records(), OFFICE);
    expect(named).toMatchObject({ environmentId: OFFICE, name: "Office MacBook Pro" });
    expect(named).not.toHaveProperty("detail");
    // The colour every window gives a machine without one of its own.
    expect(MACHINE_COLOR_IDS as ReadonlyArray<string>).toContain(named?.color);
  });

  it("gives no detail line that only repeats the name", () => {
    const named = linkedMachineOf(
      records({
        machines: [{ environmentId: OFFICE, label: "Office" }],
        nicknames: nicknames({ [OFFICE]: { name: "Office" } }),
      }),
      OFFICE,
    );
    expect(named).toMatchObject({ name: "Office" });
    expect(named).not.toHaveProperty("detail");
  });

  it("names a machine the owner nicknamed even when the fleet list does not hold it", () => {
    const named = linkedMachineOf(
      records({ machines: [], nicknames: nicknames({ [OFFICE]: { name: "M5" } }) }),
      OFFICE,
    );
    expect(named).toMatchObject({ environmentId: OFFICE, name: "M5" });
    expect(named).not.toHaveProperty("detail");
  });

  it("has no name for a machine in neither record", () => {
    expect(linkedMachineOf(records(), "env-unknown")).toBeNull();
    expect(linkedMachineOf(records({ machines: [] }), OFFICE)).toBeNull();
    // A blank label and a blank nickname are no name.
    expect(
      linkedMachineOf(
        records({
          machines: [{ environmentId: OFFICE, label: "   " }],
          nicknames: nicknames({ [OFFICE]: { name: "  " } }),
        }),
        OFFICE,
      ),
    ).toBeNull();
  });

  it("keeps a long name to one short line", () => {
    const named = linkedMachineOf(
      records({ machines: [{ environmentId: OFFICE, label: "x".repeat(400) }] }),
      OFFICE,
    );
    expect(named?.name).toHaveLength(80);
  });
});
