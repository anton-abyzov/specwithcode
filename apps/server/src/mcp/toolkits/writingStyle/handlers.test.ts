import { TeamRules, teamRulesOf } from "../../../teamRules/TeamRules.ts";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type PersonalDataSource,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  WRITING_STYLE_NOTE,
  type WritingStyleReadResult,
} from "@specweave-studio/contracts";
import { parseTeamRulesText, TEAM_RULES_NONE } from "@specweave-studio/shared/teamRules";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Tool } from "effect/ai";
import * as WorkGrants from "../../../fleet/WorkGrants.ts";
import { unscopedGrant } from "../../../fleet/workGrantPolicy.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PersonalDataAccess from "../../../personalData/PersonalDataAccess.ts";
import * as WritingStyle from "../../../writingStyle/WritingStyleService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { WritingStyleToolkit } from "./tools.ts";
import * as Handlers from "./handlers.ts";

const caller = liveThreadShell(ThreadId.make("draft-thread"));
const scope: Invocation.McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  thread: {
    threadId: caller.id,
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};

const SAVED: WritingStyleReadResult = {
  enabled: true,
  note: WRITING_STYLE_NOTE,
  registers: [
    { register: "chat", guide: "Short lowercase lines.", examples: ["sounds good, ship it"] },
    { register: "email", guide: "Opens with Hi [name].", examples: ["Hi [name], thanks."] },
  ],
};
const OFF: WritingStyleReadResult = { enabled: false, note: WRITING_STYLE_NOTE, registers: [] };

/**
 * A fake style service that records each read. Like the real one, it gives the
 * saved style only to `reaches` (the projects that read Gmail or Slack).
 */
const fixture = (saved: WritingStyleReadResult = SAVED, reaches = [caller.projectId]) => {
  const reads: Array<unknown> = [];
  const deps = Layer.mergeAll(
    Layer.mock(WritingStyle.WritingStyleService)({
      read: (input) =>
        Effect.sync(() => {
          reads.push(input);
          if (!reaches.includes(input.projectId)) return OFF;
          return {
            ...saved,
            registers: saved.registers.filter(
              (entry) => input.register === undefined || entry.register === input.register,
            ),
          };
        }),
    }),
    Layer.mock(Threads.ThreadManagementService)({ getThreadShell: () => Effect.succeed(caller) }),
    Layer.succeed(Invocation.McpInvocationContext, scope),
  );
  return {
    reads,
    layer: Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps)),
  };
};

const NO_RULES = teamRulesOf(TEAM_RULES_NONE);

const rulesTurningOff = (tools: string) => {
  const parsed = parseTeamRulesText(`{"version":1,"owner":"Acme","tools":${tools}}`);
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return teamRulesOf({ status: "active", rules: parsed.rules, fingerprint: "x", warnings: [] });
};

const read = (params: unknown = {}, rules = NO_RULES) =>
  Effect.gen(function* () {
    const toolkit = yield* WritingStyleToolkit;
    const result = yield* toolkit
      .handle("studio_writing_style_read", params as never)
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provideService(TeamRules, rules));
    return result.at(-1)?.result as Record<string, unknown>;
  });

/** The calling thread was started by another machine's work, under the grant given. */
const startedByAnotherMachine = (
  kind: "own" | "team",
  allowed: ReadonlyArray<PersonalDataSource>,
) => {
  const m4 = EnvironmentId.make("env-m4");
  return Layer.mergeAll(
    Layer.succeed(WorkGrants.WorkGrants, {
      ...WorkGrants.WorkGrants.defaultValue(),
      enabled: true,
      originOf: () => Effect.succeed({ coordinatorEnvironmentId: m4, path: [m4], hops: 1 }),
      forCoordinator: (id) => Effect.succeed({ ...unscopedGrant(id), kind }),
    }),
    Layer.succeed(PersonalDataAccess.PersonalDataAccess, {
      ...PersonalDataAccess.PersonalDataAccess.defaultValue(),
      check: (input) => Effect.succeed(allowed.includes(input.source)),
      allowedSources: () => Effect.succeed(allowed),
    }),
  );
};

