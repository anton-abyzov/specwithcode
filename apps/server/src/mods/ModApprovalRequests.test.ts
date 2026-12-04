import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type CardAnswerProvenance,
  CommandId,
  modApproveRequestId,
  type OrchestrationV2ServerCommand,
  RuntimeRequestId,
  ThreadId,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { refusesOwnerOnlyRpc } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import {
  answerModApproval,
  approveModAsPerson,
  MOD_APPROVAL_PERSON_ONLY,
  modApprovalQuestion,
} from "./ModApprovalRequests.ts";
import * as ModsWatcher from "./ModsWatcher.ts";
import * as StudioMods from "./StudioMods.ts";

const MANIFEST = `${JSON.stringify({
  name: "usage-pane",
  version: "0.1.0",
  description: "Usage beside the chat",
  main: "./register.js",
  permissions: ["threads:read"],
})}\n`;
const MODULE = "export function register(on) {}\n";
const THREAD = ThreadId.make("thread:asker");
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
const fullAccess: CardAnswerProvenance = { presence: "system", route: "server" };
const agent: CardAnswerProvenance = { presence: "code", route: "worker-grant", threadId: THREAD };

type Respond = Extract<OrchestrationV2ServerCommand, { readonly type: "runtime-request.respond" }>;

/** A real mods folder with one proposed mod, and a thread that holds its pending card. */
const withProposal = <A, E>(
  body: (fixture: {
    readonly mods: StudioMods.StudioMods["Service"];
    readonly modsDir: string;
    readonly sha256: string;
    readonly requestId: RuntimeRequestId;
    readonly answer: (
      answers: Record<string, unknown> | undefined,
      answeredBy: CardAnswerProvenance,
      requestId?: RuntimeRequestId,
      decision?: "cancel",
    ) => Effect.Effect<void, Orchestrator.OrchestratorV2Error>;
    readonly resolved: () => ReadonlyArray<Respond>;
  }) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "mod-approval-" });
    return yield* Effect.gen(function* () {
      const mods = yield* StudioMods.StudioMods;
      const { modsDir } = yield* ServerConfig.ServerConfig;
      const proposal = yield* mods.propose({
        name: "usage-pane",
        manifestText: MANIFEST,
        source: MODULE,
      });
      assert.isTrue(proposal.written);
      if (!proposal.written) return yield* Effect.die("the proposal was not written");
      const sha256 = proposal.mod.sha256;
      const requestId = RuntimeRequestId.make(modApproveRequestId("usage-pane", sha256, "n1"));
      const resolved: Respond[] = [];
      const threads = {
        dispatch: (command: OrchestrationV2ServerCommand) =>
          Effect.sync(() => {
            if (command.type === "runtime-request.respond") resolved.push(command);
            return { sequence: resolved.length, storedEvents: [] } as never;
          }),
        getThreadRecords: () =>
          Effect.succeed({
            runtimeRequests: [{ id: requestId, kind: "user_input", status: "pending" }],
          } as never),
      };
      return yield* body({
        mods,
        modsDir,
        sha256,
        requestId,
        resolved: () => resolved,
        answer: (answers, answeredBy, id = requestId, decision) =>
          answerModApproval(
            { threads, mods, refusalText: Effect.succeed("Only you can answer this card.") },
            {
              type: "runtime-request.respond",
              commandId: CommandId.make(`command:${resolved.length}`),
              threadId: THREAD,
              requestId: id,
              ...(answers === undefined ? {} : { answers }),
              ...(decision === undefined ? {} : { decision }),
              answeredBy,
            },
          ).pipe(Effect.asVoid),
      });
    }).pipe(
      Effect.provide(
        StudioMods.layer.pipe(
          Layer.provide(ModsWatcher.layerSilent),
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
        ),
      ),
    );
  }).pipe(Effect.scoped);

const statusOf = (mods: StudioMods.StudioMods["Service"]) =>
  mods.list.pipe(Effect.map((list) => list.mods.find((mod) => mod.name === "usage-pane")?.status));

