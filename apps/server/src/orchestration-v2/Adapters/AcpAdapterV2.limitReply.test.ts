import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { layerTest, runTurn } from "./AcpReply.testkit.ts";

const COPILOT_QUOTA_REPLY =
  "Error: You have exceeded your monthly quota (Request ID: E1F2:3A4B:5C6D:7E8F:9A0B1C2D)";

describe("AcpAdapterV2 limit replies", () => {
  it.live("fails a turn whose only reply is Copilot's monthly quota notice", () =>
    Effect.gen(function* () {
      const { terminal, reply } = yield* runTurn("copilot-quota", COPILOT_QUOTA_REPLY);
      // The agent's text stays in the conversation; the run stops on the limit.
      assert.equal(reply, COPILOT_QUOTA_REPLY);
      assert.equal(terminal.status, "failed");
      assert.deepStrictEqual(
        { ...terminal.failure, resetAt: undefined },
        {
          class: "usage_limit",
          message: "Monthly quota used up on this provider.",
          code: null,
          retryable: null,
          resetAt: undefined,
        },
      );
      // A monthly quota resets at 00:00 UTC on the 1st of next month.
      assert.match(terminal.failure?.resetAt ?? "", /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );

  it.live("names no reset for another agent's monthly quota notice", () =>
    Effect.gen(function* () {
      const { terminal } = yield* runTurn("other-quota", COPILOT_QUOTA_REPLY, "");
      assert.equal(terminal.status, "failed");
      assert.equal(terminal.failure?.class, "usage_limit");
      // Its monthly cycle need not be the calendar month: the usual hold applies.
      assert.isNull(terminal.failure?.resetAt ?? null);
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );

  it.live("fails a turn that ran tools and then ended on Copilot's quota notice", () =>
    Effect.gen(function* () {
      const { terminal } = yield* runTurn("copilot-quota-worked", COPILOT_QUOTA_REPLY, "copilot", {
        STUDIO_ACP_EMIT_TOOL_CALLS: "1",
      });
      assert.equal(terminal.status, "failed");
      assert.equal(terminal.failure?.class, "usage_limit");
      assert.equal(terminal.failure?.message, "Monthly quota used up on this provider.");
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );

  it.live("completes a turn that ran tools and answered normally", () =>
    Effect.gen(function* () {
      const { terminal } = yield* runTurn("copilot-worked", "Done.", "copilot", {
        STUDIO_ACP_EMIT_TOOL_CALLS: "1",
      });
      assert.equal(terminal.status, "completed");
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );

  it.live("fails a prompt Copilot rejects with its quota notice as a usage limit", () =>
    Effect.gen(function* () {
      const { terminal } = yield* runTurn("copilot-quota-error", "unused", "copilot", {
        STUDIO_ACP_FAIL_PROMPT: "1",
        STUDIO_ACP_FAIL_PROMPT_MESSAGE:
          "You have exceeded your monthly quota (Request ID: E734:3158CA:51F2541)",
      });
      assert.equal(terminal.status, "failed");
      assert.equal(terminal.failure?.class, "usage_limit");
      assert.match(terminal.failure?.resetAt ?? "", /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );

  it.live("keeps any other prompt error a provider error", () =>
    Effect.gen(function* () {
      const { terminal } = yield* runTurn("copilot-other-error", "unused", "copilot", {
        STUDIO_ACP_FAIL_PROMPT: "1",
      });
      assert.equal(terminal.status, "failed");
      assert.equal(terminal.failure?.class, "provider_error");
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );
});

const diagnostic =
  "Agent execution error: iterateResponseStream: invalid stream chunk: HTTP/1.0 502 Bad Gateway\r\nContent-Length: 20";
it.live("keeps 502 explanations, quoted diagnostics and ordinary worker messages as answers", () =>
  Effect.gen(function* () {
    for (const [name, text, advisor] of [
      ["explanation", "HTTP 502 Bad Gateway means the upstream failed.", true],
      ["quoted", "The server returned:\n" + diagnostic + "\nCheck the upstream.", true],
      ["example", diagnostic + "\nThis is a sample, not an outage.", true],
      ["advice", diagnostic + "\nAdvice: check your proxy.", true],
      ["fenced", "```http\n" + diagnostic + "\n```", true],
      ["unwrapped", diagnostic.slice("Agent execution error: ".length), true],
      ["worker", diagnostic, false],
    ] as const) {
      const { terminal, reply } = yield* runTurn(name, text, "antigravity", {}, advisor);
      assert.equal(terminal.status, "completed");
      assert.equal(reply, text);
    }
  }).pipe(Effect.provide(layerTest), Effect.scoped),
);

it.live("recognizes an Advisor gateway error after tools or a rejected prompt", () =>
  Effect.gen(function* () {
    for (const [name, env] of [
      ["tools", { STUDIO_ACP_EMIT_TOOL_CALLS: "1" }],
      [
        "raw-rejection",
        {
          STUDIO_ACP_FAIL_PROMPT: "1",
          STUDIO_ACP_FAIL_PROMPT_MESSAGE: diagnostic.slice("Agent execution error: ".length),
        },
      ],
      ["reject", { STUDIO_ACP_FAIL_PROMPT: "1", STUDIO_ACP_FAIL_PROMPT_MESSAGE: diagnostic }],
    ] as const) {
      const { terminal } = yield* runTurn(name, diagnostic, "antigravity", env, true);
      assert.equal(terminal.failure?.code, "advisor_gateway_502", name);
    }
  }).pipe(Effect.provide(layerTest), Effect.scoped),
);

it.live("recognizes a gateway reply with proxy headers", () =>
  Effect.gen(function* () {
    const { terminal } = yield* runTurn(
      "proxy",
      diagnostic + "\r\nVia: 1.1 proxy\r\nCache-Control: no-store\r\nAlt-Svc: clear",
      "antigravity",
      {},
      true,
    );
    assert.equal(terminal.failure?.code, "advisor_gateway_502");
  }).pipe(Effect.provide(layerTest), Effect.scoped),
);
