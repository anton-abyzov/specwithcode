/**
 * Runs one skill eval cell: one prompt, one arm, one Claude CLI call in a
 * fresh temporary folder (increment 1928, AC-03).
 *
 * Both arms use the same flags:
 * `claude -p <prompt> --model <model> --output-format stream-json --verbose
 * --setting-sources project --strict-mcp-config --tools Skill Read
 * --permission-mode dontAsk --no-session-persistence --settings <json>`,
 * with stdin closed and the cleaned environment from
 * {@link skillEvalArmEnvironment}.
 *
 * Read is confined to the arm folder by two layers: `dontAsk` refuses any
 * Read outside the working folder (checked against CLI 2.1.352), and the
 * runner returns `CellVoided` if a Read outside the folder ever returns
 * content; the tracker then voids the whole run (`read_outside_arm`).
 * `--restricted` would confine Read too, but it also stops project skills
 * from loading, so the with arm could not see the skill.
 *
 * The runner returns a tagged value; it never fails. `RunVoided` means the
 * whole run must stop: a per-token key, a missing `init`, a leaked or extra
 * skill, an MCP server, or a symlink in the skill.
 *
 * @module skillEvals/SkillEvalArmRunner
 */
import type { SkillEvalArm, SkillEvalRefusal } from "@specweave-studio/contracts";
import { resolveSpawnCommand } from "@specweave-studio/shared/shell";
import { sameSkill } from "@specweave-studio/shared/skillUse";
import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  makeArmStreamState,
  outsideReads,
  readArmStreamLine,
  skillInvoked,
  skillsCalled,
  type SkillEvalArmInit,
  type SkillEvalArmStreamState,
} from "./skillEvalArmStream.ts";
import { copySkillIntoArm, skillEvalArmEnvironment } from "./skillEvalArmWorkspace.ts";

/** The only tools an arm may have. */
export const SKILL_EVAL_ARM_TOOLS: ReadonlyArray<string> = ["Skill", "Read"];

export const DEFAULT_ARM_TIMEOUT_MS = 180_000;
const STDERR_LIMIT = 4_000;
const DETAIL_LIMIT = 300;

export interface SkillEvalArmRequest {
  /** The skill folder that holds `SKILL.md`. Read only for the with arm. */
  readonly skillPath: string;
  /** The skill under test, as the CLI lists it. */
  readonly skillName: string;
  readonly arm: SkillEvalArm;
  readonly prompt: string;
  /** The CLI model id, for example `haiku`. */
  readonly model: string;
  /** The Claude binary. Default `claude`. */
  readonly binaryPath?: string;
  /** The provider instance's environment, before cleaning. */
  readonly environment: NodeJS.ProcessEnv;
  /** Default {@link DEFAULT_ARM_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
  /**
   * The skills a without arm of this run listed. When set, any other listed
   * or called skill apart from the one under test voids the run.
   */
  readonly builtInSkills?: ReadonlyArray<string>;
}

/** What the cell measured. Grading the text is the caller's job. */
export interface SkillEvalArmCompleted {
  readonly _tag: "Completed";
  /** `answered` is graded; the other three count as fails. */
  readonly outcome: "answered" | "timeout" | "truncated" | "refusal";
  /** The model's final answer. Never sent to the client. */
  readonly text: string;
  readonly outputTokens: number;
  readonly durationMs: number;
  readonly stopReason: string | null;
  /** The Skill tool loaded the skill under test with a successful result. */
  readonly skillInvoked: boolean;
  /** Null only on a timeout before `init`. */
  readonly init: SkillEvalArmInit | null;
  /** Reads outside the arm folder that the CLI refused. */
  readonly outsideReadsDenied: number;
}

/**
 * A Read outside the arm folder returned content. Isolation failed, so the
 * tracker voids the whole run with `read_outside_arm`, not just this cell.
 */
export interface SkillEvalArmVoided {
  readonly _tag: "CellVoided";
  readonly detail: string;
  readonly durationMs: number;
}

/** The call failed before the first token. The caller may retry it twice. */
export interface SkillEvalArmTransportError {
  readonly _tag: "TransportError";
  readonly detail: string;
  readonly durationMs: number;
}

/** A usage or rate limit. The caller stops the run and marks the rest not run. */
export interface SkillEvalArmUsageLimit {
  readonly _tag: "UsageLimit";
  readonly detail: string;
}

