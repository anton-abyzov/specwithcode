// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ProjectFoundRepository, ThreadRepositories } from "@specweave-studio/contracts";

vi.mock("../../studio/projectWorkspace", () => ({ projectWorkspace: {} }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null, refresh() {} }) }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  squashAtomCommandFailure: (failure: { error: Error }) => failure.error,
}));
vi.mock("../ui/popover", () => ({
  Popover: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
  PopoverPopup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { ThreadRepositoriesList } from "./ThreadRepositories";

const repository = (name: string, extra: object = {}) => ({
  relativePath: `repositories/acme/${name}`,
  name,
  path: `/threads/t/repositories/acme/${name}`,
  repository: `/work/repositories/acme/${name}`,
  baseRef: "origin/main",
  addedBy: "agent" as const,
  addedAt: "2026-11-12T10:00:00.000Z",
  dependencies: "installed" as const,
  changed: true,
  ...extra,
});
const thread: ThreadRepositories = {
  folder: "/threads/t",
  branch: "fix/environment-list",
  limit: 8,
  repositories: [
    repository("specwithcode-dev"),
    repository("specweave", {
      baseRef: "home-animated-story",
      dependencies: "not_installed",
      changed: false,
      addedBy: "user",
      addedAt: "2026-11-12T11:00:00.000Z",
    }),
  ],
};
const found = ["specwithcode-dev", "specweave", "vskill"].map(
  (name) =>
    ({
      relativePath: `repositories/acme/${name}`,
      path: `/work/repositories/acme/${name}`,
      name,
      origin: `acme/${name}`,
      state: "available",
    }) as ProjectFoundRepository,
);

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const button = (label: string) =>
  [...host.querySelectorAll("button")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent) === label,
  );

describe("ThreadRepositoriesList", () => {

  it("hides Add repository on a server that does not find repositories, and shows a refusal", () => {
    act(() =>
      root.render(
        <ThreadRepositoriesList
          thread={{ ...thread, repositories: [] }}
          found={undefined}
          adding={null}
          error="Only 1.2 GB is free on this machine's disk"
          onAdd={() => {}}
        />,
      ),
    );
    expect(button("Add repository")).toBeUndefined();
    expect(host.textContent).toContain("No repository yet");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Only 1.2 GB is free");
  });
});

