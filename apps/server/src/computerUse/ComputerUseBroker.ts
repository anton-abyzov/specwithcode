import {
  COMPUTER_USE_PERMISSION_WAIT_MS,
  type ComputerUseAction,
  type ComputerUseActionResult,
  ComputerUseHostError,
  type ComputerUseHostEvent,
  type ComputerUseHostInput,
  type ComputerUseRespondInput,
  ComputerUseToolError,
  computerUseUnsupportedPlatformReason,
  isComputerUseSupportedHostPlatform,
  WS_METHODS,
  WsComputerUseRpcGroup,
} from "@specweave-studio/contracts";
import { teamRulesToolRefusal } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../teamRules/TeamRules.ts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";

/**
 * Routes agents' `computer_*` actions to the desktop app on this machine.
 *
 * The desktop app subscribes to `computerUse.host` and performs each request
 * natively, so the operating system attributes screen capture and input to
 * the app the user granted permissions to, not to this background service.
 * The newest host on a supported platform wins; one action runs at a time
 * because there is only one pointer and one keyboard. A desktop app on a
 * platform without computer use still connects, so agents learn the real
 * reason instead of being told the app is closed.
 */
export class ComputerUseBroker extends Context.Service<
  ComputerUseBroker,
  {
    readonly host: (input: ComputerUseHostInput) => Stream.Stream<ComputerUseHostEvent>;
    readonly respond: (input: ComputerUseRespondInput) => Effect.Effect<void, ComputerUseHostError>;
    readonly invoke: (
      action: ComputerUseAction,
      options?: { readonly threadId?: string },
    ) => Effect.Effect<ComputerUseActionResult, ComputerUseToolError>;
    /** Whether a desktop app that can perform actions is connected. */
    readonly hasHost: Effect.Effect<boolean>;
    /**
     * Whether the desktop app actions go to checks bundle ids at the moment of
     * input (its status declares `bundleIdChecks`); asks it once per connection.
     */
    readonly bundleIdChecks: Effect.Effect<boolean, ComputerUseToolError>;
  }
>()("specweave-studio/computerUse/ComputerUseBroker") {}

/** What the agent is told when no desktop app is hosting. */
export const NO_HOST_REASON =
  "The Persi desktop app is not open on this machine, so there is no desktop to control. Ask the user to open the Persi app on this computer, then try again.";

/** What the agent is told when the desktop app is too old to check bundle ids (1973 AC-04). */
export const BUNDLE_ID_CHECKS_REASON =
  "The Persi app on this Mac is out of date: it cannot check which app input reaches by bundle id, so nothing was sent. Ask the user to update Persi on this Mac, then try again.";

/**
 * Actions that name a bundle id the host must check: an older host would
 * drop the field and act by name, so they go only to a host that declared
 * `bundleIdChecks`. A settings-pane open is among them: it was allowed as
 * System Settings by bundle id, which only such a host reports.
 */
export function carriesBundleId(action: ComputerUseAction): boolean {
  switch (action.kind) {
    case "appWindow":
      return true;
    case "open":
      return action.bundleId !== undefined || action.url !== undefined;
    case "screenshot":
      return action.expectedBundleId !== undefined;
    case "drag":
      return action.expectedBundleId !== undefined || action.toBundleId !== undefined;
    case "click":
    case "move":
    case "scroll":
    case "type":
    case "key":
      return action.expectedBundleId !== undefined;
    default:
      return false;
  }
}

const ACTION_TIMEOUT_MS: Record<ComputerUseAction["kind"], number> = {
  status: 10_000,
  screenshot: 20_000,
  click: 10_000,
  move: 10_000,
  drag: 15_000,
  scroll: 10_000,
  type: 30_000,
  key: 15_000,
  open: 30_000,
  appInfo: 15_000,
  appAt: 10_000,
  appWindow: 10_000,
};

interface Host {
  readonly id: string;
  readonly label: string;
  readonly platform: string;
  readonly queue: Queue.Queue<ComputerUseHostEvent>;
  /** What this connection's status said about bundle id checks; unknown until it is asked. */
  bundleIdChecks?: boolean;
}

interface Pending {
  readonly hostId: string;
  readonly deferred: Deferred.Deferred<ComputerUseActionResult, ComputerUseToolError>;
}

