import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { AGENT_CONTEXT_VERBS, buildAgentContext } from "./agentContext.ts";
import { runCliAgainst, withFakeStudio } from "./studioMcp.testkit.ts";

describe("agent-context", () => {
  it.effect("names only verbs the CLI has: each one answers --help as itself", () =>
    Effect.gen(function* () {
      for (const verb of AGENT_CONTEXT_VERBS) {
        const run = yield* runCliAgainst(null, [...verb.command.split(" "), "--help"]);
        assert.include(run.out, `specweave-studio ${verb.command}`, verb.command);
        assert.isTrue(verb.usage.startsWith(verb.command), verb.command);
      }
    }),
  );

  it.effect("prints the verbs and every offered tool with its arguments as JSON", () =>
    withFakeStudio({ studio_thread_launch: () => ({}), studio_thread_read: () => ({}) }, (studio) =>
      Effect.gen(function* () {
        const run = yield* runCliAgainst(studio, ["agent-context", "--json"]);
        const context = JSON.parse(run.out) as ReturnType<typeof buildAgentContext>;
        assert.strictEqual(context.cli, "specweave-studio");
        assert.deepStrictEqual(
          context.tools?.map((tool) => [tool.name, tool.readOnly, tool.inputSchema]),
          [
            ["studio_thread_launch", false, { type: "object" }],
            ["studio_thread_read", true, { type: "object" }],
          ],
        );
        const start = context.verbs.find((verb) => verb.command === "thread start");
        assert.deepStrictEqual(start?.tools, ["studio_project_list", "studio_thread_launch"]);
      }),
    ),
  );

  it.effect("still prints the verbs when the app cannot be reached", () =>
    Effect.gen(function* () {
      const url = yield* withFakeStudio({}, (studio) => Effect.succeed(studio.url));
      const run = yield* runCliAgainst(null, [
        "agent-context",
        "--json",
        "--url",
        url,
        "--token",
        "x",
      ]);
      const context = JSON.parse(run.out) as ReturnType<typeof buildAgentContext>;
      assert.strictEqual(context.tools, null);
      assert.strictEqual(context.verbs.length, AGENT_CONTEXT_VERBS.length);
      assert.include(run.err, "Tools left out");
    }),
  );
});
