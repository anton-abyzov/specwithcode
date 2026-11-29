import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AuthAccessWriteScope, CardAnswerProvenance } from "@specweave-studio/contracts";

import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import {
  type AnswerProvenanceContext,
  type AnswerSession,
  answeredByThread,
  classifyAnswerSession,
  machineLabelFromFleet,
  systemAnswerProvenance,
  UNKNOWN_ANSWER_PROVENANCE,
} from "./answerProvenance.ts";

const THUMBPRINT = "0vC2F1sT6mE8Yt7j3cQk9bZx5uPa4LdR1nWg0HsXyAe";
const KEY = `jkt:${THUMBPRINT}`;
const SHORT_ID = ConnectDeviceTrust.deviceShortIdOfKey(KEY);
const MACHINE_A = "env-machine-a";
const MACHINE_B = "env-machine-b";
const WRITE = [AuthAccessWriteScope];

/** The approved list: each listed key under the name the owner approved. */
const approvedList =
  (...keys: ReadonlyArray<string>) =>
  (key: string) =>
    Effect.succeed(keys.includes(key) ? { name: "Work laptop" } : null);

const context = (overrides: Partial<AnswerProvenanceContext> = {}): AnswerProvenanceContext => ({
  approvedDevice: approvedList(KEY),
  machineLabelOf: machineLabelFromFleet({
    machines: [{ environmentId: MACHINE_A, label: "Desk machine" }],
  }),
  thisMachine: { environmentId: MACHINE_B, label: "Build box" },
  devMode: false,
  ...overrides,
});

const classify = (session: AnswerSession, overrides?: Partial<AnswerProvenanceContext>) =>
  classifyAnswerSession(session, context(overrides));

const ON_B = { machineId: MACHINE_B, machineLabel: "Build box" } as const;
const FROM_A = { machineId: MACHINE_A, machineLabel: "Desk machine" } as const;

/** Sessions default to a device principal (`PairingGrantStore`). */
const session = (subject: string, rest: Partial<AnswerSession> = {}): AnswerSession => ({
  subject,
  scopes: WRITE,
  principal: { kind: "device" },
  clientDeviceType: "desktop",
  arrivedFromThisMachine: false,
  ...rest,
});

/** The app this machine spawned, on a connection straight from this machine. */
const ownApp = session("desktop-bootstrap", { arrivedFromThisMachine: true });

const connect = session("cloud-connect", {
  proofKeyThumbprint: THUMBPRINT,
  clientLabel: "A name the device chose",
  deviceKey: KEY,
});

const phone = (withKey: boolean) =>
  session(`phone-link:${MACHINE_A}:hub-session-1`, {
    ...(withKey ? { proofKeyThumbprint: THUMBPRINT, deviceKey: KEY } : {}),
    clientLabel: "Phone",
    clientDeviceType: "mobile",
  });

const coordinator = (subject: string, environmentId = MACHINE_A) =>
  session(subject, { principal: { kind: "coordinator", environmentId } });

