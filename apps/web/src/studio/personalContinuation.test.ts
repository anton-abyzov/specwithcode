import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type PersonalContinuationPreview,
} from "@specweave-studio/contracts";
import { randomUUID } from "../lib/utils";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  checkPreview,
  continuationAttempt,
  continuationChoices,
  continuePersonalConversation,
} from "./personalContinuation";

const source = EnvironmentId.make("one");
const dest = EnvironmentId.make("two");
const here = ProjectId.make("here");
const there = ProjectId.make("there");
const topic = ThreadId.make("topic");
const members = [
  { environmentId: source, projectId: here, coordinatorThreadId: ThreadId.make("main") },
  { environmentId: dest, projectId: there, coordinatorThreadId: ThreadId.make("other-main") },
];
const logicalProject = { id: "one-account", title: "Persi", coordinatorId: "main", members };
const machines = members.map(({ environmentId }) => ({
  environmentId,
  label: "Same label",
  connection: { phase: "connected" },
  serverConfig: { settings: { personalAssistantShared: { enabled: true } } },
}));
const projects = members.map(({ environmentId, projectId }) => ({
  environmentId,
  id: projectId,
  workspaceSettings: { kind: "personal", logicalProject },
}));
const input = {
  threadRef: { environmentId: source, threadId: topic },
  projectId: here,
  projects,
  machines,
  canOperate: () => true,
  name: (id: string) => id,
};
const plan = {
  sourceEnvironmentId: source,
  targetEnvironmentId: dest,
  sourceProjectId: here,
  targetProjectId: there,
  threadId: topic,
  linkId: logicalProject.id,
  digest: "f".repeat(64),
};
const preview: PersonalContinuationPreview = {
  plan,
  messageCount: 5,
  attachmentCount: 1,
  skippedCount: 2,
};

