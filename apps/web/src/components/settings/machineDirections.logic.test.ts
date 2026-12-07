import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";
import type { StudioWorkGrant } from "@specweave-studio/contracts/studioFleet";
import { incomingLine, outgoingLine } from "./machineDirections.logic";
import type { MachineWorkerGrant, MachineWorkHere } from "./machinesSettings.logic";

const m4 = EnvironmentId.make("env-m4");
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const grant = (extra: Partial<StudioWorkGrant> = {}): StudioWorkGrant =>
  ({
    coordinatorEnvironmentId: m4,
    machineLabel: "m4",
    projects: { kind: "all" },
    accounts: { kind: "all" },
    owner: "self",
    hopLimit: 2,
    runtimeCap: "auto",
    expiresAt: null,
    status: "active",
    revokedAt: null,
    interruptAt: null,
    runningThreads: 0,
    legacy: false,
    ...extra,
  }) as StudioWorkGrant;

const here = (extra: Partial<StudioWorkGrant> = {}): MachineWorkHere => ({
  status: extra.status ?? "active",
  label: "",
  detail: "",
  grant: grant(extra),
  projects: [],
  projectsUnreadable: false,
});

describe("incomingLine", () => {
  const line = (workHere: MachineWorkHere | null, durations = true) =>
    incomingLine({ there: "m4", here: "linux-mini", workHere, durations, canSetUp: true });

  it("says one sentence with its time limit and Stop", () => {
    const endsAt = "2026-11-20T15:00:00.000Z";
    expect(line(here({ endsAt }))).toEqual({
      allowed: true,
      sentence: "m4 can start work on linux-mini",
      facts: ["All projects", `until ${day(endsAt)}`],
      note: null,
      action: "stop",
    });
    expect(line(here()).facts).toEqual(["All projects", "until you stop it"]);
    // A machine from before time limits names no end for a renewing grant.
    expect(line(here({ renews: true }), false).facts).toEqual(["All projects"]);
  });

  it("names the day a sign-in that will not renew ends, the earlier of it and the time limit", () => {
    const expiresAt = "2027-01-02T05:11:41.150Z";
    // That machine holds no key to renew with: the access ends by itself on that day.
    expect(line(here({ expiresAt })).facts).toEqual(["All projects", `until ${day(expiresAt)}`]);
    expect(line(here({ expiresAt, renews: false })).facts[1]).toBe(`until ${day(expiresAt)}`);
    // It renews: only the owner ends it.
    expect(line(here({ expiresAt, renews: true })).facts[1]).toBe("until you stop it");
    const sooner = "2026-12-10T15:00:00.000Z";
    const later = "2027-03-01T15:00:00.000Z";
    expect(line(here({ expiresAt, endsAt: sooner })).facts[1]).toBe(`until ${day(sooner)}`);
    expect(line(here({ expiresAt, endsAt: later })).facts[1]).toBe(`until ${day(expiresAt)}`);
    expect(line(here({ expiresAt, endsAt: later, renews: true })).facts[1]).toBe(
      `until ${day(later)}`,
    );
  });

  it("says what happened when it ended or was stopped, and offers Allow…", () => {
    const endsAt = "2026-11-20T15:00:00.000Z";
    expect(line(here({ status: "revoked", ended: true, endsAt, revokedAt: endsAt }))).toEqual({
      allowed: false,
      sentence: "m4 can't start work on linux-mini",
      facts: [],
      note: `Time limit ended ${day(endsAt)}.`,
      action: "allow",
    });
    const stopped = line(
      here({
        status: "revoked",
        revokedAt: "2026-11-14T10:00:00.000Z",
        interruptAt: "2026-11-14T10:02:00.000Z",
        runningThreads: 2,
      }),
    );
    expect(stopped.note).toMatch(/^Stopped Nov 14\. 2 running threads stop at .+\.$/u);
    expect(stopped.action).toBe("allow");
  });

  it("offers the first-time setup for a machine never allowed", () => {
    expect(line(null)).toMatchObject({
      sentence: "m4 can't start work on linux-mini",
      facts: ["Not set up"],
      action: "allow-setup",
    });
  });

  it("routes stopped or expired grants with no renewing key through Allow setup instead of a dead Allow", () => {
    const stoppedNoKey = here({
      status: "revoked",
      renews: false,
      revokedAt: "2026-11-14T10:00:00.000Z",
    });
    expect(line(stoppedNoKey)).toMatchObject({
      allowed: false,
      sentence: "m4 can't start work on linux-mini",
      action: "allow-setup",
    });
    const expiredNoKey = here({ status: "expired", renews: false });
    expect(line(expiredNoKey)).toMatchObject({
      allowed: false,
      sentence: "m4 can't start work on linux-mini",
      action: "allow-setup",
    });
    // When this app cannot reach the other machine, show rejoin guidance with no dead button.
    const cannotSetUp = incomingLine({
      there: "m4",
      here: "linux-mini",
      workHere: stoppedNoKey,
      durations: true,
      canSetUp: false,
    });
    expect(cannotSetUp.action).toBeNull();
    expect(cannotSetUp.note).toContain("Let another of your machines run work here");
  });
});

