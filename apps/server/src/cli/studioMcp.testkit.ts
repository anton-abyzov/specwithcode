// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off globalTimers:off - a real HTTP server stands in for the app's /mcp endpoint.
import * as NodeHttp from "node:http";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NetService from "@specweave-studio/shared/Net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";

import { cli } from "../binCli.ts";

export interface FakeToolCall {
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export type FakeToolHandler = (
  args: Record<string, unknown>,
  calls: ReadonlyArray<FakeToolCall>,
) => unknown;

/** Returned by a handler to answer as a declared tool failure. */
export const refuse = (code: string, message: string) => ({ __refuse: { code, message } });

export interface FakeStudio {
  readonly url: string;
  readonly token: string;
  readonly calls: Array<FakeToolCall>;
  readonly requests: Array<{ readonly method: string; readonly authorization: string | undefined }>;
}

/** A server that speaks enough of MCP's JSON-RPC over HTTP for the CLI: initialize, tools/list, tools/call. */
export const withFakeStudio = <A, E, R>(
  tools: Readonly<Record<string, FakeToolHandler>>,
  use: (studio: FakeStudio) => Effect.Effect<A, E, R>,
  options?: { readonly eventStream?: boolean },
) =>
  Effect.acquireUseRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly server: NodeHttp.Server; readonly studio: FakeStudio }>(
          (resolve) => {
            const token = "test-token";
            const calls: Array<FakeToolCall> = [];
            const requests: FakeStudio["requests"] = [];
            const server = NodeHttp.createServer((request, response) => {
              const chunks: Array<Buffer> = [];
              request.on("data", (chunk: Buffer) => chunks.push(chunk));
              request.on("end", () => {
                const message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
                  id?: unknown;
                  method: string;
                  params?: { name?: string; arguments?: Record<string, unknown> };
                };
                requests.push({
                  method: message.method,
                  authorization: request.headers.authorization,
                });
                if (request.url !== "/mcp" || request.headers.authorization !== `Bearer ${token}`) {
                  response.writeHead(401).end();
                  return;
                }
                if (message.id === undefined) {
                  response.writeHead(202).end();
                  return;
                }
                let result: unknown;
                if (message.method === "initialize") {
                  result = { protocolVersion: "2025-06-18", capabilities: {} };
                } else if (message.method === "tools/list") {
                  result = {
                    tools: Object.keys(tools).map((name) => ({
                      name,
                      description: `Fake ${name}.`,
                      inputSchema: { type: "object" },
                      annotations: {
                        readOnlyHint: name.endsWith("_list") || name.endsWith("_read"),
                      },
                    })),
                  };
                } else {
                  const name = message.params?.name ?? "";
                  const args = message.params?.arguments ?? {};
                  const handler = tools[name];
                  if (handler === undefined) {
                    response.writeHead(200, { "content-type": "application/json" }).end(
                      JSON.stringify({
                        jsonrpc: "2.0",
                        id: message.id,
                        error: { code: -32602, message: `Tool '${name}' not found` },
                      }),
                    );
                    return;
                  }
                  const value = handler(args, calls);
                  calls.push({ name, args });
                  const refusal = (value as { __refuse?: { code: string; message: string } } | null)
                    ?.__refuse;
                  result =
                    refusal === undefined
                      ? {
                          content: [{ type: "text", text: JSON.stringify(value) }],
                          structuredContent: value,
                        }
                      : {
                          isError: true,
                          content: [{ type: "text", text: JSON.stringify(refusal) }],
                        };
                }
                const body = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
                if (options?.eventStream === true) {
                  response
                    .writeHead(200, {
                      "content-type": "text/event-stream",
                      "mcp-session-id": "session-1",
                    })
                    .end(`event: message\ndata: ${body}\n\n`);
                  return;
                }
                response
                  .writeHead(200, {
                    "content-type": "application/json",
                    "mcp-session-id": "session-1",
                  })
                  .end(body);
              });
            });
            server.listen(0, "127.0.0.1", () => {
              const address = server.address();
              const port = typeof address === "object" && address !== null ? address.port : 0;
              resolve({
                server,
                studio: { url: `http://127.0.0.1:${port}`, token, calls, requests },
              });
            });
          },
        ),
    ),
    ({ studio }) => use(studio),
    ({ server }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      ),
  );

export interface CliRun {
  readonly exitCode: number;
  readonly out: string;
  readonly err: string;
  /** The failure's message when the command failed instead of printing. */
  readonly failure: string | null;
}

/** Runs the CLI against a fake app and returns what it printed and its exit code. */
export const runCliAgainst = (studio: FakeStudio | null, args: ReadonlyArray<string>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = process.exitCode;
      process.exitCode = undefined;
      return previous;
    }),
    () =>
      Effect.gen(function* () {
        const failure = yield* Command.runWith(cli, { version: "0.0.0" })([
          ...args,
          ...(studio === null ? [] : ["--url", studio.url, "--token", studio.token]),
        ]).pipe(
          Effect.as(null as string | null),
          Effect.catch((error: unknown) =>
            Effect.succeed(error instanceof Error ? error.message : String(error)),
          ),
        );
        const out = (yield* TestConsole.logLines).map(String).join("\n");
        const err = (yield* TestConsole.errorLines).map(String).join("\n");
        return {
          exitCode: failure === null ? Number(process.exitCode ?? 0) : 1,
          out,
          err,
          failure,
        } satisfies CliRun;
      }).pipe(
        // A fresh console per run, so one run never reads another's output.
        Effect.provide(
          Layer.mergeAll(NodeServices.layer, NetService.layer, Layer.fresh(TestConsole.layer)),
        ),
      ),
    (previous) =>
      Effect.sync(() => {
        process.exitCode = previous;
      }),
  );

export const PROJECTS = {
  projects: [
    { id: "project-1", title: "Shop", workspaceRoot: "/work/shop", deletedAt: null },
    { id: "project-2", title: "Shop API", workspaceRoot: "/work/shop/api", deletedAt: null },
    {
      id: "project-3",
      title: "Gone",
      workspaceRoot: "/work/gone",
      deletedAt: "2026-01-01T00:00:00Z",
    },
  ],
  nextCursor: null,
};
