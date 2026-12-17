/**
 * Who owns each process on the machine: a Persi thread, Persi itself, another app, or
 * "macOS and other users" (`system`).
 *
 * Two parts:
 * - `ProcessOwnerRegistry`, an in-memory map of the processes Persi started to their owner
 *   (agent sessions, terminals, preview browsers, HTML render). Spawn sites register a root
 *   with its pid; the preview service supplies its browser roots as a set. Entries are pinned
 *   to the first sampled process with that pid and dropped when it is gone, so a reused pid
 *   never inherits an owner.
 * - `attributeProcesses`, a pure function from one sample's rows to an owner per pid, in the
 *   order of increment 1904 AC-02.
 *
 * The default registry does nothing, so tests and tools that never sample the machine pay
 * nothing; the server provides `layer`.
 */
import type {
  MachineProcessRow,
  MachineResourceOwnerKind,
  MachineResourceProcessRole,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

import type { ThreadOwnerInfo } from "./ThreadOwnerIndex.ts";

// ---------------------------------------------------------------------------
// Registered owners

export type RegisteredProcessOwner =
  | {
      readonly kind: "thread";
      readonly threadId: string;
      readonly role: MachineResourceProcessRole;
      readonly terminalId?: string;
      readonly previewTabId?: string;
      /** One process serving several threads, such as the Codex app-server. */
      readonly shared?: boolean;
      readonly detail?: string;
    }
  | {
      readonly kind: "persi";
      readonly role: MachineResourceProcessRole;
      readonly terminalId?: string;
      readonly detail?: string;
    }
  | {
      /** A preview browser holding tabs of several threads. */
      readonly kind: "shared-preview";
      /** The owner id, "preview-shared:<n>". */
      readonly ownerId: string;
      readonly threadIds: ReadonlyArray<string>;
      readonly role: MachineResourceProcessRole;
      readonly detail?: string;
    };

export interface ProcessOwnerRootInput {
  /** Replaces an earlier root with the same key. Defaults to "pid:<pid>". */
  readonly key?: string;
  readonly pid: number;
  /** When known; otherwise the registry pins the root to the first sampled start time. */
  readonly startTimeMs?: number;
  readonly owner: RegisteredProcessOwner;
}

export interface ProcessOwnerRoot {
  readonly key: string;
  readonly pid: number;
  readonly startTimeMs?: number;
  /** A process that started after this cannot be the registered one. */
  readonly registeredAtMs?: number;
  readonly owner: RegisteredProcessOwner;
}

/** Start times from `ps` have one-second resolution; the sidecar's are exact. */
const START_TIME_SLACK_MS = 1_000;
const MAX_REGISTERED_ROOTS = 4_096;

/** Whether `row` is the process the root was registered for, not a later one with its pid. */
function rootMatchesRow(
  root: Pick<ProcessOwnerRoot, "pid" | "startTimeMs" | "registeredAtMs">,
  row: Pick<MachineProcessRow, "pid" | "startTimeMs">,
): boolean {
  if (root.pid !== row.pid) return false;
  if (root.startTimeMs !== undefined) {
    return Math.abs(row.startTimeMs - root.startTimeMs) <= START_TIME_SLACK_MS;
  }
  if (root.registeredAtMs !== undefined) {
    return row.startTimeMs <= root.registeredAtMs + START_TIME_SLACK_MS;
  }
  return true;
}

/**
 * Terminal "threads" that are panels, not threads: their terminals count as Persi.
 * The ids come from apps/web (MachineTerminal, rightPanelStore, AgentSetupPanel).
 */
const PANEL_TERMINAL_THREAD_IDS = new Set([
  "machine-terminal",
  "pull-requests-panel",
  "onboarding-agent-setup",
]);

export function terminalProcessOwner(threadId: string, terminalId: string): RegisteredProcessOwner {
  return PANEL_TERMINAL_THREAD_IDS.has(threadId)
    ? { kind: "persi", role: "terminal", terminalId }
    : { kind: "thread", threadId, role: "terminal", terminalId };
}

export interface ProcessOwnerRegistryShape {
  readonly registerRoot: (input: ProcessOwnerRootInput) => Effect.Effect<void>;
  readonly unregister: (
    match: { readonly key: string } | { readonly pid: number; readonly startTimeMs?: number },
  ) => Effect.Effect<void>;
  /** Replaces every preview browser root with `roots` (the preview service owns that set). */
  readonly setPreviewRoots: (roots: ReadonlyArray<ProcessOwnerRootInput>) => Effect.Effect<void>;
  /** Registered roots, then preview roots; a preview root wins for the same pid. */
  readonly roots: Effect.Effect<ReadonlyArray<ProcessOwnerRoot>>;
  /**
   * Pins roots without a start time to the sampled process and drops roots whose process
   * is gone or was replaced. Only roots registered before `sampledAtMs` are judged.
   */
  readonly reconcile: (
    rows: ReadonlyMap<number, Pick<MachineProcessRow, "pid" | "startTimeMs">>,
    sampledAtMs: number,
  ) => Effect.Effect<void>;
}

const unregistered: ProcessOwnerRegistryShape = {
  registerRoot: () => Effect.void,
  unregister: () => Effect.void,
  setPreviewRoots: () => Effect.void,
  roots: Effect.succeed([]),
  reconcile: () => Effect.void,
};

export const ProcessOwnerRegistry = Context.Reference<ProcessOwnerRegistryShape>(
  "specweave-studio/resourceTelemetry/ProcessOwnerRegistry",
  { defaultValue: () => unregistered },
);

const rootKey = (input: ProcessOwnerRootInput) => input.key ?? `pid:${input.pid}`;

const toRoot = (input: ProcessOwnerRootInput, registeredAtMs: number): ProcessOwnerRoot => ({
  key: rootKey(input),
  pid: input.pid,
  ...(input.startTimeMs === undefined ? {} : { startTimeMs: input.startTimeMs }),
  registeredAtMs,
  owner: input.owner,
});

const validPid = (pid: number) => Number.isSafeInteger(pid) && pid > 1;

const make = Effect.sync((): ProcessOwnerRegistryShape => {
  const registered = new Map<string, ProcessOwnerRoot>();
  let previewRoots: ReadonlyArray<ProcessOwnerRoot> = [];

  return {
    registerRoot: (input) =>
      Effect.gen(function* () {
        if (!validPid(input.pid)) return;
        const now = yield* Clock.currentTimeMillis;
        const key = rootKey(input);
        registered.delete(key);
        registered.set(key, toRoot(input, now));
        // A runaway spawn loop must not grow the map without bound; drop the oldest.
        while (registered.size > MAX_REGISTERED_ROOTS) {
          const oldest = registered.keys().next().value;
          if (oldest === undefined) break;
          registered.delete(oldest);
        }
      }),
    unregister: (match) =>
      Effect.sync(() => {
        if ("key" in match) {
          registered.delete(match.key);
          return;
        }
        for (const [key, root] of registered) {
          if (
            root.pid === match.pid &&
            (match.startTimeMs === undefined ||
              rootMatchesRow(root, { pid: match.pid, startTimeMs: match.startTimeMs }))
          ) {
            registered.delete(key);
          }
        }
      }),
    setPreviewRoots: (roots) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        previewRoots = roots.filter((root) => validPid(root.pid)).map((root) => toRoot(root, now));
      }),
    roots: Effect.sync(() => [...registered.values(), ...previewRoots]),
    reconcile: (byPid, sampledAtMs) =>
      Effect.sync(() => {
        for (const [key, root] of registered) {
          if (root.registeredAtMs !== undefined && root.registeredAtMs > sampledAtMs) continue;
          const row = byPid.get(root.pid);
          if (row === undefined || !rootMatchesRow(root, row)) {
            registered.delete(key);
          } else if (root.startTimeMs === undefined) {
            registered.set(key, { ...root, startTimeMs: row.startTimeMs });
          }
        }
      }),
  };
});

