/**
 * The two requests that let a machine name an approved device as one of the
 * owner's machines (`windowVouch.ts`):
 *
 * - `POST CONNECT_WINDOW_VOUCH_PATH`, on a window's own machine: signs "this
 *   window is mine" with the machine's fleet proof key. Only this machine's
 *   own app, on a request that came straight from this machine, may ask
 *   (`isOwnApp`): no Connect, phone, worker or MCP session.
 * - `POST CONNECT_MACHINE_LINK_PATH`, on the machine that lists the device:
 *   takes such a vouch from the device itself and, when every check holds,
 *   notes on the approved list which machine the device belongs to.
 *
 * Neither changes who may do anything. A refused vouch is answered like one
 * that changed nothing (`{ linked: false }`), with the reason in the log only:
 * a client that reads a refusal as a failed sign-in would renew its credential
 * and then leave this machine alone for minutes.
 */
import {
  CONNECT_MACHINE_LINK_PATH,
  CONNECT_WINDOW_VOUCH_PATH,
} from "@specweave-studio/contracts/connectDevices";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { approvedNameFrom, isOwnApp, personDeviceOf } from "../auth/personDevice.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ConnectDeviceTrust from "./ConnectDeviceTrust.ts";
import { readFleetProofKey } from "./fleetProofKey.ts";
import { makeLinkedMachineResolver } from "./linkedMachineNames.ts";
import {
  signWindowVouch,
  verifyWindowVouch,
  WINDOW_VOUCH_MAX_LENGTH,
  windowVouchRequest,
  workerSessionVouchesFor,
} from "./windowVouch.ts";
import { workerClientName } from "./workerGrantMint.ts";

const MAX_BODY_BYTES = 4096;
const NO_STORE = { "cache-control": "no-store" } as const;

const answer = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: NO_STORE });

const readBody = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
    Effect.option,
  );
});

const nowSeconds = Clock.currentTimeMillis.pipe(Effect.map((ms) => Math.floor(ms / 1000)));

/** The signing half, on a window's own machine. */
export const vouchRouteLayer = HttpRouter.add(
  "POST",
  CONNECT_WINDOW_VOUCH_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
    if (Option.isNone(session)) return answer({ error: "unauthorized" }, 401);
    const refuse = (reason: string) =>
      Effect.logInfo("Did not vouch for a window.", { reason }).pipe(
        Effect.as(answer({ vouch: null })),
      );
    if (!isOwnApp(session.value, request)) return yield* refuse("not_this_machines_app");
    const asked = windowVouchRequest(Option.getOrNull(yield* readBody));
    if (asked === null) return yield* refuse("malformed");
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const iss = yield* environment.getEnvironmentId;
    if (asked.aud === iss) return yield* refuse("own_machine");
    const config = yield* ServerConfig.ServerConfig;
    // Never made here: a machine with no fleet key has nothing another machine could check.
    const key = yield* Effect.tryPromise(() => readFleetProofKey(config.baseDir)).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (key === null) return yield* refuse("no_fleet_key");
    const nowEpochSeconds = yield* nowSeconds;
    const vouch = yield* Effect.try(() =>
      signWindowVouch({ key, ...asked, iss, nowEpochSeconds }),
    ).pipe(Effect.orElseSucceed(() => null));
    if (vouch === null) return yield* refuse("could_not_sign");
    return answer({ vouch });
  }),
);

/** The checking half, on the machine that lists the device. */
export const linkRouteLayer = HttpRouter.add(
  "POST",
  CONNECT_MACHINE_LINK_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
    if (Option.isNone(session)) return answer({ error: "unauthorized" }, 401);
    const refuse = (reason: string, device?: string) =>
      Effect.logInfo("Did not link a device to a machine.", {
        reason,
        ...(device === undefined ? {} : { device }),
      }).pipe(Effect.as(answer({ linked: false })));

    // The device itself hands the vouch over: a person's approved device, by its own key.
    const trust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
    const caller = yield* personDeviceOf(session.value, approvedNameFrom(trust));
    if ("refusal" in caller) return yield* refuse(caller.refusal);
    const device = caller.device;

    const body = Option.getOrNull(yield* readBody);
    const vouch =
      typeof body === "object" && body !== null ? (body as { vouch?: unknown }).vouch : undefined;
    if (typeof vouch !== "string" || vouch.length > WINDOW_VOUCH_MAX_LENGTH)
      return yield* refuse("malformed", device.shortId);

    const environment = yield* ServerEnvironment.ServerEnvironment;
    const verified = verifyWindowVouch({
      vouch,
      environmentId: yield* environment.getEnvironmentId,
      window: device.thumbprint,
      nowEpochSeconds: yield* nowSeconds,
    });
    if ("refusal" in verified) return yield* refuse(verified.refusal, device.shortId);

    // The machine that signed must be one this machine's own records name.
    const machines = yield* makeLinkedMachineResolver;
    if ((yield* machines.resolve(verified.iss)) === null)
      return yield* refuse("unknown_machine", device.shortId);

    // And the key that signed must be that machine's: the one a worker grant it
    // holds here is bound to, on a session that is still live.
    const sessions = yield* SessionStore.SessionStore;
    const expected = {
      workerSubject: EnvironmentAuth.MCP_CLIENT_SUBJECT,
      workerLabel: workerClientName(verified.iss),
      iss: verified.iss,
      keyThumbprint: verified.keyThumbprint,
    };
    const live = yield* sessions.listActive().pipe(Effect.orElseSucceed(() => []));
    let vouched = false;
    for (const candidate of live) {
      if (candidate.subject !== expected.workerSubject) continue;
      if (candidate.client.label !== expected.workerLabel) continue;
      const binding = yield* sessions
        .readProofKeyBinding(candidate.sessionId)
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isNone(binding)) continue;
      vouched = workerSessionVouchesFor(
        {
          subject: binding.value.subject,
          label: candidate.client.label,
          proofKeyThumbprint: binding.value.proofKeyThumbprint,
          principal: candidate.principal,
        },
        expected,
      );
      if (vouched) break;
    }
    if (!vouched) return yield* refuse("not_that_machines_key", device.shortId);

    if (!(yield* trust.linkMachine(device.key, verified.iss)))
      return yield* refuse("not_kept", device.shortId);
    yield* Effect.logInfo("Linked an approved device to one of this owner's machines.", {
      device: device.shortId,
    });
    return answer({ linked: true });
  }),
);

export const routeLayer = Layer.mergeAll(vouchRouteLayer, linkRouteLayer);
