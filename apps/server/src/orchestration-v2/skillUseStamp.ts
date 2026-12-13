/**
 * Stamps the skill a tool item used on the item when it reaches the server
 * (increment 1781): the name, how it was detected, the `SKILL.md` path, the
 * version the file names and its content hash, as they were at that moment.
 *
 * The stamp travels in the `turn-item.updated` event, so a replay or a
 * projection rebuild keeps it; the projector never resolves a version. An
 * item is stamped once: an incoming stamp, an earlier stamp in this process
 * or the stored item's stamp wins over a new resolution. Resolution is one
 * bounded file read; any failure passes the item through.
 *
 * @module orchestration-v2/skillUseStamp
 */
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- pure path math, so the stamp needs no Path service.
import * as NodePath from "node:path";

import {
  SkillUseStamp,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
  type ProviderSessionId,
  type ServerProvider,
  type ThreadId,
} from "@specweave-studio/contracts";
import {
  detectSkillUse,
  skillNameKey,
  type DetectedSkillUse,
  type SkillUseItem,
} from "@specweave-studio/shared/skillUse";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { SkillFileFact } from "../project/projectSkillsInventory.ts";
import { readSkillFileFacts } from "../project/projectSkillsScan.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

type StampableItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "dynamic_tool" | "command_execution" }
>;

/** A skill the provider reports: only its name and file matter here. */
export interface KnownSkill {
  readonly name: string;
  readonly path: string;
}

/** Where a skill use ran, looked up only when the item names no absolute path. */
export interface SkillUseRunContext {
  /** The folder the provider session ran in, when known. */
  readonly cwd: string | null;
  /** The skills the provider reports for that folder. */
  readonly skills: ReadonlyArray<KnownSkill>;
}

/** `E` is whatever the lookups may fail with; every failure is caught. */
export interface SkillUseStamperDeps<E = never> {
  /** The session folder and the provider's skills for it. */
  readonly runContext: (item: StampableItem) => Effect.Effect<SkillUseRunContext, E>;
  /**
   * The stamp the stored copy of this item carries; null when the stored copy
   * already records this use without one (history from before stamping),
   * which stays unstamped so it is never given today's version.
   */
  readonly storedStamp: (item: StampableItem) => Effect.Effect<SkillUseStamp | null | undefined, E>;
  /** Version and hash facts of one `SKILL.md`. */
  readonly readFacts: (path: string) => Effect.Effect<SkillFileFact | undefined, E>;
  /** The home folder `~/` expands to; null leaves such paths unresolved. */
  readonly homeDir: string | null;
  /** How long one resolution may take. Default {@link STAMP_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
  /** Clock for the facts cache. Default `Date.now`. */
  readonly now?: () => number;
}

export type SkillUseStamper = <T extends OrchestrationV2TurnItem>(item: T) => Effect.Effect<T>;

export const STAMP_TIMEOUT_MS = 1_500;
/** A skill file's facts are reused this long, so a burst of loads reads it once. */
export const FACTS_CACHE_MS = 15_000;
const MAX_FACTS_CACHE = 256;
const MAX_ITEM_CACHE = 2_000;
const SKILL_FILE = "SKILL.md";

const isSkillUseStamp = Schema.is(SkillUseStamp);

function isStampable(item: OrchestrationV2TurnItem): item is StampableItem {
  return item.type === "dynamic_tool" || item.type === "command_execution";
}

/** The parts of a stored item the shared detector reads. */
export function skillUseItemOf(item: StampableItem): SkillUseItem {
  const nativeId = item.nativeItemRef?.nativeId ?? item.id;
  if (item.type === "dynamic_tool") {
    return {
      type: item.type,
      status: item.status,
      toolName: item.toolName,
      title: item.title,
      input: item.input,
      output: item.output,
      nativeId,
    };
  }
  return {
    type: item.type,
    status: item.status,
    title: item.title,
    input: item.input,
    output: item.output,
    command: item.input,
    commandActions: item.commandActions,
    exitCode: item.exitCode ?? null,
    nativeId,
  };
}

function trimmedOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** `acp://command/...` and other URLs are not files. */
function isUrl(path: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(path);
}

/**
 * The absolute `SKILL.md` a path names: a folder gets `SKILL.md` appended,
 * `~/` expands to the home folder and a relative path resolves against the
 * session folder. Null when it cannot be made absolute or is a URL.
 */
export function skillFilePath(
  path: string,
  options: { readonly cwd: string | null; readonly homeDir: string | null },
): string | null {
  const raw = path.trim();
  if (raw.length === 0 || isUrl(raw)) return null;
  let absolute: string;
  if (raw === "~" || raw.startsWith("~/")) {
    if (!options.homeDir) return null;
    absolute = NodePath.join(options.homeDir, raw.slice(1));
  } else if (NodePath.isAbsolute(raw)) {
    absolute = NodePath.normalize(raw);
  } else {
    if (!options.cwd || !NodePath.isAbsolute(options.cwd)) return null;
    absolute = NodePath.resolve(options.cwd, raw);
  }
  const trimmed = absolute.length > 1 ? absolute.replace(/[\\/]+$/, "") : absolute;
  return NodePath.basename(trimmed).toLowerCase() === SKILL_FILE.toLowerCase()
    ? trimmed
    : NodePath.join(trimmed, SKILL_FILE);
}