export const layer = Layer.effect(ProcessOwnerRegistry, make);

/** Registers `input` for the life of the current scope. */
export const registerRootScoped = (
  input: ProcessOwnerRootInput,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const registry = yield* ProcessOwnerRegistry;
    const key = rootKey(input);
    yield* Effect.acquireRelease(registry.registerRoot({ ...input, key }), () =>
      registry.unregister({ key }),
    );
  });

/**
 * The owner a spawn site should record when it does not know one itself, such as the HTML
 * render browser. A caller that knows the thread provides it around the spawn.
 */
export const CurrentProcessOwner = Context.Reference<RegisteredProcessOwner | undefined>(
  "specweave-studio/resourceTelemetry/CurrentProcessOwner",
  { defaultValue: () => undefined },
);

// ---------------------------------------------------------------------------
// Meta cache: the sidecar sends a process's meta only the first time it reports it.

export type ProcessMetaCache = ReadonlyMap<number, MachineProcessRow>;

/**
 * Build a single PID index for metadata, registered roots, attribution and CPU accounting.
 * Replacing the previous table forgets exited processes. Never carry metadata across PID reuse.
 */
export function mergeProcessMeta(
  previous: ProcessMetaCache,
  rows: ReadonlyArray<MachineProcessRow>,
): ProcessMetaCache {
  const next = new Map<number, MachineProcessRow>();
  for (const row of rows) {
    const last = previous.get(row.pid);
    if (
      row.meta !== undefined ||
      last?.meta === undefined ||
      row.startTimeMs !== last.startTimeMs ||
      row.readable !== last.readable ||
      row.uid !== last.uid ||
      row.name !== last.name
    ) {
      next.set(row.pid, row);
      continue;
    }
    const unchanged =
      row.ppid === last.ppid &&
      row.cpuTimeMs === last.cpuTimeMs &&
      row.childCpuTimeMs === last.childCpuTimeMs &&
      row.memoryBytes === last.memoryBytes;
    next.set(row.pid, unchanged ? last : { ...row, meta: last.meta });
  }
  return next;
}

