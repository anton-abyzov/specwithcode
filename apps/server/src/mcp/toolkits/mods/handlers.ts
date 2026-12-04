import { OrchestratorMcpFailure, parseModApproveRequestId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import {
  cancelSupersededModCards,
  recordModApprovalCard,
} from "../../../mods/ModApprovalRequests.ts";
import * as StudioMods from "../../../mods/StudioMods.ts";
import { randomUuidV4 } from "../../../orchestration-v2/RandomUuid.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { ModsToolkit } from "./tools.ts";

const failure = (
  message: string,
  code: "invalid_request" | "capability_denied" = "invalid_request",
) => new OrchestratorMcpFailure({ code, message });

const WAIT_NOTE =
  "The approval card is in this thread. Nothing runs until a person approves it there. End your turn; their answer arrives as your next message.";

/**
 * Checks the proposal, saves it as pending and shows its approval card in the
 * calling thread. It returns at once and never reports an approval: only the
 * person's answer on the card approves.
 */
export const proposeMod = Effect.fn("mcp.mods.propose")(function* (input: {
  readonly name: string;
  readonly manifest: Readonly<Record<string, unknown>>;
  readonly source: string;
  readonly scope: "machine" | "project";
}) {
  if (input.scope === "project") {
    return yield* failure(
      'Project mods are not available yet. Propose it with scope "machine" to save it for this machine.',
    );
  }
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = scope.thread;
  if (thread === undefined) {
    return yield* failure(
      "Proposing a mod needs an agent running inside a SpecWithCode thread.",
      "capability_denied",
    );
  }
  const threads = yield* ThreadManagement.ThreadManagementService;
  const records = yield* threads
    .getThreadRecords(thread.threadId, ["runs", "runtimeRequests"], {
      turnItemTypes: [],
      messageRoles: [],
    })
    .pipe(Effect.mapError(() => failure("The calling thread could not be read.")));
  // Checked before anything is written: without a live turn there is no card to approve on.
  const run = ThreadManagement.latestActiveRun(records);
  if (
    run === undefined ||
    run.rootNodeId === null ||
    run.providerInstanceId !== thread.providerInstanceId
  ) {
    return yield* failure("Showing the approval card needs a live turn of this thread.");
  }
  const mods = yield* StudioMods.StudioMods;
  const proposal = yield* mods
    .propose({
      name: input.name,
      // One serialization: the same text is written, hashed and approved. Indented
      // because a person may read mod.json on disk.
      // @effect-diagnostics-next-line preferSchemaOverJson:off
      manifestText: `${JSON.stringify(input.manifest, null, 2)}\n`,
      source: input.source,
    })
    .pipe(Effect.mapError((error) => failure(error.detail)));
  if (!proposal.written) {
    return {
      status: "invalid" as const,
      problems: proposal.problems,
      note: "Nothing was written and no card was shown. Fix these and call mod_propose again.",
    };
  }
  const { mod } = proposal;
  const described = { name: mod.name, sha256: mod.sha256, permissions: mod.permissions };
  if (mod.status === "approved") {
    return {
      ...described,
      status: "unchanged" as const,
      note: "These exact contents were already approved on this machine, so there is nothing to ask.",
    };
  }
  // The same contents proposed again while their card still waits: that card stands.
  const waiting = records.runtimeRequests.find((request) => {
    const card = parseModApproveRequestId(request.id);
    return request.status === "pending" && card?.name === mod.name && card.sha256 === mod.sha256;
  });
  if (waiting !== undefined) {
    return {
      ...described,
      status: "asked" as const,
      approvalRequestId: waiting.id,
      note: WAIT_NOTE,
    };
  }
  // Cards of this mod at other contents can no longer approve anything: close them.
  yield* cancelSupersededModCards({
    threads,
    threadId: thread.threadId,
    name: mod.name,
    sha256: mod.sha256,
    pendingRequestIds: records.runtimeRequests
      .filter((request) => request.status === "pending")
      .map((request) => request.id),
  });
  const approvalRequestId = yield* recordModApprovalCard({
    threads,
    threadId: thread.threadId,
    runId: run.id,
    nodeId: run.rootNodeId,
    nonce: yield* randomUuidV4,
    mod,
  }).pipe(
    Effect.mapError(() =>
      failure(
        "The mod was saved as pending, but its approval card could not be shown. The person can review it in Settings > Mods.",
      ),
    ),
  );
  return {
    ...described,
    status: "asked" as const,
    approvalRequestId,
    ...(mod.status === "changed"
      ? {
          replaced:
            "A mod of this name was approved at other contents. It is paused until the person approves these.",
        }
      : {}),
    note: WAIT_NOTE,
  };
});

export const layer = Access.toLayer(ModsToolkit, {
  // Writes only a pending mod and shows the card in the caller's own thread.
  mod_propose: Access.actsAsCaller((input) => proposeMod(input)),
});
