// @effect-diagnostics nodeBuiltinImport:off - Plain promises over the thread's SpecWeave folder, like ThreadIncrementProgress.
/**
 * The SpecWeave increment a launched thread (delegate_task, create_threads,
 * studio_thread_launch) works on, and what its brief says about it.
 *
 * `increment` is an open `NNNN`, a full folder name, `"new"` (plan one first)
 * or `"none"` (a small fix at most). Omitted, a worker inherits the caller's
 * own claim or branch binding; the coordinator never passes its own on. With
 * neither, the project's `planning.requireIncrement` decides: `enforce`
 * refuses a coordinator's launch, otherwise `remind` or `enforce` only warns.
 * An explicit ref that does not resolve refuses the launch before any thread
 * exists; a failed inheritance never blocks one. A binding is passed on only
 * where the new thread can read it: an increment in the caller's own worktree
 * stays behind when the new thread starts elsewhere.
 *
 * Plain functions over the file system, so the MCP services need no new
 * dependency and their test layers stay as they are.
 */
import * as NodeFSP from "node:fs/promises";

import type { ThreadId } from "@specweave-studio/contracts";

import { nodePath as NodePath } from "../nodePath.ts";
import {
  bindingRootAccepted,
  CLOSED_INCREMENT_STATES,
  hasSpecweaveConfig,
  incrementExists,
  incrementRootFor,
  readRequireIncrementMode,
  readThreadIncrementProgress,
  registeredRootAccepted,
  resolveIncrementRef,
  resolveRegisteredIncrementRef,
  specweaveState,
  writeLaunchBinding,
  type SpecweaveState,
  type ThreadIncrementSource,
} from "./ThreadIncrementProgress.ts";

const REF_HINT = 'an open NNNN, a full increment folder name, "new" or "none"';

/**
 * The increment sentence studio_thread_launch carries. delegate_task and
 * create_threads carry the same rule in their shared increment parameter.
 */
export const INCREMENT_LAUNCH_INSTRUCTION =
  'In a SpecWeave project, for feature work pass increment (NNNN, "new" or "none") to delegate_task, create_threads and studio_thread_launch: "new" for anything past a small fix, "none" only for a question, review or small fix; workers inherit yours when omitted; post the returned spec as [NNNN](<specPath>).';

export const ENFORCED_INCREMENT_MESSAGE =
  'This project requires an increment for each worker: pass increment (an open NNNN, "new", or "none").';
export const REMINDED_INCREMENT_MESSAGE =
  'This project asks for an increment for each worker: pass increment (an open NNNN, "new", or "none") next time.';

export interface LaunchIncrement {
  /** The checkout whose `.specweave/increments` holds it, as resolved before launch. */
  readonly root: string;
  readonly incrementId: string;
  readonly title: string | null;
  readonly specPath: string;
  /** The caller whose binding the worker inherited, when no ref was passed. */
  readonly inheritedFrom?: ThreadId;
  /**
   * An explicit ref found only in another checkout Git registered for the
   * project's repository; its root is then readable by the new thread too.
   */
  readonly registered?: true;
}

export interface LaunchIncrementOutcome {
  /** The increment to seed and report; absent for "new", "none" and no increment. */
  readonly increment?: LaunchIncrement;
  /** The line the worker's brief ends with. */
  readonly brief?: string;
  readonly warning?: string;
  /**
   * "new" in a project without SpecWeave that has not declined it: start no
   * thread, raise the setup card, and answer `{ launched: false, needs: "specweave" }`.
   */
  readonly needsSpecweave?: true;
  /** The launch goes on, and the project's setup card is raised beside it. */
  readonly raiseSetupCard?: true;
}

export type LaunchIncrementResolution =
  | { readonly ok: true; readonly value: LaunchIncrementOutcome }
  | { readonly ok: false; readonly message: string };