// ---------------------------------------------------------------------------
// Attribution

export type AttributionRow = Pick<
  MachineProcessRow,
  "pid" | "ppid" | "startTimeMs" | "name" | "readable" | "meta"
>;

export interface AttributionContext {
  readonly roots: ReadonlyArray<ProcessOwnerRoot>;
  readonly threads: ReadonlyMap<string, ThreadOwnerInfo>;
  readonly persi: {
    readonly serverPid: number;
    /** The desktop app's main process, when the server runs inside it. */
    readonly electronMainPid?: number;
    readonly sidecarPid?: number;
  };
}

/** Which rule of AC-02 decided the owner. */
export type AttributionRule =
  | "registered"
  | "persi-pin"
  | "marker"
  | "shared-provider-cwd"
  | "ancestor"
  | "cwd"
  | "persi-tree"
  | "app"
  | "system";

export interface ProcessOwnerAssignment {
  /** "thread:<threadId>", "persi", "app:<name>", "system" or "preview-shared:<n>". */
  readonly ownerId: string;
  readonly kind: MachineResourceOwnerKind;
  /** The owner's name: thread title (or its id when unknown), app name, "Persi". */
  readonly label: string;
  readonly role: MachineResourceProcessRole;
  readonly rule: AttributionRule;
  readonly threadId?: string;
  readonly sharedThreadIds?: ReadonlyArray<string>;
  readonly terminalId?: string;
  readonly previewTabId?: string;
  /** This process serves several threads (shared provider or shared preview browser). */
  readonly shared?: boolean;
  readonly detail?: string;
}

const PERSI_OWNER_ID = "persi";
const SYSTEM_OWNER_ID = "system";
const PERSI_OWNER_LABEL = "Persi";
const SYSTEM_OWNER_LABEL = "macOS and other users";
const SHARED_PREVIEW_LABEL = "Shared preview browser";

export const threadOwnerId = (threadId: string) => `thread:${threadId}`;

/** The Codex app-server serves every Codex thread of a project from one process. */
function isSharedProviderRow(row: AttributionRow): boolean {
  return /(^|\/)codex$/.test(row.name) && /\bapp-server\b/.test(row.meta?.command ?? "");
}

/** "Google Chrome" for any process inside Google Chrome.app, helpers included. */
function appBundleName(exePath: string | undefined): string | undefined {
  if (exePath === undefined) return undefined;
  const match = /(?:^|\/)([^/]+)\.app(?:\/|$)/.exec(exePath);
  return match?.[1];
}

const executableName = (row: AttributionRow) => {
  const exePath = row.meta?.exePath;
  const base = exePath === undefined ? "" : (exePath.split(/[\\/]/).pop() ?? "");
  return base.length > 0 ? base : row.name.length > 0 ? row.name : `pid ${row.pid}`;
};

function appLabel(row: AttributionRow, byPid: ReadonlyMap<number, AttributionRow>): string {
  const responsiblePid = row.meta?.responsiblePid;
  if (responsiblePid !== undefined && responsiblePid !== row.pid) {
    const responsible = byPid.get(responsiblePid);
    if (responsible !== undefined) {
      return appBundleName(responsible.meta?.exePath) ?? executableName(responsible);
    }
  }
  return appBundleName(row.meta?.exePath) ?? executableName(row);
}

const isInside = (path: string, root: string) =>
  path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);

// Normalize only drive-qualified paths and UNC shares. Backslashes in a POSIX path
// are ordinary filename characters and must never select a different thread.
const comparablePath = (path: string) =>
  /^(?:[A-Za-z]:[\\/]|\\\\)/u.test(path) ? path.replaceAll("\\", "/").toLowerCase() : path;

const trimTrailingSlash = (path: string) =>
  path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;