export const make = Effect.gen(function* () {
  const hosts: Array<Host> = [];
  const pending = new Map<string, Pending>();
  const turn = yield* Semaphore.make(1);
  let sequence = 0;

  const failPendingFor = (hostId: string, reason: string) =>
    Effect.forEach(
      Array.from(pending.entries()).filter(([, entry]) => entry.hostId === hostId),
      ([requestId, entry]) => {
        pending.delete(requestId);
        return Deferred.fail(entry.deferred, new ComputerUseToolError({ reason }));
      },
      { discard: true },
    );

  const host = (input: ComputerUseHostInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<ComputerUseHostEvent>();
        const id = `computer-host-${++sequence}`;
        hosts.push({ id, label: input.label, platform: input.platform, queue });
        yield* Effect.logInfo("Computer use host connected", {
          hostId: id,
          label: input.label,
          platform: input.platform,
        });
        yield* Queue.offer(queue, { type: "connected", hostId: id });
        const release = Effect.suspend(() => {
          const index = hosts.findIndex((entry) => entry.id === id);
          if (index !== -1) hosts.splice(index, 1);
          return failPendingFor(
            id,
            "The Persi desktop app disconnected before it finished the action.",
          ).pipe(
            Effect.andThen(Queue.shutdown(queue)),
            Effect.andThen(Effect.logInfo("Computer use host disconnected", { hostId: id })),
          );
        });
        return Stream.fromQueue(queue).pipe(Stream.ensuring(release));
      }),
    );

  const respond = (input: ComputerUseRespondInput) =>
    Effect.gen(function* () {
      const entry = pending.get(input.requestId);
      if (entry === undefined || entry.hostId !== input.hostId) {
        return yield* new ComputerUseHostError({ reason: "No such computer use request." });
      }
      pending.delete(input.requestId);
      if (input.result !== undefined && input.error === undefined) {
        yield* Deferred.succeed(entry.deferred, input.result);
      } else {
        yield* Deferred.fail(
          entry.deferred,
          new ComputerUseToolError({
            reason: input.error ?? "The desktop app returned no result.",
          }),
        );
      }
    });

  /** The newest host that can perform actions; one turn holds it until its action ends. */
  const currentHost = Effect.gen(function* () {
    const refused = teamRulesToolRefusal(yield* currentTeamRules, "computerUse");
    if (refused !== null) return yield* new ComputerUseToolError({ reason: refused.message });
    const target = hosts.findLast((entry) => isComputerUseSupportedHostPlatform(entry.platform));
    if (target === undefined) {
      const unsupported = hosts.at(-1);
      return yield* new ComputerUseToolError({
        reason:
          unsupported === undefined
            ? NO_HOST_REASON
            : `${computerUseUnsupportedPlatformReason(unsupported.platform)} The desktop app is open on this machine, but it cannot take screenshots or control the mouse and keyboard here.`,
      });
    }
    return target;
  });

  /** Sends one action to this host and waits for its answer; a status answer records its bundle id checks. */
  const dispatch = (target: Host, action: ComputerUseAction, threadId: string | undefined) =>
    Effect.gen(function* () {
      const requestId = `computer-${++sequence}`;
      const deferred = yield* Deferred.make<ComputerUseActionResult, ComputerUseToolError>();
      pending.set(requestId, { hostId: target.id, deferred });
      yield* Queue.offer(target.queue, {
        type: "request",
        request: { requestId, action, ...(threadId === undefined ? {} : { threadId }) },
      });
      const result = yield* Deferred.await(deferred).pipe(
        Effect.timeoutOrElse({
          // The host may hold an action while the user allows a permission.
          duration: ACTION_TIMEOUT_MS[action.kind] + COMPUTER_USE_PERMISSION_WAIT_MS,
          orElse: () =>
            Effect.fail(
              new ComputerUseToolError({
                reason: `The desktop app did not finish the ${action.kind} action in time.`,
              }),
            ),
        }),
        Effect.ensuring(Effect.sync(() => pending.delete(requestId))),
      );
      if (action.kind === "status") target.bundleIdChecks = result.bundleIdChecks === true;
      return result;
    });

  /**
   * Whether this host checks bundle ids, asking its status the first time.
   * Known per connection: a host that reconnects, possibly an older build, is
   * asked again before it receives anything that names a bundle id.
   */
  const hostChecksBundleIds = (target: Host) =>
    target.bundleIdChecks !== undefined
      ? Effect.succeed(target.bundleIdChecks)
      : dispatch(target, { kind: "status" }, undefined).pipe(
          Effect.map(() => target.bundleIdChecks === true),
        );

  const invoke = (action: ComputerUseAction, options?: { readonly threadId?: string }) =>
    turn.withPermits(1)(
      Effect.gen(function* () {
        const target = yield* currentHost;
        // Checked inside the same turn as the dispatch, on the host that receives it.
        if (carriesBundleId(action) && !(yield* hostChecksBundleIds(target))) {
          return yield* new ComputerUseToolError({ reason: BUNDLE_ID_CHECKS_REASON });
        }
        return yield* dispatch(target, action, options?.threadId);
      }),
    );

  return ComputerUseBroker.of({
    host,
    respond,
    invoke,
    hasHost: Effect.sync(() =>
      hosts.some((entry) => isComputerUseSupportedHostPlatform(entry.platform)),
    ),
    bundleIdChecks: turn.withPermits(1)(Effect.flatMap(currentHost, hostChecksBundleIds)),
  });
});

export const layer = Layer.effect(ComputerUseBroker, make);

/**
 * The `computerUse.*` handlers, registered apart from the rest of the
 * WebSocket API (see `WsComputerUseRpcGroup`).
 */
export const layerRpcHandlers = WsComputerUseRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const broker = yield* ComputerUseBroker;
    return {
      [WS_METHODS.computerUseHost]: (input) => broker.host(input),
      [WS_METHODS.computerUseRespond]: (input) => broker.respond(input).pipe(Effect.as({})),
    };
  }),
);