/** The namespaces the known skills' own names carry, such as a plugin's `impeccable:`. */
export function knownNamespaces(
  skills: ReadonlyArray<{ readonly name: string }>,
): ReadonlySet<string> {
  const namespaces = new Set<string>();
  for (const skill of skills) {
    const colon = skill.name.indexOf(":");
    if (colon > 0) namespaces.add(skill.name.slice(0, colon).trim().toLowerCase());
  }
  return namespaces;
}

/**
 * The known skill a used name means: the exact name first, then the shared
 * name rule, so `specweave-umb:sw-review` finds `sw-review` while a plugin's
 * `notes:notes` never falls back to an unrelated bare `notes`. URL paths are
 * skipped.
 */
export function findKnownSkill(
  name: string,
  skills: ReadonlyArray<KnownSkill>,
): KnownSkill | undefined {
  const files = skills.filter((skill) => !isUrl(skill.path.trim()));
  const lower = name.trim().toLowerCase();
  const exact = files.find((skill) => skill.name.trim().toLowerCase() === lower);
  if (exact) return exact;
  const namespaces = knownNamespaces(files);
  const key = skillNameKey(name, namespaces);
  return files.find((skill) => skillNameKey(skill.name, namespaces) === key);
}

function stampOf(
  detected: DetectedSkillUse,
  path: string | null,
  fact: SkillFileFact | undefined,
): SkillUseStamp | undefined {
  const stamp = {
    name: detected.name.trim(),
    kind: detected.kind,
    path: trimmedOrNull(path),
    version: trimmedOrNull(fact?.pluginVersion ?? null) ?? trimmedOrNull(fact?.fileVersion ?? null),
    digest: trimmedOrNull(fact?.digest ?? null),
  };
  return isSkillUseStamp(stamp) ? stamp : undefined;
}

/** A stamper with its own caches; one per ingestor. */
export function makeSkillUseStamper<E>(deps: SkillUseStamperDeps<E>): SkillUseStamper {
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? STAMP_TIMEOUT_MS;
  const byItem = new Map<string, SkillUseStamp | null>();
  const facts = new Map<string, { readonly at: number; readonly fact: SkillFileFact }>();

  const remember = (id: string, stamp: SkillUseStamp | null) => {
    byItem.delete(id);
    byItem.set(id, stamp);
    if (byItem.size > MAX_ITEM_CACHE) {
      const oldest = byItem.keys().next().value;
      if (oldest !== undefined) byItem.delete(oldest);
    }
  };

  const factsFor = (path: string) =>
    Effect.gen(function* () {
      const cached = facts.get(path);
      if (cached && now() - cached.at < FACTS_CACHE_MS) return cached.fact;
      const fact = yield* deps
        .readFacts(path)
        .pipe(Effect.catchCause(() => Effect.succeed(undefined)));
      facts.delete(path);
      // A failed read is tried again on the next use.
      if (fact === undefined) return fact;
      facts.set(path, { at: now(), fact });
      if (facts.size > MAX_FACTS_CACHE) {
        const oldest = facts.keys().next().value;
        if (oldest !== undefined) facts.delete(oldest);
      }
      return fact;
    });

  const resolve = (item: StampableItem, detected: DetectedSkillUse) =>
    Effect.gen(function* () {
      const named = detected.path?.trim() || null;
      let file = named ? skillFilePath(named, { cwd: null, homeDir: deps.homeDir }) : null;
      if (!file) {
        const context = yield* deps
          .runContext(item)
          .pipe(Effect.catchCause(() => Effect.succeed({ cwd: null, skills: [] })));
        if (named) {
          file = skillFilePath(named, { cwd: context.cwd, homeDir: deps.homeDir });
        } else {
          const known = findKnownSkill(detected.name, context.skills);
          file = known
            ? skillFilePath(known.path, { cwd: context.cwd, homeDir: deps.homeDir })
            : null;
        }
      }
      const fact = file ? yield* factsFor(file) : undefined;
      // A path the item names but the server cannot place is still kept as named.
      return stampOf(detected, file ?? named, fact);
    });

  return <T extends OrchestrationV2TurnItem>(item: T): Effect.Effect<T> => {
    if (!isStampable(item)) return Effect.succeed(item);
    if (item.skillUse !== undefined) {
      remember(item.id, item.skillUse);
      return Effect.succeed(item);
    }
    let detected: DetectedSkillUse | undefined;
    try {
      detected = detectSkillUse(skillUseItemOf(item));
    } catch {
      return Effect.succeed(item);
    }
    if (!detected || !detected.name.trim()) return Effect.succeed(item);
    const use = detected;
    const withStamp = (stamp: SkillUseStamp): T => {
      remember(item.id, stamp);
      return { ...item, skillUse: stamp };
    };
    const earlier = byItem.get(item.id);
    if (earlier === null) return Effect.succeed(item);
    if (earlier) return Effect.succeed(withStamp(earlier));
    return Effect.gen(function* () {
      const stored = yield* deps
        .storedStamp(item)
        .pipe(Effect.catchCause(() => Effect.succeed(undefined)));
      if (stored === null) {
        remember(item.id, null);
        return item;
      }
      if (stored && isSkillUseStamp(stored)) return withStamp(stored);
      const resolved = yield* resolve(item, use).pipe(
        Effect.timeoutOption(timeoutMs),
        Effect.map(Option.getOrUndefined),
        Effect.catchCause(() => Effect.succeed(undefined)),
      );
      const stamp = resolved ?? stampOf(use, null, undefined);
      return stamp ? withStamp(stamp) : item;
    }).pipe(Effect.catchCause(() => Effect.succeed(item)));
  };
}

