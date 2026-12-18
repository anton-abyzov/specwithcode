import { ManagedRelay } from "@specweave-studio/client-runtime/relay";
import {
  environmentEndpointUrl,
  executeAuthenticatedEnvironmentHttpRequest,
  RemoteEnvironmentAuthorization,
} from "@specweave-studio/client-runtime/studio";
import type { PreparedConnection } from "@specweave-studio/client-runtime/connection";
import type { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import type {
  StudioFleetAddInput,
  StudioFleetInviteInput,
  StudioFleetRemoteWorkersResult,
  StudioFleetWorkersAccountJoinInput,
  StudioFleetWorkersAllowInput,
  StudioFleetWorkersIncomingInput,
  StudioWorkGrantUpdateInput,
} from "@specweave-studio/contracts/studioFleet";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Option from "effect/Option";

import { makeRemoteWorkerRequests } from "./remoteWorkerRequests";

export function requestFleet(prepared: PreparedConnection) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "GET",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet"),
      timeoutMs: 10000,
      request: ({ client, headers }) => client.fleet({ headers }),
    });
  });
}
/** This machine's release run records, newest first (the Releases view). */
export function requestReleaseRuns(prepared: PreparedConnection) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "GET",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/releases"),
      timeoutMs: 10000,
      request: ({ client, headers }) => client.releaseRuns({ headers }),
    });
  });
}
export function requestFleetPairing(prepared: PreparedConnection, id: string) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/connect"),
      timeoutMs: 15000,
      request: ({ client, headers }) => client.connectFleet({ headers, payload: { id } }),
    });
  });
}
/** Saves the machine an invitation names in this server's private machine list. */
export function requestFleetAdd(prepared: PreparedConnection, input: StudioFleetAddInput) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/machines"),
      // Longer than the server's own budget: giving up early hides its answer
      // after the one-time line may already be spent.
      timeoutMs: 30000,
      request: ({ client, headers }) => client.addFleetMachine({ headers, payload: input }),
    });
  });
}
/**
 * Publishes this server on its Tailscale name and makes an invitation for
 * another machine. Publishing can wait for Tailscale certificates.
 */
export function requestFleetInvite(prepared: PreparedConnection, input: StudioFleetInviteInput) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/invite"),
      timeoutMs: 45000,
      request: ({ client, headers }) => client.inviteFleetMachine({ headers, payload: input }),
    });
  });
}
/** Whether Tailscale on this server's machine is installed, signed in and running. */
export function requestFleetTailscale(prepared: PreparedConnection) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "GET",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/tailscale"),
      timeoutMs: 10000,
      request: ({ client, headers }) => client.fleetTailscale({ headers }),
    });
  });
}
/** Starts the Tailscale app and `tailscale up` there; answers with the sign-in page. */
export function requestFleetTailscaleSignIn(prepared: PreparedConnection) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/tailscale/sign-in"),
      timeoutMs: 45000,
      request: ({ client, headers }) => client.signInFleetTailscale({ headers, payload: {} }),
    });
  });
}
/** Lets this server start workers on a fleet machine; the grant stays on the server. */
export function requestFleetWorkersAllow(
  prepared: PreparedConnection,
  input: StudioFleetWorkersAllowInput,
) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/workers/allow"),
      timeoutMs: 30000,
      request: ({ client, headers }) => client.allowFleetWorkers({ headers, payload: input }),
    });
  });
}
/**
 * Approves a device code on a fleet machine with no screen (1724): this server
 * forwards the code there with its own fleet key.
 */
export function requestApproveDeviceOnFleetMachine(
  prepared: PreparedConnection,
  input: { readonly machineId: string; readonly code: string },
) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/devices/approve"),
      // The server allows that machine 15 seconds.
      timeoutMs: 25000,
      request: ({ client, headers }) =>
        client.approveDeviceOnFleetMachine({ headers, payload: input }),
    });
  });
}
/**
 * Lets a fleet machine run workers on this server: this server invites it and
 * asks it to add and allow this one, with the management token it holds there.
 */
export function requestFleetWorkersIncoming(
  prepared: PreparedConnection,
  input: StudioFleetWorkersIncomingInput,
) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/workers/incoming"),
      // The other machine checks this one's address and redeems the line first.
      timeoutMs: 90000,
      request: ({ client, headers }) =>
        client.allowIncomingFleetWorkers({ headers, payload: input }),
    });
  });
}
/**
 * Hands another machine of the same Persi Connect account this
 * machine's line: it adds this machine and lets its own agents work here.
 */
