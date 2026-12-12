import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId } from "@specweave-studio/contracts";

import {
  accountInGrant,
  checkIncomingDelegation,
  coordinatorOfWorkerLabel,
  delegationRefusal,
  mayReturnToOrigin,
  outgoingDelegation,
  projectInGrant,
  WORKER_CLIENT_LABEL_PREFIX,
} from "./workGrantPolicy.ts";
import { workerClientName } from "./workerGrantMint.ts";

const M4 = EnvironmentId.make("env-m4");
const M3 = EnvironmentId.make("env-m3");
const M1 = EnvironmentId.make("env-m1");
const labels = new Map([
  [M4 as string, "M4MAX"],
  [M3 as string, "M3"],
  [M1 as string, "M1"],
]);

describe("work grant policy", () => {
  it("reads the coordinator from a worker grant's label and from nothing else", () => {
    expect(workerClientName(M4).startsWith(WORKER_CLIENT_LABEL_PREFIX)).toBe(true);
    expect(coordinatorOfWorkerLabel(workerClientName(M4))).toBe(M4);
    expect(coordinatorOfWorkerLabel("Claude Desktop")).toBeUndefined();
    expect(coordinatorOfWorkerLabel(WORKER_CLIENT_LABEL_PREFIX)).toBeUndefined();
    expect(coordinatorOfWorkerLabel(undefined)).toBeUndefined();
  });

  it("treats a launch from a sender too old to send a path as one hop from it", () => {
    const checked = checkIncomingDelegation({
      ownEnvironmentId: M3,
      coordinatorEnvironmentId: M4,
      delegation: undefined,
      hopLimit: 1,
    });
    expect(checked).toEqual({
      ok: true,
      origin: { coordinatorEnvironmentId: M4, path: [M4], hops: 1 },
    });
  });

  it("refuses a launch whose path already names this machine, naming the path", () => {
    // M4 started work on M3; a thread there tries to start work back on M4.
    const checked = checkIncomingDelegation({
      ownEnvironmentId: M4,
      coordinatorEnvironmentId: M3,
      delegation: { path: [M4, M3], hops: 2 },
      hopLimit: 2,
    });
    expect(checked).toMatchObject({ ok: false, code: "delegation_cycle", path: [M4, M3] });
    if (checked.ok) return;
    expect(delegationRefusal(checked, labels, M4)).toContain("M4MAX → M3 → M4MAX");
  });

  it("refuses more hops than the grant allows: two for own machines, one for another person's", () => {
    const twoHops = { path: [M4, M3], hops: 2 };
    expect(
      checkIncomingDelegation({
        ownEnvironmentId: M1,
        coordinatorEnvironmentId: M3,
        delegation: twoHops,
        hopLimit: 2,
      }).ok,
    ).toBe(true);
    const refused = checkIncomingDelegation({
      ownEnvironmentId: M1,
      coordinatorEnvironmentId: M3,
      delegation: twoHops,
      hopLimit: 1,
    });
    expect(refused).toMatchObject({ ok: false, code: "delegation_limit", hops: 2, limit: 1 });
    if (refused.ok) return;
    expect(delegationRefusal(refused, labels, M1)).toContain("M4MAX → M3 → M1");
  });

  it("explains the extra hop when a return shortened the displayed route", () => {
    const back = outgoingDelegation({
      localEnvironmentId: M4,
      targetEnvironmentId: M3,
      origin: { coordinatorEnvironmentId: M3, path: [M3], hops: 1 },
      returnToOrigin: true,
    });
    if (!back.ok) throw new Error("Expected a return");
    const sent = outgoingDelegation({
      localEnvironmentId: M3,
      targetEnvironmentId: M1,
      origin: { coordinatorEnvironmentId: M4, ...back.delegation },
    });
    if (!sent.ok) throw new Error("Expected a launch attempt");
    const result = checkIncomingDelegation({
      ownEnvironmentId: M1,
      coordinatorEnvironmentId: M3,
      delegation: sent.delegation,
      hopLimit: 2,
    });
    if (result.ok) throw new Error("Expected the third hop to be refused");
    const message = delegationRefusal(result, labels, M1);
    expect(message).toContain("M4MAX → M3 → M1");
    expect(message).toContain("3 hops in total");
    expect(message).toContain("limit for this launch is 2");
    expect(message).toContain("omits 1 earlier hop");
  });

  it("keeps a single-hop worker on its destination even with an owner grant", () => {
    const admitted = checkIncomingDelegation({
      ownEnvironmentId: M3,
      coordinatorEnvironmentId: M4,
      delegation: { path: [M4], hops: 1, singleHop: true },
      hopLimit: 2,
    });
    expect(admitted.ok).toBe(true);
    if (!admitted.ok) throw new Error("Expected a first hop");
    expect(
      outgoingDelegation({
        localEnvironmentId: M3,
        targetEnvironmentId: M1,
        origin: admitted.origin,
      }),
    ).toMatchObject({ ok: false, code: "delegation_limit" });
    expect(
      checkIncomingDelegation({
        ownEnvironmentId: M1,
        coordinatorEnvironmentId: M3,
        delegation: { path: [M4, M3], hops: 2, singleHop: true },
        hopLimit: 2,
      }),
    ).toMatchObject({ ok: false, code: "delegation_limit" });
  });

  it("ends the path with the machine whose grant sent it, whatever the sender claims", () => {
    const checked = checkIncomingDelegation({
      ownEnvironmentId: M1,
      coordinatorEnvironmentId: M3,
      delegation: { path: [M4], hops: 1 },
      hopLimit: 2,
    });
    expect(checked).toEqual({
      ok: true,
      origin: { coordinatorEnvironmentId: M3, path: [M4, M3], hops: 2 },
    });
  });

  it("carries a thread's origin on and refuses a loop before it is sent", () => {
    expect(
      outgoingDelegation({ localEnvironmentId: M4, targetEnvironmentId: M3, origin: undefined }),
    ).toEqual({ ok: true, delegation: { path: [M4], hops: 1 } });
    const origin = { coordinatorEnvironmentId: M4, path: [M4], hops: 1 };
    expect(outgoingDelegation({ localEnvironmentId: M3, targetEnvironmentId: M1, origin })).toEqual(
      { ok: true, delegation: { path: [M4, M3], hops: 2 } },
    );
    const loop = outgoingDelegation({ localEnvironmentId: M3, targetEnvironmentId: M4, origin });
    expect(loop).toMatchObject({ ok: false, code: "delegation_cycle", path: [M4, M3, M4] });
  });

  it("lets the owner's work go straight back to the machine that sent it, and nowhere further", () => {
    const self = { owner: "self" as const, revoked: false };
    const origin = { coordinatorEnvironmentId: M4, path: [M4], hops: 1 };
    expect(mayReturnToOrigin({ grant: self, origin, targetEnvironmentId: M4 })).toBe(true);
    expect(mayReturnToOrigin({ grant: self, origin, targetEnvironmentId: M3 })).toBe(false);
    expect(mayReturnToOrigin({ grant: self, origin: undefined, targetEnvironmentId: M4 })).toBe(
      false,
    );
    expect(
      mayReturnToOrigin({
        grant: { owner: "other", revoked: false },
        origin,
        targetEnvironmentId: M4,
      }),
    ).toBe(false);
    expect(
      mayReturnToOrigin({
        grant: { owner: "self", revoked: true },
        origin,
        targetEnvironmentId: M4,
      }),
    ).toBe(false);
    // Work that stays on this machine does not reach the machine that sent it either.
    expect(
      mayReturnToOrigin({
        grant: self,
        origin: { ...origin, singleHop: true },
        targetEnvironmentId: M4,
      }),
    ).toBe(false);
    const relayed = { coordinatorEnvironmentId: M3, path: [M4, M3], hops: 2 };
    expect(mayReturnToOrigin({ grant: self, origin: relayed, targetEnvironmentId: M4 })).toBe(
      false,
    );
    // Another person's work relayed through M3 never returns to M3 as the owner's.
    expect(mayReturnToOrigin({ grant: self, origin: relayed, targetEnvironmentId: M3 })).toBe(
      false,
    );
    // Work that already came back does not go back again.
    const returned = { coordinatorEnvironmentId: M1, path: [M1], hops: 2 };
    expect(mayReturnToOrigin({ grant: self, origin: returned, targetEnvironmentId: M1 })).toBe(
      false,
    );
    // Back to M4: the path starts on M1, and the hop count carries on.
    const back = outgoingDelegation({
      localEnvironmentId: M1,
      targetEnvironmentId: M4,
      origin,
      returnToOrigin: true,
    });
    expect(back).toEqual({ ok: true, delegation: { path: [M1], hops: 2 } });
    // M4 accepts it within the owner's hop limit, and refuses a second bounce.
    expect(
      checkIncomingDelegation({
        ownEnvironmentId: M4,
        coordinatorEnvironmentId: M1,
        delegation: back.ok ? back.delegation : undefined,
        hopLimit: 2,
      }).ok,
    ).toBe(true);
    const bounced = outgoingDelegation({
      localEnvironmentId: M4,
      targetEnvironmentId: M1,
      origin: { coordinatorEnvironmentId: M1, path: [M1], hops: 2 },
      returnToOrigin: true,
    });
    expect(
      checkIncomingDelegation({
        ownEnvironmentId: M1,
        coordinatorEnvironmentId: M4,
        delegation: bounced.ok ? bounced.delegation : undefined,
        hopLimit: 2,
      }),
    ).toMatchObject({ ok: false, code: "delegation_limit" });
    // Without the flag it is still the loop it always was.
    expect(
      outgoingDelegation({ localEnvironmentId: M1, targetEnvironmentId: M4, origin }),
    ).toMatchObject({ ok: false, code: "delegation_cycle" });
  });

  it("scopes projects to all, linked to the coordinator, or listed", () => {
    const linked = {
      id: "p1",
      workspaceSettings: { logicalProject: { members: [{ environmentId: M4 }] } },
    };
    const unlinked = { id: "p2", workspaceSettings: { logicalProject: null } };
    expect(projectInGrant({ kind: "all" }, M4, unlinked)).toBe(true);
    expect(projectInGrant({ kind: "linked" }, M4, linked)).toBe(true);
    expect(projectInGrant({ kind: "linked" }, M3, linked)).toBe(false);
    expect(projectInGrant({ kind: "linked" }, M4, unlinked)).toBe(false);
    expect(projectInGrant({ kind: "listed", projectIds: ["p2" as never] }, M4, unlinked)).toBe(
      true,
    );
    expect(projectInGrant({ kind: "listed", projectIds: [] }, M4, linked)).toBe(false);
  });

  it("never covers a personal assistant, whatever the grant says", () => {
    const household = {
      id: "example-household",
      workspaceSettings: {
        kind: "personal",
        logicalProject: { members: [{ environmentId: M4 }] },
      },
    };
    expect(projectInGrant({ kind: "all" }, M4, household)).toBe(false);
    expect(projectInGrant({ kind: "linked" }, M4, household)).toBe(false);
    expect(
      projectInGrant({ kind: "listed", projectIds: ["example-household" as never] }, M4, household),
    ).toBe(false);
    const code = {
      ...household,
      workspaceSettings: { ...household.workspaceSettings, kind: "code" },
    };
    expect(projectInGrant({ kind: "all" }, M4, code)).toBe(true);
  });

  it("allows all sign-ins, the listed ones, or none", () => {
    const codex = ProviderInstanceId.make("codex");
    expect(accountInGrant({ kind: "all" }, codex)).toBe(true);
    expect(accountInGrant({ kind: "none" }, codex)).toBe(false);
    expect(accountInGrant({ kind: "listed", instanceIds: [codex] }, codex)).toBe(true);
    expect(
      accountInGrant({ kind: "listed", instanceIds: [ProviderInstanceId.make("claude")] }, codex),
    ).toBe(false);
  });
});

