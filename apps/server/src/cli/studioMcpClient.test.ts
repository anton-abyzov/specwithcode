import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  decodeToolResult,
  mcpEndpointUrl,
  openStudioMcpSession,
  parseTokenCache,
  pickCachedToken,
  type StudioMcpError,
  withCachedToken,
} from "./studioMcpClient.ts";
import { refuse, withFakeStudio } from "./studioMcp.testkit.ts";

const target = (studio: { readonly url: string; readonly token: string }) => ({
  endpoint: `${studio.url}/mcp`,
  authorization: `Bearer ${studio.token}`,
});

/** The error a call failed with; a call that succeeded fails the test. */
const refusalOf = (call: Effect.Effect<unknown, StudioMcpError>) =>
  call.pipe(
    Effect.match({
      onFailure: (error) => error,
      onSuccess: () => assert.fail("The call was expected to be refused."),
    }),
  );

describe("studioMcpClient", () => {
  it("turns an origin into its /mcp URL and keeps a URL that has a path", () => {
    assert.strictEqual(mcpEndpointUrl("http://127.0.0.1:3773"), "http://127.0.0.1:3773/mcp");
    assert.strictEqual(mcpEndpointUrl("https://host.example/"), "https://host.example/mcp");
    assert.strictEqual(mcpEndpointUrl("https://host.example/x/mcp"), "https://host.example/x/mcp");
  });

  it("reads a tool result as a value or a refusal", () => {
    assert.deepStrictEqual(decodeToolResult({ structuredContent: { a: 1 }, content: [] }), {
      ok: true,
      value: { a: 1 },
    });
    assert.deepStrictEqual(decodeToolResult({ content: [{ type: "text", text: '{"b":2}' }] }), {
      ok: true,
      value: { b: 2 },
    });
    assert.deepStrictEqual(decodeToolResult({ content: [{ type: "text", text: "plain" }] }), {
      ok: true,
      value: "plain",
    });
    assert.deepStrictEqual(
      decodeToolResult({
        isError: true,
        content: [{ type: "text", text: '{"code":"capability_denied","message":"Read only."}' }],
      }),
      { ok: false, code: "capability_denied", message: "Read only." },
    );
    assert.deepStrictEqual(
      decodeToolResult({ isError: true, content: [{ type: "text", text: "boom" }] }),
      { ok: false, code: "tool_error", message: "boom" },
    );
    assert.strictEqual(decodeToolResult(undefined).ok, false);
  });

  it.effect("lists tools and calls one over JSON answers", () =>
    withFakeStudio({ studio_thread_list: (args) => ({ echoed: args }) }, (studio) =>
      Effect.gen(function* () {
        const session = yield* openStudioMcpSession(target(studio));
        const tools = yield* session.listTools;
        assert.deepStrictEqual(
          tools.map((tool) => [tool.name, tool.readOnly]),
          [["studio_thread_list", true]],
        );
        const result = yield* session.callTool("studio_thread_list", { projectId: "p" });
        assert.deepStrictEqual(result, { echoed: { projectId: "p" } });
        assert.deepStrictEqual(
          studio.requests.map((request) => request.method),
          ["initialize", "notifications/initialized", "tools/list", "tools/call"],
        );
      }),
    ),
  );

  it.effect("reads an event-stream answer", () =>
    withFakeStudio(
      { ping_tool: () => ({ ok: true }) },
      (studio) =>
        Effect.gen(function* () {
          const session = yield* openStudioMcpSession(target(studio));
          assert.deepStrictEqual(yield* session.callTool("ping_tool"), { ok: true });
        }),
      { eventStream: true },
    ),
  );

  it.effect("fails with the tool's own code and message on a refusal", () =>
    withFakeStudio({ schedule_task: () => refuse("capability_denied", "Read only.") }, (studio) =>
      Effect.gen(function* () {
        const session = yield* openStudioMcpSession(target(studio));
        const error = yield* refusalOf(session.callTool("schedule_task", {}));
        assert.strictEqual(error.kind, "tool");
        assert.strictEqual(error.code, "capability_denied");
        assert.strictEqual(error.message, "Read only. (capability_denied)");
      }),
    ),
  );

  it.effect("reports a refused token as unauthorized and an unknown tool as a protocol error", () =>
    withFakeStudio({}, (studio) =>
      Effect.gen(function* () {
        const refused = yield* Effect.flip(
          openStudioMcpSession({ endpoint: `${studio.url}/mcp`, authorization: "Bearer wrong" }),
        );
        assert.strictEqual(refused.kind, "unauthorized");
        const session = yield* openStudioMcpSession(target(studio));
        const unknown = yield* refusalOf(session.callTool("nope"));
        assert.strictEqual(unknown.kind, "protocol");
        assert.include(unknown.message, "not found");
      }),
    ),
  );

  it.effect("says nothing answers when the port is closed", () =>
    Effect.gen(function* () {
      // A port that was just free: the fake app's, after it has closed.
      const url = yield* withFakeStudio({}, (studio) => Effect.succeed(studio.url));
      const error = yield* Effect.flip(
        openStudioMcpSession({ endpoint: `${url}/mcp`, authorization: "Bearer x" }),
      );
      assert.strictEqual(error.kind, "not_running");
    }),
  );

  it("keeps one cached token per access level and never offers another service's", () => {
    const entry = { token: "t-full", sessionId: "s1", expiresAtMs: 10 * 60 * 60 * 1000 };
    const cache = withCachedToken({
      cache: undefined,
      environmentId: "env-a",
      access: "full-access",
      entry,
    });
    const both = withCachedToken({
      cache,
      environmentId: "env-a",
      access: "read-only",
      entry: { ...entry, token: "t-read" },
    });
    const roundTrip = parseTokenCache(JSON.stringify(both));
    const pick = (environmentId: string, access: "full-access" | "read-only", nowMs: number) =>
      pickCachedToken({ cache: roundTrip, environmentId, access, nowMs })?.token;
    assert.strictEqual(pick("env-a", "full-access", 0), "t-full");
    assert.strictEqual(pick("env-a", "read-only", 0), "t-read");
    assert.strictEqual(pick("env-b", "full-access", 0), undefined);
    // Inside the last five minutes it is replaced, not used.
    assert.strictEqual(pick("env-a", "full-access", entry.expiresAtMs - 60_000), undefined);
    assert.strictEqual(parseTokenCache("not json"), undefined);
    assert.strictEqual(parseTokenCache('{"entries":{}}'), undefined);
    // Another service's entries are dropped when a new one is saved.
    const replaced = withCachedToken({
      cache: both,
      environmentId: "env-b",
      access: "auto",
      entry,
    });
    assert.deepStrictEqual(Object.keys(replaced.entries), ["auto"]);
  });
});