export function requestFleetWorkersAccountJoin(
  prepared: PreparedConnection,
  input: StudioFleetWorkersAccountJoinInput,
) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/workers/account-join"),
      // That machine checks this one's address and redeems the line first.
      timeoutMs: 90000,
      request: ({ client, headers }) => client.accountJoinFleetWorkers({ headers, payload: input }),
    });
  });
}
export function requestFleetWorkersStop(prepared: PreparedConnection, id: string) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/workers/stop"),
      timeoutMs: 15000,
      request: ({ client, headers }) => client.stopFleetWorkers({ headers, payload: { id } }),
    });
  });
}
function fetchRemoteWorkers(
  prepared: PreparedConnection,
  signer: Option.Option<ManagedRelay.ManagedRelayDpopSigner["Service"]>,
  remoteAuthorization: Option.Option<RemoteEnvironmentAuthorization["Service"]>,
  projectIds: ReadonlyArray<ProjectId>,
) {
  const [projectId, ...additionalIds] = projectIds;
  return executeAuthenticatedEnvironmentHttpRequest({
    prepared,
    signer,
    remoteAuthorization,
    group: "studioFleet",
    method: "GET",
    // DPoP binds the path, not the query.
    url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/remote-workers"),
    timeoutMs: 10000,
    request: ({ client, headers }) =>
      client.remoteWorkers({
        headers,
        query: {
          projectId: projectId!,
          ...(additionalIds.length ? { projectIds: additionalIds } : {}),
        },
      }),
  });
}

type RemoteWorkerError = Effect.Error<ReturnType<typeof fetchRemoteWorkers>>;
const remoteWorkerRequests = makeRemoteWorkerRequests<RemoteWorkerError>();

/** Workers this server started on other machines for one project. */
export function requestRemoteWorkers(prepared: PreparedConnection, projectId: ProjectId) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    const context = yield* Effect.context<Effect.Services<ReturnType<typeof fetchRemoteWorkers>>>();
    return yield* Effect.callback<StudioFleetRemoteWorkersResult, RemoteWorkerError>((resume) => {
      const cancel = remoteWorkerRequests.enqueue(
        prepared,
        projectId,
        (ids) =>
          Effect.runPromiseExitWith(context)(
            fetchRemoteWorkers(prepared, signer, remoteAuthorization, ids),
          ),
        (result) =>
          resume(
            Exit.isSuccess(result) ? Effect.succeed(result.value) : Effect.failCause(result.cause),
          ),
      );
      return Effect.sync(cancel);
    });
  });
}
/** Stops following a paused_auth remote worker so its card no longer pins as active. */
export function requestDismissRemoteWorker(prepared: PreparedConnection, id: string) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/remote-workers/dismiss"),
      timeoutMs: 15000,
      request: ({ client, headers }) => client.dismissRemoteWorker({ headers, payload: { id } }),
    });
  });
}
/**
 * Removes a machine from this server's list and gives up what this server
 * holds there: its worker grant and the management token from the invitation.
 */
export function requestFleetRemove(prepared: PreparedConnection, id: string) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/machines/remove"),
      timeoutMs: 30000,
      request: ({ client, headers }) => client.removeFleetMachine({ headers, payload: { id } }),
    });
  });
}
/** Coordinator machines that may run work on this server's machine, and what they may use. */
export function requestWorkGrants(prepared: PreparedConnection) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "GET",
      url: (base) => environmentEndpointUrl(base, "/api/studio/fleet/work-grants"),
      timeoutMs: 10000,
      request: ({ client, headers }) => client.workGrants({ headers }),
    });
  });
}
export function requestWorkGrantChange(
  prepared: PreparedConnection,
  change:
    | { readonly action: "update"; readonly input: StudioWorkGrantUpdateInput }
    | {
        readonly action: "revoke" | "restore";
        readonly input: { readonly coordinatorEnvironmentId: EnvironmentId };
      },
) {
  return Effect.gen(function* () {
    const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
    const remoteAuthorization = yield* Effect.serviceOption(RemoteEnvironmentAuthorization);
    return yield* executeAuthenticatedEnvironmentHttpRequest({
      prepared,
      signer,
      remoteAuthorization,
      group: "studioFleet",
      method: "POST",
      url: (base) => environmentEndpointUrl(base, `/api/studio/fleet/work-grants/${change.action}`),
      timeoutMs: 15000,
      request: ({ client, headers }) =>
        change.action === "update"
          ? client.updateWorkGrant({ headers, payload: change.input })
          : change.action === "revoke"
            ? client.revokeWorkGrant({ headers, payload: change.input })
            : client.restoreWorkGrant({ headers, payload: change.input }),
    });
  });
}
