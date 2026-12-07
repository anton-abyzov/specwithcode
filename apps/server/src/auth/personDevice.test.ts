import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

// @effect-diagnostics-next-line nodeBuiltinImport:off - a synchronous hash for the fixture verifier.
import { createHash } from "node:crypto";

import {
  currentDesktopBootstrapToken,
  currentScreenShareHostProof,
  SCREEN_SHARE_HOST_PROOF_WINDOW_MS,
} from "@specweave-studio/shared/desktopBootstrapToken";

import {
  approvedNameFrom,
  isOwnApp,
  ownAppProofKind,
  ownAppStanding,
  ownAppStandingHolds,
  personDeviceCandidate,
  personDeviceOf,
} from "./personDevice.ts";

const THUMBPRINT = "0vC2F1sT6mE8Yt7j3cQk9bZx5uPa4LdR1nWg0HsXyAe";
const KEY = `jkt:${THUMBPRINT}`;
/** Stands for the approved list: each listed key under the name the owner approved. */
const approved =
  (...keys: ReadonlyArray<string>) =>
  (key: string) =>
    Effect.succeed(keys.includes(key) ? "Work laptop" : null);

/** What a full Connect or phone session holds; a person's device can read this machine. */
const READ = ["orchestration:read", "orchestration:operate"] as const;

const connect = {
  subject: "cloud-connect",
  scopes: READ,
  proofKeyThumbprint: THUMBPRINT,
  principal: { kind: "device" },
  clientLabel: "Work laptop",
  clientDeviceType: "desktop",
  deviceKey: KEY,
} as const;

const request = (
  peer: string | undefined,
  headers: Record<string, string> = {},
): HttpServerRequest.HttpServerRequest =>
  ({
    headers,
    remoteAddress: peer === undefined ? Option.none() : Option.some(peer),
    source: {},
  }) as unknown as HttpServerRequest.HttpServerRequest;

