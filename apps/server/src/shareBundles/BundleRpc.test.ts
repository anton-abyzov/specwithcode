import { describe, expect, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type CardAnswerProvenance,
  EnvironmentId,
  ProjectId,
  ShareBundleError,
  type ShareBundleDetail,
  ShareBundleId,
  ShareSelectionChoices,
  SHARE_BUNDLE_LIMITS,
  WS_METHODS,
  WsShareBundlesRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import {
  type AnswerSession,
  classifyAnswerSession,
  systemAnswerProvenance,
} from "../auth/answerProvenance.ts";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import { rpcInstrumentationLayer } from "../observability/RpcInstrumentation.ts";
import { layerRpcHandlers } from "./BundleRpc.ts";
import { BundleService } from "./BundleService.ts";

const scopes = [AuthAccessWriteScope, AuthFilesystemReadScope, AuthFilesystemWriteScope];
const principal = { kind: "coordinator", environmentId: EnvironmentId.make("another") } as const;
const session = (overrides: Partial<AnswerSession>) =>
  classifyAnswerSession(
    { subject: "desktop-bootstrap", scopes, arrivedFromThisMachine: true, ...overrides },
    { approvedDevice: () => Effect.succeed(null), devMode: false },
  );
const id = ShareBundleId.make("a".repeat(32));
const input = {
  projectId: ProjectId.make("synthetic"),
  items: [{ kind: "path", relativePath: "example" }],
} as const;
const clientFor = (
  by: Effect.Effect<CardAnswerProvenance | undefined>,
  calls: string[],
  key?: typeof principal,
  detail?: ShareBundleDetail,
) => {
  // A typed service error distinguishes a dispatched call from a refusal at either gate.
  const record = (name: string) =>
    Effect.sync(() => calls.push(name)).pipe(
      Effect.andThen(Effect.fail(new ShareBundleError({ code: "not_found", message: "fixture" }))),
    );
  return RpcTest.makeClient(WsShareBundlesRpcGroup).pipe(
    Effect.provide(
      Layer.mergeAll(layerRpcHandlers(by), RpcAuthorization.layer(scopes, key)).pipe(
        Layer.provide(rpcInstrumentationLayer),
        Layer.provide(
          Layer.succeed(
            BundleService,
            BundleService.of({
              preview: () => record("preview"),
              freeze: () => record("freeze"),
              importZip: () => record("importZip"),
              addToProject: () => record("addToProject"),
              exportZip: () => record("exportZip"),
              delete: () => record("delete"),
              list: record("list"),
              get: () => (detail ? Effect.succeed(detail) : record("get")),
            }),
          ),
        ),
      ),
    ),
  );
};
const restricted = (client: Effect.Success<ReturnType<typeof clientFor>>) => [
  client[WS_METHODS.shareBundlesPreview](input).pipe(Effect.asVoid),
  client[WS_METHODS.shareBundlesFreeze]({
    ...input,
    title: "Example",
    digest: "0".repeat(64),
  }).pipe(Effect.asVoid),
  client[WS_METHODS.shareBundlesDelete]({ id }).pipe(Effect.asVoid),
  client[WS_METHODS.shareBundlesImportZip]({ path: "example.zip" }).pipe(Effect.asVoid),
  client[WS_METHODS.shareBundlesAddToProject]({
    id,
    projectId: input.projectId,
    folder: "copy",
    dryRun: true,
    settings: [],
  }).pipe(Effect.asVoid),
  client[WS_METHODS.shareBundlesExportZip]({ id, path: "example.zip" }).pipe(Effect.asVoid),
];
const validChoices = Schema.is(ShareSelectionChoices);
it.each(["addBack", "remove", "includeFlagged"])("caps %s at 20,000 paths", (field) => {
  const paths = Array<string>(SHARE_BUNDLE_LIMITS.maxEntries).fill("fixture.txt");
  const choices = { addBack: [], remove: [], includeFlagged: [], [field]: paths };
  expect(validChoices(choices)).toBe(true);
  paths.push("extra.txt");
  expect(validChoices(choices)).toBe(false);
});

const manifest = {
  version: 1 as const,
  id,
  title: "Synthetic",
  createdAt: "2026-12-18T00:00:00.000Z",
  rootHash: "0".repeat(64),
  entries: [],
};
const received: ShareBundleDetail = {
  manifest,
  local: { origin: "received", signerFingerprint: "fixture", importedAt: manifest.createdAt },
};
describe("Share bundle RPCs (AC-18)", () => {
  it.effect.each([
    { name: "agent", by: session({ subject: "mcp-client" }) },
    { name: "command line", by: session({ subject: "local-cli-owner" }) },
    { name: "another machine's key", by: session({ principal }) },
    { name: "system", by: Effect.succeed(systemAnswerProvenance()) },
    { name: "missing provenance", by: Effect.sync(() => undefined) },
  ])("refuses $name for received scripts, preview and writes and allows reads", ({ by }) =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const client = yield* clientFor(by, calls);
      for (const action of restricted(client))
        expect(yield* action.pipe(Effect.flip)).toMatchObject({ code: "person_only" });
      expect(calls).toEqual([]);
      expect(yield* client[WS_METHODS.shareBundlesList]({}).pipe(Effect.flip)).toMatchObject({
        code: "not_found",
      });
      expect(yield* client[WS_METHODS.shareBundlesGet]({ id }).pipe(Effect.flip)).toMatchObject({
        code: "not_found",
      });
      expect(calls).toEqual(["list", "get"]);
      const viewer = yield* clientFor(by, [], undefined, received);
      expect(
        yield* viewer[WS_METHODS.shareBundlesOpen]({ id, runScripts: true }).pipe(Effect.flip),
      ).toMatchObject({ code: "person_only" });
      expect((yield* viewer[WS_METHODS.shareBundlesOpen]({ id })).scripts).toBe(false);
    }).pipe(Effect.scoped),
  );
  it.effect("refuses a desktop path from a paired browser even for a person", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const client = yield* clientFor(session({ subject: "one-time-token" }), calls);
      expect(
        yield* client[WS_METHODS.shareBundlesImportZip]({ path: "example.zip" }).pipe(Effect.flip),
      ).toMatchObject({ code: "person_only" });
      expect(
        yield* client[WS_METHODS.shareBundlesExportZip]({ id, path: "example.zip" }).pipe(
          Effect.flip,
        ),
      ).toMatchObject({ code: "person_only" });
      expect(calls).toEqual([]);
    }).pipe(Effect.scoped),
  );
  it.effect("checks provenance again for every call on one connection", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      let person = true;
      const client = yield* clientFor(
        Effect.suspend(() => (person ? session({}) : Effect.succeed(systemAnswerProvenance()))),
        calls,
      );
      for (const action of restricted(client))
        expect(yield* action.pipe(Effect.flip)).toMatchObject({ code: "not_found" });
      person = false;
      for (const action of restricted(client))
        expect(yield* action.pipe(Effect.flip)).toMatchObject({ code: "person_only" });
      expect(calls).toEqual([
        "preview",
        "freeze",
        "delete",
        "importZip",
        "addToProject",
        "exportZip",
      ]);
    }).pipe(Effect.scoped),
  );
  it.effect("enforces the coordinator scope gate before dispatch even with person provenance", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const client = yield* clientFor(session({}), calls, principal);
      for (const action of restricted(client))
        expect(yield* action.pipe(Effect.flip)).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
        });
      expect(calls).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