/** Worktree path to its thread, only for paths exactly one thread uses. Longest first. */
function worktreeIndex(threads: ReadonlyMap<string, ThreadOwnerInfo>) {
  const byPath = new Map<string, string | null>();
  for (const thread of threads.values()) {
    if (thread.worktreePath === null) continue;
    const path = trimTrailingSlash(comparablePath(thread.worktreePath));
    byPath.set(path, byPath.has(path) ? null : thread.threadId);
  }
  return [...byPath]
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .toSorted((left, right) => right[0].length - left[0].length);
}

interface Resolved {
  readonly assignment: ProcessOwnerAssignment;
  /** The thread came down from a shared provider, so a worktree cwd should win over it. */
  readonly sharedLineage: boolean;
}

/** Roles a child keeps from its parent; any other parent role makes the child "other". */
const INHERITED_ROLES = new Set<MachineResourceProcessRole>(["preview-browser", "helper"]);

/**
 * One owner per row, decided in this order (AC-02): registered root; Persi's own server,
 * window and sidecar; the thread marker; a worktree cwd under a shared provider; the nearest
 * thread-owned ancestor; a worktree cwd; the Persi app tree; the app (by responsible process,
 * then .app bundle, then executable); otherwise `system`.
 *
 * `rows` must carry their meta (see `mergeProcessMeta`). A parent that started after its
 * child is a reused pid and is ignored.
 */
