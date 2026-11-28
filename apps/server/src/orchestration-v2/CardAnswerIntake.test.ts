import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { AuthAccessWriteScope } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { AnswerSession } from "../auth/answerProvenance.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import { layerNamingRecords, writeFleetList } from "../fleet/linkedMachineNames.testkit.ts";
import { makeAnswerProvenanceResolver } from "./CardAnswerIntake.ts";

const THUMBPRINT = "0vC2F1sT6mE8Yt7j3cQk9bZx5uPa4LdR1nWg0HsXyAe";
const KEY = `jkt:${THUMBPRINT}`;
const MACHINE_A = "env-machine-a";

const layerResolverTest = layerNamingRecords().pipe(
  Layer.provideMerge(ServerEnvironment.layerIdentity),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "studio-card-answer-" })),
  Layer.provideMerge(NodeServices.layer),
);

type SessionFacts = Omit<AnswerSession, "arrivedFromThisMachine">;

const session = (subject: string, rest: Partial<SessionFacts> = {}): SessionFacts => ({
  subject,
  scopes: [AuthAccessWriteScope],
  principal: { kind: "device" },
  clientDeviceType: "desktop",
  ...rest,
});

/** This machine and machine A, as this machine's own fleet list names them. */
const nameMachines = Effect.gen(function* () {
  const here = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  writeFleetList((yield* ServerConfig.ServerConfig).baseDir, [
    { id: "here", label: "Build box", environmentId: here },
    { id: "desk", label: "Desk machine", environmentId: MACHINE_A },
  ]);
  return here;
});

it.effect("the app counts as a person only on a connection straight from this machine", () =>
  Effect.gen(function* () {
    const here = yield* nameMachines;
    const answeredBy = yield* makeAnswerProvenanceResolver;
    const app = session("desktop-bootstrap");
    expect(yield* answeredBy(app, true)).toEqual({
      presence: "person",
      route: "own-app",
      machineId: here,
      machineLabel: "Build box",
    });
    expect(yield* answeredBy(app, false)).toMatchObject({
      presence: "code",
      route: "local-cli",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);

it.effect("another machine's credential is code, named as this machine's fleet list names it", () =>
  Effect.gen(function* () {
    yield* nameMachines;
    const answeredBy = yield* makeAnswerProvenanceResolver;
    const window = session("one-time-token", {
      principal: { kind: "coordinator", environmentId: MACHINE_A },
    });
    expect(yield* answeredBy(window, true)).toEqual({
      presence: "code",
      route: "fleet-window",
      machineId: MACHINE_A,
      machineLabel: "Desk machine",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);

it.effect("the dev token is code outside dev mode", () =>
  Effect.gen(function* () {
    yield* nameMachines;
    const answeredBy = yield* makeAnswerProvenanceResolver;
    expect(yield* answeredBy(session("reusable-dev-token"), true)).toMatchObject({
      presence: "code",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);

it.effect("a Connect device reads the approved list in context, on every answer", () =>
  Effect.gen(function* () {
    yield* nameMachines;
    let listed = true;
    const trust: ConnectDeviceTrust.ConnectDeviceTrustShape = {
      ...(yield* ConnectDeviceTrust.ConnectDeviceTrust),
      snapshot: Effect.sync(
        () =>
          ({
            health: "ok",
            devices: listed ? [{ key: KEY, label: "Work laptop", shortId: "" }] : [],
          }) as unknown as ConnectDeviceTrust.TrustSnapshot,
      ),
    };
    const answeredBy = yield* makeAnswerProvenanceResolver.pipe(
      Effect.provideService(ConnectDeviceTrust.ConnectDeviceTrust, trust),
    );
    const device = session("cloud-connect", { proofKeyThumbprint: THUMBPRINT, deviceKey: KEY });
    expect(yield* answeredBy(device, false)).toMatchObject({
      presence: "person",
      route: "connect-device",
      deviceLabel: "Work laptop",
    });
    // Removed from the list while its socket stays open: no longer a person.
    listed = false;
    expect(yield* answeredBy(device, false)).toMatchObject({
      presence: "code",
      route: "connect-device",
    });
  }).pipe(Effect.provide(layerResolverTest)),
);
