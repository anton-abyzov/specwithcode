import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it, assert } from "@effect/vitest";

import * as AcpClient from "./client.ts";
import * as AcpSchemaV1 from "./_generated/schema-v1.gen.ts";
import { encodeJsonl, jsonRpcRequest, jsonRpcResponse } from "./_internal/shared.ts";
import { makeInMemoryStdio } from "./_internal/stdio.ts";

import agyCliInitialize from "../test/fixtures/agy-cli-initialize.json" with { type: "json" };

const InitializeRequestV1 = jsonRpcRequest("initialize", AcpSchemaV1.InitializeRequest);
const InitializeResponseV1 = jsonRpcResponse(AcpSchemaV1.InitializeResponse);

it.layer(NodeServices.layer)("effect-acp client with the Antigravity CLI", (it) => {
  // Recorded from `agy acp` 1.5.29, which repeats some capabilities in snake_case.
  it.effect("decodes the Antigravity CLI initialize response", () =>
    Effect.gen(function* () {
      const { stdio, input, output } = yield* makeInMemoryStdio();
      const scope = yield* Scope.make();
      const acp = yield* AcpClient.make(stdio).pipe(Effect.provideService(Scope.Scope, scope));
      const initializeFiber = yield* acp.agent
        .initialize({
          protocolVersion: 1,
          clientInfo: { name: "effect-acp-test", version: "0.0.0" },
        })
        .pipe(Effect.forkScoped);
      const initializeRequest = yield* Queue.take(output).pipe(
        Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(InitializeRequestV1))),
      );
      yield* Queue.offer(
        input,
        yield* encodeJsonl(InitializeResponseV1, {
          jsonrpc: "2.0",
          id: initializeRequest.id,
          result: agyCliInitialize,
        }),
      );
      const initialized = yield* Fiber.join(initializeFiber);
      assert.equal(initialized.protocolVersion, 1);
      assert.deepEqual(initialized.agentInfo, {
        name: "Antigravity ACP Server",
        version: "1.5.29",
      });
      assert.deepEqual(
        initialized.authMethods?.map((method) => method.id),
        ["oauth-personal", "gemini-api-key", "agent-platform"],
      );
      assert.isTrue(initialized.agentCapabilities?.loadSession);
      assert.isDefined(initialized.agentCapabilities?.sessionCapabilities?.resume);
      assert.isDefined(initialized.agentCapabilities?.auth?.logout);
      yield* Scope.close(scope, Exit.void);
    }),
  );
});
