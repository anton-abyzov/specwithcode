import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { PROJECTS, refuse, runCliAgainst, withFakeStudio } from "./studioMcp.testkit.ts";

describe("mcp and project list against a running app", () => {
  it.effect("lists the tools the app offers, filtered, as a table or JSON", () =>
    withFakeStudio(
      { studio_thread_list: () => ({}), schedule_task: () => ({}), studio_thread_read: () => ({}) },
      (studio) =>
        Effect.gen(function* () {
          const listed = yield* runCliAgainst(studio, ["mcp", "tools", "--filter", "thread"]);
          assert.strictEqual(
            listed.out,
            [
              "TOOL                KIND  WHAT IT DOES",
              "studio_thread_list  read  Fake studio_thread_list.",
              "studio_thread_read  read  Fake studio_thread_read.",
            ].join("\n"),
          );
          const json = yield* runCliAgainst(studio, ["mcp", "tools", "--json"]);
          const parsed = JSON.parse(json.out) as {
            tools: Array<{ name: string; inputSchema: unknown }>;
          };
          assert.deepStrictEqual(
            parsed.tools.map((tool) => tool.name),
            ["schedule_task", "studio_thread_list", "studio_thread_read"],
          );
          assert.deepStrictEqual(parsed.tools[0]?.inputSchema, { type: "object" });
        }),
    ),
  );

  it.effect("calls any tool with key=value and --args, and prints its JSON", () =>
    withFakeStudio({ studio_thread_list: (args) => ({ got: args }) }, (studio) =>
      Effect.gen(function* () {
        const run = yield* runCliAgainst(studio, [
          "mcp",
          "call",
          "studio_thread_list",
          "projectId=project-1",
          "limit=5",
          "--args",
          '{"settled":false,"limit":1}',
        ]);
        assert.strictEqual(run.failure, null);
        assert.deepStrictEqual(JSON.parse(run.out), {
          got: { settled: false, limit: 5, projectId: "project-1" },
        });
      }),
    ),
  );

  it.effect("exits 1 with the refusal when a tool needs a thread caller", () =>
    withFakeStudio(
      {
        preview_open: () =>
          refuse(
            "thread_credential_required",
            "preview_open acts as the calling SpecWithCode thread.",
          ),
      },
      (studio) =>
        Effect.gen(function* () {
          const run = yield* runCliAgainst(studio, [
            "mcp",
            "call",
            "preview_open",
            "url=http://localhost:3000",
          ]);
          assert.strictEqual(run.exitCode, 1);
          assert.strictEqual(
            run.failure,
            "preview_open acts as the calling SpecWithCode thread. (thread_credential_required)",
          );
        }),
    ),
  );

  it.effect("refuses arguments that are not key=value before calling", () =>
    withFakeStudio({ studio_thread_list: () => ({}) }, (studio) =>
      Effect.gen(function* () {
        const run = yield* runCliAgainst(studio, ["mcp", "call", "studio_thread_list", "oops"]);
        assert.strictEqual(run.exitCode, 1);
        assert.include(run.failure ?? "", "is not key=value");
        assert.strictEqual(studio.calls.length, 0);
      }),
    ),
  );

  it.effect("lists projects, leaving out deleted ones", () =>
    withFakeStudio({ studio_project_list: () => PROJECTS }, (studio) =>
      Effect.gen(function* () {
        const run = yield* runCliAgainst(studio, ["project", "list"]);
        assert.strictEqual(
          run.out,
          [
            "PROJECT    TITLE     FOLDER",
            "project-1  Shop      /work/shop",
            "project-2  Shop API  /work/shop/api",
          ].join("\n"),
        );
      }),
    ),
  );
});
