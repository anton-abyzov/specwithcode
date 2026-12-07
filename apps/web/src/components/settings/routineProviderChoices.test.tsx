import { EnvironmentId, type ScheduledTask } from "@specweave-studio/contracts";
import { act } from "react";
import { create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { RoutineListEntry, RoutineProviderIdentity } from "./routineList.logic";
import { routineProviderChoices } from "./routineProviderChoices";

const entry = (
  providerKey: string,
  providerLabel: string,
  identity?: Partial<RoutineProviderIdentity>,
): RoutineListEntry => ({
  environmentId: EnvironmentId.make("mac"),
  machineLabel: "Mac",
  task: {} as ScheduledTask,
  projectLabel: "Project",
  providerKey,
  providerLabel,
  providerIdentity:
    identity === undefined
      ? undefined
      : {
          label: providerLabel,
          driverKind: providerKey,
          enabled: true,
          installed: true,
          ...identity,
        },
});

const markOf = (icon: unknown) => {
  let renderer: ReturnType<typeof create> | undefined;
  act(() => {
    renderer = create(<>{icon as never}</>);
  });
  const brand = renderer!.root.findAll(
    (node) => typeof node.type === "string" && node.props["data-provider-brand"],
  )[0]?.props["data-provider-brand"];
  const img = renderer!.root.findAll((node) => node.type === "img")[0]?.props.src;
  const text = renderer!.root
    .findAll((node) => node.type === "span")
    .map((node) => node.props.children)
    .find((children) => typeof children === "string");
  act(() => renderer!.unmount());
  return brand ?? img ?? `initials:${text}`;
};

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => vi.unstubAllGlobals());

describe("routineProviderChoices", () => {
  it("gives every provider choice its mark, and Off / Not installed when it cannot run", () => {
    const choices = routineProviderChoices([
      entry("claudeAgent", "Claude Code", {}),
      entry("copilot", "GitHub Copilot", {
        driverKind: "acpRegistry",
        acpRegistryIconUrl:
          "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
      }),
      entry("gemini", "Gemini CLI", {
        driverKind: "acpRegistry",
        acpRegistryIconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/gemini.svg",
      }),
      entry("cursor", "Cursor", { enabled: false }),
      entry("pi", "Pi", { installed: false }),
      // A routine pinned to an instance no machine reports any more.
      entry("gone-instance", "Gone Agent"),
    ]);
    expect(
      Object.fromEntries(choices.map((choice) => [choice.key, [markOf(choice.icon), choice.mark]])),
    ).toEqual({
      claudeAgent: ["claude", null],
      copilot: ["copilot", null],
      gemini: ["gemini", null],
      // Cursor became Grok Build, which wears the Grok mark.
      cursor: ["grok", "Off"],
      pi: ["pi", "Not installed"],
      "gone-instance": ["initials:GA", null],
    });
  });
});
