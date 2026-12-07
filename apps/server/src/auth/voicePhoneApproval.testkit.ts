/**
 * Approves a Connect phone's key on this machine's device list, the way the
 * owner does from the approval pop-up, so a voice-only login (1690) may be
 * redeemed for it in tests.
 */
import * as Effect from "effect/Effect";

import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";

export const approveConnectPhone = (proofKeyThumbprint: string) =>
  Effect.gen(function* () {
    const trust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
    yield* trust.snapshot.pipe(Effect.ignore);
    const verdict = yield* trust.check({
      subject: ConnectDeviceTrust.CONNECT_SUBJECT,
      proofKeyThumbprint,
      clientDeviceType: "mobile",
    });
    if (verdict._tag === "allowed") return;
    if (verdict.approvalCode === undefined) {
      return yield* Effect.die(new Error("expected the phone to wait for approval"));
    }
    const approved = yield* trust.approve({
      code: verdict.approvalCode,
      approvedBy: "this machine",
      approverKey: null,
    });
    if (approved.status !== "approved") {
      return yield* Effect.die(new Error(`approval failed: ${approved.status}`));
    }
  });
