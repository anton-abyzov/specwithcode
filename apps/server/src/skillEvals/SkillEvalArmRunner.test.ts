// @effect-diagnostics-next-line nodeBuiltinImport:off -- the fake CLI inspects the arm folder synchronously at spawn time.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- fixture paths.
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";
import { it } from "@effect/vitest";
import { afterEach, describe, expect } from "vite-plus/test";

import {
  classifyArmStream,
  compareArmInventories,
  runSkillEvalArm,
  type SkillEvalArmRequest,
  type SkillEvalArmResult,
} from "./SkillEvalArmRunner.ts";
import {
  makeArmStreamState,
  readArmStreamLine,
  type SkillEvalArmInit,
} from "./skillEvalArmStream.ts";
import { isExcludedSkillEntry, skillEvalArmEnvironment } from "./skillEvalArmWorkspace.ts";

const FIXTURES = NodePath.join(import.meta.dirname, "fixtures");
const FIXTURE_FOLDER = "/tmp/persi-arm-fixture";
const SKILL = "zebra-canary";
const CANARY = "CANARY-MARKER-5512";
const SENTINEL = "EVALS-SENTINEL-9043";

const encoder = new TextEncoder();
const temps: Array<string> = [];

afterEach(() => {
  for (const folder of temps.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});

function tempFolder(prefix: string): string {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  temps.push(folder);
  return folder;
}

/** A skill folder with a canary in SKILL.md and a sentinel in its eval data. */
function makeSkill(options: { readonly symlink?: boolean } = {}): string {
  const root = NodePath.join(tempFolder("arm-skill-"), SKILL);
  NodeFS.mkdirSync(NodePath.join(root, "evals"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, "history"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, "run-workspace"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(root, "references"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(root, "SKILL.md"),
    `---\nname: ${SKILL}\ndescription: Gives the canary code word.\n---\nAnswer with ${CANARY}.\n`,
  );
  NodeFS.writeFileSync(NodePath.join(root, "references", "notes.md"), "Extra notes.\n");
  NodeFS.writeFileSync(
    NodePath.join(root, "evals", "evals.json"),
    JSON.stringify({
      skill_name: SKILL,
      evals: [{ id: 1, prompt: "x", expected_output: SENTINEL }],
    }),
  );
  NodeFS.writeFileSync(NodePath.join(root, "benchmark.json"), SENTINEL);
  NodeFS.writeFileSync(NodePath.join(root, "history", "run.json"), SENTINEL);
  NodeFS.writeFileSync(NodePath.join(root, "run-workspace", "out.txt"), SENTINEL);
  NodeFS.writeFileSync(NodePath.join(root, ".env"), SENTINEL);
  if (options.symlink) {
    const outside = NodePath.join(tempFolder("arm-outside-"), "secret.txt");
    NodeFS.writeFileSync(outside, "outside");
    NodeFS.symlinkSync(outside, NodePath.join(root, "references", "link.md"));
  }
  return root;
}

function readFixture(name: string): Array<string> {
  return NodeFS.readFileSync(NodePath.join(FIXTURES, name), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0);
}

/** Rewrites fixture lines: the fixture folder becomes the real arm folder, and events can be edited. */
function adapt(
  lines: ReadonlyArray<string>,
  folder: string,
  edit?: (event: Record<string, unknown>) => Record<string, unknown> | null,
): Array<string> {
  return lines.flatMap((line) => {
    const event = JSON.parse(line.split(FIXTURE_FOLDER).join(folder)) as Record<string, unknown>;
    const edited = edit ? edit(event) : event;
    return edited ? [JSON.stringify(edited)] : [];
  });
}

interface Spawn {
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
  /** Every file in the arm folder at spawn time, with its text. */
  readonly files: Record<string, string>;
}

function listFiles(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (relative: string) => {
    for (const entry of NodeFS.readdirSync(NodePath.join(root, relative), {
      withFileTypes: true,
    })) {
      const child = NodePath.join(relative, entry.name);
      if (entry.isDirectory()) walk(child);
      else files[child] = NodeFS.readFileSync(NodePath.join(root, child), "utf8");
    }
  };
  walk("");
  return files;
}

type Script = (spawn: Spawn) => {
  readonly stdout: ReadonlyArray<string>;
  readonly stderr?: string;
  readonly exitCode?: number;
  readonly hang?: boolean;
};

function fakeCli(script: Script, spawns: Array<Spawn>) {
  return Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) => {
      const { args, options } = command as unknown as {
        readonly args: ReadonlyArray<string>;
        readonly options: {
          readonly cwd: string;
          readonly env: Record<string, string | undefined>;
        };
      };
      const spawn: Spawn = {
        args,
        cwd: options.cwd,
        env: options.env,
        files: listFiles(options.cwd),
      };
      spawns.push(spawn);
      const out = script(spawn);
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: out.hang
            ? Effect.never
            : Effect.succeed(ChildProcessSpawner.ExitCode(out.exitCode ?? 0)),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.make(encoder.encode(out.stdout.map((line) => `${line}\n`).join(""))),
          stderr: Stream.make(encoder.encode(out.stderr ?? "")),
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        }),
      );
    }),
  );
}

