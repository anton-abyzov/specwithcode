import { TeamRules, teamRulesOf } from "../../../teamRules/TeamRules.ts";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type PersonalDataSource,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import { parseTeamRulesText, TEAM_RULES_NONE } from "@specweave-studio/shared/teamRules";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Tool } from "effect/ai";
import * as WorkGrants from "../../../fleet/WorkGrants.ts";
import { unscopedGrant } from "../../../fleet/workGrantPolicy.ts";
import * as Slack from "../../../integrations/slack/SlackAccountService.ts";
import * as SlackSendApproval from "../../../integrations/slack/SlackSendApproval.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PersonalDataAccess from "../../../personalData/PersonalDataAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { SlackToolkit } from "./tools.ts";
import * as Handlers from "./handlers.ts";

const caller = liveThreadShell(ThreadId.make("film-thread"));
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

/** What the fake account was asked, and the sources it was told another machine may read. */
const fixture = (services: ReadonlyArray<"read" | "send"> = ["read", "send"]) => {
  const calls: Array<{ operation: string; projectId: string; input: unknown }> = [];
  const record = (operation: string) => (projectId: string, input: unknown) =>
    Effect.sync(() => {
      calls.push({ operation, projectId, input });
      return { ok: operation } as never;
    });
  const deps = Layer.mergeAll(
    Layer.mock(Slack.SlackAccountService)({
      projectAccess: (projectId, allowedSources) =>
        Effect.sync(() => {
          calls.push({ operation: "status", projectId, input: allowedSources });
          const reads = allowedSources === undefined || allowedSources.includes("slack");
          return {
            connectionState: reads && services.length > 0 ? "connected" : "project_access_required",
            workspace: "Acme",
            user: "Anton",
            services: reads ? services : [],
            missingScopes: [],
            guidance: "",
          } as const;
        }),
      search: record("search"),
      readChannel: record("readChannel"),
      readThread: record("readThread"),
      resolveChannel: (projectId, channel) =>
        Effect.sync(() => {
          calls.push({ operation: "resolveChannel", projectId, input: channel });
          return { workspace: "Acme", teamId: "T1", channel: { id: "C1", name: "launch" } };
        }),
      postMessage: record("postMessage"),
      // No workspace: a proposal stops after resolving the channel, before any card.
      status: Effect.succeed({ workspace: null } as never),
    }),
    Layer.mock(SlackSendApproval.SlackSendApproval)({}),
    Layer.mock(Threads.ThreadManagementService)({ getThreadShell: () => Effect.succeed(caller) }),
    Layer.succeed(Invocation.McpInvocationContext, scope),
  );
  return {
    calls,
    layer: Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps)),
  };
};

const NO_RULES = teamRulesOf(TEAM_RULES_NONE);

const handle = (name: keyof typeof SlackToolkit.tools, params: unknown, rules = NO_RULES) =>
  Effect.gen(function* () {
    const toolkit = yield* SlackToolkit;
    const result = yield* toolkit
      .handle(name as "studio_slack_search", params as never)
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provideService(TeamRules, rules));
    return result.at(-1)?.result as Record<string, unknown>;
  });

it.effect("refuses every Slack tool when the team rules turn Slack off", () =>
  Effect.gen(function* () {
    const f = fixture();
    const parsed = parseTeamRulesText('{"version":1,"owner":"Acme","tools":{"slack":false}}');
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    const off = teamRulesOf({
      status: "active",
      rules: parsed.rules,
      fingerprint: "synthetic",
      warnings: [],
    });
    yield* Effect.gen(function* () {
      for (const [name, params] of [
        ["studio_slack_status", {}],
        ["studio_slack_search", { query: "launch" }],
        ["studio_slack_read_channel", { channel: "#launch" }],
        ["studio_slack_read_thread", { channel: "#launch", threadTs: "1712345678.000100" }],
        ["studio_slack_propose_send", { channel: "#launch", text: "Hi" }],
        ["studio_slack_send_message", { approvalRequestId: "slack-send:v1:film-thread:0" }],
      ] as const) {
        const result = yield* handle(name, params, off);
        expect(result, name).toMatchObject({ code: "capability_denied" });
        expect(JSON.stringify(result)).toContain("Acme");
      }
      expect(f.calls).toEqual([]);
    }).pipe(Effect.provide(f.layer));
  }),
);

it.effect("reads Slack for the calling thread's own project only", () =>
  Effect.gen(function* () {
    const f = fixture();
    yield* Effect.gen(function* () {
      expect(yield* handle("studio_slack_status", {})).toMatchObject({
        connectionState: "connected",
        services: ["read", "send"],
      });
      yield* handle("studio_slack_search", { query: "launch", count: 5 });
      yield* handle("studio_slack_read_channel", { channel: "#launch", limit: 20 });
      yield* handle("studio_slack_read_thread", {
        channel: "C1",
        threadTs: "1712345678.000100",
      });
      expect(f.calls).toEqual([
        { operation: "status", projectId: caller.projectId, input: undefined },
        { operation: "search", projectId: caller.projectId, input: { query: "launch", count: 5 } },
        {
          operation: "readChannel",
          projectId: caller.projectId,
          input: { channel: "#launch", limit: 20 },
        },
        {
          operation: "readThread",
          projectId: caller.projectId,
          input: { channel: "C1", threadTs: "1712345678.000100" },
        },
      ]);
    }).pipe(Effect.provide(f.layer));
  }),
);

it.effect("reports a project Slack is not switched on for", () =>
  Effect.gen(function* () {
    const f = fixture([]);
    yield* Effect.gen(function* () {
      expect(yield* handle("studio_slack_status", {})).toMatchObject({
        connectionState: "project_access_required",
        services: [],
      });
    }).pipe(Effect.provide(f.layer));
  }),
);

