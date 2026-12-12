// @effect-diagnostics-next-line nodeBuiltinImport:off - enrolment codes are hashed with node:crypto.
import * as NodeCrypto from "node:crypto";

import {
  CloudEnvironmentError,
  type CloudCatalog,
  type CloudEnvironment,
  type CloudEnvironmentCost,
  type CloudEnvironmentsSnapshot,
  type CloudLinkStepResult,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";
import type { CloudEnvironmentProvider, CloudProviderError } from "./CloudEnvironmentProvider.ts";
import type {
  CloudEnvironmentPorts,
  CloudEnvironmentStoreFile,
  RelayAnswer,
  StoredCloudEnvironment,
} from "./cloudEnvironmentPorts.ts";
import { makeSshHostRecords } from "./sshHostRecords.ts";

/**
 * The cloud environment lifecycle (1648), on the machine that holds the
 * provider token. It also brokers each VM's Connect link: the VM proves its
 * own key, and this machine forwards the relay calls with the user's bearer,
 * so the relay's own atomic reserve counts the VM under the inviting user.
 */
export const ENROLMENT_TTL_MS = 30 * 60_000;
/**
 * Smallest memory a VM may have. On 1 GB the install ran out of memory and the VM
 * linked only at minute 28 of its 30-minute window, too late to join the fleet (1724).
 */
export const MIN_MEMORY_GB = 2;
const tooSmall = (catalog: CloudCatalog | null, sizeId: string) =>
  (catalog?.sizes.find((size) => size.id === sizeId)?.memoryGb ?? MIN_MEMORY_GB) < MIN_MEMORY_GB;
/** How long a Connect token handed over by a window is used for broker calls. */
export const HELD_BEARER_TTL_MS = 50_000;
/** How long a waiting VM's challenge request waits for a window's token. */
export const BEARER_WAIT_MS = 20_000;
export const DEFAULT_IDLE_SLEEP_MINUTES = 30;

export const hashEnrolmentCode = (code: string): string =>
  NodeCrypto.createHash("sha256").update(code, "utf8").digest("hex");

const fail = (code: CloudEnvironmentError["code"], reason: string) =>
  Effect.fail(new CloudEnvironmentError({ code, reason }));

const providerReason = (error: CloudProviderError): string =>
  error.status === 401
    ? "Hetzner refused the token. Make a new Read & Write token in the Hetzner project and save it again."
    : error.code === "resource_limit_exceeded"
      ? `Hetzner's limit for this project was reached: ${error.detail}`
      : `Hetzner: ${error.detail}`;

const isLimitAnswer = (answer: RelayAnswer): boolean =>
  answer.status === 403 &&
  typeof answer.body === "object" &&
  answer.body !== null &&
  JSON.stringify(answer.body).includes("environment_link_limit_exceeded");

export const OWN_ROUTE_ADVICE =
  "Your Persi Connect machine limit is reached. Free a slot (sleep or unlink another machine), or give this VM your own route: Tailscale, or your own Cloudflare tunnel (see docs/user/cloud-environments.md).";

export interface CloudEnvironmentCoreOptions {
  readonly now?: () => number;
}

export const makeCloudEnvironmentCore = Effect.fnUntraced(function* (
  ports: CloudEnvironmentPorts,
  options: CloudEnvironmentCoreOptions = {},
) {
  const clock = yield* Clock.Clock;
  const now = options.now ?? (() => clock.currentTimeMillisUnsafe());
  const isoAt = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));
  const iso = () => isoAt(now());
  const lock = yield* Semaphore.make(1);
  /** One broker link at a time, so two tries of one VM never race on its record. */
  const linkLock = yield* Semaphore.make(1);
  /** Environments with a provider call in flight (create, wake): destroy and expiry wait. */
  const inFlight = new Set<string>();
  const background = new Set<Fiber.Fiber<unknown, unknown>>();
  /** A Connect token a window handed over, by nothing but time: used for every waiting VM. */
  let heldBearer: { readonly token: string; readonly until: number } | null = null;

  const mutate = <A>(
    change: (file: CloudEnvironmentStoreFile) => readonly [CloudEnvironmentStoreFile, A],
  ): Effect.Effect<A> =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const [next, result] = change(yield* ports.store.read);
        yield* ports.store.write(next);
        return result;
      }),
    );

  const updateEnvironment = (
    id: string,
    patch: (environment: StoredCloudEnvironment) => Partial<StoredCloudEnvironment>,
  ): Effect.Effect<StoredCloudEnvironment | null> =>
    mutate((file) => {
      const current = file.environments.find((environment) => environment.id === id);
      if (current === undefined) return [file, null] as const;
      const next = { ...current, ...patch(current), updatedAt: iso() };
      return [
        {
          ...file,
          environments: file.environments.map((environment) =>
            environment.id === id ? next : environment,
          ),
        },
        next,
      ] as const;
    });

  /**
   * Moves an environment to its next state only if it is still in a state that
   * allows it, in one store write, so two callers (a double click, a launch and
   * Settings, sleep and destroy) never both act. Null when it moved meanwhile.
   */
  const claim = (
    id: string,
    allowed: (environment: StoredCloudEnvironment) => boolean,
    patch: (environment: StoredCloudEnvironment) => Partial<StoredCloudEnvironment>,
  ): Effect.Effect<StoredCloudEnvironment | null> =>
    mutate((file) => {
      const current = file.environments.find((environment) => environment.id === id);
      if (current === undefined || !allowed(current)) return [file, null] as const;
      const next = { ...current, ...patch(current), updatedAt: iso() };
      return [
        {
          ...file,
          environments: file.environments.map((environment) =>
            environment.id === id ? next : environment,
          ),
        },
        next,
      ] as const;
    });

  const find = (id: string) =>
    Effect.flatMap(ports.store.read, (file) => {
      const found = file.environments.find((environment) => environment.id === id);
      return found === undefined
        ? fail("not_found", "That cloud environment is not on this machine.")
        : Effect.succeed(found);
    });

  const publicView = (environment: StoredCloudEnvironment): CloudEnvironment => {
    const {
      name: _name,
      enrolmentHash: _hash,
      enrolmentExpiresAt: _expires,
      workersPending: _workersPending,
      workersPendingSince: _workersPendingSince,
      ...rest
    } = environment;
    return rest;
  };

  const requireProvider = Effect.gen(function* () {
    const token = yield* ports.token.get;
    if (token === null) {
      return yield* fail(
        "no_token",
        "Save a Hetzner API token first: make a dedicated Hetzner project for Persi and a Read & Write token in it.",
      );
    }
    return yield* ports.provider(token);
  });

  const run = <A>(
    operation: string,
    effect: Effect.Effect<A, CloudProviderError>,
  ): Effect.Effect<A, CloudEnvironmentError> =>
    effect.pipe(
      Effect.catchTags({
        CloudProviderError: (error) => fail("provider", `${operation}: ${providerReason(error)}`),
      }),
    );

  /** Runs a long step after the call returns; its outcome lands in the stored state. */
  const inBackground = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkDetach(effect.pipe(Effect.ignore));
      background.add(fiber);
      fiber.addObserver(() => background.delete(fiber));
    });

  const currentBearer = Effect.gen(function* () {
    const server = yield* ports.relay.serverBearer;
    if (server !== null) return server;
    if (heldBearer !== null && heldBearer.until > now()) return heldBearer.token;
    return null;
  });

  const waitForBearer = Effect.gen(function* () {
    const deadline = now() + BEARER_WAIT_MS;
    while (true) {
      const bearer = yield* currentBearer;
      if (bearer !== null || now() >= deadline) return bearer;
      yield* Effect.sleep("500 millis");
    }
  });

  const flushPendingUnlinks = Effect.gen(function* () {
    const bearer = yield* currentBearer;
    if (bearer === null) return;
    const file = yield* ports.store.read;
    if (file.pendingUnlinks.length === 0) return;
    const done: string[] = [];
    for (const environmentId of file.pendingUnlinks) {
      if (yield* ports.relay.unlink(bearer, environmentId)) done.push(environmentId);
    }
    yield* mutate((current) => [
      {
        ...current,
        pendingUnlinks: current.pendingUnlinks.filter((id) => !done.includes(id)),
        environments: current.environments.map((environment) =>
          environment.environmentId !== null &&
          done.includes(environment.environmentId) &&
          (environment.state === "sleeping" || environment.state === "destroying")
            ? { ...environment, slotHeld: false }
            : environment,
        ),
      },
      undefined,
    ]);
  });

  /** Frees the VM's managed slot now, or as soon as a Connect sign-in is at hand. */
  const releaseSlot = (environmentId: string | null) =>
    Effect.gen(function* () {
      if (environmentId === null) return true;
      const bearer = yield* currentBearer;
      if (bearer !== null && (yield* ports.relay.unlink(bearer, environmentId))) return true;
      yield* mutate((file) => [
        {
          ...file,
          pendingUnlinks: file.pendingUnlinks.includes(environmentId)
            ? file.pendingUnlinks
            : [...file.pendingUnlinks, environmentId],
        },
        undefined,
      ]);
      return false;
    });

  const costFor = (
    catalog: CloudCatalog | null,
    sizeId: string,
    location: string,
    snapshotGb: number | null,
  ): CloudEnvironmentCost | null => {
    if (catalog === null) return null;
    const price = catalog.sizes
      .find((size) => size.id === sizeId)
      ?.prices.find((entry) => entry.location === location);
    if (price === undefined) return null;
    const ipv4 =
      catalog.pricing.ipv4MonthlyNet.find((entry) => entry.location === location)?.monthlyNet ?? 0;
    return {
      currency: catalog.pricing.currency,
      hourlyNet: price.hourlyNet,
      monthlyNet: price.monthlyNet,
      ipv4MonthlyNet: ipv4,
      snapshotGb,
      snapshotMonthlyNet:
        snapshotGb === null ? null : snapshotGb * catalog.pricing.snapshotPerGbMonthNet,
    };
  };

  const openEnrolment = Effect.gen(function* () {
    const code = yield* ports.randomCode;
    return {
      code,
      hash: hashEnrolmentCode(code),
      expiresAt: isoAt(now() + ENROLMENT_TTL_MS),
    };
  });

  /** Hosts set up over SSH (1647): linked through this broker, never touched by a provider. */
  const sshHosts = makeSshHostRecords({
    ports,
    mutate,
    now,
    iso,
    openEnrolment,
    currentBearer,
    waitForBearer,
    releaseSlot,
    isLimitAnswer,
    ownRouteAdvice: OWN_ROUTE_ADVICE,
  });
  /** The SSH host an enrolment code belongs to, when no cloud environment holds it. */
  const sshEnrolled = (code: string) => sshHosts.enrolled(hashEnrolmentCode(code));

  const snapshot: Effect.Effect<CloudEnvironmentsSnapshot> = Effect.gen(function* () {
    const [file, token, broker, serverBearer] = yield* Effect.all([
      ports.store.read,
      ports.token.get,
      ports.broker,
      ports.relay.serverBearer,
    ]);
    return {
      provider: "hetzner",
      tokenStored: token !== null,
      brokerAddress: broker.address,
      serverCanLink: serverBearer !== null,
      pendingUnlinks: file.pendingUnlinks.length,
      environments: file.environments.map(publicView),
      sshHosts: yield* sshHosts.list,
    };
  });

  const setToken = (token: string) =>
    Effect.gen(function* () {
      const trimmed = token.trim();
      if (trimmed.length < 20)
        return yield* fail("token_rejected", "That is not a Hetzner API token.");
      const provider = yield* ports.provider(trimmed);
      yield* provider.verifyToken().pipe(
        Effect.catchTags({
          CloudProviderError: (error) => fail("token_rejected", providerReason(error)),
        }),
      );
      yield* ports.token.set(trimmed);
      return yield* snapshot;
    });

  const clearToken = Effect.gen(function* () {
    yield* ports.token.clear;
    return yield* snapshot;
  });

  const catalog = Effect.gen(function* () {
    const provider = yield* requireProvider;
    const listed = yield* run("Sizes", provider.listSizes());
    return { ...listed, sizes: listed.sizes.filter((size) => size.memoryGb >= MIN_MEMORY_GB) };
  });

  const create = (input: {
    readonly label: string;
    readonly sizeId: string;
    readonly location: string;
  }) =>
    Effect.gen(function* () {
      const label = input.label.trim();
      if (label.length === 0) return yield* fail("invalid_state", "Give the environment a name.");
      const provider = yield* requireProvider;
      const broker = yield* ports.broker;
      if (broker.address === null) {
        return yield* fail(
          "no_broker",
          `A new VM links through ${broker.machineLabel}, so turn on Persi Connect here first (Settings > Machines). Or set the VM up on your own route: docs/user/linux-worker.md.`,
        );
      }
      // Count the slot before any VM exists, so a full account costs nothing.
      const bearer = yield* currentBearer;
      if (bearer !== null) {
        const slots = yield* ports.relay.slots(bearer);
        if (slots !== null && slots.max !== null && slots.used >= slots.max) {
          return yield* fail("busy", OWN_ROUTE_ADVICE);
        }
      }
      const prices = yield* provider.listSizes().pipe(Effect.orElseSucceed(() => null));
      if (tooSmall(prices, input.sizeId)) {
        return yield* fail(
          "invalid_state",
          `Pick a size with at least ${String(MIN_MEMORY_GB)} GB of memory: Persi does not finish installing on less.`,
        );
      }
      const key = yield* ports.randomKey;
      const enrolment = yield* openEnrolment;
      const name = `swc-${key}`;
      const createdAt = iso();
      const record: StoredCloudEnvironment = {
        id: key,
        label,
        provider: "hetzner",
        sizeId: input.sizeId,
        location: input.location,
        state: "creating",
        detail: "Making the server and installing Persi. This takes a few minutes.",
        route: "connect",
        serverId: null,
        snapshotId: null,
        environmentId: null,
        fleetMachineId: null,
        slotHeld: false,
        autoSleep: true,
        idleSleepMinutes: DEFAULT_IDLE_SLEEP_MINUTES,
        createdAt,
        updatedAt: createdAt,
        lastActiveAt: createdAt,
        cost: costFor(prices, input.sizeId, input.location, null),
        name,
        enrolmentHash: enrolment.hash,
        enrolmentExpiresAt: enrolment.expiresAt,
      };
      const userData = ports.userData({
        environmentKey: key,
        brokerAddress: broker.address,
        enrolmentCode: enrolment.code,
        coordinatorEnvironmentId: broker.environmentId,
        label,
        wake: false,
      });
      // Recorded before the server exists, so a VM is never made that this machine forgets.
      yield* mutate((file) => [
        { ...file, environments: [...file.environments, record] },
        undefined,
      ]);
      inFlight.add(key);
      const server = yield* run(
        "Create",
        provider.create({
          environmentKey: key,
          name,
          sizeId: input.sizeId,
          location: input.location,
          userData,
        }),
      ).pipe(
        // A timeout or dropped answer may still have made the server: delete what
        // carries this key, and forget the record only once nothing can bill.
        Effect.tapError(() =>
          Effect.gen(function* () {
            const cleared =
              (yield* provider.removeServers({ environmentKey: key }).pipe(Effect.result))._tag ===
              "Success";
            if (cleared) {
              yield* mutate((file) => [
                { ...file, environments: file.environments.filter((entry) => entry.id !== key) },
                undefined,
              ]);
            } else {
              yield* updateEnvironment(key, () => ({
                state: "failed",
                enrolmentHash: null,
                enrolmentExpiresAt: null,
                detail:
                  "Create stopped and Hetzner could not be checked for a half-made server, so one may bill: destroy it here.",
              }));
            }
          }),
        ),
        Effect.ensuring(Effect.sync(() => inFlight.delete(key))),
      );
      const stored = yield* updateEnvironment(key, () => ({ serverId: server.serverId }));
      return publicView(stored ?? { ...record, serverId: server.serverId });
    });

  const sleepNow = (
    environment: StoredCloudEnvironment,
    provider: CloudEnvironmentProvider,
  ): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (environment.serverId === null) return;
      const slept = yield* provider
        .sleep({ environmentKey: environment.id, serverId: environment.serverId })
        .pipe(Effect.result);
      if (slept._tag === "Failure") {
        yield* updateEnvironment(environment.id, () => ({
          state: "failed",
          detail: `Sleep stopped and the server was kept: ${providerReason(slept.failure)}`,
        }));
        return;
      }
      const freed = yield* releaseSlot(environment.environmentId);
      const prices = yield* provider.listSizes().pipe(Effect.orElseSucceed(() => null));
      yield* updateEnvironment(environment.id, (current) => ({
        state: "sleeping",
        serverId: null,
        snapshotId: slept.success.snapshotId,
        slotHeld: !freed,
        detail: freed
          ? "Asleep: only its snapshot bills."
          : "Asleep: only its snapshot bills. Its Connect slot frees the next time a Persi window is open here.",
        cost:
          costFor(prices, current.sizeId, current.location, slept.success.snapshotGb) ??
          current.cost,
      }));
    });

  const activityOf = (environment: StoredCloudEnvironment) =>
    environment.fleetMachineId === null
      ? Effect.succeed(null)
      : ports.fleet.activity(environment.fleetMachineId);

  const sleep = (id: string, options: { readonly auto?: boolean } = {}) =>
    Effect.gen(function* () {
      const environment = yield* find(id);
      if (
        environment.state !== "running" &&
        !(environment.state === "failed" && environment.serverId !== null)
      ) {
        return yield* fail(
          "invalid_state",
          `It is ${environment.state.replaceAll("_", " ")}, so it cannot sleep now.`,
        );
      }
      const provider = yield* requireProvider;
      const activity = yield* activityOf(environment);
      if (activity !== null && (activity.activeRuns > 0 || !activity.quiet)) {
        return yield* fail(
          "busy",
          "Work is still running or waiting there (threads, routines, copies or questions). It sleeps once it is quiet.",
        );
      }
      if (activity === null && options.auto) {
        return yield* fail("busy", "It cannot be reached, so idle sleep waits.");
      }
      const marked = yield* claim(
        id,
        (current) =>
          current.state === "running" || (current.state === "failed" && current.serverId !== null),
        () => ({
          state: "going_to_sleep",
          detail:
            "Shutting down, then taking a snapshot. The server is deleted only once the snapshot is ready.",
        }),
      );
      if (marked === null) {
        return yield* fail("invalid_state", "It changed meanwhile; look again in a moment.");
      }
      yield* inBackground(sleepNow(marked, provider));
      return publicView(marked);
    });

  const wake = (id: string) =>
    Effect.gen(function* () {
      const environment = yield* find(id);
      if (
        environment.state === "waking" ||
        environment.state === "running" ||
        environment.state === "linking"
      ) {
        return publicView(environment);
      }
      const asleep =
        environment.snapshotId !== null &&
        environment.serverId === null &&
        (environment.state === "sleeping" || environment.state === "failed");
      if (!asleep) {
        return yield* fail(
          "invalid_state",
          `It is ${environment.state.replaceAll("_", " ")}, so it cannot wake now.`,
        );
      }
      const provider = yield* requireProvider;
      const broker = yield* ports.broker;
      if (broker.address === null) {
        return yield* fail(
          "no_broker",
          `It relinks through ${broker.machineLabel}, so turn on Persi Connect here first.`,
        );
      }
      const bearer = yield* currentBearer;
      if (bearer !== null && !environment.slotHeld) {
        const slots = yield* ports.relay.slots(bearer);
        if (slots !== null && slots.max !== null && slots.used >= slots.max) {
          yield* updateEnvironment(id, () => ({ detail: OWN_ROUTE_ADVICE }));
          return yield* fail("busy", OWN_ROUTE_ADVICE);
        }
      }
      const enrolment = yield* openEnrolment;
      const previous = { state: environment.state, detail: environment.detail };
      const claimed = yield* claim(
        id,
        (current) =>
          current.snapshotId !== null &&
          current.serverId === null &&
          (current.state === "sleeping" || current.state === "failed"),
        () => ({
          state: "waking",
          detail: "Recreating it from its snapshot.",
          enrolmentHash: enrolment.hash,
          enrolmentExpiresAt: enrolment.expiresAt,
        }),
      );
      // Someone else is already waking it: one server, not two.
      if (claimed === null) return publicView(yield* find(id));
      const userData = ports.userData({
        environmentKey: environment.id,
        brokerAddress: broker.address,
        enrolmentCode: enrolment.code,
        coordinatorEnvironmentId: broker.environmentId,
        label: environment.label,
        wake: true,
      });
      inFlight.add(id);
      const server = yield* run(
        "Wake",
        provider.wake({
          environmentKey: environment.id,
          name: environment.name,
          sizeId: environment.sizeId,
          location: environment.location,
          userData,
          snapshotId: environment.snapshotId!,
        }),
      ).pipe(
        Effect.tapError((error) =>
          Effect.gen(function* () {
            // As for create: a server the failed call still made is deleted (snapshot kept).
            const cleared =
              (yield* provider.removeServers({ environmentKey: id }).pipe(Effect.result))._tag ===
              "Success";
            yield* updateEnvironment(id, () => ({
              state: cleared ? previous.state : "failed",
              detail: cleared
                ? `Wake stopped; the snapshot is unchanged. ${error.reason}`
                : `Wake stopped and Hetzner could not be checked for a half-made server, so one may bill: destroy it here, or wake again. ${error.reason}`,
              enrolmentHash: null,
              enrolmentExpiresAt: null,
            }));
          }),
        ),
        Effect.ensuring(Effect.sync(() => inFlight.delete(id))),
      );
      // A slot still waiting to be freed is reused by the relink, not freed after it.
      if (environment.environmentId !== null) {
        const environmentId = environment.environmentId;
        yield* mutate((file) => [
          {
            ...file,
            pendingUnlinks: file.pendingUnlinks.filter((entry) => entry !== environmentId),
          },
          undefined,
        ]);
      }
      const woken = yield* updateEnvironment(id, () => ({
        state: "waking",
        serverId: server.serverId,
        detail:
          "Recreating it from its snapshot; it relinks through this machine in a minute or two.",
        enrolmentHash: enrolment.hash,
        enrolmentExpiresAt: enrolment.expiresAt,
        lastActiveAt: iso(),
      }));
      return publicView(woken ?? environment);
    });

  const destroy = (input: {
    readonly id: string;
    readonly confirmLabel: string;
    readonly force?: boolean;
  }) =>
    Effect.gen(function* () {
      const environment = yield* find(input.id);
      if (input.confirmLabel.trim() !== environment.label) {
        return yield* fail("confirm_mismatch", `Type ${environment.label} to confirm.`);
      }
      const provider = yield* requireProvider;
      if (!input.force) {
        const activity = yield* activityOf(environment);
        if (activity !== null && activity.activeRuns > 0) {
          return yield* fail(
            "busy",
            `${activity.activeRuns} thread${activity.activeRuns === 1 ? " is" : "s are"} running there. Stop them first, or destroy anyway.`,
          );
        }
      }
      // Not while a snapshot is being taken or a server is being made: either could
      // finish after the deletes and leave something billing.
      const marked = yield* claim(
        input.id,
        (current) =>
          current.state !== "destroying" &&
          current.state !== "going_to_sleep" &&
          !inFlight.has(current.id),
        () => ({
          state: "destroying",
          detail:
            "Removing it from the fleet and Connect, then deleting the server, snapshots and IPs.",
          enrolmentHash: null,
          enrolmentExpiresAt: null,
        }),
      );
      if (marked === null) {
        return yield* fail(
          "busy",
          "It is going to sleep, waking or being made right now. Destroy it once that step ends.",
        );
      }
      yield* inBackground(
        Effect.gen(function* () {
          yield* releaseSlot(environment.environmentId);
          if (environment.fleetMachineId !== null) {
            yield* ports.fleet.remove(environment.fleetMachineId).pipe(Effect.ignore);
          }
          const result = yield* provider
            .destroy({ environmentKey: environment.id })
            .pipe(Effect.result);
          if (result._tag === "Failure") {
            yield* updateEnvironment(input.id, () => ({
              state: "failed",
              detail: `Destroy stopped: ${providerReason(result.failure)} Try again; nothing else was changed.`,
            }));
            return;
          }
          yield* mutate((file) => [
            { ...file, environments: file.environments.filter((entry) => entry.id !== input.id) },
            undefined,
          ]);
        }),
      );
      return publicView(marked);
    });

  const update = (input: {
    readonly id: string;
    readonly autoSleep?: boolean;
    readonly idleSleepMinutes?: number;
  }) =>
    Effect.gen(function* () {
      yield* find(input.id);
      const next = yield* updateEnvironment(input.id, () => ({
        ...(input.autoSleep === undefined ? {} : { autoSleep: input.autoSleep }),
        ...(input.idleSleepMinutes === undefined
          ? {}
          : { idleSleepMinutes: input.idleSleepMinutes }),
      }));
      return publicView(next!);
    });

  /** A window hands over a fresh Connect token; it serves waiting VMs and pending unlinks. */
  const linkStep = (input: { readonly id?: string; readonly clerkToken: string }) =>
    Effect.gen(function* () {
      heldBearer = { token: input.clerkToken, until: now() + HELD_BEARER_TTL_MS };
      yield* flushPendingUnlinks;
      const slots = yield* ports.relay.slots(input.clerkToken);
      const file = yield* ports.store.read;
      const environment =
        input.id === undefined
          ? undefined
          : file.environments.find((entry) => entry.id === input.id);
      const waiting =
        environment !== undefined &&
        (environment.state === "linking" ||
          environment.state === "creating" ||
          environment.state === "waking");
      return {
        outcome: waiting ? "linked" : "not_waiting",
        detail: waiting ? "Handed over; it links on its next try." : null,
        slots,
      } satisfies CloudLinkStepResult;
    });

  // --- Broker steps, called by the VM with its enrolment code -------------------------

  const enrolled = (code: string) =>
    Effect.gen(function* () {
      const hash = hashEnrolmentCode(code);
      const file = yield* ports.store.read;
      const environment = file.environments.find(
        (entry) =>
          entry.enrolmentHash === hash &&
          entry.enrolmentExpiresAt !== null &&
          Date.parse(entry.enrolmentExpiresAt) > now(),
      );
      return environment ?? null;
    });

  const brokerChallenge = (code: string, payload: unknown) =>
    Effect.gen(function* () {
      const environment = yield* enrolled(code);
      if (environment === null) {
        const host = yield* sshEnrolled(code);
        if (host !== null) return yield* sshHosts.challenge(host, payload);
        return { status: 401, body: { error: "enrolment_invalid" } } satisfies RelayAnswer;
      }
      let bearer = yield* currentBearer;
      if (bearer === null) {
        // Only from a state that is waiting for this VM; never over sleep or destroy.
        yield* claim(
          environment.id,
          (current) =>
            current.enrolmentHash === environment.enrolmentHash &&
            (current.state === "creating" ||
              current.state === "waking" ||
              current.state === "linking"),
          () => ({
            state: "linking",
            detail: "Up and waiting to link. Open Persi on this machine and it links on its own.",
          }),
        );
        bearer = yield* waitForBearer;
      }
      if (bearer === null) {
        return {
          status: 503,
          body: {
            error: {
              code: "waiting_for_connect_sign_in",
              message: "Waiting for the owner's sign-in.",
            },
          },
        } satisfies RelayAnswer;
      }
      return yield* ports.relay.challenge(bearer, payload);
    });

  const brokerLink = (code: string, payload: unknown) =>
    linkLock.withPermits(1)(brokerLinkNow(code, payload));

  const brokerLinkNow = (code: string, payload: unknown) =>
    Effect.gen(function* () {
      const environment = yield* enrolled(code);
      if (environment === null) {
        const host = yield* sshEnrolled(code);
        if (host !== null) return yield* sshHosts.link(host, payload);
        return { status: 401, body: { error: "enrolment_invalid" } } satisfies RelayAnswer;
      }
      const bearer = yield* currentBearer;
      if (bearer === null) {
        return {
          status: 503,
          body: {
            error: {
              code: "waiting_for_connect_sign_in",
              message: "Waiting for the owner's sign-in.",
            },
          },
        } satisfies RelayAnswer;
      }
      const answer = yield* ports.relay.link(bearer, payload);
      if (isLimitAnswer(answer)) {
        // The relay refused the slot: stop the server billing and say why. A woken
        // VM goes back to its unchanged snapshot; a new one is removed entirely.
        const provider = yield* requireProvider.pipe(Effect.orElseSucceed(() => null));
        const asleep = environment.snapshotId !== null;
        const removed =
          provider === null
            ? false
            : asleep
              ? // By label, not by recorded id: the snapshot stays, any server goes.
                (yield* provider
                  .removeServers({ environmentKey: environment.id })
                  .pipe(Effect.result))._tag === "Success"
              : (yield* provider.destroy({ environmentKey: environment.id }).pipe(Effect.result))
                  ._tag === "Success";
        // A server that could not be deleted is kept on record: it still bills.
        yield* updateEnvironment(environment.id, () => ({
          state: removed && asleep ? "sleeping" : "failed",
          serverId: removed ? null : environment.serverId,
          detail: removed
            ? OWN_ROUTE_ADVICE
            : `${OWN_ROUTE_ADVICE} Deleting its server failed, so it still bills: destroy it here.`,
          enrolmentHash: null,
          enrolmentExpiresAt: null,
        }));
        return answer;
      }
      if (answer.status < 200 || answer.status >= 300) return answer;
      const body = answer.body as { readonly environmentId?: unknown };
      const environmentId = typeof body.environmentId === "string" ? body.environmentId : null;
      if (environmentId === null) return answer;
      if (environment.environmentId !== null && environment.environmentId !== environmentId) {
        // Not the machine that slept here: undo its link and refuse.
        yield* ports.relay.unlink(bearer, environmentId);
        yield* updateEnvironment(environment.id, () => ({
          state: "failed",
          detail: "A different machine answered the wake, so it was unlinked again.",
          enrolmentHash: null,
          enrolmentExpiresAt: null,
        }));
        return { status: 409, body: { error: "identity_mismatch" } } satisfies RelayAnswer;
      }
      const paired = environment.fleetMachineId !== null;
      yield* updateEnvironment(environment.id, () => ({
        environmentId,
        route: "connect",
        slotHeld: true,
        state: paired ? "running" : "linking",
        detail: paired ? null : "Linked; joining the fleet.",
        lastActiveAt: iso(),
        ...(paired ? { enrolmentHash: null, enrolmentExpiresAt: null } : {}),
      }));
      return answer;
    });

  const brokerFleet = (code: string, line: string) =>
    Effect.gen(function* () {
      const environment = yield* enrolled(code);
      if (environment === null) {
        // Under the link lock and read again inside it: a host removed meanwhile is not added.
        return yield* linkLock.withPermits(1)(
          Effect.gen(function* () {
            const host = yield* sshEnrolled(code);
            if (host !== null) return yield* sshHosts.fleet(host, line);
            return { status: 401, body: { error: "enrolment_invalid" } } satisfies RelayAnswer;
          }),
        );
      }
      if (environment.environmentId === null) {
        return { status: 409, body: { error: "not_linked" } } satisfies RelayAnswer;
      }
      if (environment.fleetMachineId !== null) {
        return { status: 200, body: { id: environment.fleetMachineId } } satisfies RelayAnswer;
      }
      // The line must name the VM that linked with this code, nothing else.
      const added = yield* ports.fleet
        .add(line, environment.label, environment.environmentId)
        .pipe(Effect.result);
      if (added._tag === "Failure") {
        yield* updateEnvironment(environment.id, () => ({
          detail: `Linked, but joining the fleet failed: ${added.failure}`,
        }));
        return { status: 422, body: { error: "fleet_add_failed" } } satisfies RelayAnswer;
      }
      yield* updateEnvironment(environment.id, () => ({
        fleetMachineId: added.success,
        state: "running",
        detail: null,
        enrolmentHash: null,
        enrolmentExpiresAt: null,
        workersPending: true,
        workersPendingSince: iso(),
        lastActiveAt: iso(),
      }));
      // After the answer: minting the grant makes several calls to the VM, and the
      // VM's curl would resend a slow POST (which its spent code now refuses).
      yield* inBackground(allowPending(environment.id));
      return { status: 200, body: { id: added.success } } satisfies RelayAnswer;
    });

  /**
   * Allows this machine's workers on a VM it created and that just joined (1724).
   * Without it every new VM sat in needs_grant, and the only on-screen way out was a
   * device code nobody can type on a headless server. A failure keeps the VM running
   * and in the fleet; the idle sweep retries every minute.
   */
  const allowing = new Set<string>();
  const ALLOW_RETRY_MS = 10 * 60_000;
  const allowPending = (id: string) =>
    Effect.gen(function* () {
      // Claimed before any read, so the join and the sweep never allow at once.
      if (allowing.has(id)) return;
      allowing.add(id);
      yield* Effect.gen(function* () {
        const environment = (yield* ports.store.read).environments.find(
          (entry) => entry.id === id,
        );
        if (
          environment === undefined ||
          environment.workersPending !== true ||
          environment.fleetMachineId === null ||
          environment.state !== "running"
        )
          return;
        const since = Date.parse(environment.workersPendingSince ?? environment.updatedAt);
        if (now() - since > ALLOW_RETRY_MS) {
          yield* updateEnvironment(id, () => ({
            workersPending: false,
            detail:
              "Its workers were not allowed automatically. Choose Allow workers on its row in Settings > Machines.",
          }));
          return;
        }
        const allowed = yield* ports.fleet
          .allowWorkers(environment.fleetMachineId)
          .pipe(Effect.result);
        if (allowed._tag === "Success" && allowed.success === "later") return;
        // A VM that went to sleep or away meanwhile keeps the detail its new state set.
        yield* updateEnvironment(id, (current) =>
          current.state !== "running"
            ? {}
            : allowed._tag === "Success"
              ? { workersPending: false, detail: null }
              : {
                  detail: `Joined your fleet, but allowing its workers failed: ${allowed.failure} It retries every minute, or choose Allow workers on its row in Settings > Machines.`,
                },
        );
      }).pipe(Effect.ensuring(Effect.sync(() => allowing.delete(id))));
    });

  // --- Idle sleep and wake on launch ---------------------------------------------------

  /** One idle pass: environments idle past their window go to sleep. */
  /**
   * A VM that never linked within its enrolment window would bill forever with no
   * way in: there is no hosted scheduler and the code has expired. A woken one goes
   * back to its snapshot; a new one is removed; one that linked but never joined
   * the fleet is kept and flagged.
   */
  const expiring = new Set(["creating", "linking", "waking"]);
  /**
   * Runs under the broker link lock, so no link is in flight. The claim re-reads
   * the record and ends its enrolment in one write: a link after it is refused,
   * and a destroy waits while the id is in flight.
   */
  const expireEnrolment = (id: string) =>
    linkLock.withPermits(1)(
      Effect.gen(function* () {
        const provider = yield* requireProvider.pipe(Effect.orElseSucceed(() => null));
        if (provider === null) return;
        const environment = yield* claim(
          id,
          (current) =>
            expiring.has(current.state) &&
            !inFlight.has(current.id) &&
            current.enrolmentExpiresAt !== null &&
            Date.parse(current.enrolmentExpiresAt) <= now(),
          () => ({ enrolmentHash: null, enrolmentExpiresAt: null }),
        );
        if (environment === null) return;
        inFlight.add(id);
        yield* expireClaimed(environment, provider).pipe(
          Effect.ensuring(Effect.sync(() => inFlight.delete(id))),
        );
      }),
    );

  const expireClaimed = (environment: StoredCloudEnvironment, provider: CloudEnvironmentProvider) =>
    Effect.gen(function* () {
      if (environment.snapshotId !== null) {
        const removed =
          // By label: a server made just before a crash has no recorded id yet.
          (yield* provider.removeServers({ environmentKey: environment.id }).pipe(Effect.result))
            ._tag === "Success";
        yield* updateEnvironment(environment.id, () => ({
          state: removed ? "sleeping" : "failed",
          serverId: removed ? null : environment.serverId,
          enrolmentHash: null,
          enrolmentExpiresAt: null,
          detail: removed
            ? "It did not relink within 30 minutes, so the new server was deleted and the snapshot kept. Wake it again while a Persi window is open on this machine."
            : "It did not relink within 30 minutes and its server could not be deleted, so it still bills: destroy it here.",
        }));
        return;
      }
      if (environment.environmentId !== null) {
        yield* updateEnvironment(environment.id, () => ({
          state: "failed",
          enrolmentHash: null,
          enrolmentExpiresAt: null,
          detail:
            "It linked but did not join the fleet within 30 minutes. Destroy it, or read /var/log/specwithcode-cloud.log on the VM.",
        }));
        return;
      }
      const removed =
        (yield* provider.destroy({ environmentKey: environment.id }).pipe(Effect.result))._tag ===
        "Success";
      yield* updateEnvironment(environment.id, () => ({
        state: "failed",
        serverId: removed ? null : environment.serverId,
        enrolmentHash: null,
        enrolmentExpiresAt: null,
        detail: removed
          ? "It did not link within 30 minutes, so its server was deleted and nothing bills. Create it again while a Persi window is open on this machine."
          : "It did not link within 30 minutes and its server could not be deleted, so it still bills: destroy it here.",
      }));
    });

  const idleSweep = Effect.gen(function* () {
    yield* flushPendingUnlinks;
    yield* sshHosts.expire;
    for (const environment of (yield* ports.store.read).environments) {
      if (inFlight.has(environment.id) || !expiring.has(environment.state)) continue;
      if (
        environment.enrolmentExpiresAt === null ||
        Date.parse(environment.enrolmentExpiresAt) > now()
      )
        continue;
      yield* expireEnrolment(environment.id);
    }
    for (const environment of (yield* ports.store.read).environments) {
      if (environment.workersPending === true && environment.state === "running")
        yield* allowPending(environment.id);
    }
    const file = yield* ports.store.read;
    const slept: string[] = [];
    for (const environment of file.environments) {
      if (environment.state !== "running" || !environment.autoSleep) continue;
      const activity = yield* activityOf(environment);
      if (activity === null) continue;
      if (activity.activeRuns > 0 || !activity.quiet) {
        yield* updateEnvironment(environment.id, () => ({ lastActiveAt: iso() }));
        continue;
      }
      const since = Date.parse(environment.lastActiveAt ?? environment.updatedAt);
      if (now() - since < environment.idleSleepMinutes * 60_000) continue;
      const result = yield* sleep(environment.id, { auto: true }).pipe(Effect.result);
      if (result._tag === "Success") slept.push(environment.id);
    }
    return slept;
  });

  /** The environment behind a fleet machine, if this machine created it. */
  const forFleetMachine = (fleetMachineId: string) =>
    Effect.map(
      ports.store.read,
      (file) => file.environments.find((entry) => entry.fleetMachineId === fleetMachineId) ?? null,
    );

  /**
   * Before work is sent to a fleet machine: wakes it when it is a sleeping
   * cloud environment. Returns a progress line, or null when nothing was needed.
   */
  const wakeForLaunch = (fleetMachineId: string) =>
    Effect.gen(function* () {
      const environment = yield* forFleetMachine(fleetMachineId);
      if (environment === null) return null;
      if (environment.state === "running") {
        yield* updateEnvironment(environment.id, () => ({ lastActiveAt: iso() }));
        return null;
      }
      if (
        environment.state === "sleeping" ||
        (environment.state === "failed" && environment.serverId === null)
      ) {
        const woken = yield* wake(environment.id);
        return `${woken.label} was asleep; waking it from its snapshot. Work starts there once it relinks, in a minute or two.`;
      }
      return `${environment.label} is ${environment.state.replaceAll("_", " ")}; work starts there once it is running.`;
    });

  const isRunning = (fleetMachineId: string) =>
    Effect.map(forFleetMachine(fleetMachineId), (environment) => environment?.state === "running");

  /** Waits for every background step; for tests and shutdown. */
  const settle = Effect.gen(function* () {
    while (background.size > 0) {
      yield* Fiber.await([...background][0]!);
    }
  });

  return {
    snapshot,
    setToken,
    clearToken,
    catalog,
    create,
    sleep,
    wake,
    destroy,
    update,
    linkStep,
    brokerChallenge,
    brokerLink,
    brokerFleet,
    sshOpen: sshHosts.open,
    sshRunEnded: sshHosts.runEnded,
    // Under the link lock: a link in flight for this host finishes first, so its slot is freed.
    sshRemove: (id: string) =>
      Effect.andThen(linkLock.withPermits(1)(sshHosts.remove(id)), snapshot),
    idleSweep,
    wakeForLaunch,
    isRunning,
    settle,
  };
});

export type CloudEnvironmentCore = Effect.Success<ReturnType<typeof makeCloudEnvironmentCore>>;
