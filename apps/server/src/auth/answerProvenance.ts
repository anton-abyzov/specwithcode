/**
 * Who answered a card, from this machine's own session row (1550 AC-02).
 *
 * Nothing the client sends goes in: not `answeredByThreadId`, not a label it
 * gave itself, not a flag the calling machine set. The session is named by how
 * it began and what it holds, the way `personDevice.ts` names a person's
 * device, and every input is a field each session row already has, so a
 * session keeps its class across the update:
 *
 * - person: this machine's app (`desktop-bootstrap` meeting every `isOwnApp`
 *   condition, arrived from this machine), a window or app paired here with a
 *   one-time code or signed in by a code the owner approved here, a phone link, an approved Connect device, and in dev mode
 *   the dev token;
 * - code: everything else. Another machine's credential (a coordinator
 *   principal) is code whatever subject it carries, and so is any bot, the
 *   command line, the startup link, an MCP client and any subject this table
 *   does not know.
 *
 * Codes minted on this machine carry no record of who minted them (D-10), so
 * a code that local code minted is classified by its subject and principal
 * alone: the residual the spec states.
 *
 * Pure apart from the lookups it is given: the approved list, and the name of
 * a calling machine.
 */
import type {
  CardAnswerPresence,
  CardAnswerProvenance,
  CardAnswerRoute,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import { DESKTOP_OWNER_SUBJECT } from "./deviceApprover.ts";
import {
  type ApprovedDevice,
  isOwnAppSession,
  type PersonDeviceSession,
  personDeviceOf,
} from "./personDevice.ts";

/** The session facts the classifier reads, all from this machine's own session row. */
export interface AnswerSession extends PersonDeviceSession {
  readonly subject: string;
  readonly scopes: ReadonlyArray<string> | ReadonlySet<string>;
  readonly principal?:
    | { readonly kind: string; readonly environmentId?: string | undefined }
    | undefined;
  /**
   * Whether the request the session is answering on came straight from this
   * machine (`deviceApprover.arrivedFromThisMachine` on its upgrade request).
   * Only the own-app row reads it.
   */
  readonly arrivedFromThisMachine: boolean;
}

export interface AnswerProvenanceContext {
  /** The approved list (`approvedNameFrom`): a key's stored name, or null when it is not on it. */
  readonly approvedDevice: (key: string) => Effect.Effect<ApprovedDevice | string | null>;
  /** The name this machine knows another machine by, from its environment id. */
  readonly machineLabelOf?:
    | ((environmentId: string) => Effect.Effect<string | undefined>)
    | undefined;
  /** This machine, for answers given on it. */
  readonly thisMachine?:
    | { readonly environmentId: string; readonly label?: string | undefined }
    | undefined;
  /** The dev token is the owner only in dev mode. */
  readonly devMode: boolean;
}

/** The management token a fleet invitation hands another machine. */
const MANAGEMENT_KEY_SUBJECT = "fleet-invitation";
/** Worker grants and outside MCP clients (`EnvironmentAuth.MCP_CLIENT_SUBJECT`). */
const MCP_CLIENT_SUBJECT = "mcp-client";
/** A browser or app paired on this machine with a one-time code. */
const PAIRED_WINDOW_SUBJECT = "one-time-token";
/**
 * A browser or phone that asked to sign in and that this machine's owner
 * approved by its code here (`deviceSignInHttp.ts`): only a machine-owner
 * session may approve, never another machine's credential.
 */
const DEVICE_SIGN_IN_SUBJECT = "device-approval";
const CONNECT_SUBJECT = "cloud-connect";
/**
 * The command line's own sessions, `auth session issue`, and the startup link
 * from the service's log (D-07): anything with a shell here can hold them.
 */
const LOCAL_CLI_SUBJECTS: ReadonlySet<string> = new Set([
  "local-cli-owner",
  "local-cli-credential",
  "cli-issued-session",
  "administrative-bootstrap",
]);
/**
 * The dev token, and the session a dev browser redeems it for: the owner in
 * dev mode only.
 */
const DEV_TOKEN_SUBJECTS: ReadonlySet<string> = new Set([
  "reusable-dev-token",
  "reusable-dev-token-child",
]);

/** Names come from this machine's own lists; a blank or runaway one is dropped. */
const MAX_LABEL_LENGTH = 120;
const cleanLabel = (label: string | undefined): string | undefined => {
  const trimmed = label?.trim();
  if (trimmed === undefined || trimmed.length === 0) return undefined;
  return trimmed.length > MAX_LABEL_LENGTH ? `${trimmed.slice(0, MAX_LABEL_LENGTH - 1)}…` : trimmed;
};

const machineFields = (
  machine: { readonly environmentId: string; readonly label?: string | undefined } | undefined,
): Pick<CardAnswerProvenance, "machineId" | "machineLabel"> => {
  if (machine === undefined || machine.environmentId.trim().length === 0) return {};
  const label = cleanLabel(machine.label);
  return {
    machineId: machine.environmentId,
    ...(label === undefined ? {} : { machineLabel: label }),
  };
};

const deviceFields = (
  label: string | undefined,
  shortId: string | undefined,
): Pick<CardAnswerProvenance, "deviceLabel" | "deviceShortId"> => {
  const clean = cleanLabel(label);
  return {
    ...(clean === undefined ? {} : { deviceLabel: clean }),
    ...(shortId === undefined ? {} : { deviceShortId: shortId }),
  };
};

const routeOfCoordinator = (subject: string): CardAnswerRoute => {
  if (subject === MANAGEMENT_KEY_SUBJECT) return "management-key";
  if (subject === MCP_CLIENT_SUBJECT) return "worker-grant";
  // A pairing code another machine minted here (a fleet-paired tailnet
  // window), or any other subject it holds.
  return "fleet-window";
};

/** The approved list's name for a key, never the name a device gave itself. */
const listedName = (
  key: string,
  approvedDevice: AnswerProvenanceContext["approvedDevice"],
): Effect.Effect<string | undefined> =>
  approvedDevice(key).pipe(
    Effect.map((approved) =>
      approved === null ? undefined : typeof approved === "string" ? approved : approved.name,
    ),
  );

const code = (
  route: CardAnswerRoute,
  rest: Omit<CardAnswerProvenance, "presence" | "route"> = {},
): CardAnswerProvenance => ({ presence: "code", route, ...rest });

const person = (
  route: CardAnswerRoute,
  rest: Omit<CardAnswerProvenance, "presence" | "route"> = {},
): CardAnswerProvenance => ({ presence: "person", route, ...rest });

/**
 * Who a session is when it answers a card, by the AC-02 table. Never fails: a
 * session it cannot place is code.
 */
export const classifyAnswerSession = (
  session: AnswerSession,
  context: AnswerProvenanceContext,
): Effect.Effect<CardAnswerProvenance> =>
  Effect.gen(function* () {
    const here = machineFields(context.thisMachine);

    // Another machine's credential, whatever else it says: its management key,
    // its worker grants, and every code it minted here (a fleet-paired window).
    if (session.principal?.kind === "coordinator") {
      const environmentId = session.principal.environmentId;
      const label =
        environmentId === undefined || context.machineLabelOf === undefined
          ? undefined
          : yield* context.machineLabelOf(environmentId);
      return code(
        routeOfCoordinator(session.subject),
        environmentId === undefined ? {} : machineFields({ environmentId, label }),
      );
    }

    if (session.subject === MCP_CLIENT_SUBJECT) return code("mcp-client");

    // `auth session issue` can borrow any subject, but always records a bot.
    if (session.clientDeviceType === "bot") return code("local-cli", here);

    if (session.subject === DESKTOP_OWNER_SUBJECT)
      return isOwnAppSession(session) && session.arrivedFromThisMachine
        ? person("own-app", here)
        : code("local-cli", here);

    // A Connect sign-in: a person only with its own key on the approved list,
    // acting for no one else (personDevice.ts).
    if (session.subject === CONNECT_SUBJECT) {
      const outcome = yield* personDeviceOf(session, context.approvedDevice);
      if ("device" in outcome)
        return person("connect-device", deviceFields(outcome.device.label, outcome.device.shortId));
      const gated = ConnectDeviceTrust.gatedDevice(session);
      if (gated === null || gated.key === null) return code("connect-device");
      return code(
        "connect-device",
        deviceFields(
          yield* listedName(gated.key, context.approvedDevice),
          ConnectDeviceTrust.deviceShortIdOfKey(gated.key),
        ),
      );
    }

    // A phone link: only a session with no coordinator principal can mint one
    // (`phoneMint`), so another machine never holds one.
    if (session.subject.startsWith(ConnectDeviceTrust.PHONE_LINK_PREFIX)) {
      const gated = ConnectDeviceTrust.gatedDevice(session);
      if (gated === null || gated.key === null) return person("phone");
      return person(
        "phone",
        deviceFields(
          yield* listedName(gated.key, context.approvedDevice),
          ConnectDeviceTrust.deviceShortIdOfKey(gated.key),
        ),
      );
    }

    if (session.subject === PAIRED_WINDOW_SUBJECT || session.subject === DEVICE_SIGN_IN_SUBJECT)
      return person("paired-window", here);

    if (DEV_TOKEN_SUBJECTS.has(session.subject))
      return context.devMode && session.boundDevice === undefined && session.deviceKey === undefined
        ? person("own-app", here)
        : code("unknown", here);

    if (LOCAL_CLI_SUBJECTS.has(session.subject)) return code("local-cli", here);

    // A management key from before principals, with no machine recorded.
    if (session.subject === MANAGEMENT_KEY_SUBJECT) return code("management-key");

    return code("unknown");
  });

/**
 * Who a session counts as on a card, for the session state a window reads
 * before the press (AC-06). The same table as an answer; names are not needed.
 */
export const sessionCardAnswerPresence = (
  session: Omit<AnswerSession, "arrivedFromThisMachine">,
  arrivedFromThisMachine: boolean,
  context: Pick<AnswerProvenanceContext, "approvedDevice" | "devMode">,
): Effect.Effect<CardAnswerPresence> =>
  classifyAnswerSession({ ...session, arrivedFromThisMachine }, context).pipe(
    Effect.map((provenance) => provenance.presence),
  );

/**
 * The app's own responders (Full access, settle, timers, sweeps). Only an
 * in-process caller can pass it: no RPC field maps to it (AC-04).
 */
export const systemAnswerProvenance = (
  thisMachine?: AnswerProvenanceContext["thisMachine"],
): CardAnswerProvenance => ({ presence: "system", route: "server", ...machineFields(thisMachine) });

/** A command that reached the orchestrator without provenance: code (D-08, fail closed). */
export const UNKNOWN_ANSWER_PROVENANCE: CardAnswerProvenance = {
  presence: "code",
  route: "unknown",
};

/** An agent answered: code, whatever session carried it, with its thread. */
export const answeredByThread = (
  provenance: CardAnswerProvenance,
  threadId: string,
): CardAnswerProvenance => ({ ...provenance, presence: "code", threadId });

/** `machineLabelOf` from a fleet list (`studio-fleet.json`): its name for each environment id. */
export const machineLabelFromFleet =
  (
    config:
      | {
          readonly machines: ReadonlyArray<{
            readonly environmentId: string;
            readonly label: string;
          }>;
        }
      | null
      | undefined,
  ) =>
  (environmentId: string): Effect.Effect<string | undefined> =>
    Effect.succeed(
      cleanLabel(
        config?.machines.find((machine) => machine.environmentId === environmentId)?.label,
      ),
    );