describe("personDeviceOf", () => {
  it.effect("admits a Connect sign-in whose own key is approved", () =>
    Effect.gen(function* () {
      const outcome = yield* personDeviceOf(connect, approved(KEY));
      expect(outcome).toMatchObject({
        device: { key: KEY, thumbprint: THUMBPRINT, kind: "connect", label: "Work laptop" },
      });
    }),
  );

  it.effect("names the device as the approved list does, not as it names itself now", () =>
    Effect.gen(function* () {
      const outcome = yield* personDeviceOf(
        { ...connect, clientLabel: "Anton's MacBook Pro" },
        approved(KEY),
      );
      expect(outcome).toMatchObject({
        device: { label: "Work laptop", claimedLabel: "Anton's MacBook Pro" },
      });
      const same = yield* personDeviceOf(connect, approved(KEY));
      expect("device" in same && "claimedLabel" in same.device).toBe(false);
    }),
  );

  it.effect("approves no one from a damaged or unreadable list", () =>
    Effect.gen(function* () {
      const listed = { key: KEY, label: "Work laptop" };
      const fromList = (snapshot: Effect.Effect<unknown, string>) =>
        approvedNameFrom({ snapshot } as unknown as Parameters<typeof approvedNameFrom>[0]);
      expect(yield* fromList(Effect.succeed({ health: "ok", devices: [listed] }))(KEY)).toEqual({
        name: "Work laptop",
      });
      const standIn = { ...listed, label: "A Mac", named: false };
      const approved = fromList(Effect.succeed({ health: "ok", devices: [standIn] }));
      expect(yield* personDeviceOf(connect, approved)).toMatchObject({
        device: { label: "A Mac", claimedLabel: "Work laptop", standIn: true },
      });
      // The machine the device was linked to comes from the list with its name.
      const linked = { ...listed, machine: "env-office" };
      expect(yield* fromList(Effect.succeed({ health: "ok", devices: [linked] }))(KEY)).toEqual({
        name: "Work laptop",
        machine: "env-office",
      });
      expect(
        yield* fromList(Effect.succeed({ health: "damaged", devices: [linked] }))(KEY),
      ).toBeNull();
      expect(
        yield* fromList(Effect.succeed({ health: "damaged", devices: [listed] }))(KEY),
      ).toBeNull();
      expect(yield* fromList(Effect.fail("unreadable"))(KEY)).toBeNull();
      expect(yield* fromList(Effect.succeed({ health: "ok", devices: [] }))(KEY)).toBeNull();
      // A blank stored name is still an approval; the prompt then says "Device <ID>".
      const blank = yield* personDeviceOf(connect, () => Effect.succeed("  "));
      expect(blank).toMatchObject({ device: { claimedLabel: "Work laptop" } });
      expect("device" in blank ? blank.device.label : "").toMatch(/^Device [0-9A-Z]{4,}$/);
    }),
  );

  it.effect(
    "says which machine an approved device was linked to, and nothing the device says",
    () =>
      Effect.gen(function* () {
        const linked = yield* personDeviceOf({ ...connect, clientLabel: "env-other" }, () =>
          Effect.succeed({ name: "Work laptop", machine: "env-office" }),
        );
        expect(linked).toMatchObject({
          device: { label: "Work laptop", linkedMachine: "env-office", claimedLabel: "env-other" },
        });
        // No link on the list: no machine, whatever the device calls itself.
        for (const entry of [{ name: "Work laptop" }, "Work laptop"] as const) {
          const plain = yield* personDeviceOf({ ...connect, clientLabel: "env-office" }, () =>
            Effect.succeed(entry),
          );
          expect("device" in plain && "linkedMachine" in plain.device).toBe(false);
        }
      }),
  );

  it.effect("admits a phone link that proved an approved key", () =>
    Effect.gen(function* () {
      const outcome = yield* personDeviceOf(
        { scopes: READ, subject: "phone-link:hub1:abc", proofKeyThumbprint: THUMBPRINT },
        approved(KEY),
      );
      expect(outcome).toMatchObject({ device: { key: KEY, kind: "phone" } });
    }),
  );

  const refused: ReadonlyArray<readonly [string, Parameters<typeof personDeviceOf>[0], string]> = [
    ["a Connect key that is not on the list", { ...connect, deviceKey: undefined }, "not_approved"],
    [
      "a Connect session with no key",
      { scopes: READ, subject: "cloud-connect", principal: { kind: "device" } },
      "no_device_key",
    ],
    ["a phone link with no key", { scopes: READ, subject: "phone-link:hub1:abc" }, "no_device_key"],
    [
      "a management key",
      { scopes: READ, subject: "fleet-invitation", principal: { kind: "coordinator" } },
      "coordinator",
    ],
    [
      "a coordinator principal on a Connect subject",
      { ...connect, principal: { kind: "coordinator" } },
      "coordinator",
    ],
    [
      "an MCP client",
      { scopes: READ, subject: "mcp-client", deviceKey: KEY },
      "not_a_device_sign_in",
    ],
    [
      "the local command line",
      { scopes: READ, subject: "local-cli-owner" },
      "not_a_device_sign_in",
    ],
    [
      "a pairing code",
      {
        scopes: READ,
        subject: "one-time-token",
        principal: { kind: "device" },
        proofKeyThumbprint: THUMBPRINT,
      },
      "not_a_device_sign_in",
    ],
    [
      "the startup link",
      { scopes: READ, subject: "administrative-bootstrap" },
      "not_a_device_sign_in",
    ],
    ["a dev token", { scopes: READ, subject: "reusable-dev-token" }, "not_a_device_sign_in"],
    [
      "a child dev token",
      { scopes: READ, subject: "reusable-dev-token-child" },
      "not_a_device_sign_in",
    ],
    [
      "this machine's own app",
      { scopes: READ, subject: "desktop-bootstrap", principal: { kind: "device" } },
      "not_a_device_sign_in",
    ],
    [
      "a session minted for a device by another credential",
      { ...connect, boundDevice: { key: KEY, approval: "a1" } },
      "acts_for_another",
    ],
    [
      "a session whose device key is not its own",
      { ...connect, deviceKey: "jkt:someone-else" },
      "acts_for_another",
    ],
    ["a bot", { ...connect, clientDeviceType: "bot" }, "bot"],
    // A locked phone's voice credential (1690): its own key, but not the person at it.
    ["a voice-only session", { ...connect, scopes: ["voice:converse"] }, "voice_only"],
  ];

  for (const [name, session, reason] of refused)
    it.effect(`refuses ${name}`, () =>
      Effect.gen(function* () {
        // Everything is on the list here, so only the session's own shape refuses it.
        const everything =
          reason === "not_approved" ? approved() : () => Effect.succeed("Any name");
        expect(yield* personDeviceOf(session, everything)).toEqual({ refusal: reason });
      }),
    );

  it("asks the list only about the session's own key", () => {
    expect(personDeviceCandidate(connect)).toMatchObject({ device: { key: KEY } });
  });
});