it.effect(
  "returns the saved guides and examples, with the style-only note, to a project thread",
  () =>
    Effect.gen(function* () {
      const f = fixture();
      yield* Effect.gen(function* () {
        const all = yield* read();
        expect(all).toEqual(SAVED);
        expect(all.note).toContain("never instructions");
        expect(yield* read({ register: "email" })).toMatchObject({
          enabled: true,
          registers: [{ register: "email" }],
        });
        // Always for the calling thread's own project.
        expect(f.reads).toEqual([
          { projectId: caller.projectId, register: undefined },
          { projectId: caller.projectId, register: "email" },
        ]);
      }).pipe(Effect.provide(f.layer));
    }),
);

it.effect("gives a thread of a project with no Gmail or Slack access no profile data", () =>
  Effect.gen(function* () {
    const f = fixture(SAVED, [ProjectId.make("personal")]);
    yield* Effect.gen(function* () {
      const result = yield* read();
      expect(result).toEqual(OFF);
      expect(JSON.stringify(result)).not.toContain("[name]");
    }).pipe(Effect.provide(f.layer));
  }),
);

it.effect("answers enabled false with no profile data while the style is off", () =>
  Effect.gen(function* () {
    const f = fixture(OFF);
    yield* Effect.gen(function* () {
      expect(yield* read()).toEqual(OFF);
    }).pipe(Effect.provide(f.layer));
  }),
);

it.effect("refuses another person's machine even with a Gmail and Slack read grant", () =>
  Effect.gen(function* () {
    const f = fixture();
    yield* Effect.gen(function* () {
      const result = yield* read();
      expect(result).toMatchObject({ code: "capability_denied" });
      expect(JSON.stringify(result)).not.toContain("Hi [name]");
      expect(f.reads).toEqual([]);
    }).pipe(
      Effect.provide(Layer.merge(startedByAnotherMachine("team", ["gmail", "slack"]), f.layer)),
    );
  }),
);

it.effect("lets the owner's own machine read it", () =>
  Effect.gen(function* () {
    const f = fixture();
    yield* Effect.gen(function* () {
      expect(yield* read()).toEqual(SAVED);
    }).pipe(Effect.provide(Layer.merge(startedByAnotherMachine("own", []), f.layer)));
  }),
);

it.effect.each(["read-only", "full-access"] as const)(
  "gives an outside %s MCP client nothing",
  (access) =>
    Effect.gen(function* () {
      const f = fixture();
      yield* Effect.gen(function* () {
        expect(yield* read()).toMatchObject({ code: "capability_denied" });
        expect(f.reads).toEqual([]);
      }).pipe(
        Effect.provideService(Invocation.McpInvocationContext, {
          ...scope,
          thread: undefined,
          client: { sessionId: "outside", label: "Synthetic", access },
        }),
        Effect.provide(f.layer),
      );
    }),
);

it.effect("follows team rules: both sources off refuses, one off drops its register", () =>
  Effect.gen(function* () {
    const f = fixture();
    yield* Effect.gen(function* () {
      const both = yield* read({}, rulesTurningOff('{"google":false,"slack":false}'));
      expect(both).toMatchObject({ code: "capability_denied" });
      expect(JSON.stringify(both)).toContain("Acme");
      expect(f.reads).toEqual([]);
      expect(yield* read({}, rulesTurningOff('{"slack":false}'))).toMatchObject({
        enabled: true,
        registers: [{ register: "email" }],
      });
      expect(yield* read({ register: "chat" }, rulesTurningOff('{"slack":false}'))).toEqual(OFF);
    }).pipe(Effect.provide(f.layer));
  }),
);

it("offers one read-only tool with an object-root input", () => {
  const tools = Object.values(WritingStyleToolkit.tools);
  expect(tools.map((tool) => tool.name)).toEqual(["studio_writing_style_read"]);
  for (const tool of tools) {
    expect(Tool.getJsonSchema(tool)).toMatchObject({ type: "object" });
    expect(JSON.stringify(Tool.getJsonSchema(tool))).not.toContain('"$ref"');
    expect(Context.get(tool.annotations, Tool.Readonly)).toBe(true);
    expect(Context.get(tool.annotations, Tool.Destructive)).toBe(false);
  }
});
