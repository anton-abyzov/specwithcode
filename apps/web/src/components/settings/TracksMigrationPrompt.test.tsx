// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { TracksMigrationPrompt } from "./TracksMigrationPrompt";

const state = vi.hoisted(() => ({
  prompt: [] as string[],
  overrides: {} as Record<string, { defaultModelSelection?: { model: string } }>,
  update: vi.fn(),
}));
vi.mock("../../i18n", () => ({
  useTx: () => (text: string, vars?: Record<string, string | number>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? "")),
}));
vi.mock("../../hooks/useSettings", () => ({
  usePrimarySettings: (selector: (settings: unknown) => unknown) =>
    selector({ threadModelModePrompt: state.prompt, projectSettingsOverrides: state.overrides }),
  useUpdatePrimarySettings: () => state.update,
}));

const projects = [
  {
    name: "EasyChamp",
    ids: ["group:easychamp", "project:easychamp"],
    modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" } as never,
  },
  { name: "Atlas", ids: ["project:atlas"] },
];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  state.prompt = [];
  state.overrides = {};
  state.update.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = async () => {
  await act(async () => {
    root.render(<TracksMigrationPrompt projects={projects} />);
  });
};
const click = async (label: string) => {
  const button = [...container.querySelectorAll("button")].find((candidate) =>
    (candidate.textContent ?? candidate.getAttribute("aria-label") ?? "").includes(label),
  );
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
};

describe("the one-time move-to-Tracks card", () => {
  it("renders nothing once the prompt is empty", async () => {
    await render();
    expect(container.querySelector("[data-tracks-migration-prompt]")).toBeNull();
  });

  it("accept moves every prompted live project to tracks and empties the prompt", async () => {
    // A project deleted after the migration is neither counted, listed nor written.
    state.prompt = ["project:easychamp", "project:atlas", "project:deleted"];
    state.overrides = {
      "project:atlas": { defaultModelSelection: { model: "gpt-6.1-sol" } },
    };
    await render();
    // Row-pinned model from the project, override-pinned model from settings.
    expect(container.textContent).toContain("EasyChamp (claude-opus-5-5), Atlas (gpt-6.1-sol)");
    await click("Move 2 projects to Tracks (Recommended)");
    expect(state.update).toHaveBeenCalledWith({
      threadModelModePrompt: [],
      projectSettingsOverrideChanges: {
        "project:easychamp": { set: { threadModelMode: "tracks" } },
        "project:atlas": { set: { threadModelMode: "tracks" } },
      },
    });
  });

  it("renders nothing when no prompted project exists any more", async () => {
    state.prompt = ["project:deleted"];
    await render();
    expect(container.querySelector("[data-tracks-migration-prompt]")).toBeNull();
  });

  it("dismiss only empties the prompt; the explicit modes stay", async () => {
    state.prompt = ["project:easychamp"];
    await render();
    await click("Keep one model");
    expect(state.update).toHaveBeenCalledWith({ threadModelModePrompt: [] });
    expect(state.update).toHaveBeenCalledTimes(1);
  });
});