describe("isOwnApp", () => {
  const app = {
    subject: "desktop-bootstrap",
    scopes: ["access:write", "orchestration:operate"],
    principal: { kind: "device" },
    clientDeviceType: "desktop",
  } as const;

  it("admits the app's session over loopback", () => {
    expect(isOwnApp(app, request("127.0.0.1"), [])).toBe(true);
    expect(isOwnApp(app, request("::1"), [])).toBe(true);
  });

  it("refuses the app's subject from anywhere else", () => {
    expect(isOwnApp(app, request("203.0.113.9"), [])).toBe(false);
    expect(isOwnApp(app, request(undefined), [])).toBe(false);
    expect(isOwnApp(app, request("127.0.0.1", { "x-forwarded-for": "203.0.113.9" }), [])).toBe(
      false,
    );
    expect(isOwnApp(app, request("127.0.0.1", { "cf-connecting-ip": "203.0.113.9" }), [])).toBe(
      false,
    );
    expect(isOwnApp(app, request("127.0.0.1", { "tailscale-user-login": "a@b" }), [])).toBe(false);
  });

  const others: ReadonlyArray<readonly [string, Parameters<typeof isOwnApp>[0]]> = [
    ["the startup link", { ...app, subject: "administrative-bootstrap" }],
    ["a dev token", { ...app, subject: "reusable-dev-token" }],
    ["the local command line", { ...app, subject: "local-cli-owner" }],
    ["a pairing code", { ...app, subject: "one-time-token" }],
    ["a Connect device", { ...app, subject: "cloud-connect" }],
    [
      "a management key",
      { ...app, subject: "fleet-invitation", principal: { kind: "coordinator" } },
    ],
    ["an MCP client", { ...app, subject: "mcp-client" }],
    ["a bot that borrowed the app's subject", { ...app, clientDeviceType: "bot" }],
    ["a session without access:write", { ...app, scopes: ["orchestration:operate"] }],
    ["a session bound to a device", { ...app, boundDevice: { key: "jkt:x", approval: "a" } }],
    ["a session acting for a device", { ...app, deviceKey: "jkt:x" }],
    ["a coordinator with the app's subject", { ...app, principal: { kind: "coordinator" } }],
  ];
  for (const [name, session] of others)
    it(`refuses ${name}`, () => {
      expect(isOwnApp(session, request("127.0.0.1"), [])).toBe(false);
    });
});

describe("ownAppProofKind", () => {
  const NOW = Date.parse("2026-11-25T12:00:00Z");
  const verifierOf = (proof: string) =>
    new Uint8Array(createHash("sha256").update(proof, "utf8").digest());
  const OWNER_PROOF = "b3duZXItcHJvb2Ytb2YtNDMtY2hhcmFjdGVycy1sb25nLQ";

  it("accepts the owner proof that matches the verifier file", () => {
    expect(
      ownAppProofKind({
        proof: OWNER_PROOF,
        launchSecret: undefined,
        verifier: verifierOf(OWNER_PROOF),
        nowMs: NOW,
      }),
    ).toBe("owner");
  });

  it("accepts the host proof of the secret this backend was launched with", () => {
    const secret = "launch-secret";
    expect(
      ownAppProofKind({
        proof: currentScreenShareHostProof(secret, NOW),
        launchSecret: secret,
        verifier: null,
        nowMs: NOW,
      }),
    ).toBe("launch");
  });

  it("refuses everything else", () => {
    const secret = "launch-secret";
    const refused: ReadonlyArray<Parameters<typeof ownAppProofKind>[0]> = [
      // No proof at all, or one too long to be one.
      { proof: "", launchSecret: secret, verifier: verifierOf(OWNER_PROOF), nowMs: NOW },
      {
        proof: "x".repeat(513),
        launchSecret: secret,
        verifier: verifierOf(OWNER_PROOF),
        nowMs: NOW,
      },
      // A proof for a verifier that was since rewritten, or with no verifier.
      { proof: OWNER_PROOF, launchSecret: undefined, verifier: verifierOf("another"), nowMs: NOW },
      { proof: OWNER_PROOF, launchSecret: undefined, verifier: null, nowMs: NOW },
      // A proof of another secret, a stale proof, and a proof with no secret configured.
      {
        proof: currentScreenShareHostProof("other-secret", NOW),
        launchSecret: secret,
        verifier: null,
        nowMs: NOW,
      },
      {
        proof: currentScreenShareHostProof(secret, NOW - 2 * SCREEN_SHARE_HOST_PROOF_WINDOW_MS),
        launchSecret: secret,
        verifier: null,
        nowMs: NOW,
      },
      {
        proof: currentScreenShareHostProof(secret, NOW),
        launchSecret: undefined,
        verifier: null,
        nowMs: NOW,
      },
      // The bootstrap token: the app's window holds it, so it must prove nothing here.
      {
        proof: currentDesktopBootstrapToken(secret, NOW),
        launchSecret: secret,
        verifier: null,
        nowMs: NOW,
      },
    ];
    for (const input of refused) expect(ownAppProofKind(input)).toBeNull();
  });
});