/** A Markdown link destination that survives spaces and parentheses. */
function linkDestination(path: string): string {
  return /[\s()<>]/u.test(path) ? `<${path}>` : path;
}

/** A path as one POSIX shell word. */
function shellWord(path: string): string {
  return /^[\w./-]+$/u.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
}

function existingBrief(increment: {
  readonly root: string;
  readonly incrementId: string;
  readonly specPath: string;
  readonly registered?: true | undefined;
}) {
  const spec = `Increment ${increment.incrementId} ([spec](${linkDestination(increment.specPath)}))`;
  const pickup = `specweave pickup ${increment.incrementId}`;
  // SpecWeave resolves increments from the current directory, so a worker whose
  // checkout lacks the folder runs its SpecWeave commands where it is planned. A
  // new worktree made from a branch that holds it has it too, so try it first.
  return increment.registered === true
    ? `${spec}: run \`${pickup}\` first. It is planned in another checkout of this repository; if yours lacks it, run \`cd ${shellWord(increment.root)} && ${pickup}\` instead, and its other SpecWeave commands there too.`
    : `${spec}: run \`${pickup}\` first.`;
}

/**
 * The folder name follows the short-name rule (packages/shared/src/shortName.ts):
 * the CLI caps a title at 5 words, but only the author can pick the 3 that say
 * what it is about.
 */
export const SHORT_FOLDER_NAME_RULE =
  "When the title is a sentence, add `--name` with 3 to 5 words that name the subject, such as `--name card-answer-provenance`.";

/**
 * The increment is named for the work, as the user or the task names it, not
 * after the worker's thread: a planner titled "Plan 0003 languages" made
 * `0003-plan-0003-languages` for the user's "Greet in three languages".
 */
export const NEW_INCREMENT_BRIEF =
  "When creating an increment, set its metadata.json kind to feature, fix, release, marketing, social-post, or owner-task. Use owner-task for a task explicitly created as the owner’s personal to-do. Preserve existing metadata fields. " +
  'Plan it first: `specweave create-increment "<title>"` with the title the user or this task gives the work (not this thread\'s title), fill spec.md, then edit code. ' +
  SHORT_FOLDER_NAME_RULE;

/**
 * When a thread with no increment should plan one. A worker launched for a
 * question can be turned into a build by the user's later messages, so the
 * rule names that case: the launch brief is read once, and a passive notice
 * after the code changed was the only signal before.
 */
export const INCREMENT_SIZING_RULE =
  'If the work grows past a small fix (a new endpoint or command, a schema or data change, a deploy or release, or edits across several files), including when a later message turns a question into a build, plan it first: `specweave create-increment "<title>"` named for the work, fill spec.md, then change code. ' +
  SHORT_FOLDER_NAME_RULE +
  " Recommended, not required.";

export const NO_INCREMENT_BRIEF = `If you change code, run \`specweave small-fix "<why>"\` first. ${INCREMENT_SIZING_RULE}`;

/**
 * "new" or "none" in a project without SpecWeave: `specweave create-increment`
 * there writes a folder no board shows, so the worker plans in its reply instead.
 */
export const SPECWEAVE_OFF_BRIEF =
  "SpecWeave is off in this project, so it has no increments: do not run `specweave create-increment` or `specweave small-fix`, do not create .specweave folders, and do not call the work an increment. If the user asks for increments, tell them SpecWeave can be turned on in one click from the project's Board (Set up SpecWeave), which sets up Git too when the folder has none.";
export const SPECWEAVE_OFF_NEW_BRIEF = `Plan the work in your reply before you edit code. ${SPECWEAVE_OFF_BRIEF}`;
/** An explicit increment in a project whose setup is unfinished (1396 AC-03). */
export const SPECWEAVE_UNFINISHED_WARNING =
  "SpecWeave setup is unfinished in this project. The Board cannot show this increment until the user finishes setup.";
