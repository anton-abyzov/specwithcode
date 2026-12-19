import { expect, it } from "vite-plus/test";
import type { OrchestrationV2TurnItem } from "@specweave-studio/contracts";
import { handoffBrief, receiptBrief } from "./handoffBrief.ts";

it("retains facts when long history is omitted without copying private or foreign tool state", () => {
  const items = [
    { type: "user_message", createdBy: "user", text: "Ship the editor " + "漢".repeat(60000) },
    { type: "user_message", createdBy: "user", text: "Preserve local edits" },
    { type: "user_message", createdBy: "agent", text: "synthetic retry" },
    { type: "reasoning", text: "private reasoning" },
    {
      type: "user_input_request",
      questions: [
        { id: "color", question: "Color?", options: [{ label: "Green", value: "green" }] },
      ],
      questionAnswer: { answers: { color: "green", other: "raw answer" } },
    },
    { type: "proposed_plan", markdown: "- [x] closed\n- [ ] Test the editor" },
    { type: "file_change", fileName: "app.ts" },
    { type: "command_execution", exitCode: 0, input: "sensitive input", output: "private output" },
    { type: "dynamic_tool", toolName: "create_pr", output: "sensitive output" },
  ].map((it, i) => ({
    ...it,
    id: "item-" + i,
    ordinal: i + 1,
    status: "completed",
  })) as unknown as OrchestrationV2TurnItem[];
  const brief = handoffBrief(items, true);
  for (const text of [
    "Ship the editor",
    "Preserve local edits",
    "Color?",
    "Green",
    "Test the editor",
    "app.ts",
    "item-7",
    "create_pr",
    "do not repeat",
  ])
    expect(brief).toContain(text);
  expect(brief).not.toMatch(/closed|private|raw answer|sensitive|synthetic/);
  expect(Buffer.byteLength(brief)).toBeLessThanOrEqual(2300);
});
it("includes committed receipts only as bounded references and leaves out sensitive targets", () => {
  const brief = receiptBrief([
    { kind: "pr-create", target: "org/name#24" },
    { kind: "tool", target: "https://user:password@example.com/?key=secret" },
  ]);
  expect(brief).toContain("org/name#24");
  expect(brief).not.toMatch(/password|secret/);
});