/** The session folder and the provider's skills for it, from the store and the registry. */
function ingestRunContext(input: {
  readonly projections: Pick<ProjectionStoreV2Shape, "getThreadProviderContext">;
  readonly getProviders: Effect.Effect<ReadonlyArray<ServerProvider>> | undefined;
  readonly providerSessionId: ProviderSessionId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly threadIds: ReadonlyArray<ThreadId>;
}): Effect.Effect<SkillUseRunContext> {
  return Effect.gen(function* () {
    let cwd: string | null = null;
    for (const threadId of new Set(input.threadIds)) {
      const context = yield* input.projections
        .getThreadProviderContext(threadId)
        .pipe(Effect.catchCause(() => Effect.succeed(undefined)));
      if (!context) continue;
      const session = context.providerSessions.find(
        (candidate) => candidate.id === input.providerSessionId,
      );
      cwd = session?.cwd ?? context.thread.worktreePath ?? null;
      if (session) break;
    }
    const providers = input.getProviders
      ? yield* input.getProviders.pipe(Effect.catchCause(() => Effect.succeed([])))
      : [];
    const provider = providers.find(
      (candidate) => candidate.instanceId === input.providerInstanceId,
    );
    const workspace =
      cwd === null
        ? undefined
        : provider?.workspaceSnapshots?.find((snapshot) => snapshot.cwd === cwd);
    return { cwd, skills: workspace?.skills ?? provider?.skills ?? [] };
  });
}

/**
 * The ingestor's stamper: it reads the session folder and stored stamps from
 * the projection store, the provider's skills from the registry when there is
 * one, and skill files through the platform file system.
 */
export const makeIngestSkillUseStamper = Effect.fn("skillUseStamp.makeIngestSkillUseStamper")(
  function* (input: {
    readonly projections: Pick<ProjectionStoreV2Shape, "getThreadProviderContext" | "getTurnItem">;
    readonly getProviders?: Effect.Effect<ReadonlyArray<ServerProvider>> | undefined;
  }) {
    const fileSystem = yield* Effect.serviceOption(FileSystem.FileSystem);
    const path = yield* Effect.serviceOption(Path.Path);
    // Without a file system (some test layers) a stamp keeps its path only.
    const readFacts = (skillPath: string) =>
      Option.isSome(fileSystem) && Option.isSome(path)
        ? readSkillFileFacts([skillPath]).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem.value),
            Effect.provideService(Path.Path, path.value),
            Effect.map((facts) => facts.get(skillPath)),
          )
        : Effect.succeed(undefined);
    const stampers = new Map<ProviderSessionId, SkillUseStamper>();
    return <T extends OrchestrationV2TurnItem>(
      context: {
        readonly providerSessionId: ProviderSessionId;
        readonly providerInstanceId: ProviderInstanceId;
        readonly threadId: ThreadId;
      },
      item: T,
    ): Effect.Effect<T> => {
      if (!isStampable(item)) return Effect.succeed(item);
      let stamper = stampers.get(context.providerSessionId);
      if (!stamper) {
        stamper = makeSkillUseStamper({
          homeDir: safeHomeDir(),
          readFacts,
          storedStamp: (stored) =>
            input.projections
              .getTurnItem({ threadId: stored.threadId, itemId: stored.id })
              .pipe(Effect.map(storedStampOf)),
          runContext: (used) =>
            ingestRunContext({
              projections: input.projections,
              getProviders: input.getProviders,
              providerSessionId: context.providerSessionId,
              providerInstanceId: context.providerInstanceId,
              threadIds: [used.threadId, context.threadId],
            }),
        });
        stampers.set(context.providerSessionId, stamper);
        if (stampers.size > 64) {
          const oldest = stampers.keys().next().value;
          if (oldest !== undefined) stampers.delete(oldest);
        }
      }
      return stamper(item);
    };
  },
);

/** The stored item's stamp, null for a stored use from before stamping, else undefined. */
function storedStampOf(found: OrchestrationV2TurnItem | null): SkillUseStamp | null | undefined {
  if (!found || !isStampable(found)) return undefined;
  if (found.skillUse !== undefined) return found.skillUse;
  return detectSkillUse(skillUseItemOf(found)) ? null : undefined;
}

function safeHomeDir(): string | null {
  try {
    return NodeOS.homedir() || null;
  } catch {
    return null;
  }
}