describe("classifyAnswerSession, the AC-02 table", () => {
  it.effect("desktop-bootstrap meeting every isOwnApp condition is the person on the own app", () =>
    Effect.gen(function* () {
      expect(yield* classify(ownApp)).toEqual({ presence: "person", route: "own-app", ...ON_B });
      // A set of scopes reads the same as a list.
      expect(yield* classify({ ...ownApp, scopes: new Set(WRITE) })).toMatchObject({
        presence: "person",
      });
    }),
  );

  it.effect("desktop-bootstrap failing any isOwnApp condition is code from the command line", () =>
    Effect.gen(function* () {
      const failing: ReadonlyArray<[string, AnswerSession]> = [
        // `auth session issue --subject desktop-bootstrap` records a bot.
        ["auth session issue (a bot)", { ...ownApp, clientDeviceType: "bot" }],
        ["no access:write", { ...ownApp, scopes: ["orchestration:read"] }],
        ["not from this machine", { ...ownApp, arrivedFromThisMachine: false }],
        ["bound to a device", { ...ownApp, boundDevice: { key: KEY, approval: "approval-1" } }],
        ["holding a device key", { ...ownApp, deviceKey: KEY }],
      ];
      for (const [label, failed] of failing) {
        expect(yield* classify(failed), label).toEqual({
          presence: "code",
          route: "local-cli",
          ...ON_B,
        });
      }
    }),
  );

  it.effect("an approved Connect device is a person, named by the approved list", () =>
    Effect.gen(function* () {
      expect(yield* classify(connect)).toEqual({
        presence: "person",
        route: "connect-device",
        deviceLabel: "Work laptop",
        deviceShortId: SHORT_ID,
      });
    }),
  );

  it.effect("a Connect device off the list, keyless or acting for another is code", () =>
    Effect.gen(function* () {
      expect(yield* classify(connect, { approvedDevice: approvedList() })).toEqual({
        presence: "code",
        route: "connect-device",
        deviceShortId: SHORT_ID,
      });
      expect(
        yield* classify({ ...connect, boundDevice: { key: KEY, approval: "approval-1" } }),
      ).toMatchObject({ presence: "code", route: "connect-device" });
      const { proofKeyThumbprint: _dropped, deviceKey: _key, ...keyless } = connect;
      expect(yield* classify(keyless)).toEqual({ presence: "code", route: "connect-device" });
    }),
  );

  it.effect("a phone-link session with no coordinator principal and no bot is a person", () =>
    Effect.gen(function* () {
      expect(yield* classify(phone(true))).toEqual({
        presence: "person",
        route: "phone",
        deviceLabel: "Work laptop",
        deviceShortId: SHORT_ID,
      });
      // A hub-linked phone without a key of its own: no iOS change needed (D-03 withdrawn).
      const keyless = phone(false);
      expect(yield* classify(keyless)).toEqual({
        presence: "person",
        route: "phone",
        deviceShortId: ConnectDeviceTrust.deviceShortIdOfKey(`link:${keyless.subject}`),
      });
      // The name comes from the approved list, never the name the phone gave itself.
      expect(yield* classify(phone(true), { approvedDevice: approvedList() })).toEqual({
        presence: "person",
        route: "phone",
        deviceShortId: SHORT_ID,
      });
    }),
  );

  it.effect("a phone-link session that is a bot is code", () =>
    Effect.gen(function* () {
      expect(yield* classify({ ...phone(true), clientDeviceType: "bot" })).toEqual({
        presence: "code",
        route: "local-cli",
        ...ON_B,
      });
    }),
  );

  it.effect("a window paired on this machine with a one-time code is a person", () =>
    Effect.gen(function* () {
      expect(yield* classify(session("one-time-token"))).toEqual({
        presence: "person",
        route: "paired-window",
        ...ON_B,
      });
      expect(yield* classify(session("one-time-token", { clientDeviceType: "bot" }))).toMatchObject(
        { presence: "code", route: "local-cli" },
      );
    }),
  );

  it.effect("a browser or phone signed in by a code the owner approved here is a person", () =>
    Effect.gen(function* () {
      // `deviceSignInHttp.ts` mints it; only a machine-owner session may approve.
      expect(yield* classify(session("device-approval"))).toEqual({
        presence: "person",
        route: "paired-window",
        ...ON_B,
      });
      expect(
        yield* classify(session("device-approval", { clientDeviceType: "bot" })),
      ).toMatchObject({ presence: "code", route: "local-cli" });
      // Another machine's credential can never hold one as a person.
      expect(yield* classify(coordinator("device-approval"))).toMatchObject({
        presence: "code",
        route: "fleet-window",
      });
    }),
  );

  it.effect("the default {kind:device} principal is not a coordinator", () =>
    Effect.gen(function* () {
      for (const subject of ["desktop-bootstrap", "one-time-token", "device-approval"]) {
        const outcome = yield* classify(
          session(subject, { principal: { kind: "device" }, arrivedFromThisMachine: true }),
        );
        expect(outcome.presence, subject).toBe("person");
        expect(outcome.route).not.toBe("fleet-window");
      }
    }),
  );

  it.effect("another machine's management key is code, named after that machine", () =>
    Effect.gen(function* () {
      expect(yield* classify(coordinator("fleet-invitation"))).toEqual({
        presence: "code",
        route: "management-key",
        ...FROM_A,
      });
      // A management key from before principals records no machine.
      expect(yield* classify(session("fleet-invitation", { principal: undefined }))).toEqual({
        presence: "code",
        route: "management-key",
      });
    }),
  );

  it.effect("a machine this one has no name for is given by its id alone", () =>
    Effect.gen(function* () {
      expect(yield* classify(coordinator("fleet-invitation", "env-unlisted"))).toEqual({
        presence: "code",
        route: "management-key",
        machineId: "env-unlisted",
      });
      expect(
        yield* classify(coordinator("fleet-invitation"), { machineLabelOf: undefined }),
      ).toEqual({ presence: "code", route: "management-key", machineId: MACHINE_A });
    }),
  );

  it.effect("a coordinator on one-time-token, a fleet-paired tailnet window, is code", () =>
    Effect.gen(function* () {
      expect(yield* classify(coordinator("one-time-token"))).toEqual({
        presence: "code",
        route: "fleet-window",
        ...FROM_A,
      });
    }),
  );

  it.effect("a coordinator principal on any other subject is code from a fleet window", () =>
    Effect.gen(function* () {
      for (const subject of [
        "desktop-bootstrap",
        "cloud-connect",
        `phone-link:${MACHINE_A}:hub-session-1`,
        "reusable-dev-token",
        "local-cli-owner",
        "fleet-invitation-redeem:30",
        "something-new",
      ]) {
        expect(
          yield* classify(
            {
              ...coordinator(subject),
              proofKeyThumbprint: THUMBPRINT,
              deviceKey: KEY,
              arrivedFromThisMachine: true,
            },
            { devMode: true },
          ),
          subject,
        ).toEqual({ presence: "code", route: "fleet-window", ...FROM_A });
      }
    }),
  );

  it.effect("a worker grant is code from its machine; an outside MCP client is code", () =>
    Effect.gen(function* () {
      expect(yield* classify(coordinator("mcp-client"))).toEqual({
        presence: "code",
        route: "worker-grant",
        ...FROM_A,
      });
      expect(
        yield* classify(session("mcp-client", { principal: undefined, clientDeviceType: "bot" })),
      ).toEqual({ presence: "code", route: "mcp-client" });
    }),
  );

  it.effect("the command line's sessions, any bot and the startup link are code here", () =>
    Effect.gen(function* () {
      for (const subject of [
        "local-cli-owner",
        "local-cli-credential",
        "cli-issued-session",
        "administrative-bootstrap",
      ]) {
        for (const clientDeviceType of ["desktop", "bot"]) {
          expect(
            yield* classify(session(subject, { clientDeviceType, arrivedFromThisMachine: true })),
            `${subject} ${clientDeviceType}`,
          ).toEqual({ presence: "code", route: "local-cli", ...ON_B });
        }
      }
      // A bot is code whatever subject it borrows.
      for (const subject of ["cloud-connect", "reusable-dev-token", "something-new"]) {
        expect(
          yield* classify({ ...connect, subject, clientDeviceType: "bot" }, { devMode: true }),
          subject,
        ).toEqual({ presence: "code", route: "local-cli", ...ON_B });
      }
    }),
  );

  it.effect("the dev token is the person on the own app in dev mode only", () =>
    Effect.gen(function* () {
      for (const subject of ["reusable-dev-token", "reusable-dev-token-child"]) {
        expect(yield* classify(session(subject), { devMode: true })).toEqual({
          presence: "person",
          route: "own-app",
          ...ON_B,
        });
        expect(yield* classify(session(subject))).toEqual({
          presence: "code",
          route: "unknown",
          ...ON_B,
        });
        expect(
          yield* classify(session(subject, { deviceKey: KEY }), { devMode: true }),
        ).toMatchObject({ presence: "code" });
      }
    }),
  );

  it.effect("any other or unknown subject is code", () =>
    Effect.gen(function* () {
      for (const subject of ["managed-relay-bootstrap", "something-new", ""]) {
        expect(yield* classify(session(subject, { arrivedFromThisMachine: true }))).toEqual({
          presence: "code",
          route: "unknown",
        });
      }
    }),
  );

  it.effect("no client field can raise presence", () =>
    Effect.gen(function* () {
      const forged = {
        ...session("managed-relay-bootstrap"),
        clientLabel: "desktop-bootstrap",
        answeredByThreadId: undefined,
        answeredBy: { presence: "person", route: "own-app" },
        presence: "person",
        route: "own-app",
      } as unknown as AnswerSession;
      expect(yield* classify(forged)).toEqual({ presence: "code", route: "unknown" });
      // A forged field on a coordinator session leaves it code.
      const forgedCoordinator = {
        ...coordinator("one-time-token"),
        answeredBy: { presence: "person" },
      } as unknown as AnswerSession;
      expect(yield* classify(forgedCoordinator)).toMatchObject({ presence: "code" });
    }),
  );
});