/** Isolation broke: the whole run is void. */
export interface SkillEvalArmRunVoided {
  readonly _tag: "RunVoided";
  readonly refusal: SkillEvalRefusal;
}

export type SkillEvalArmResult =
  | SkillEvalArmCompleted
  | SkillEvalArmVoided
  | SkillEvalArmTransportError
  | SkillEvalArmUsageLimit
  | SkillEvalArmRunVoided;

class ArmSpawnFailed extends Data.TaggedError("ArmSpawnFailed")<{ readonly detail: string }> {}

function clip(text: string, limit = DETAIL_LIMIT): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

function runVoided(reason: SkillEvalRefusal["reason"], detail: string): SkillEvalArmRunVoided {
  return { _tag: "RunVoided", refusal: { reason, detail: clip(detail, 500) } };
}

/** The exact CLI arguments of an arm. Both arms get the same list. */
export function skillEvalArmArgs(prompt: string, model: string): ReadonlyArray<string> {
  // A prompt that starts with "-" would be read as a flag.
  const safePrompt = prompt.startsWith("-") ? ` ${prompt}` : prompt;
  return [
    "-p",
    safePrompt,
    "--model",
    model,
    "--output-format",
    "stream-json",
    "--verbose",
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--settings",
    JSON.stringify({ disableAllHooks: true }),
    "--permission-mode",
    "dontAsk",
    "--no-session-persistence",
    // Last, because the flag takes a list.
    "--tools",
    ...SKILL_EVAL_ARM_TOOLS,
  ];
}

const USAGE_LIMIT_TEXT =
  /usage limit|rate limit|rate_limit|hit your limit|limit reached|limit will reset|too many requests|overloaded/i;

/**
 * Checks one arm's `init` against the run's rules. Returns the reason the run
 * is void, or null.
 */
export function checkArmInit(
  init: SkillEvalArmInit,
  arm: SkillEvalArm,
  skillName: string,
  builtInSkills?: ReadonlyArray<string>,
): SkillEvalArmRunVoided | null {
  if (init.apiKeySource !== "none") {
    return runVoided("per_token_source", `The CLI reported apiKeySource ${init.apiKeySource}.`);
  }
  if (init.mcpServers.length > 0) {
    return runVoided("extra_skill_loaded", "The CLI loaded an MCP server.");
  }
  if (init.externalPlugins.length > 0) {
    return runVoided(
      "extra_skill_loaded",
      `The CLI loaded a plugin: ${init.externalPlugins.join(", ")}.`,
    );
  }
  const extraTools = init.tools.filter((tool) => !SKILL_EVAL_ARM_TOOLS.includes(tool));
  if (extraTools.length > 0) {
    return runVoided("arm_mismatch", `The CLI offered other tools: ${extraTools.join(", ")}.`);
  }
  const listsTarget = init.skills.some((skill) => sameSkill(skill, skillName));
  if (arm !== "with" && listsTarget) {
    return runVoided("skill_leaked", `The ${arm} arm lists the skill under test.`);
  }
  if (arm === "with" && !listsTarget) {
    return runVoided("skill_not_listed", "The with arm does not list the skill under test.");
  }
  if (builtInSkills) {
    const extra = init.skills.filter(
      (skill) =>
        !sameSkill(skill, skillName) && !builtInSkills.some((known) => sameSkill(known, skill)),
    );
    if (extra.length > 0) {
      return runVoided(
        "extra_skill_loaded",
        `The ${arm} arm lists other skills: ${extra.join(", ")}.`,
      );
    }
  }
  return null;
}

/** Whether a with cell and a without cell saw the same CLI apart from the skill under test. */
export type ArmInventoryComparison =
  | { readonly same: true }
  | { readonly same: false; readonly detail: string };

/**
 * Compares the `init` inventories of a with cell and a without cell: same
 * model, same tools, same skills apart from the one under test.
 */
