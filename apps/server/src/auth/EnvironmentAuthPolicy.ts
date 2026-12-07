import {
  AuthEnvironmentMaintainScope,
  AuthVoiceConverseScope,
  type AuthEnvironmentScope,
  type ServerAuthDescriptor,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { isRemoteReachableHost, resolveSessionCookieName } from "./utils.ts";

/** A normal DPoP (phone) session: renewed through the relay every hour. */
export const DPOP_SESSION_TTL = Duration.hours(1);
/**
 * A locked phone's voice login (1690 D-09): a session that holds only
 * `voice:converse` lasts 7 days, because a locked phone cannot renew through
 * the relay. Removing the phone still ends it at once (revocation by key).
 */
export const VOICE_SESSION_TTL = Duration.days(7);

/** A session that holds `voice:converse` and nothing else (1690 D-09). */
export const isVoiceOnlyScopes = (scopes: ReadonlyArray<string>): boolean =>
  scopes.length > 0 && scopes.every((scope) => scope === AuthVoiceConverseScope);

export const dpopSessionTtl = (scopes: ReadonlyArray<AuthEnvironmentScope>): Duration.Duration =>
  isVoiceOnlyScopes(scopes) ? VOICE_SESSION_TTL : DPOP_SESSION_TTL;

export class EnvironmentAuthPolicy extends Context.Service<
  EnvironmentAuthPolicy,
  {
    readonly getDescriptor: () => Effect.Effect<ServerAuthDescriptor>;
  }
>()("specweave-studio/auth/EnvironmentAuthPolicy") {}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const isRemoteReachable = isRemoteReachableHost(config.host);

  const policy =
    config.mode === "desktop"
      ? isRemoteReachable
        ? "remote-reachable"
        : "desktop-managed-local"
      : isRemoteReachable
        ? "remote-reachable"
        : "loopback-browser";

  const bootstrapMethods: ServerAuthDescriptor["bootstrapMethods"] =
    policy === "desktop-managed-local"
      ? ["desktop-bootstrap"]
      : config.mode === "desktop" && policy === "remote-reachable"
        ? ["desktop-bootstrap", "one-time-token"]
        : ["one-time-token"];

  const descriptor: ServerAuthDescriptor = {
    policy,
    bootstrapMethods,
    sessionMethods: ["browser-session-cookie", "bearer-access-token", "dpop-access-token"],
    serverUpdateScope: AuthEnvironmentMaintainScope,
    sessionCookieName: resolveSessionCookieName({
      mode: config.mode,
      port: config.port,
      host: config.host,
      instanceKey: config.stateDir,
      environmentId: yield* serverEnvironment.getEnvironmentId,
      development: config.devUrl !== undefined,
    }),
  };

  return EnvironmentAuthPolicy.of({
    getDescriptor: () =>
      Effect.succeed(descriptor).pipe(Effect.withSpan("EnvironmentAuthPolicy.getDescriptor")),
  });
});

export const layer = Layer.effect(EnvironmentAuthPolicy, make);