it.layer(NodeServices.layer)("mod approval card", (it) => {
  it.effect("approves the card's exact hash when the person chooses Approve", () =>
    withProposal(({ mods, answer, resolved }) =>
      Effect.gen(function* () {
        assert.equal(yield* statusOf(mods), "pending");
        yield* answer({ approval: "Approve" }, person);
        assert.equal(yield* statusOf(mods), "approved");
        assert.match(String(resolved()[0]?.answers?.approval), /^Approve\. The usage-pane mod/u);
        assert.deepEqual(resolved()[0]?.answeredBy, person);
      }),
    ),
  );

  it.effect("approves nothing when the files changed after the card was shown", () =>
    withProposal(({ mods, modsDir, answer, resolved }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fs.writeFileString(
          path.join(modsDir, "usage-pane", "register.js"),
          `${MODULE}// edited after the card\n`,
        );
        yield* answer({ approval: "Approve" }, person);
        assert.equal(yield* statusOf(mods), "pending");
        assert.match(
          String(resolved()[0]?.answers?.approval),
          /^Approve, but nothing was approved: .*changed after you reviewed it/u,
        );
      }),
    ),
  );

  it.effect("refuses Approve from an agent and from Full access, and approves nothing", () =>
    withProposal(({ mods, answer, resolved }) =>
      Effect.gen(function* () {
        for (const answeredBy of [agent, fullAccess]) {
          const refused = yield* answer({ approval: "Approve" }, answeredBy).pipe(Effect.flip);
          assert.instanceOf(refused, Orchestrator.OrchestratorDispatchError);
        }
        assert.equal(yield* statusOf(mods), "pending");
        assert.deepEqual(resolved(), []);
      }),
    ),
  );

  it.effect("leaves the mod pending on Decline, from any route", () =>
    withProposal(({ mods, answer, resolved }) =>
      Effect.gen(function* () {
        yield* answer({ approval: "Decline" }, agent);
        assert.equal(yield* statusOf(mods), "pending");
        assert.match(String(resolved()[0]?.answers?.approval), /^Decline\. .*stays pending/u);
      }),
    ),
  );

  it.effect("closes the card on a cancel instead of recording a decline", () =>
    withProposal(({ mods, answer, resolved, requestId }) =>
      Effect.gen(function* () {
        // Stop, dismiss or a message that closes the card: from code as well.
        yield* answer(undefined, agent, requestId, "cancel");
        assert.equal(yield* statusOf(mods), "pending");
        assert.equal(resolved()[0]?.decision, "cancel");
        assert.isUndefined(resolved()[0]?.answers);
      }),
    ),
  );

  it.effect("refuses the approve call from any session that is not a person's", () =>
    withProposal(({ mods, sha256 }) =>
      Effect.gen(function* () {
        // The right name and hash, which `mod_propose` returns to the agent.
        const input = { name: "usage-pane", sha256 };
        const startupLink: CardAnswerProvenance = { presence: "code", route: "own-app" };
        for (const answeredBy of [agent, startupLink, fullAccess, undefined]) {
          const refused = yield* approveModAsPerson(mods, input, answeredBy).pipe(Effect.flip);
          assert.equal(refused.detail, MOD_APPROVAL_PERSON_ONLY);
          assert.equal(yield* statusOf(mods), "pending");
        }
        yield* approveModAsPerson(mods, input, person);
        assert.equal(yield* statusOf(mods), "approved");
      }),
    ),
  );

  it.effect("treats a typed answer as no approval", () =>
    withProposal(({ mods, answer }) =>
      Effect.gen(function* () {
        yield* answer({ approval: "Approve it please" }, person);
        assert.equal(yield* statusOf(mods), "pending");
      }),
    ),
  );

  it.effect("passes a card that is not pending in that thread to the orchestrator untouched", () =>
    withProposal(({ mods, sha256, answer, resolved }) =>
      Effect.gen(function* () {
        const other = RuntimeRequestId.make(modApproveRequestId("usage-pane", sha256, "other"));
        yield* answer({ approval: "Approve" }, person, other);
        assert.equal(yield* statusOf(mods), "pending");
        assert.equal(resolved()[0]?.answers?.approval, "Approve");
      }),
    ),
  );

  it("refuses the approve call from another machine's key before it runs", () => {
    const coordinator = { kind: "coordinator", environmentId: "other-machine" } as never;
    assert.isTrue(refusesOwnerOnlyRpc(WS_METHODS.modsApprove, coordinator));
    // Turning a mod off is always safe.
    assert.isFalse(refusesOwnerOnlyRpc(WS_METHODS.modsDisable, coordinator));
  });

  it("names the mod, each permission in words and the hash in the question", () => {
    const question = modApprovalQuestion({
      name: "usage-pane",
      version: "0.1.0",
      description: "Usage beside the chat",
      permissions: ["threads:read", "threads:open"],
      sha256: "a".repeat(64),
    });
    assert.include(question.question, "`usage-pane` (0.1.0)");
    assert.include(question.question, "Usage beside the chat");
    assert.include(question.question, "- See session titles, project names and status");
    assert.include(question.question, "- Open a session, only right after you use the mod");
    assert.include(question.question, `SHA-256: \`${"a".repeat(64)}\``);
    assert.deepEqual(
      question.options.map((option) => option.label),
      ["Approve", "Decline"],
    );
    assert.isFalse(question.allowCustomAnswer);
  });
});
