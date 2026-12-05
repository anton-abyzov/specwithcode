/**
 * The one shape both sides of a plan are reduced to: what a manifest asks for
 * and what the running app has. Everything here is plain data in
 * SpecWithCode's own terms (projects, tracks, routines, connections, skills),
 * with nothing specific to one model vendor.
 *
 * @module configAsCode/model
 */

export const TRACK_NAMES = ["daily", "complex", "review"] as const;
export type TrackName = (typeof TRACK_NAMES)[number];

/** One row of a track: `<provider>/<model>` and the options saved with it. */
export interface TrackRow {
  readonly model: string;
  /** Model options by id, such as `ultracode: true` or `reasoningEffort: "high"`. */
  readonly options: Readonly<Record<string, string | boolean>>;
}

/** A track left out is not managed; an empty list is the app's built-in order. */
export type Tracks = Partial<Record<TrackName, ReadonlyArray<TrackRow>>>;

/** Where `apply` reads a secret from. The value itself is never in a manifest. */
export interface SecretReference {
  /** `env:NAME` or `file:PATH`. */
  readonly secretRef: string;
  /** Raise it to write the secret again, for a rotation. */
  readonly secretVersion: number;
}

export type RoutineTrigger =
  | { readonly type: "interval"; readonly everyMs: number }
  | {
      readonly type: "fixed_time";
      readonly timeOfDay: string;
      readonly weekdays?: ReadonlyArray<number>;
    }
  | { readonly type: "monthly"; readonly dayOfMonth: number; readonly timeOfDay: string }
  | { readonly type: "once"; readonly at: string }
  | { readonly type: "manual" }
  | {
      readonly type: "webhook";
      readonly signature: {
        readonly header: string;
        readonly encoding: "hex" | "base64";
        readonly prefix: string;
      } | null;
      readonly maxDeliveryAgeMinutes: number | null;
      readonly github: Readonly<Record<string, unknown>> | null;
    };

export interface RoutineCheck {
  readonly command: string;
  readonly timeoutMs?: number;
  readonly stopAfterPass?: boolean;
}

export interface RoutineBrief {
  readonly inputs: ReadonlyArray<{ readonly label: string; readonly location: string }>;
  readonly output: string | null;
  readonly prepareOnly: boolean;
}

export interface RoutineSpec {
  readonly name: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly trigger: RoutineTrigger;
  readonly check: RoutineCheck | null;
  readonly brief: RoutineBrief | null;
  /** A pinned `<provider>/<model>` row, or null to follow the thread's model. */
  readonly model: TrackRow | null;
}

export interface DesiredRoutine extends RoutineSpec {
  /** Binds the entry to one live routine when two share a name. */
  readonly id?: string;
  readonly deletionProtection: boolean;
  /** The webhook signing secret, when the trigger checks a signature. */
  readonly signatureSecret: SecretReference | null;
}

export interface LiveRoutine extends RoutineSpec {
  readonly id: string;
  /** Whether the app holds a signing secret for the webhook. */
  readonly signatureSecretSet: boolean;
  /** Passed back on a change when another machine runs the routine. */
  readonly definitionHash?: string;
  /** False for a routine tied to one thread, which a manifest cannot describe. */
  readonly ownThread: boolean;
}

export interface ConnectionSpec {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Names of the environment variables the command is given. */
  readonly envKeys: ReadonlyArray<string>;
  readonly allowedTools: ReadonlyArray<string>;
}

export interface DesiredConnection extends ConnectionSpec {
  /** Where each variable's value comes from; a key left out is not written. */
  readonly env: Readonly<Record<string, SecretReference | null>>;
}

export interface LiveConnection extends ConnectionSpec {
  readonly revision: number;
  readonly status: string;
  /** The tools the connection offered when the app last checked it. */
  readonly tools: ReadonlyArray<string>;
}

export interface DesiredSkill {
  readonly name: string;
  /** The connected skill repository to install it from when it is missing. */
  readonly repo?: string;
}

export interface DesiredProject {
  readonly name: string;
  /** Absolute folder on the target machine. */
  readonly folder: string;
  /** The folder as the manifest spells it, for messages and export. */
  readonly folderText: string;
  /** New threads get their own worktree; left out, the setting is not managed. */
  readonly worktrees?: boolean;
  readonly deletionProtection: boolean;
  readonly tracks: Tracks;
  readonly routines: ReadonlyArray<DesiredRoutine>;
  readonly connections: ReadonlyArray<DesiredConnection>;
  readonly skills: ReadonlyArray<DesiredSkill>;
}

export interface LiveProject {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly worktrees: boolean | undefined;
  /** The project's own tracks; a track left out follows the machine. */
  readonly tracks: Tracks;
  readonly routines: ReadonlyArray<LiveRoutine>;
  readonly connections: ReadonlyArray<LiveConnection>;
  /** Names of the skills installed for the project. */
  readonly skills: ReadonlyArray<string>;
}

export type SkillInstallScope = "user" | "project";

export interface DesiredWorkspace {
  /** The environment id the manifest is for, or `unchecked`. */
  readonly target: string;
  readonly tracks: Tracks;
  readonly skillInstallScope?: SkillInstallScope;
  /** Repository-relative path of the team rules the plan checks against. */
  readonly teamRules?: string;
  readonly projects: ReadonlyArray<DesiredProject>;
}

export interface LiveWorkspaceSnapshot {
  readonly environmentId: string;
  readonly tracks: Required<Tracks>;
  readonly skillInstallScope: SkillInstallScope;
  readonly projects: ReadonlyArray<LiveProject>;
  /** Provider instances this machine can run, as they appear before the `/` in a model. */
  readonly providers: ReadonlyArray<string>;
  /** The driver behind each provider instance, which is what team rules name. */
  readonly providerDrivers: Readonly<Record<string, string>>;
  /** Whether the machine has a public address for webhook routines; null when nothing shows it yet. */
  readonly webhooksReachable: boolean | null;
}

/** `<provider>/<model>` split at the first `/`; null when it is not that. */
export const splitModel = (
  value: string,
): { readonly provider: string; readonly model: string } | null => {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return null;
  return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
};

const sortedRecord = <A>(record: Readonly<Record<string, A>>): Record<string, A> =>
  Object.fromEntries(Object.entries(record).toSorted(([left], [right]) => (left < right ? -1 : 1)));

/** A stable text form of any plain value: object keys sorted, undefined dropped. */
export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? sortedRecord(inner as Record<string, unknown>)
      : inner,
  );

export const sameValue = (left: unknown, right: unknown): boolean =>
  canonical(left) === canonical(right);

export const trackRow = (
  model: string,
  options: Readonly<Record<string, string | boolean>> = {},
): TrackRow => ({
  model,
  // Off is an option's absence in the app, so `false` and left out are one row.
  options: sortedRecord(
    Object.fromEntries(Object.entries(options).filter(([, value]) => value !== false)),
  ),
});