describe("outgoingLine", () => {
  const workers = (
    status: MachineWorkerGrant["status"],
    extra: Partial<MachineWorkerGrant["workers"]> = {},
  ): MachineWorkerGrant => ({
    status,
    label: "",
    detail: "",
    workers: {
      status: status === "not-allowed" ? "revoked" : "allowed",
      access: "full-access",
      expiresAt: null,
      renewable: true,
      problem: null,
      ...extra,
    } as MachineWorkerGrant["workers"],
  });

  const line = (workers: MachineWorkerGrant | null, canSetUp: boolean) =>
    outgoingLine({ there: "m4", here: "linux-mini", workers, canSetUp });

  it("names the access this machine has there and offers Change…", () => {
    expect(line(workers("allowed"), true)).toEqual({
      allowed: true,
      sentence: "linux-mini can start work on m4",
      facts: ["Full access", "renews by itself"],
      note: null,
      action: "change",
    });
  });

  it("names the day access there ends when this machine cannot renew it", () => {
    const expiresAt = "2027-01-02T05:09:10.526Z";
    expect(line(workers("allowed", { renewable: false, expiresAt }), true).facts).toEqual([
      "Full access",
      `until ${day(expiresAt)}`,
    ]);
    expect(line(workers("allowed", { renewable: false }), true).facts).toEqual(["Full access"]);
  });

  it("says Not set up with Set up…, and who stopped it", () => {
    expect(line(null, true)).toMatchObject({
      sentence: "linux-mini can't start work on m4",
      facts: ["Not set up"],
      action: "set-up",
    });
    expect(line(workers("not-allowed", { status: "not_allowed" }), false)).toMatchObject({
      note: "m4 has not allowed it yet.",
      action: null,
    });
    expect(line(workers("not-allowed", { status: "revoked" }), false)).toMatchObject({
      note: "m4 stopped it.",
      action: null,
    });
    expect(line(workers("not-allowed", { status: "allowed" }), false)).toMatchObject({
      note: "The grant state could not be confirmed. Refresh the machines or allow it again.",
      action: null,
    });
    expect(line(workers("not-allowed", { status: "expiring" }), false)).toMatchObject({
      note: "The grant state could not be confirmed. Refresh the machines or allow it again.",
      action: null,
    });
  });

  it("says where to allow it, with no button, when this app cannot set it up", () => {
    expect(line(null, false)).toEqual({
      allowed: false,
      sentence: "linux-mini can't start work on m4",
      facts: ["Allow it on m4 in Settings > Machines"],
      note: null,
      action: null,
    });
  });

  it('never calls either machine "this machine" or "main"', () => {
    const sentences = [
      line(null, true),
      line(null, false),
      line(workers("allowed"), true),
      incomingLine({
        there: "m4",
        here: "linux-mini",
        workHere: null,
        durations: true,
        canSetUp: true,
      }),
    ].flatMap((entry) => [entry.sentence, ...entry.facts]);
    for (const text of sentences) expect(text).not.toMatch(/this machine|main/iu);
  });
});