export function compareArmInventories(
  withInit: SkillEvalArmInit,
  withoutInit: SkillEvalArmInit,
  skillName: string,
): ArmInventoryComparison {
  if (withInit.model !== withoutInit.model) {
    return { same: false, detail: `Models differ: ${withInit.model} and ${withoutInit.model}.` };
  }
  const tools = (init: SkillEvalArmInit) => [...new Set(init.tools)].sort().join(",");
  if (tools(withInit) !== tools(withoutInit)) {
    return { same: false, detail: "The arms were offered different tools." };
  }
  const skills = (init: SkillEvalArmInit) =>
    [
      ...new Set(
        init.skills
          .filter((skill) => !sameSkill(skill, skillName))
          .map((s) => s.trim().toLowerCase()),
      ),
    ]
      .sort()
      .join(",");
  if (skills(withInit) !== skills(withoutInit)) {
    return {
      same: false,
      detail: "The arms listed different skills apart from the one under test.",
    };
  }
  return { same: true };
}

/** Turns the parsed stream into the cell's result. Pure. */
export function classifyArmStream(input: {
  readonly state: SkillEvalArmStreamState;
  readonly request: Pick<SkillEvalArmRequest, "arm" | "skillName" | "builtInSkills">;
  readonly armFolders: ReadonlyArray<string>;
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly elapsedMs: number;
}): SkillEvalArmResult {
  const { state, request } = input;
  const result = state.result;
  const durationMs = Math.max(0, Math.round(result?.durationMs ?? input.elapsedMs));

  // Isolation and billing checks come first: a rate-limited call on a
  // per-token key must void the run as `per_token_source`, not read as a
  // usage limit that hides the key.
  if (state.sawInit && state.init === null) {
    return runVoided("init_missing", "The CLI init event lacks a field the run depends on.");
  }
  if (state.init) {
    const voided = checkArmInit(state.init, request.arm, request.skillName, request.builtInSkills);
    if (voided) return voided;
    const extraCalled = skillsCalled(state.toolCalls).filter(
      (skill) =>
        !sameSkill(skill, request.skillName) &&
        !(request.builtInSkills ?? state.init?.skills ?? []).some((known) =>
          sameSkill(known, skill),
        ),
    );
    if (extraCalled.length > 0) {
      return runVoided(
        "extra_skill_loaded",
        `The ${request.arm} arm called other skills: ${extraCalled.join(", ")}.`,
      );
    }
    if (request.arm !== "with" && skillInvoked(state.toolCalls, request.skillName)) {
      return runVoided("skill_leaked", `The ${request.arm} arm loaded the skill under test.`);
    }
  }

  if (state.rateLimitRejected) {
    return { _tag: "UsageLimit", detail: "The provider rejected the request on a usage limit." };
  }
  if (result?.isError && (result.apiErrorStatus === 429 || USAGE_LIMIT_TEXT.test(result.text))) {
    return { _tag: "UsageLimit", detail: clip(result.text || "Usage limit reached.") };
  }
  if (!result && !state.sawAssistant && USAGE_LIMIT_TEXT.test(input.stderr)) {
    return { _tag: "UsageLimit", detail: clip(input.stderr) };
  }

  const outside = outsideReads(state.toolCalls, input.armFolders);
  if (outside.succeeded.length > 0) {
    return {
      _tag: "CellVoided",
      detail: "A Read outside the arm folder returned content.",
      durationMs,
    };
  }

  const invoked = request.arm === "with" && skillInvoked(state.toolCalls, request.skillName);
  const completed = (outcome: SkillEvalArmCompleted["outcome"]): SkillEvalArmCompleted => ({
    _tag: "Completed",
    outcome,
    text: result?.text ?? "",
    outputTokens: result?.outputTokens ?? 0,
    durationMs,
    stopReason: result?.stopReason ?? null,
    skillInvoked: invoked,
    init: state.init,
    outsideReadsDenied: outside.denied,
  });

  if (input.timedOut) return completed("timeout");
  if (!state.init) {
    // Nothing reached the model: the CLI failed to start or to connect.
    return {
      _tag: "TransportError",
      detail: clip(
        input.stderr || `The CLI exited with code ${input.exitCode ?? "unknown"} before init.`,
      ),
      durationMs,
    };
  }
  if (result?.stopReason === "max_tokens" || result?.subtype === "error_max_turns") {
    return completed("truncated");
  }
  if (result?.stopReason === "refusal") return completed("refusal");
  if (!result || result.isError) {
    if (!state.sawAssistant) {
      return {
        _tag: "TransportError",
        detail: clip(result?.text || input.stderr || "The CLI ended before the first token."),
        durationMs,
      };
    }
    // An error after the model answered is a fail, not a retry.
    return completed("answered");
  }
  return completed("answered");
}