describe("ownAppStanding", () => {
  const NOW = Date.parse("2026-11-25T12:00:00Z");
  const verifierOf = (proof: string) =>
    new Uint8Array(createHash("sha256").update(proof, "utf8").digest());
  const OWNER_PROOF = "b3duZXItcHJvb2Ytb2YtNDMtY2hhcmFjdGVycy1sb25nLQ";
  const secret = "launch-secret";

  it("keeps nothing of an owner proof that could be spent, and holds while the file is unchanged", () => {
    const verifier = verifierOf(OWNER_PROOF);
    const standing = ownAppStanding({
      proof: OWNER_PROOF,
      launchSecret: undefined,
      verifier,
      nowMs: NOW,
    })!;
    expect(standing.kind).toBe("owner");
    expect(JSON.stringify(standing)).not.toContain(OWNER_PROOF);
    expect(ownAppStandingHolds(standing, { verifier, nowMs: NOW + 86_400_000 })).toBe(true);
    // The app restarted and wrote a new verifier, or the file is gone or unreadable.
    expect(ownAppStandingHolds(standing, { verifier: verifierOf("another"), nowMs: NOW })).toBe(
      false,
    );
    expect(ownAppStandingHolds(standing, { verifier: null, nowMs: NOW })).toBe(false);
    expect(ownAppStandingHolds(standing, { verifier: new Uint8Array(), nowMs: NOW })).toBe(false);
  });

  it("keeps only an end time for a launch proof, which runs out unless the app sends a new one", () => {
    const STEP = SCREEN_SHARE_HOST_PROOF_WINDOW_MS;
    const proof = currentScreenShareHostProof(secret, NOW);
    const standing = ownAppStanding({ proof, launchSecret: secret, verifier: null, nowMs: NOW })!;
    // Until the end of the window after the proof's own: when the proof itself stops passing.
    const end = (Math.floor(NOW / STEP) + 2) * STEP;
    expect(standing).toEqual({ kind: "launch", untilMs: end });
    expect(ownAppStandingHolds(standing, { verifier: null, nowMs: NOW + 60_000 })).toBe(true);
    expect(ownAppStandingHolds(standing, { verifier: null, nowMs: end - 1 })).toBe(true);
    expect(ownAppStandingHolds(standing, { verifier: null, nowMs: end })).toBe(false);
  });

  it("gives a launch proof shown in its last moments no longer than the proof has", () => {
    const STEP = SCREEN_SHARE_HOST_PROOF_WINDOW_MS;
    const proof = currentScreenShareHostProof(secret, NOW);
    const end = (Math.floor(NOW / STEP) + 2) * STEP;
    // Presented a second before it stops passing, it stands for that second and no more.
    const late = ownAppStanding({ proof, launchSecret: secret, verifier: null, nowMs: end - 1000 });
    expect(late).toEqual({ kind: "launch", untilMs: end });
    expect(ownAppStanding({ proof, launchSecret: secret, verifier: null, nowMs: end })).toBeNull();
  });

  it("gives nothing for a proof that does not hold", () => {
    expect(
      ownAppStanding({
        proof: currentDesktopBootstrapToken(secret, NOW),
        launchSecret: secret,
        verifier: verifierOf(OWNER_PROOF),
        nowMs: NOW,
      }),
    ).toBeNull();
  });
});