export const SPECWEAVE_OFF_WARNING =
  'SpecWeave is off in this project, so increment "new" made no increment and the worker plans in its reply. To plan with increments, offer the user Board > Set up SpecWeave (one click; it sets up Git too when the folder has none).';

/** A worker in a SpecWeave project that neither named nor inherited an increment. */
export const UNPLANNED_BRIEF = `Use the existing increment if the assignment names one or continues its handoff. Apply the following guidance only when no increment applies: for a small code change, run \`specweave small-fix "<why>"\` first. ${INCREMENT_SIZING_RULE}`;

/**
 * Whether a thread starting in `worktreePath` (null: the project) reads
 * `increment`: its checkout holds the folder, or `root` is one its plan card
 * and SpecWeave's edit guard accept for that thread. Another registered
 * checkout of the repository counts only for an increment named on purpose
 * (`registered`), never for an inherited one.
 */
async function readableFrom(
  workspaceRoot: string,
  worktreePath: string | null,
  increment: {
    readonly root: string;
    readonly incrementId: string;
    readonly registered?: true | undefined;
  },
): Promise<"checkout" | "root" | null> {
  if (await incrementExists(workspaceRoot, worktreePath, increment.incrementId)) return "checkout";
  const root = await NodeFSP.realpath(increment.root).catch(() => null);
  const allowed = [workspaceRoot, ...(worktreePath === null ? [] : [worktreePath])];
  if (root === null) return null;
  if (await bindingRootAccepted(root, allowed)) return "root";
  return increment.registered === true && (await registeredRootAccepted(root, allowed))
    ? "root"
    : null;
}

function registeredWarning(incrementId: string, root: string): string {
  return `Increment ${incrementId} is in another checkout of this repository, ${root}: its ledger there is the one the plan card reads.`;
}

function notPassedOn(incrementId: string): string {
  return `Increment ${incrementId} was not passed on: the new thread's checkout does not have it. Pass increment to name one it has.`;
}

function fallbackWarning(incrementId: string): string {
  return `Increment ${incrementId} is in your worktree, not the project root: the new worktree has it only if its base branch does.`;
}

/** The caller's claim or branch binding, when it names an open increment; null on any failure. */
async function inheritedIncrement(
  workspaceRoot: string,
  caller: Omit<ThreadIncrementSource, "link">,
): Promise<LaunchIncrement | null> {
  try {
    const [progress] = await readThreadIncrementProgress(workspaceRoot, [caller]);
    if (
      progress === undefined ||
      (progress.binding !== "claim" && progress.binding !== "branch") ||
      CLOSED_INCREMENT_STATES.has(progress.status)
    ) {
      return null;
    }
    return {
      // incrementPath is <root>/.specweave/increments/<id>.
      root: NodePath.dirname(NodePath.dirname(NodePath.dirname(progress.incrementPath))),
      incrementId: progress.incrementId,
      title: progress.title,
      specPath: progress.specPath ?? progress.incrementPath,
      inheritedFrom: caller.threadId as ThreadId,
    };
  } catch {
    return null;
  }
}

