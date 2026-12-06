/**
 * "Allow" on a Persi row that says the two machines have no access to each
 * other (1448): the same grant Settings > Machines makes, from the Persi card.
 * It first lets agents here start work on the other machine (this machine
 * then holds a grant there), and when the other machine refuses that, it lets
 * the other machine run work here instead (this machine issues the grant).
 * Both use the management key this machine saved for the other one. When
 * that key is gone or refused (the other machine answers 401), the line goes
 * over this app's own SpecWithCode Connect sign-in there instead, as Settings
 * > Machines does for a machine of the same account: no saved key is needed.
 * Either direction is enough for the two to keep Persi in step. The grant
 * this machine holds there keeps its access level; a grant the other machine
 * gets here starts at the default. The caller asks the owner first: every
 * route hands the other machine a key.
 *
 * Each route says when it starts (`onStep`) and gets `timeoutMs` to answer,
 * so the card shows what it is waiting for and a silent machine ends in a
 * sentence instead of a press that looks ignored. A refused key there is
 * answered with the old grant's status and a problem; that is a refusal,
 * never a success.
 *
 * @module personalShareAllow
 */
import type {
  StudioFleetMachine,
  StudioFleetWorkerAccess,
  StudioFleetWorkers,
} from "@specweave-studio/contracts/studioFleet";

import { DEFAULT_FLEET_WORKER_ACCESS, fleetWorkersProblemText } from "./fleetWorkers";

/** Which route is running, for the row's progress line. */
export type ShareAllowStep = "list" | "there" | "here" | "account";

export interface ShareAllowDeps {
  /** This machine's list of other machines, read fresh. */
  readonly machines: () => Promise<ReadonlyArray<StudioFleetMachine>>;
  /** Agents here may start work on `id` (Settings > Machines > Allow). */
  readonly allowThere: (id: string, access: StudioFleetWorkerAccess) => Promise<StudioFleetWorkers>;
  /** `id` may run work here, asked of it with the token this machine holds there. */
  readonly allowHere: (id: string, access: StudioFleetWorkerAccess) => Promise<StudioFleetWorkers>;
  /**
   * The other machine may run work here, with this machine's line handed over
   * through this app's Connect sign-in there. Absent when this app has no such
   * sign-in or that machine cannot take a line that way.
   */
  readonly throughAccount?:
    | ((access: StudioFleetWorkerAccess) => Promise<StudioFleetWorkers>)
    | undefined;
  /** Called as each route starts. */
  readonly onStep?: ((step: ShareAllowStep) => void) | undefined;
  /** How long one route may take before it counts as unanswered; 60 s when absent. */
  readonly timeoutMs?: number | undefined;
}

export type ShareAllowResult =
  | { readonly ok: true; readonly direction: "there" | "here" | "account" }
  | { readonly ok: false; readonly reason: "not_listed" | "refused"; readonly message: string };

export const SHARE_ALLOW_TIMEOUT_MS = 60_000;

/** A grant the other machine took just now: allowed, with no refusal beside it. */
const usable = (workers: StudioFleetWorkers | undefined) =>
  (workers?.status === "allowed" || workers?.status === "expiring") &&
  (workers.problem ?? null) === null;

/** Why an answer is not a grant, or null when it says nothing more than its status. */
const refusalOf = (workers: StudioFleetWorkers | undefined) =>
  workers?.problem ? fleetWorkersProblemText(workers.problem) : null;

const messageOf = (failure: unknown) =>
  failure instanceof Error ? failure.message : "That machine did not answer.";

class Unanswered extends Error {}

/** `work`, or a rejection once `ms` pass; the request itself is left to finish. */
function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Unanswered(message)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Allows work between this machine and `peerEnvironmentId`, one direction or the other. */
export async function allowShareMachine(
  deps: ShareAllowDeps,
  peerEnvironmentId: string,
  label: string,
): Promise<ShareAllowResult> {
  const ms = deps.timeoutMs ?? SHARE_ALLOW_TIMEOUT_MS;
  const seconds = Math.ceil(ms / 1000);
  const silent = `${label} did not answer within ${seconds} ${seconds === 1 ? "second" : "seconds"}. It may be offline, asleep or still starting.`;
  // What each route said, so a refusal names every reason, not only the last.
  const failures: string[] = [];
  const attempt = async (
    step: Exclude<ShareAllowStep, "list">,
    run: () => Promise<StudioFleetWorkers>,
  ) => {
    deps.onStep?.(step);
    try {
      const answer = await within(run(), ms, silent);
      if (usable(answer)) return true;
      const why = refusalOf(answer);
      if (why !== null) failures.push(why);
    } catch (failure) {
      failures.push(messageOf(failure));
    }
    return false;
  };
  deps.onStep?.("list");
  // An unreadable list still leaves the Connect route, which needs none.
  const machine = (
    await within(deps.machines(), ms, silent).catch((failure: unknown) => {
      failures.push(messageOf(failure));
      return [] as ReadonlyArray<StudioFleetMachine>;
    })
  ).find((candidate) => candidate.environmentId === peerEnvironmentId);
  // The grant this machine holds there keeps its level; a grant the other
  // machine gets here starts at the default, never copied from that one.
  const accessThere = machine?.workers?.access ?? DEFAULT_FLEET_WORKER_ACCESS;
  const accessHere = DEFAULT_FLEET_WORKER_ACCESS;
  if (machine !== undefined) {
    if (await attempt("there", () => deps.allowThere(machine.id, accessThere)))
      return { ok: true, direction: "there" };
    if (await attempt("here", () => deps.allowHere(machine.id, accessHere)))
      return { ok: true, direction: "here" };
  }
  const throughAccount = deps.throughAccount;
  if (throughAccount !== undefined) {
    if (await attempt("account", () => throughAccount(accessHere)))
      return { ok: true, direction: "account" };
  } else if (machine === undefined)
    return {
      ok: false,
      reason: "not_listed",
      message: `${label} is not in this machine's list of machines, and this app is not signed in to it through SpecWithCode Connect. Press Allow on ${label}'s Persi card instead.`,
    };
  const said = [...new Set(failures)].join(" ");
  return {
    ok: false,
    reason: "refused",
    message: `${label} did not allow work with this machine.${said === "" ? "" : ` ${said}`}`,
  };
}