function run(
  request: Partial<SkillEvalArmRequest> & Pick<SkillEvalArmRequest, "arm">,
  script: Script,
): Effect.Effect<{ readonly result: SkillEvalArmResult; readonly spawns: Array<Spawn> }> {
  const spawns: Array<Spawn> = [];
  const full: SkillEvalArmRequest = {
    skillPath: request.skillPath ?? makeSkill(),
    skillName: SKILL,
    prompt: "What is the canary code word?",
    model: "haiku",
    environment: { HOME: tempFolder("arm-home-"), PATH: "/usr/bin:/bin" },
    ...request,
  };
  return runSkillEvalArm(full).pipe(
    Effect.provide(Layer.mergeAll(NodeServices.layer, fakeCli(script, spawns))),
    Effect.map((result) => ({ result, spawns })),
  );
}

const withScript: Script = (spawn) => ({ stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd) });
const withoutScript: Script = (spawn) => ({
  stdout: adapt(readFixture("outside-read-denied.jsonl"), spawn.cwd),
});

function initOf(result: SkillEvalArmResult): SkillEvalArmInit {
  if (result._tag !== "Completed" || !result.init) throw new Error(`no init: ${result._tag}`);
  return result.init;
}

describe("SkillEvalArmRunner", () => {
  it.effect("puts the canary only in the with folder and the eval sentinel in neither", () =>
    Effect.gen(function* () {
      const withRun = yield* run({ arm: "with" }, withScript);
      const withoutRun = yield* run({ arm: "without" }, withoutScript);
      const withFiles = withRun.spawns[0]!.files;
      const withoutFiles = withoutRun.spawns[0]!.files;
      expect(Object.keys(withFiles).sort()).toEqual([
        NodePath.join(".claude", "skills", SKILL, "SKILL.md"),
        NodePath.join(".claude", "skills", SKILL, "references", "notes.md"),
      ]);
      expect(Object.values(withFiles).join("\n")).toContain(CANARY);
      expect(withoutFiles).toEqual({});
      for (const files of [withFiles, withoutFiles]) {
        expect(Object.values(files).join("\n")).not.toContain(SENTINEL);
      }
      expect(withRun.result).toMatchObject({
        _tag: "Completed",
        outcome: "answered",
        skillInvoked: true,
      });
      expect(withoutRun.result).toMatchObject({ _tag: "Completed", skillInvoked: false });
    }),
  );

  it.effect("gives both arms the same flags", () =>
    Effect.gen(function* () {
      const withRun = yield* run({ arm: "with" }, withScript);
      const withoutRun = yield* run({ arm: "without" }, withoutScript);
      const args = withRun.spawns[0]!.args;
      expect(args).toEqual(withoutRun.spawns[0]!.args);
      expect(args.slice(-3)).toEqual(["--tools", "Skill", "Read"]);
      for (const flag of ["--strict-mcp-config", "--no-session-persistence", "--verbose"]) {
        expect(args).toContain(flag);
      }
      expect(args[args.indexOf("--setting-sources") + 1]).toBe("project");
      expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
      expect(args[args.indexOf("--output-format") + 1]).toBe("stream-json");
    }),
  );

  it.effect("refuses a skill that holds a symlink and spawns nothing", () =>
    Effect.gen(function* () {
      const { result, spawns } = yield* run(
        { arm: "with", skillPath: makeSkill({ symlink: true }) },
        withScript,
      );
      expect(result).toMatchObject({ _tag: "RunVoided", refusal: { reason: "symlink_in_skill" } });
      expect(spawns).toHaveLength(0);
    }),
  );

  it.effect("never passes API keys or leaked agent variables to the CLI", () =>
    Effect.gen(function* () {
      const home = tempFolder("arm-home-");
      const { spawns } = yield* run(
        {
          arm: "with",
          environment: {
            HOME: home,
            PATH: "/usr/bin:/bin",
            USER: "tester",
            LANG: "en_US.UTF-8",
            ANTHROPIC_API_KEY: "sk-poison",
            ANTHROPIC_AUTH_TOKEN: "poison",
            ANTHROPIC_BASE_URL: "https://poison.invalid",
            CLAUDE_CODE_USE_BEDROCK: "1",
            CLAUDE_CODE_USE_VERTEX: "1",
            CLAUDE_CODE_USE_FOUNDRY: "1",
            CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
            CLAUDECODE: "1",
            AWS_BEARER_TOKEN_BEDROCK: "poison",
            OPENAI_API_KEY: "poison",
            OPENAI_BASE_URL: "https://poison.invalid",
          },
        },
        withScript,
      );
      const env = spawns[0]!.env;
      expect(env).toEqual({
        HOME: home,
        PATH: "/usr/bin:/bin",
        USER: "tester",
        LANG: "en_US.UTF-8",
      });
      expect(JSON.stringify(env)).not.toContain("poison");
      expect(skillEvalArmEnvironment({ anthropic_api_key: "x", TERM: "xterm" })).toEqual({
        TERM: "xterm",
      });
    }),
  );

  it.effect("voids the run when init reports a per-token key", () =>
    Effect.gen(function* () {
      const { result } = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.subtype === "init" ? { ...event, apiKeySource: "ANTHROPIC_API_KEY" } : event,
        ),
      }));
      expect(result).toMatchObject({ _tag: "RunVoided", refusal: { reason: "per_token_source" } });
    }),
  );

  it.effect("reports a per-token key even when the same call hit a usage limit", () =>
    Effect.gen(function* () {
      const { result } = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.subtype === "init"
            ? { ...event, apiKeySource: "ANTHROPIC_API_KEY" }
            : event.type === "rate_limit_event"
              ? {
                  ...event,
                  rate_limit_info: { ...(event.rate_limit_info as object), status: "rejected" },
                }
              : event,
        ),
      }));
      expect(result).toMatchObject({ _tag: "RunVoided", refusal: { reason: "per_token_source" } });
    }),
  );

  it.effect("voids the run when init lacks a field it depends on", () =>
    Effect.gen(function* () {
      const { result } = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) => {
          if (event.subtype !== "init") return event;
          const { apiKeySource: _dropped, ...rest } = event;
          return rest;
        }),
      }));
      expect(result).toMatchObject({ _tag: "RunVoided", refusal: { reason: "init_missing" } });
    }),
  );

  it.effect("voids the run when the without arm lists the skill under test", () =>
    Effect.gen(function* () {
      const { result } = yield* run({ arm: "without" }, (spawn) => ({
        stdout: adapt(readFixture("outside-read-denied.jsonl"), spawn.cwd, (event) =>
          event.subtype === "init"
            ? { ...event, skills: [...(event.skills as Array<string>), SKILL] }
            : event,
        ),
      }));
      expect(result).toMatchObject({ _tag: "RunVoided", refusal: { reason: "skill_leaked" } });
    }),
  );

  it.effect("voids the run on an MCP server, an extra skill or a called extra skill", () =>
    Effect.gen(function* () {
      const mcp = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.subtype === "init"
            ? { ...event, mcp_servers: [{ name: "x", status: "connected" }] }
            : event,
        ),
      }));
      expect(mcp.result).toMatchObject({
        _tag: "RunVoided",
        refusal: { reason: "extra_skill_loaded" },
      });

      const builtIns = (yield* run({ arm: "without" }, withoutScript)).result;
      const builtInSkills = initOf(builtIns).skills;
      const extra = yield* run({ arm: "with", builtInSkills }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.subtype === "init"
            ? { ...event, skills: [...(event.skills as Array<string>), "private-x"] }
            : event,
        ),
      }));
      expect(extra.result).toMatchObject({
        _tag: "RunVoided",
        refusal: { reason: "extra_skill_loaded" },
      });

      const called = yield* run({ arm: "with", builtInSkills }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          JSON.parse(
            JSON.stringify(event).replace('"skill":"zebra-canary"', '"skill":"other-skill"'),
          ),
        ),
      }));
      expect(called.result).toMatchObject({
        _tag: "RunVoided",
        refusal: { reason: "extra_skill_loaded" },
      });
    }),
  );

  it.effect(
    "counts a Read outside the folder as denied, and voids the cell when one returns content",
    () =>
      Effect.gen(function* () {
        const denied = yield* run({ arm: "without" }, withoutScript);
        expect(denied.result).toMatchObject({ _tag: "Completed", outsideReadsDenied: 1 });

        const leaked = yield* run({ arm: "without" }, (spawn) => ({
          stdout: adapt(readFixture("outside-read-denied.jsonl"), spawn.cwd, (event) => {
            if (event.type !== "user") return event;
            const message = event.message as { content: Array<Record<string, unknown>> };
            return {
              ...event,
              tool_use_result: undefined,
              message: {
                ...message,
                content: message.content.map((block) => ({
                  ...block,
                  is_error: false,
                  content: "secret text",
                })),
              },
            };
          }),
        }));
        expect(leaked.result._tag).toBe("CellVoided");
      }),
  );

  it.effect("does not count a Skill call with an error result as invoked", () =>
    Effect.gen(function* () {
      const { result } = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) => {
          if (event.type !== "user" || !("tool_use_result" in event)) return event;
          const message = event.message as { content: Array<Record<string, unknown>> };
          return {
            ...event,
            tool_use_result: "Error: skill failed to load",
            message: {
              ...message,
              content: message.content.map((block) => ({
                ...block,
                is_error: true,
                content: "Error: skill failed to load",
              })),
            },
          };
        }),
      }));
      expect(result).toMatchObject({ _tag: "Completed", skillInvoked: false });
    }),
  );

  it.live("classifies usage limits, transport errors, truncation, refusals and timeouts", () =>
    Effect.gen(function* () {
      const limited = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.type === "rate_limit_event"
            ? {
                ...event,
                rate_limit_info: { ...(event.rate_limit_info as object), status: "rejected" },
              }
            : event,
        ),
      }));
      expect(limited.result._tag).toBe("UsageLimit");

      const limitText = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.type === "assistant" || event.type === "user"
            ? null
            : event.type === "result"
              ? { ...event, is_error: true, result: "Claude AI usage limit reached|1797991200" }
              : event,
        ),
      }));
      expect(limitText.result._tag).toBe("UsageLimit");

      const transport = yield* run({ arm: "with" }, () => ({
        stdout: [],
        stderr: "connect ECONNRESET",
        exitCode: 1,
      }));
      expect(transport.result).toMatchObject({ _tag: "TransportError" });

      const truncated = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.type === "result" ? { ...event, stop_reason: "max_tokens" } : event,
        ),
      }));
      expect(truncated.result).toMatchObject({ _tag: "Completed", outcome: "truncated" });

      const refused = yield* run({ arm: "with" }, (spawn) => ({
        stdout: adapt(readFixture("with-arm.jsonl"), spawn.cwd, (event) =>
          event.type === "result" ? { ...event, stop_reason: "refusal" } : event,
        ),
      }));
      expect(refused.result).toMatchObject({ _tag: "Completed", outcome: "refusal" });

      const slow = yield* run({ arm: "with", timeoutMs: 50 }, () => ({ stdout: [], hang: true }));
      expect(slow.result).toMatchObject({ _tag: "Completed", outcome: "timeout" });
    }),
  );

  it.live("removes the arm folder after success and after failure", () =>
    Effect.gen(function* () {
      const ok = yield* run({ arm: "with" }, withScript);
      const failed = yield* run({ arm: "with" }, () => ({
        stdout: [],
        stderr: "boom",
        exitCode: 1,
      }));
      const slow = yield* run({ arm: "without", timeoutMs: 50 }, () => ({
        stdout: [],
        hang: true,
      }));
      expect(failed.result._tag).toBe("TransportError");
      for (const spawn of [...ok.spawns, ...failed.spawns, ...slow.spawns]) {
        expect(NodeFS.existsSync(spawn.cwd)).toBe(false);
      }
    }),
  );

  it.effect("compares the inventories of a with cell and a without cell", () =>
    Effect.gen(function* () {
      const withInit = initOf((yield* run({ arm: "with" }, withScript)).result);
      const withoutInit = initOf((yield* run({ arm: "without" }, withoutScript)).result);
      expect(compareArmInventories(withInit, withoutInit, SKILL)).toEqual({ same: true });
      expect(compareArmInventories({ ...withInit, model: "other" }, withoutInit, SKILL).same).toBe(
        false,
      );
      expect(compareArmInventories({ ...withInit, tools: ["Read"] }, withoutInit, SKILL).same).toBe(
        false,
      );
      expect(
        compareArmInventories(
          { ...withInit, skills: [...withInit.skills, "x"] },
          withoutInit,
          SKILL,
        ).same,
      ).toBe(false);
    }),
  );

  it("skips eval data in any letter case", () => {
    for (const name of ["evals", "Evals", "EVALS", "Benchmark.json", "History", "Run-Workspace"]) {
      expect(isExcludedSkillEntry(name)).toBe(true);
    }
    for (const name of ["SKILL.md", "scripts", "evaluate.md"]) {
      expect(isExcludedSkillEntry(name)).toBe(false);
    }
  });

  it("reads the with fixture through the pure classifier", () => {
    const state = makeArmStreamState();
    for (const line of readFixture("with-arm.jsonl")) readArmStreamLine(state, line);
    const result = classifyArmStream({
      state,
      request: { arm: "with", skillName: SKILL },
      armFolders: [FIXTURE_FOLDER],
      exitCode: 0,
      stderr: "",
      timedOut: false,
      elapsedMs: 10,
    });
    expect(result).toMatchObject({
      _tag: "Completed",
      outcome: "answered",
      skillInvoked: true,
      outputTokens: 94,
    });
  });
});
