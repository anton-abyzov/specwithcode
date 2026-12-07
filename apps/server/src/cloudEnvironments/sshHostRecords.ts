import {
  CloudEnvironmentError,
  type SshHost,
  type SshHostState,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import type {
  CloudEnvironmentPorts,
  CloudEnvironmentStoreFile,
  RelayAnswer,
  StoredSshHost,
} from "./cloudEnvironmentPorts.ts";

/**
 * Hosts set up over SSH (1647), kept beside the cloud environments and linked
 * through the same broker with the same single-use enrolment code. Unlike a VM,
 * the app made none of them: nothing here calls a cloud provider, sleeps, wakes or
 * deletes a host. Removing one takes it out of the fleet and frees its Connect slot.
 */
export interface SshHostRecordDeps {
  readonly ports: CloudEnvironmentPorts;
  readonly mutate: <A>(
    change: (file: CloudEnvironmentStoreFile) => readonly [CloudEnvironmentStoreFile, A],
  ) => Effect.Effect<A>;
  readonly now: () => number;
  readonly iso: () => string;
  readonly openEnrolment: Effect.Effect<{
    readonly code: string;
    readonly hash: string;
    readonly expiresAt: string;
  }>;
  readonly currentBearer: Effect.Effect<string | null>;
  readonly waitForBearer: Effect.Effect<string | null>;
  readonly releaseSlot: (environmentId: string | null) => Effect.Effect<boolean>;
  readonly isLimitAnswer: (answer: RelayAnswer) => boolean;
  readonly ownRouteAdvice: string;
}

const fail = (code: CloudEnvironmentError["code"], reason: string) =>
  Effect.fail(new CloudEnvironmentError({ code, reason }));

const unauthorized = { status: 401, body: { error: "enrolment_invalid" } } satisfies RelayAnswer;
const waitingForSignIn = {
  status: 503,
  body: {
    error: { code: "waiting_for_connect_sign_in", message: "Waiting for the owner's sign-in." },
  },
} satisfies RelayAnswer;

export const SSH_LINK_LIMIT_DETAIL =
  "Your SpecWithCode Connect machine limit is reached, so the host was not linked. Free a slot, or set the host up on your own route (docs/user/linux-worker.md).";

export function makeSshHostRecords(deps: SshHostRecordDeps) {
  const { ports, mutate, now, iso } = deps;
  const hostsOf = (file: CloudEnvironmentStoreFile) => file.sshHosts ?? [];

  /** Changes a host only while `allowed` holds, in one store write; null otherwise. */
  const claim = (
    id: string,
    allowed: (host: StoredSshHost) => boolean,
    patch: (host: StoredSshHost) => Partial<StoredSshHost>,
  ): Effect.Effect<StoredSshHost | null> =>
    mutate((file) => {
      const current = hostsOf(file).find((host) => host.id === id);
      if (current === undefined || !allowed(current)) return [file, null] as const;
      const next = { ...current, ...patch(current), updatedAt: iso() };
      return [
        { ...file, sshHosts: hostsOf(file).map((host) => (host.id === id ? next : host)) },
        next,
      ] as const;
    });
  const update = (id: string, patch: (host: StoredSshHost) => Partial<StoredSshHost>) =>
    claim(id, () => true, patch);

  const view = (host: StoredSshHost): SshHost => {
    const { enrolmentHash: _hash, enrolmentExpiresAt: _expires, ...rest } = host;
    return rest;
  };

  const list = Effect.map(ports.store.read, (file) => hostsOf(file).map(view));

  /** The host waiting on this enrolment code, if any. */
  const enrolled = (hash: string) =>
    Effect.map(
      ports.store.read,
      (file) =>
        hostsOf(file).find(
          (host) =>
            host.enrolmentHash === hash &&
            host.enrolmentExpiresAt !== null &&
            Date.parse(host.enrolmentExpiresAt) > now(),
        ) ?? null,
    );

  /**
   * Opens a single-use enrolment for a host about to be set up over SSH. The Connect
   * slot is counted first, so a full account refuses before anything is installed.
   */
  const open = (input: { readonly label: string; readonly destination: string }) =>
    Effect.gen(function* () {
      const label = input.label.trim();
      if (label.length === 0) return yield* fail("invalid_state", "Give the machine a name.");
      const broker = yield* ports.broker;
      if (broker.address === null)
        return yield* fail(
          "no_broker",
          `The host links through ${broker.machineLabel}, so turn on SpecWithCode Connect here first (Settings > Connect). Or set the host up on your own route: docs/user/linux-worker.md.`,
        );
      const bearer = yield* deps.currentBearer;
      if (bearer !== null) {
        const slots = yield* ports.relay.slots(bearer);
        if (slots !== null && slots.max !== null && slots.used >= slots.max)
          return yield* fail("busy", deps.ownRouteAdvice);
      }
      const id = `ssh-${(yield* ports.randomKey).replace(/^env-/, "")}`;
      const enrolment = yield* deps.openEnrolment;
      const createdAt = iso();
      const record: StoredSshHost = {
        id,
        label,
        destination: input.destination,
        state: "installing",
        detail: "Installing SpecWithCode over SSH. This takes a few minutes.",
        environmentId: null,
        fleetMachineId: null,
        slotHeld: false,
        createdAt,
        updatedAt: createdAt,
        enrolmentHash: enrolment.hash,
        enrolmentExpiresAt: enrolment.expiresAt,
      };
      yield* mutate((file) => [{ ...file, sshHosts: [...hostsOf(file), record] }, undefined]);
      return {
        host: view(record),
        enrolmentCode: enrolment.code,
        brokerAddress: broker.address,
        coordinatorEnvironmentId: broker.environmentId,
        machineLabel: broker.machineLabel,
      };
    });

  const waiting = (state: SshHostState) => state === "installing" || state === "linking";

  const challenge = (host: StoredSshHost, payload: unknown) =>
    Effect.gen(function* () {
      let bearer = yield* deps.currentBearer;
      if (bearer === null) {
        yield* claim(
          host.id,
          (current) => current.enrolmentHash === host.enrolmentHash && waiting(current.state),
          () => ({
            state: "linking",
            detail:
              "Installed and waiting to link. Open SpecWithCode on this machine and it links on its own.",
          }),
        );
        bearer = yield* deps.waitForBearer;
      }
      if (bearer === null) return waitingForSignIn;
      return yield* ports.relay.challenge(bearer, payload);
    });

  const link = (host: StoredSshHost, payload: unknown) =>
    Effect.gen(function* () {
      const bearer = yield* deps.currentBearer;
      if (bearer === null) return waitingForSignIn;
      const answer = yield* ports.relay.link(bearer, payload);
      if (deps.isLimitAnswer(answer)) {
        yield* update(host.id, () => ({
          state: "failed",
          detail: SSH_LINK_LIMIT_DETAIL,
          enrolmentHash: null,
          enrolmentExpiresAt: null,
        }));
        return answer;
      }
      if (answer.status < 200 || answer.status >= 300) return answer;
      const body = answer.body as { readonly environmentId?: unknown };
      if (typeof body.environmentId !== "string") return answer;
      const environmentId = body.environmentId;
      if (host.environmentId !== null && host.environmentId !== environmentId) {
        // The code was used again by another machine before the fleet step: undo that link.
        yield* ports.relay.unlink(bearer, environmentId);
        return { status: 409, body: { error: "identity_mismatch" } } satisfies RelayAnswer;
      }
      yield* update(host.id, (current) => ({
        environmentId,
        slotHeld: true,
        state: current.fleetMachineId !== null ? "running" : "linking",
        detail: current.fleetMachineId !== null ? null : "Linked; joining the fleet.",
      }));
      return answer;
    });

  const fleet = (host: StoredSshHost, line: string) =>
    Effect.gen(function* () {
      if (host.environmentId === null)
        return { status: 409, body: { error: "not_linked" } } satisfies RelayAnswer;
      // The line must name the host that linked with this code; adding it grants no workers.
      const added = yield* ports.fleet
        .add(line, host.label, host.environmentId)
        .pipe(Effect.result);
      if (added._tag === "Failure") {
        yield* update(host.id, () => ({
          detail: `Linked, but joining the fleet failed: ${added.failure}`,
        }));
        return { status: 422, body: { error: "fleet_add_failed" } } satisfies RelayAnswer;
      }
      // A second run on a host that joined before: this record replaces the older one,
      // which named the same machine (its slot and fleet entry are this one's now).
      yield* mutate((file) => [
        {
          ...file,
          sshHosts: hostsOf(file).filter(
            (entry) => entry.id === host.id || entry.environmentId !== host.environmentId,
          ),
        },
        undefined,
      ]);
      yield* update(host.id, () => ({
        fleetMachineId: added.success,
        state: "running",
        detail:
          "In your fleet. Allow workers in Settings > Machines when you want work to run there.",
        enrolmentHash: null,
        enrolmentExpiresAt: null,
      }));
      return { status: 200, body: { id: added.success } } satisfies RelayAnswer;
    });

  /** After the SSH session ends: a run that stopped before the host joined is failed. */
  const runEnded = (
    id: string,
    outcome: { readonly ok: boolean; readonly detail: string | null },
  ) =>
    claim(
      id,
      (host) => host.state !== "running",
      (host) =>
        outcome.ok
          ? host.environmentId === null
            ? {
                state: "failed",
                detail: "The setup finished but the host did not link. Run it again.",
                enrolmentHash: null,
                enrolmentExpiresAt: null,
              }
            : {}
          : {
              state: "failed",
              detail: outcome.detail,
              enrolmentHash: null,
              enrolmentExpiresAt: null,
            },
    );

  /** Takes the host out of the fleet here and frees its Connect slot. The host itself stays. */
  const remove = (id: string) =>
    Effect.gen(function* () {
      const file = yield* ports.store.read;
      const host = hostsOf(file).find((entry) => entry.id === id);
      if (host === undefined) return yield* fail("not_found", "That machine is not listed here.");
      // Another record may name the same machine (a VM, or another run on this host): its
      // fleet entry and Connect slot stay while that record does.
      const others = [...hostsOf(file).filter((entry) => entry.id !== id), ...file.environments];
      if (
        host.fleetMachineId !== null &&
        !others.some((entry) => entry.fleetMachineId === host.fleetMachineId)
      )
        yield* ports.fleet.remove(host.fleetMachineId);
      if (
        host.slotHeld &&
        !others.some(
          (entry) => entry.environmentId !== null && entry.environmentId === host.environmentId,
        )
      )
        yield* deps.releaseSlot(host.environmentId);
      yield* mutate((current) => [
        { ...current, sshHosts: hostsOf(current).filter((entry) => entry.id !== id) },
        undefined,
      ]);
    });

  /** Hosts whose enrolment expired before they joined: failed, with what to do. */
  const expire = Effect.gen(function* () {
    for (const host of hostsOf(yield* ports.store.read)) {
      if (!waiting(host.state) || host.enrolmentExpiresAt === null) continue;
      if (Date.parse(host.enrolmentExpiresAt) > now()) continue;
      yield* claim(
        host.id,
        (current) =>
          waiting(current.state) &&
          current.enrolmentExpiresAt !== null &&
          Date.parse(current.enrolmentExpiresAt) <= now(),
        (current) => ({
          state: "failed",
          enrolmentHash: null,
          enrolmentExpiresAt: null,
          detail:
            current.environmentId === null
              ? "It did not link within 30 minutes. Run Connect via SSH again while a SpecWithCode window is open on this machine."
              : "It linked but did not join the fleet within 30 minutes. Run Connect via SSH again, or read /var/log/specwithcode-ssh.log on the host.",
        }),
      );
    }
  });

  return { list, enrolled, open, challenge, link, fleet, runEnded, remove, expire };
}

export type SshHostRecords = ReturnType<typeof makeSshHostRecords>;
