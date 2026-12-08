import { EnvironmentId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { machineValueGroups, valueIdentity } from "./machineDifference.logic";

const at = (id: string, label: string, value: unknown, words: string) => ({
  environmentId: EnvironmentId.make(id),
  label,
  value,
  words,
});

describe("machine value groups (1709)", () => {
  it("is null when every machine holds the same value, keys in any order", () => {
    expect(
      machineValueGroups([
        at("a", "M4", { instanceId: "codex", model: "gpt" }, "GPT on Codex"),
        at("b", "M5", { model: "gpt", instanceId: "codex" }, "GPT on Codex"),
      ]),
    ).toBeNull();
  });

  it("names the machines behind each value, most machines first", () => {
    const groups = machineValueGroups([
      at("a", "M1", { model: "opus" }, "Opus"),
      at("b", "M4", { model: "gpt" }, "GPT"),
      at("c", "M5", { model: "gpt" }, "GPT"),
    ]);
    expect(groups?.map((group) => [group.words, group.machines])).toEqual([
      ["GPT", ["M4", "M5"]],
      ["Opus", ["M1"]],
    ]);
  });

  it("tells apart two values that read the same", () => {
    const groups = machineValueGroups([
      at("a", "M4", { model: "gpt", options: [{ id: "effort", value: "low" }] }, "GPT"),
      at("b", "M5", { model: "gpt", options: [{ id: "effort", value: "high" }] }, "GPT"),
    ]);
    expect(groups?.map((group) => group.alike)).toEqual([true, true]);
  });

  it("keeps array order in the identity", () => {
    expect(valueIdentity([1, 2])).not.toBe(valueIdentity([2, 1]));
  });
});