describe("personal continuation destination", () => {
  it("only enables the reciprocal private seat and never chooses the source", () => {
    const choices = continuationChoices(input);
    expect(choices).toHaveLength(1);
    expect(choices[0]?.binding).toMatchObject({
      targetEnvironmentId: dest,
      targetProjectId: there,
    });
    for (const invalid of [
      { ...input, canOperate: (id: EnvironmentId) => id !== dest },
      { ...input, canOperate: (id: EnvironmentId) => id !== source },
      {
        ...input,
        machines: machines.map((machine) => ({
          ...machine,
          serverConfig: {
            settings: { personalAssistantShared: { enabled: machine.environmentId === source } },
          },
        })),
      },
      { ...input, machines: machines.slice(0, 1) },
      { ...input, machines: machines.slice(1) },
      { ...input, projects: projects.slice(0, 1) },
      ...[
        { kind: "code", logicalProject },
        { kind: "personal", logicalProject: { ...logicalProject, id: "another" } },
        { kind: "personal", logicalProject: { ...logicalProject, members: members.slice(1) } },
        {
          kind: "personal",
          logicalProject: { ...logicalProject, members: [...members, ...members] },
        },
      ].map((workspaceSettings) => ({
        ...input,
        projects: [projects[0]!, { ...projects[1]!, workspaceSettings }],
      })),
    ]) {
      expect(continuationChoices(invalid)[0]).toMatchObject({
        binding: null,
        reason: expect.any(String),
      });
    }
  });

  it("checks every source and destination field before a permit request", () => {
    const binding = continuationChoices(input)[0]!.binding!;
    checkPreview(binding, preview);
    for (const field of Object.keys(plan)) {
      expect(() =>
        checkPreview(binding, { ...preview, plan: { ...plan, [field]: "changed" } }),
      ).toThrow();
    }
    expect(() => checkPreview(binding, { ...preview, attachmentCount: -1 })).toThrow();
  });

  it("renews the permit but keeps the same operation across a lost reply and marks completion", async () => {
    const attempt = await continuationAttempt(plan);
    const requestId = attempt.requestId;
    const encoded = new TextEncoder().encode(
      JSON.stringify([source, here, topic, dest, there, plan.linkId, plan.digest, requestId]),
    );
    const digest = Hex.encode(sha256(encoded));
    const receipt = {
      threadId: ThreadId.make("persi-" + digest),
      environmentId: dest,
      reused: true,
    };
    const prepare = vi
      .fn()
      .mockResolvedValueOnce({ permit: "a".repeat(64) })
      .mockResolvedValue({ permit: "b".repeat(64) });
    const send = vi.fn().mockRejectedValueOnce(new Error("lost")).mockResolvedValue(receipt);
    const rpc = { preview, requestId, check: async () => plan, prepare, send };
    await expect(continuePersonalConversation(rpc)).rejects.toThrow("lost");
    const retry = await continuationAttempt({ ...plan });
    expect(retry.requestId).toBe(requestId);
    await expect(
      continuePersonalConversation({ ...rpc, requestId: retry.requestId }),
    ).resolves.toEqual(receipt);
    expect(prepare).toHaveBeenCalledWith(dest, { plan, requestId });
    expect(send).toHaveBeenLastCalledWith(source, { plan, requestId, permit: "b".repeat(64) });
    retry.finish();
    expect((await continuationAttempt(plan)).requestId).not.toBe(requestId);
  });

  it("authorizes the draft digest before sending bytes and keeps one topic across a lost reply", async () => {
    const draft = {
      prompt: "Check café",
      attachments: [
        {
          id: "fresh",
          type: "file",
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 2,
          dataBase64: "b2s=",
        },
      ],
    } as const;
    const draftDigest = Hex.encode(
      sha256(
        new TextEncoder().encode(
          JSON.stringify(["Check café", [["fresh", "file", "notes.txt", "text/plain", 2, "b2s="]]]),
        ),
      ),
    );
    const prepare = vi
      .fn()
      .mockResolvedValueOnce({ permit: "d".repeat(64) })
      .mockResolvedValueOnce({ permit: "d".repeat(64), draftDigest: "e".repeat(64) })
      .mockResolvedValue({ permit: "d".repeat(64), draftDigest });
    const send = vi.fn().mockRejectedValueOnce(new Error("lost reply"));
    const check = vi.fn().mockResolvedValue(plan);
    const attempt = await continuationAttempt(plan);
    const { requestId } = attempt;
    const rpc = { preview, requestId, prepare, send, check, draft };
    // A legacy or mismatched permission, and a revocation during approval, stop before disclosure.
    await expect(continuePersonalConversation(rpc)).rejects.toThrow(/Update both machines/);
    await expect(continuePersonalConversation(rpc)).rejects.toThrow(/Update both machines/);
    check.mockResolvedValueOnce(plan).mockResolvedValueOnce(null);
    await expect(continuePersonalConversation(rpc)).rejects.toThrow(/changed/);
    expect(send).not.toHaveBeenCalled();
    await expect(continuePersonalConversation(rpc)).rejects.toThrow("lost reply");
    expect(prepare).toHaveBeenLastCalledWith(dest, { plan, requestId, draftDigest });
    expect(send).toHaveBeenCalledExactlyOnceWith(source, {
      plan,
      requestId,
      draftDigest,
      draft,
      permit: "d".repeat(64),
    });
    const retry = await continuationAttempt(plan);
    expect(retry.requestId).toBe(requestId);
    const encoded = new TextEncoder().encode(
      JSON.stringify([source, here, topic, dest, there, plan.linkId, plan.digest, requestId]),
    );
    const receipt = {
      threadId: ThreadId.make("persi-" + Hex.encode(sha256(encoded))),
      environmentId: dest,
      reused: true,
      draftCopied: false,
    };
    send.mockResolvedValueOnce(receipt);
    await expect(
      continuePersonalConversation({ ...rpc, requestId: retry.requestId }),
    ).resolves.toEqual(receipt);
    retry.finish();
  });

  it("does not disclose a permit after revocation or trust a redirected receipt", async () => {
    const prepare = vi.fn().mockResolvedValue({ permit: "c".repeat(64) });
    const send = vi
      .fn()
      .mockResolvedValue({ threadId: topic, environmentId: source, reused: false });
    const check = vi
      .fn()
      .mockResolvedValueOnce(plan)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(plan);
    const rpc = { preview, requestId: randomUUID(), prepare, send, check };
    await expect(continuePersonalConversation(rpc)).rejects.toThrow(/changed/);
    expect(send).not.toHaveBeenCalled();
    await expect(continuePersonalConversation(rpc)).rejects.toThrow(/verify/);
    send.mockResolvedValue({
      environmentId: dest,
      threadId: ThreadId.make("arbitrary"),
      reused: false,
    });
    await expect(continuePersonalConversation(rpc)).rejects.toThrow(/verify/);
  });
});
