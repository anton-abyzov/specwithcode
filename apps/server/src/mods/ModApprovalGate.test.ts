import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
  type CardAnswerProvenance,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { classifyAnswerSession } from "../auth/answerProvenance.ts";
import { refusesOwnerOnlyRpc, requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import { approveModAsPerson, MOD_APPROVAL_PERSON_ONLY } from "./ModApprovalGate.ts";
import * as ModsWatcher from "./ModsWatcher.ts";
import * as StudioMods from "./StudioMods.ts";

const MANIFEST = JSON.stringify({ name: "usage-pane", version: "0.1.0", main: "./register.js" });
const MODULE = "export function register(on) {}\n";

const context = { approvedDevice: () => Effect.succeed(null), devMode: false };
/** A session row as this machine holds it, with the scope `mods.approve` asks for. */
const session = (subject: string, principal?: { kind: string; environmentId?: string }) =>
  classifyAnswerSession(
    {
      subject,
      scopes: AuthStandardClientScopes,
      arrivedFromThisMachine: true,
      ...(principal === undefined ? {} : { principal }),
    } as never,
    context,
  );

/** A real mods folder holding one pending mod. */
const withPendingMod = <A, E>(
  body: (fixture: {
    readonly mods: StudioMods.StudioMods["Service"];
    readonly sha256: string;
    readonly status: Effect.Effect<string | undefined>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mod-approve-gate-" });
    const folder = path.join(baseDir, "userdata", "mods", "usage-pane");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(path.join(folder, "mod.json"), MANIFEST);
    yield* fs.writeFileString(path.join(folder, "register.js"), MODULE);
    return yield* Effect.gen(function* () {
      const mods = yield* StudioMods.StudioMods;
      const status = mods.list.pipe(
        Effect.map((list) => list.mods.find((mod) => mod.name === "usage-pane")?.status),
        Effect.orDie,
      );
      const sha256 = (yield* mods.list).mods[0]?.sha256;
      if (sha256 === undefined) return yield* Effect.die("the mod has no hash");
      return yield* body({ mods, sha256, status });
    }).pipe(
      Effect.provide(
        StudioMods.layer.pipe(
          Layer.provide(ModsWatcher.layerSilent),
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
        ),
      ),
    );
  }).pipe(Effect.scoped);

it.layer(NodeServices.layer)("who may approve a mod", (it) => {
  it.effect("refuses every session that is not a person's, with the right name and hash", () =>
    withPendingMod(({ mods, sha256, status }) =>
      Effect.gen(function* () {
        // Every one of these holds the scope the call asks for.
        assert.equal(requiredScopeForRpcMethod(WS_METHODS.modsApprove), AuthSettingsWriteScope);
        assert.isTrue(AuthStandardClientScopes.includes(AuthSettingsWriteScope));
        const input = { name: "usage-pane", sha256 };
        const codeSessions: ReadonlyArray<CardAnswerProvenance | undefined> = [
          // The command line and the startup link from the service's log.
          yield* session("local-cli-owner"),
          yield* session("administrative-bootstrap"),
          yield* session("cli-issued-session"),
          // An agent's own tool connection.
          yield* session("mcp-client"),
          // Another machine's key and its fleet-paired window.
          yield* session("fleet-invitation", { kind: "coordinator", environmentId: "other" }),
          yield* session("one-time-token", { kind: "coordinator", environmentId: "other" }),
          // A session this machine cannot place, Full access, and no provenance at all.
          yield* session("something-new"),
          { presence: "system", route: "server" },
          undefined,
        ];
        for (const answeredBy of codeSessions) {
          assert.notEqual(answeredBy?.presence, "person");
          const refused = yield* approveModAsPerson(mods, input, answeredBy).pipe(Effect.flip);
          assert.equal(refused.detail, MOD_APPROVAL_PERSON_ONLY);
          assert.equal(yield* status, "pending");
        }
      }),
    ),
  );

  it.effect("approves for a person's session", () =>
    withPendingMod(({ mods, sha256, status }) =>
      Effect.gen(function* () {
        // A window paired on this machine with a one-time code.
        const paired = yield* session("one-time-token");
        assert.equal(paired.presence, "person");
        yield* approveModAsPerson(mods, { name: "usage-pane", sha256 }, paired);
        assert.equal(yield* status, "approved");
      }),
    ),
  );

  it("refuses another machine's key before the call runs, and leaves turning off open", () => {
    const coordinator = { kind: "coordinator", environmentId: "other" } as never;
    assert.isTrue(refusesOwnerOnlyRpc(WS_METHODS.modsApprove, coordinator));
    assert.isFalse(refusesOwnerOnlyRpc(WS_METHODS.modsDisable, coordinator));
  });
});