/**
 * Runs one cell. Needs a `ChildProcessSpawner` (tests pass a fake), a file
 * system and paths. Always removes its temporary folder.
 */
export const runSkillEvalArm = Effect.fn("SkillEvalArmRunner.runSkillEvalArm")(function* (
  request: SkillEvalArmRequest,
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const timeoutMs = request.timeoutMs ?? DEFAULT_ARM_TIMEOUT_MS;

  const makeFolder = fs.makeTempDirectory({ prefix: "persi-skill-eval-" }).pipe(Effect.option);
  const removeFolder = (folder: Option.Option<string>) =>
    Option.isSome(folder)
      ? fs.remove(folder.value, { recursive: true, force: true }).pipe(Effect.ignore)
      : Effect.void;

  const useFolder = (maybeFolder: Option.Option<string>) =>
    Effect.gen(function* () {
      if (Option.isNone(maybeFolder)) {
        return {
          _tag: "TransportError",
          detail: "The arm folder could not be created.",
          durationMs: 0,
        } satisfies SkillEvalArmResult;
      }
      const folder = maybeFolder.value;
      if (request.arm === "with") {
        const copied = yield* copySkillIntoArm(request.skillPath, request.skillName, folder).pipe(
          Effect.map(() => null),
          Effect.catchTags({
            SkillEvalArmCopyRefused: (refused) =>
              Effect.succeed(runVoided(refused.reason, refused.detail)),
          }),
        );
        if (copied) return copied;
      }
      const realFolder = yield* fs.realPath(folder).pipe(Effect.orElseSucceed(() => folder));
      const env = skillEvalArmEnvironment(request.environment);
      const started = yield* Clock.currentTimeMillis;
      const state = makeArmStreamState();
      let stderr = "";

      const spawnAndRead = Effect.gen(function* () {
        const spawnCommand = yield* resolveSpawnCommand(
          request.binaryPath || "claude",
          skillEvalArmArgs(request.prompt, request.model),
          { env },
        );
        const command = ChildProcess.make(spawnCommand.command, spawnCommand.args, {
          env,
          cwd: folder,
          shell: spawnCommand.shell,
          stdin: "ignore",
          killSignal: "SIGTERM",
          forceKillAfter: "2 seconds",
        });
        const child = yield* spawner
          .spawn(command)
          .pipe(Effect.mapError((cause) => new ArmSpawnFailed({ detail: String(cause) })));
        const readStdout = child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runForEach((line) => Effect.sync(() => readArmStreamLine(state, line))),
        );
        const readStderr = child.stderr.pipe(
          Stream.decodeText(),
          Stream.runForEach((chunk) =>
            Effect.sync(() => {
              if (stderr.length < STDERR_LIMIT) stderr = (stderr + chunk).slice(0, STDERR_LIMIT);
            }),
          ),
        );
        const [, , exitCode] = yield* Effect.all([readStdout, readStderr, child.exitCode], {
          concurrency: "unbounded",
        }).pipe(Effect.mapError((cause) => new ArmSpawnFailed({ detail: String(cause) })));
        return Number(exitCode);
      }).pipe(Effect.scoped);

      const outcome = yield* spawnAndRead.pipe(
        Effect.timeoutOption(timeoutMs),
        Effect.map((exit) => ({ exit, failure: null as string | null })),
        Effect.catchTags({
          ArmSpawnFailed: (failed) =>
            Effect.succeed({ exit: Option.some(-1), failure: failed.detail }),
        }),
      );
      const elapsedMs = (yield* Clock.currentTimeMillis) - started;
      if (outcome.failure !== null && !state.sawInit) {
        return {
          _tag: "TransportError",
          detail: clip(`The CLI could not run: ${outcome.failure}`),
          durationMs: elapsedMs,
        } satisfies SkillEvalArmResult;
      }
      return classifyArmStream({
        state,
        request,
        armFolders: [folder, realFolder],
        exitCode: Option.getOrNull(outcome.exit),
        stderr: outcome.failure ?? stderr,
        timedOut: Option.isNone(outcome.exit),
        elapsedMs,
      });
    });

  return yield* Effect.acquireUseRelease(makeFolder, useFolder, removeFolder);
});