describe("provenance helpers", () => {
  it("an agent's answer is code with its thread, whatever session carried it", () => {
    expect(answeredByThread({ presence: "person", route: "own-app", ...ON_B }, "thread-1")).toEqual(
      { presence: "code", route: "own-app", ...ON_B, threadId: "thread-1" },
    );
    expect(answeredByThread(systemAnswerProvenance(), "thread-2")).toMatchObject({
      presence: "code",
      threadId: "thread-2",
    });
  });

  it("the app's own responders are system on this machine; missing provenance is code", () => {
    expect(systemAnswerProvenance({ environmentId: MACHINE_B, label: " Build box " })).toEqual({
      presence: "system",
      route: "server",
      ...ON_B,
    });
    expect(UNKNOWN_ANSWER_PROVENANCE).toEqual({ presence: "code", route: "unknown" });
  });

  it.effect("drops blank machine names and shortens runaway ones", () =>
    Effect.gen(function* () {
      const fleet = machineLabelFromFleet({
        machines: [
          { environmentId: "blank", label: "   " },
          { environmentId: "long", label: "x".repeat(500) },
        ],
      });
      expect(yield* fleet("blank")).toBeUndefined();
      expect((yield* fleet("long"))?.length).toBe(120);
      expect(yield* machineLabelFromFleet(null)("long")).toBeUndefined();
    }),
  );

  it("the contract needs presence and decodes every route", () => {
    const decode = Schema.decodeUnknownSync(CardAnswerProvenance);
    expect(decode({ presence: "person", route: "phone", deviceShortId: "AB12" })).toEqual({
      presence: "person",
      route: "phone",
      deviceShortId: "AB12",
    });
    for (const route of [
      "own-app",
      "paired-window",
      "connect-device",
      "phone",
      "fleet-window",
      "worker-grant",
      "management-key",
      "local-cli",
      "mcp-client",
      "server",
      "unknown",
    ]) {
      expect(decode({ presence: "code", route }).route).toBe(route);
    }
    expect(decode({ presence: "system" })).toEqual({ presence: "system" });
    expect(() => decode({ route: "own-app" })).toThrow();
    expect(() => decode({ presence: "owner" })).toThrow();
    expect(() => decode({ presence: "code", route: "elsewhere" })).toThrow();
  });
});
