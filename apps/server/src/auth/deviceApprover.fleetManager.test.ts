import { expect, it } from "@effect/vitest";
import { AuthAccessWriteScope, AuthVoiceConverseScope } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { deviceApprover, FLEET_MANAGER_SUBJECT } from "./deviceApprover.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";

const isApproved = () => Effect.succeed(false);
const writes = new Set<string>([AuthAccessWriteScope]);
const headless = Effect.succeed(true);
const withApp = Effect.succeed(false);
const toApprove = { toApprove: true } as const;

/** The session the managing machine holds here: its fleet key, from its invitation. */
const fleetKey = {
  subject: FLEET_MANAGER_SUBJECT,
  scopes: writes,
  principal: { kind: "coordinator" },
  proofKeyThumbprint: "thumb-m5",
  clientLabel: "M5",
  // A redeemed fleet key is always recorded as a bot (EnvironmentAuth issueSession).
  clientDeviceType: "bot",
};

it("names the same subject as a fleet invitation", () => {
  expect(FLEET_MANAGER_SUBJECT).toBe(EnvironmentAuth.FLEET_INVITATION_SUBJECT);
});

it.effect("the managing machine's fleet key approves a code on a headless machine (1724)", () =>
  Effect.gen(function* () {
    expect(yield* deviceApprover(fleetKey, isApproved, headless, toApprove)).toEqual({
      kind: "fleet-manager",
      name: "M5",
      key: null,
    });
  }),
);

it.effect("it may not approve where a desktop app is set up", () =>
  Effect.gen(function* () {
    expect(yield* deviceApprover(fleetKey, isApproved, withApp, toApprove)).toBeNull();
  }),
);

it.effect("it may only approve: deny, remove and the list stay refused", () =>
  Effect.gen(function* () {
    expect(yield* deviceApprover(fleetKey, isApproved, headless)).toBeNull();
    expect(yield* deviceApprover(fleetKey, isApproved, headless, {})).toBeNull();
  }),
);

it.effect("other sessions never approve as the managing machine", () =>
  Effect.gen(function* () {
    const refusedSessions = [
      // An MCP client or a worker grant: a coordinator, but not from a fleet invitation.
      { ...fleetKey, subject: EnvironmentAuth.MCP_CLIENT_SUBJECT },
      // Not bound to a proof key.
      { ...fleetKey, proofKeyThumbprint: undefined },
      // Without access management.
      { ...fleetKey, scopes: new Set<string>() },
      // A session for a device, a phone's voice login.
      { ...fleetKey, boundDevice: { key: "jkt:phone", approval: "a" } },
      { ...fleetKey, deviceKey: "jkt:phone" },
      { ...fleetKey, scopes: new Set<string>([AuthAccessWriteScope, AuthVoiceConverseScope]) },
      // The fleet invitation subject without the coordinator principal.
      { ...fleetKey, principal: undefined },
    ];
    for (const session of refusedSessions) {
      const approver = yield* deviceApprover(session, isApproved, headless, toApprove);
      expect(approver?.kind === "fleet-manager" ? approver : null).toBeNull();
    }
  }),
);