export function attributeProcesses(
  rows: ReadonlyArray<AttributionRow>,
  context: AttributionContext,
  byPid: ReadonlyMap<number, AttributionRow> = new Map(rows.map((row) => [row.pid, row])),
): ReadonlyMap<number, ProcessOwnerAssignment> {
  const rootsByPid = new Map<number, ProcessOwnerRoot>();
  for (const root of context.roots) rootsByPid.set(root.pid, root);
  const worktrees = worktreeIndex(context.threads);
  const pins = new Map<number, MachineResourceProcessRole>([[context.persi.serverPid, "server"]]);
  if (context.persi.electronMainPid !== undefined) {
    pins.set(context.persi.electronMainPid, "window");
  }
  if (context.persi.sidecarPid !== undefined) pins.set(context.persi.sidecarPid, "monitor");

  const results = new Map<number, Resolved>();
  const visiting = new Set<number>();

  const threadAssignment = (
    threadId: string,
    role: MachineResourceProcessRole,
    rule: AttributionRule,
    extra: Partial<ProcessOwnerAssignment> = {},
  ): ProcessOwnerAssignment => ({
    ownerId: threadOwnerId(threadId),
    kind: "thread",
    label: context.threads.get(threadId)?.title || threadId,
    role,
    rule,
    threadId,
    ...extra,
  });

  const persiAssignment = (
    role: MachineResourceProcessRole,
    rule: AttributionRule,
    extra: Partial<ProcessOwnerAssignment> = {},
  ): ProcessOwnerAssignment => ({
    ownerId: PERSI_OWNER_ID,
    kind: "persi",
    label: PERSI_OWNER_LABEL,
    role,
    rule,
    ...extra,
  });

  const fromRoot = (root: ProcessOwnerRoot, row: AttributionRow): Resolved => {
    const owner = root.owner;
    const detail = owner.detail === undefined ? {} : { detail: owner.detail };
    switch (owner.kind) {
      case "thread": {
        const shared = owner.shared === true || isSharedProviderRow(row);
        return {
          assignment: threadAssignment(owner.threadId, owner.role, "registered", {
            ...detail,
            ...(owner.terminalId === undefined ? {} : { terminalId: owner.terminalId }),
            ...(owner.previewTabId === undefined ? {} : { previewTabId: owner.previewTabId }),
            ...(shared ? { shared: true } : {}),
          }),
          sharedLineage: shared,
        };
      }
      case "persi":
        return {
          assignment: persiAssignment(owner.role, "registered", {
            ...detail,
            ...(owner.terminalId === undefined ? {} : { terminalId: owner.terminalId }),
          }),
          sharedLineage: false,
        };
      case "shared-preview":
        return {
          assignment: {
            ownerId: owner.ownerId,
            kind: "thread",
            label: SHARED_PREVIEW_LABEL,
            role: owner.role,
            rule: "registered",
            sharedThreadIds: owner.threadIds,
            shared: true,
            ...detail,
          },
          sharedLineage: false,
        };
    }
  };

  const parentOf = (row: AttributionRow): AttributionRow | undefined => {
    if (row.ppid <= 1 || row.ppid === row.pid) return undefined;
    const parent = byPid.get(row.ppid);
    // A parent that started after its child is a later process that reused the pid.
    return parent !== undefined && parent.startTimeMs <= row.startTimeMs ? parent : undefined;
  };

  const threadByCwd = (row: AttributionRow): string | undefined => {
    const cwd = row.meta?.cwd;
    if (cwd === undefined || cwd.length === 0) return undefined;
    const current = comparablePath(cwd);
    return worktrees.find(([path]) => isInside(current, path))?.[1];
  };

  const inheritedRole = (
    parent: Resolved,
    parentRow: AttributionRow,
  ): MachineResourceProcessRole => {
    if (pins.has(parentRow.pid)) return "helper";
    return INHERITED_ROLES.has(parent.assignment.role) ? parent.assignment.role : "other";
  };

  const decide = (row: AttributionRow): Resolved => {
    const root = rootsByPid.get(row.pid);
    if (root !== undefined && rootMatchesRow(root, row)) return fromRoot(root, row);

    const pin = pins.get(row.pid);
    if (pin !== undefined) {
      return { assignment: persiAssignment(pin, "persi-pin"), sharedLineage: false };
    }

    const parentRow = parentOf(row);
    const parent = parentRow === undefined ? undefined : resolve(parentRow);

    const marker = row.meta?.threadId;
    if (marker !== undefined) {
      const shared = isSharedProviderRow(row);
      const role =
        parentRow !== undefined && parentRow.pid === context.persi.serverPid ? "agent" : "other";
      return {
        assignment: threadAssignment(marker, role, "marker", shared ? { shared: true } : {}),
        sharedLineage: shared,
      };
    }

    if (parent !== undefined && parentRow !== undefined && parent.assignment.kind === "thread") {
      if (parent.sharedLineage) {
        const byCwd = threadByCwd(row);
        if (byCwd !== undefined) {
          return {
            assignment: threadAssignment(byCwd, "other", "shared-provider-cwd"),
            sharedLineage: false,
          };
        }
      }
      const inherited = parent.assignment;
      return {
        assignment: {
          ownerId: inherited.ownerId,
          kind: inherited.kind,
          label: inherited.label,
          role: inheritedRole(parent, parentRow),
          rule: "ancestor",
          ...(inherited.threadId === undefined ? {} : { threadId: inherited.threadId }),
          ...(inherited.sharedThreadIds === undefined
            ? {}
            : { sharedThreadIds: inherited.sharedThreadIds }),
          ...(inherited.terminalId === undefined ? {} : { terminalId: inherited.terminalId }),
          ...(inherited.sharedThreadIds === undefined ? {} : { shared: true }),
        },
        sharedLineage: parent.sharedLineage,
      };
    }

    const byCwd = threadByCwd(row);
    if (byCwd !== undefined) {
      return { assignment: threadAssignment(byCwd, "other", "cwd"), sharedLineage: false };
    }

    if (parent !== undefined && parentRow !== undefined && parent.assignment.kind === "persi") {
      return {
        assignment: persiAssignment(
          inheritedRole(parent, parentRow),
          "persi-tree",
          parent.assignment.terminalId === undefined
            ? {}
            : { terminalId: parent.assignment.terminalId },
        ),
        sharedLineage: false,
      };
    }

    // macOS names Persi responsible for every process it started, even one reparented to
    // launchd; such a process is Persi's, not another app called "Persi".
    const responsiblePid = row.meta?.responsiblePid;
    if (responsiblePid !== undefined && responsiblePid !== row.pid && pins.has(responsiblePid)) {
      return { assignment: persiAssignment("other", "persi-tree"), sharedLineage: false };
    }

    if (row.readable) {
      const label = appLabel(row, byPid);
      return {
        assignment: { ownerId: `app:${label}`, kind: "app", label, role: "other", rule: "app" },
        sharedLineage: false,
      };
    }
    return {
      assignment: {
        ownerId: SYSTEM_OWNER_ID,
        kind: "system",
        label: SYSTEM_OWNER_LABEL,
        role: "other",
        rule: "system",
      },
      sharedLineage: false,
    };
  };

  function resolve(row: AttributionRow): Resolved | undefined {
    const known = results.get(row.pid);
    if (known !== undefined) return known;
    // A ppid cycle (possible in a torn sample): the row on the cycle gets no parent.
    if (visiting.has(row.pid)) return undefined;
    visiting.add(row.pid);
    const resolved = decide(row);
    visiting.delete(row.pid);
    results.set(row.pid, resolved);
    return resolved;
  }

  const assignments = new Map<number, ProcessOwnerAssignment>();
  for (const row of rows) {
    const resolved = resolve(row);
    if (resolved !== undefined) assignments.set(row.pid, resolved.assignment);
  }
  return assignments;
}