it.effect.each(["read-only", "full-access"] as const)(
  "gives an outside %s MCP client nothing from Slack",
  (access) =>
    Effect.gen(function* () {
      const f = fixture();
      yield* Effect.gen(function* () {
        for (const [name, params] of [
          ["studio_slack_status", {}],
          ["studio_slack_search", { query: "launch" }],
          ["studio_slack_propose_send", { channel: "#launch", text: "Hi" }],
        ] as const) {
          // Propose acts as the calling thread, so it asks for a thread's credential first.
          expect(["capability_denied", "thread_credential_required"], name).toContain(
            (yield* handle(name, params)).code,
          );
        }
        expect(f.calls).toEqual([]);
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

/** The calling thread was started by another machine's work, under the grant given. */
const startedByAnotherMachine = (
  kind: "own" | "team",
  allowed: ReadonlyArray<PersonalDataSource>,
) => {
  const m4 = EnvironmentId.make("env-m4");
  const asked: Array<string> = [];
  return {
    asked,
    layer: Layer.mergeAll(
      Layer.succeed(WorkGrants.WorkGrants, {
        ...WorkGrants.WorkGrants.defaultValue(),
        enabled: true,
        originOf: () => Effect.succeed({ coordinatorEnvironmentId: m4, path: [m4], hops: 1 }),
        forCoordinator: (id) => Effect.succeed({ ...unscopedGrant(id), kind }),
      }),
      Layer.succeed(PersonalDataAccess.PersonalDataAccess, {
        ...PersonalDataAccess.PersonalDataAccess.defaultValue(),
        check: (input) =>
          Effect.sync(() => {
            asked.push(`${input.environmentId}:${input.source}`);
            return allowed.includes(input.source);
          }),
        allowedSources: () => Effect.succeed(allowed),
      }),
    ),
  };
};

it.effect("refuses another machine's work Slack until the owner allows that machine", () =>
  Effect.gen(function* () {
    const f = fixture();
    const other = startedByAnotherMachine("team", ["gmail"]);
    yield* Effect.gen(function* () {
      const result = yield* handle("studio_slack_search", { query: "launch" });
      expect(result).toMatchObject({ code: "capability_denied" });
      expect(JSON.stringify(result)).toContain("Settings > Integrations > Slack");
      // Status still answers, and says what is missing.
      expect(yield* handle("studio_slack_status", {})).toMatchObject({
        connectionState: "project_access_required",
      });
      expect(f.calls.map((call) => call.operation)).toEqual(["status"]);
      expect(other.asked).toEqual(["env-m4:slack"]);
    }).pipe(Effect.provide(Layer.merge(other.layer, f.layer)));
  }),
);

it.effect("lets an allowed machine read Slack and never send", () =>
  Effect.gen(function* () {
    const f = fixture();
    const other = startedByAnotherMachine("team", ["slack"]);
    yield* Effect.gen(function* () {
      yield* handle("studio_slack_read_channel", { channel: "#launch" });
      for (const [name, params] of [
        ["studio_slack_propose_send", { channel: "#launch", text: "Hi" }],
        ["studio_slack_send_message", { approvalRequestId: "slack-send:v1:film-thread:0" }],
      ] as const) {
        expect(yield* handle(name, params), name).toMatchObject({ code: "capability_denied" });
      }
      expect(f.calls.map((call) => call.operation)).toEqual(["readChannel"]);
    }).pipe(Effect.provide(Layer.merge(other.layer, f.layer)));
  }),
);

it.effect("lets the owner's own machine read and propose as the owner", () =>
  Effect.gen(function* () {
    const f = fixture();
    const other = startedByAnotherMachine("own", []);
    yield* Effect.gen(function* () {
      yield* handle("studio_slack_search", { query: "launch" });
      // It gets as far as resolving the channel, as on this machine.
      yield* handle("studio_slack_propose_send", { channel: "#launch", text: "Hi" });
      expect(f.calls.map((call) => call.operation)).toEqual(["search", "resolveChannel"]);
      expect(other.asked).toEqual([]);
    }).pipe(Effect.provide(Layer.merge(other.layer, f.layer)));
  }),
);

it("offers reads and a card-approved send only, and no way to change access", () => {
  expect(Object.keys(SlackToolkit.tools).sort()).toEqual([
    "studio_slack_propose_send",
    "studio_slack_read_channel",
    "studio_slack_read_thread",
    "studio_slack_search",
    "studio_slack_send_message",
    "studio_slack_status",
  ]);
  // The only way to post is a message the person answered Send for on the card.
  expect(
    Object.keys(SlackToolkit.tools).filter((name) => /send|delete|modify|post/u.test(name)),
  ).toEqual(["studio_slack_propose_send", "studio_slack_send_message"]);
  for (const tool of Object.values(SlackToolkit.tools)) {
    // MCP refuses to register (and the server never starts) without an object root.
    expect(Tool.getJsonSchema(tool)).toMatchObject({ type: "object" });
    const writes =
      tool.name === "studio_slack_propose_send" || tool.name === "studio_slack_send_message";
    expect(Context.get(tool.annotations, Tool.Readonly), tool.name).toBe(!writes);
    expect(Context.get(tool.annotations, Tool.Destructive), tool.name).toBe(
      tool.name === "studio_slack_send_message",
    );
  }
  expect(
    Context.get(SlackToolkit.tools.studio_slack_send_message.annotations, Tool.OpenWorld),
  ).toBe(true);
});