/** Resolves a launch's `increment` (see the module comment). Never rejects. */
export async function resolveLaunchIncrement(input: {
  readonly workspaceRoot: string;
  /** The checkout the new thread starts in, as known before launch. */
  readonly worktreePath: string | null;
  /**
   * Where else an explicit ref may resolve when `worktreePath` lacks it: the
   * caller's worktree, for a new worktree not made yet (its base branch may
   * hold the increment). The seed re-roots it once the worktree exists.
   */
  readonly fallbackWorktreePath?: string | null;
  readonly ref: string | undefined;
  /** The launching thread; null for a caller outside a thread or on another machine. */
  readonly caller: Omit<ThreadIncrementSource, "link"> | null;
  readonly isCoordinator: boolean;
  /**
   * The user chose "Plan without it" (or "Not now") for this project: "new"
   * then plans in the worker's reply instead of raising the setup card.
   */
  readonly specweaveDeclined?: boolean;
}): Promise<LaunchIncrementResolution> {
  const ref = input.ref?.trim();
  const state = await launchState(input.workspaceRoot, input.worktreePath);
  if (ref === "none" || ref === "new") {
    if (state !== "on") {
      if (ref === "none") return { ok: true, value: { brief: SPECWEAVE_OFF_BRIEF } };
      return input.specweaveDeclined === true
        ? { ok: true, value: { brief: SPECWEAVE_OFF_NEW_BRIEF, warning: SPECWEAVE_OFF_WARNING } }
        : { ok: true, value: { needsSpecweave: true } };
    }
    return { ok: true, value: { brief: ref === "new" ? NEW_INCREMENT_BRIEF : NO_INCREMENT_BRIEF } };
  }
  try {
    if (ref !== undefined && ref !== "") {
      let resolved = await resolveIncrementRef(input.workspaceRoot, input.worktreePath, ref);
      const fallback = input.fallbackWorktreePath ?? null;
      let fellBack = false;
      if (resolved.kind === "not_found" && fallback !== null && fallback !== input.worktreePath) {
        const retried = await resolveIncrementRef(input.workspaceRoot, fallback, ref);
        if (retried.kind !== "not_found") {
          resolved = retried;
          fellBack = retried.kind === "found";
        }
      }
      // Planned in a checkout Git registered for this repository, such as another
      // thread's worktree: named on purpose, so it resolves there.
      let registered = false;
      let elsewhereAmbiguous = false;
      if (resolved.kind === "not_found") {
        const elsewhere = await resolveRegisteredIncrementRef(
          input.workspaceRoot,
          input.worktreePath,
          ref,
        );
        if (elsewhere.kind !== "not_found") {
          resolved = elsewhere;
          registered = elsewhere.kind === "found";
          elsewhereAmbiguous = elsewhere.kind === "ambiguous";
        }
      }
      switch (resolved.kind) {
        case "not_found":
          return {
            ok: false,
            message: `Increment "${ref}" was not found in ${resolved.root}/.specweave/increments. Pass ${REF_HINT}.`,
          };
        case "ambiguous":
          return {
            ok: false,
            message: elsewhereAmbiguous
              ? `Increment number ${ref} names different folders in other checkouts of this repository; pass the full folder name.`
              : `Increment number ${ref} matches more than one folder in ${resolved.root}/.specweave/increments; pass the full folder name.`,
          };
        case "closed":
          return {
            ok: false,
            message: `Increment ${resolved.incrementId} is ${resolved.status}. Pass an open increment, "new" for new work, or "none".`,
          };
        case "found": {
          const increment: LaunchIncrement = {
            root: resolved.root,
            incrementId: resolved.incrementId,
            title: resolved.title,
            specPath: resolved.specPath,
            ...(registered ? { registered: true as const } : {}),
          };
          const located = registered
            ? registeredWarning(increment.incrementId, increment.root)
            : fellBack
              ? fallbackWarning(increment.incrementId)
              : undefined;
          // Work on it goes on; the Board shows it once setup is finished.
          const unfinished = state === "unfinished";
          const warnings = [
            ...(located === undefined ? [] : [located]),
            ...(unfinished ? [SPECWEAVE_UNFINISHED_WARNING] : []),
          ];
          return {
            ok: true,
            value: {
              increment,
              brief: existingBrief(increment),
              ...(warnings.length === 0 ? {} : { warning: warnings.join(" ") }),
              ...(unfinished ? { raiseSetupCard: true as const } : {}),
            },
          };
        }
      }
    }
    // Only a SpecWeave project has increments to inherit or require; a bare
    // increments folder is not one, so no `specweave` command is handed out there.
    if (state !== "on") return { ok: true, value: {} };
    const inherited =
      input.isCoordinator || input.caller === null
        ? null
        : await inheritedIncrement(input.workspaceRoot, input.caller);
    const readable =
      inherited === null
        ? null
        : await readableFrom(input.workspaceRoot, input.worktreePath, inherited);
    if (inherited !== null && readable !== null) {
      return { ok: true, value: { increment: inherited, brief: existingBrief(inherited) } };
    }
    const mode = await readRequireIncrementMode(input.workspaceRoot);
    if (mode === "enforce" && input.isCoordinator) {
      return { ok: false, message: ENFORCED_INCREMENT_MESSAGE };
    }
    const warnings = [
      ...(inherited === null ? [] : [notPassedOn(inherited.incrementId)]),
      ...(mode === "enforce"
        ? [ENFORCED_INCREMENT_MESSAGE]
        : mode === "remind"
          ? [REMINDED_INCREMENT_MESSAGE]
          : []),
    ];
    return {
      ok: true,
      value: {
        brief: UNPLANNED_BRIEF,
        ...(warnings.length === 0 ? {} : { warning: warnings.join(" ") }),
      },
    };
  } catch {
    return { ok: true, value: {} };
  }
}