it.effect("gates only received script opt-in and never remembers it (AC-18)", () =>
  Effect.gen(function* () {
    const open = WS_METHODS.shareBundlesOpen;
    const code = session({ subject: "mcp-client" });
    const reader = yield* clientFor(code, [], undefined, received);
    expect(yield* reader[open]({ id, runScripts: true }).pipe(Effect.flip)).toMatchObject({
      code: "person_only",
    });
    expect((yield* reader[open]({ id })).scripts).toBe(false);
    const person = yield* clientFor(session({}), [], undefined, received);
    expect((yield* person[open]({ id, runScripts: true })).scripts).toBe(true);
    expect((yield* person[open]({ id })).scripts).toBe(false);
    const own = yield* clientFor(code, [], undefined, {
      manifest,
      local: {
        origin: "own",
        source: {
          projectId: input.projectId,
          items: [],
          choices: { addBack: [], remove: [], includeFlagged: [] },
        },
        exclusions: {},
        findings: {},
        scan: { checked: 0, partlyChecked: 0, notCheckedBinary: 0, notCheckedBudget: 0 },
      },
    });
    expect((yield* own[open]({ id, runScripts: true })).scripts).toBe(true);
    expect((yield* own[open]({ id })).scripts).toBe(true);
  }).pipe(Effect.scoped),
);
