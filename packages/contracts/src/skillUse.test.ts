import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { OrchestrationV2TurnItem, OrchestrationV2TurnItemJson, SkillUseStamp } from "./index.ts";

const now = DateTime.makeUnsafe("2026-12-10T00:00:00.000Z");
const decodeRuntime = Schema.decodeUnknownSync(OrchestrationV2TurnItem);
const decodeJson = Schema.decodeUnknownSync(OrchestrationV2TurnItemJson);
const encodeJson = Schema.encodeSync(OrchestrationV2TurnItemJson);
const decodeStamp = Schema.decodeUnknownSync(SkillUseStamp);

const base = {
  threadId: "thread-1",
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  startedAt: null,
  completedAt: null,
};

const items = [
  {
    ...base,
    id: "tool-item",
    type: "dynamic_tool",
    toolName: "Skill",
    input: { skill: "sw-review" },
  },
  {
    ...base,
    id: "command-item",
    type: "command_execution",
    input: "cat .agents/skills/sw-review/SKILL.md",
  },
];

const stamp: SkillUseStamp = {
  name: "sw-review",
  kind: "skill_tool",
  path: "/work/repo/.agents/skills/sw-review/SKILL.md",
  version: "1.2.0",
  digest: "sha256:abc",
};

describe("skillUse on turn items", () => {
  it("decodes tool and command items with and without a stamp, in runtime and JSON form", () => {
    for (const item of items) {
      const runtime = decodeRuntime({ ...item, updatedAt: now });
      const json = decodeJson({ ...item, updatedAt: DateTime.formatIso(now) });
      expect(runtime).not.toHaveProperty("skillUse");
      expect(json).not.toHaveProperty("skillUse");

      const stamped = decodeJson({
        ...item,
        skillUse: stamp,
        updatedAt: DateTime.formatIso(now),
      });
      expect(stamped).toMatchObject({ skillUse: stamp });
      expect(encodeJson(stamped)).toMatchObject({ skillUse: stamp });
      expect(decodeRuntime({ ...item, skillUse: stamp, updatedAt: now })).toMatchObject({
        skillUse: stamp,
      });
    }
  });

  it("keeps an unresolved skill with null folder, version and hash, and rejects an unknown kind", () => {
    const unresolved = {
      name: "notes-helper",
      kind: "acp_skill",
      path: null,
      version: null,
      digest: null,
    };
    expect(decodeStamp(unresolved)).toEqual(unresolved);
    expect(() => decodeStamp({ ...unresolved, kind: "guess" })).toThrow();
  });
});