/**
 * The SpecWeave state this launch plans under: `on` when the checkout it
 * reads was set up with `specweave init` (a worktree with its own config),
 * otherwise the project's own state. An increment folder written without
 * `init` is `unfinished`, never `on`. Reads as `on` when the disk cannot be
 * read, so a launch is never blocked by an unreadable folder.
 */
async function launchState(
  workspaceRoot: string,
  worktreePath: string | null,
): Promise<SpecweaveState> {
  try {
    const root = await incrementRootFor(workspaceRoot, worktreePath);
    if (await hasSpecweaveConfig(root)) return "on";
    return await specweaveState(workspaceRoot);
  } catch {
    return "on";
  }
}

/** The prompt with the increment line appended. */
export function withIncrementBrief(prompt: string, outcome: LaunchIncrementOutcome): string {
  if (outcome.brief === undefined) return prompt;
  return prompt.trim() === "" ? outcome.brief : `${prompt}\n\n${outcome.brief}`;
}

/** The `increment` and `warning` fields of a launch tool's result. */
export function launchIncrementFields(outcome: LaunchIncrementOutcome): {
  readonly increment?: {
    readonly incrementId: string;
    readonly title: string | null;
    readonly specPath: string;
    readonly inheritedFrom?: ThreadId;
  };
  readonly warning?: string;
} {
  const increment = outcome.increment;
  return {
    ...(increment === undefined
      ? {}
      : {
          increment: {
            incrementId: increment.incrementId,
            title: increment.title,
            specPath: increment.specPath,
            ...(increment.inheritedFrom === undefined
              ? {}
              : { inheritedFrom: increment.inheritedFrom }),
          },
        }),
    ...(outcome.warning === undefined ? {} : { warning: outcome.warning }),
  };
}

/**
 * Seeds a launched thread's binding once its checkout is known: the root is
 * that checkout when it holds the increment (a worktree with its own
 * `.specweave`), otherwise the root resolved before launch, but only when the
 * thread's plan card accepts that root (never another thread's worktree).
 * False when nothing was written. Never rejects.
 */
export async function seedLaunchBinding(input: {
  readonly threadId: string;
  readonly increment: {
    readonly root: string;
    readonly incrementId: string;
    readonly registered?: true | undefined;
  };
  readonly workspaceRoot: string;
  readonly worktreePath: string | null;
  readonly home?: string;
}): Promise<boolean> {
  try {
    const readable = await readableFrom(input.workspaceRoot, input.worktreePath, input.increment);
    if (readable === null) return false;
    const root =
      readable === "checkout"
        ? await incrementRootFor(input.workspaceRoot, input.worktreePath)
        : input.increment.root;
    return await writeLaunchBinding(
      input.threadId,
      { root, incrementId: input.increment.incrementId },
      input.home,
    );
  } catch {
    return false;
  }
}
