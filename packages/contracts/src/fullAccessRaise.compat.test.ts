/**
 * Wire compatibility of a thread's `fullAccessRaise` and the server-only
 * `raisedBy` (1550 AC-08, AC-10).
 *
 * - A 1.0 reader decodes a stored or streamed thread that carries the record.
 * - A 1.1 reader decodes a thread from before it.
 * - No client can send `raisedBy`: the public dispatch schema drops it.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { OrchestrationV2AppThreadJson, OrchestrationV2RpcSchemas } from "./orchestrationV2.ts";

const at = "2026-11-28T00:00:00.000Z";

const appThreadRow = {
  createdBy: "user",
  creationSource: "web",
  id: "thread-1",
  projectId: "project-1",
  title: "Thread",
  providerInstanceId: "codex",
  modelSelection: { instanceId: "codex", model: "gpt-5.1-codex" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "thread-1" },
  forkedFrom: null,
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
  deletedAt: null,
};

const raise = { at, by: { presence: "code", route: "fleet-window" } };

/** The 1.0 thread: today's with `fullAccessRaise` taken out, the one field 1550 adds. */
const { fullAccessRaise: _added, ...fields10 } = OrchestrationV2AppThreadJson.fields;
const AppThreadJson10 = Schema.Struct(fields10);

describe("a thread's Full access raise on the wire", () => {
  it("is ignored by a 1.0 reader", () => {
    const decoded = Schema.decodeUnknownSync(AppThreadJson10)({
      ...appThreadRow,
      fullAccessRaise: raise,
    }) as Record<string, unknown>;
    expect(decoded.runtimeMode).toBe("full-access");
    expect("fullAccessRaise" in decoded).toBe(false);
  });

  it("round-trips on 1.1 and is absent on a thread from before it", () => {
    const decode = Schema.decodeUnknownSync(OrchestrationV2AppThreadJson);
    const encode = Schema.encodeSync(OrchestrationV2AppThreadJson);
    expect(decode(appThreadRow).fullAccessRaise).toBeUndefined();
    const decoded = decode({ ...appThreadRow, fullAccessRaise: raise });
    expect(decoded.fullAccessRaise?.by).toEqual(raise.by);
    expect(encode(decoded).fullAccessRaise).toEqual(raise);
  });

  it("cannot be set by a client: the public command drops raisedBy", () => {
    const decoded = Schema.decodeUnknownSync(OrchestrationV2RpcSchemas.dispatchCommand.input)({
      type: "thread.runtime-mode.set",
      commandId: "command:1",
      threadId: "thread-1",
      runtimeMode: "full-access",
      raisedBy: { presence: "person", route: "own-app" },
    }) as Record<string, unknown>;
    expect(decoded.type).toBe("thread.runtime-mode.set");
    expect("raisedBy" in decoded).toBe(false);
  });
});
