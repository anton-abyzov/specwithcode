import { describe, expect, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type ArtifactSnapshotId,
  type ArtifactSnapshotManifest,
  type CardAnswerProvenance,
  EnvironmentId,
  ProjectId,
  ThreadId,
  WS_METHODS,
  WsArtifactSnapshotsRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";

import {
  type AnswerSession,
  classifyAnswerSession,
  systemAnswerProvenance,
} from "../auth/answerProvenance.ts";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import { rpcInstrumentationLayer } from "../observability/RpcInstrumentation.ts";
import * as SnapshotRpc from "./SnapshotRpc.ts";
import { SnapshotService } from "./SnapshotService.ts";

const ID = "0123456789abcdef0123456789abcdef" as ArtifactSnapshotId;
const PROJECT = ProjectId.make("project-1");
const MANIFEST: ArtifactSnapshotManifest = {
  version: 1,
  id: ID,
  kind: "page",
  title: "Plan",
  source: {},
  byteSize: 3,
  sha256: "0".repeat(64),
  createdAt: "2026-12-09T12:00:00.000Z",
  origin: "own",
  networkReferences: 0,
  homePathsReplaced: 0,
};
const SCOPES = [AuthAccessWriteScope, AuthFilesystemReadScope, AuthFilesystemWriteScope];

/** A snapshot service that records each call instead of touching any folder. */
const recordingService = (calls: Array<string>, origin: ArtifactSnapshotManifest["origin"]) =>
  Layer.succeed(
    SnapshotService,
    SnapshotService.of({
      create: () => Effect.sync(() => calls.push("create")).pipe(Effect.as(MANIFEST)),
      list: Effect.sync(() => calls.push("list")).pipe(Effect.as({ snapshots: [MANIFEST] })),
      read: () =>
        Effect.sync(() => calls.push("read")).pipe(
          Effect.as({ manifest: { ...MANIFEST, origin }, excerpt: "abc" }),
        ),
      delete: () => Effect.sync(() => calls.push("delete")).pipe(Effect.as({ id: ID })),
      copyToProject: () =>
        Effect.sync(() => calls.push("copyToProject")).pipe(
          Effect.as({
            projectId: PROJECT,
            relativePath: ".specweave/artifacts/plan.html",
            title: "Plan",
            origin: "own" as const,
          }),
        ),
    }),
  );

const clientFor = (
  answeredBy: Effect.Effect<CardAnswerProvenance>,
  calls: Array<string>,
  principal?: { readonly kind: "coordinator"; readonly environmentId: EnvironmentId },
  origin: ArtifactSnapshotManifest["origin"] = "own",
) =>
  RpcTest.makeClient(WsArtifactSnapshotsRpcGroup).pipe(
    Effect.provide(
      Layer.mergeAll(
        SnapshotRpc.layerRpcHandlers(answeredBy),
        RpcAuthorization.layer(SCOPES, principal),
      ).pipe(
        Layer.provide(rpcInstrumentationLayer),
        Layer.provide(recordingService(calls, origin)),
      ),
    ),
  );

/** The answer provenance a connection gets, by the classifier the socket uses. */
const sessionOf = (session: Partial<AnswerSession>) =>
  classifyAnswerSession(
    { subject: "desktop-bootstrap", scopes: SCOPES, arrivedFromThisMachine: true, ...session },
    { approvedDevice: () => Effect.succeed(null), devMode: false },
  );

const changes = (client: Effect.Success<ReturnType<typeof clientFor>>) =>
  [
    client[WS_METHODS.artifactSnapshotsCreate]({
      source: { kind: "html-render", threadId: ThreadId.make("thread-1"), attachmentId: "a" },
    }).pipe(Effect.asVoid),
    client[WS_METHODS.artifactSnapshotsDelete]({ id: ID }).pipe(Effect.asVoid),
    client[WS_METHODS.artifactSnapshotsOpen]({ id: ID, runScripts: true }).pipe(Effect.asVoid),
    client[WS_METHODS.artifactSnapshotsCopyToProject]({ id: ID, projectId: PROJECT }).pipe(
      Effect.asVoid,
    ),
  ] as const;

describe("artifact snapshot RPCs (1747 AC-03)", () => {
  it.effect("keeps received scripts off unless the person enables them for that view", () =>
    Effect.gen(function* () {
      const client = yield* clientFor(sessionOf({}), [], undefined, "received");
      const open = (runScripts: boolean) =>
        client[WS_METHODS.artifactSnapshotsOpen]({ id: ID, runScripts });
      const locked = yield* open(false);
      const enabled = yield* open(true);
      expect(locked.scripts).toBe(false);
      expect(enabled.scripts).toBe(true);
      expect(enabled.relativeUrl).not.toEqual(locked.relativeUrl);
      expect((yield* open(false)).scripts).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("lets this machine's own app make, delete and copy a snapshot", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const client = yield* clientFor(sessionOf({}), calls);
      for (const change of changes(client)) yield* change;
      expect(calls).toEqual(["create", "delete", "read", "copyToProject"]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { name: "an MCP agent", answeredBy: sessionOf({ subject: "mcp-client" }) },
    { name: "the command line", answeredBy: sessionOf({ subject: "local-cli-owner" }) },
    {
      name: "the app's session arriving from elsewhere",
      answeredBy: sessionOf({ arrivedFromThisMachine: false }),
    },
    { name: "the app's own responders", answeredBy: Effect.succeed(systemAnswerProvenance()) },
  ])("refuses $name every change, and still lets it read", ({ answeredBy }) =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const client = yield* clientFor(answeredBy, calls);
      for (const change of changes(client)) {
        expect(yield* change.pipe(Effect.flip)).toMatchObject({
          _tag: "ArtifactSnapshotError",
          code: "person_only",
        });
      }
      expect(calls).toEqual([]);

      yield* client[WS_METHODS.artifactSnapshotsList]({});
      yield* client[WS_METHODS.artifactSnapshotsRead]({ id: ID });
      expect(calls).toEqual(["list", "read"]);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses another machine's coordinator key before the handler runs", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const principal = {
        kind: "coordinator",
        environmentId: EnvironmentId.make("env-m4"),
      } as const;
      // The socket gate stops it even if the presence check were ever loosened.
      const client = yield* clientFor(Effect.succeed({ presence: "person" }), calls, principal);
      for (const change of changes(client)) {
        expect(yield* change.pipe(Effect.flip)).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
        });
      }
      expect(calls).toEqual([]);
      // And its session alone is code.
      expect((yield* sessionOf({ principal })).presence).toBe("code");
    }).pipe(Effect.scoped),
  );
});