describe("two coordinators on one linked project, granting each other", () => {
  const Minis = EnvironmentId.make("env-minis");
  // EasyChamp is linked on M4 and Minis; each machine's grant to the other is scoped to linked projects.
  const linked = {
    id: "easychamp",
    workspaceSettings: {
      logicalProject: { members: [{ environmentId: M4 }, { environmentId: Minis }] },
    },
  };
  const selfLimit = 2;

  it("lets each coordinator start its own work on the other machine", () => {
    for (const [from, to] of [
      [M4, Minis],
      [Minis, M4],
    ] as const) {
      const sent = outgoingDelegation({
        localEnvironmentId: from,
        targetEnvironmentId: to,
        origin: undefined,
      });
      expect(sent).toEqual({ ok: true, delegation: { path: [from], hops: 1 } });
      expect(
        checkIncomingDelegation({
          ownEnvironmentId: to,
          coordinatorEnvironmentId: from,
          delegation: sent.ok ? sent.delegation : undefined,
          hopLimit: selfLimit,
        }).ok,
      ).toBe(true);
      expect(projectInGrant({ kind: "linked" }, from, linked)).toBe(true);
    }
  });

  it("refuses a worker sending work back to the machine whose coordinator started it, both ways", () => {
    for (const [from, to] of [
      [M4, Minis],
      [Minis, M4],
    ] as const) {
      const origin = { coordinatorEnvironmentId: from, path: [from], hops: 1 };
      // Refused before sending, on the worker's machine.
      expect(
        outgoingDelegation({ localEnvironmentId: to, targetEnvironmentId: from, origin }),
      ).toMatchObject({ ok: false, code: "delegation_cycle", path: [from, to, from] });
      // And by the receiving coordinator's machine, even when the sender skips its own check.
      expect(
        checkIncomingDelegation({
          ownEnvironmentId: from,
          coordinatorEnvironmentId: to,
          delegation: { path: [from], hops: 1 },
          hopLimit: selfLimit,
        }),
      ).toMatchObject({ ok: false, code: "delegation_cycle", path: [from, to] });
    }
  });

  it("refuses a longer loop through a third machine and a path that drops the origin", () => {
    const viaM1 = outgoingDelegation({
      localEnvironmentId: M1,
      targetEnvironmentId: M4,
      origin: { coordinatorEnvironmentId: Minis, path: [M4, Minis], hops: 2 },
    });
    expect(viaM1).toMatchObject({ ok: false, code: "delegation_cycle" });
    // A sender that claims a shorter path still has itself appended, and hops never shrink.
    expect(
      checkIncomingDelegation({
        ownEnvironmentId: M4,
        coordinatorEnvironmentId: Minis,
        delegation: { path: [], hops: 3 },
        hopLimit: selfLimit,
      }),
    ).toMatchObject({ ok: false, code: "delegation_limit", hops: 3 });
  });
});
