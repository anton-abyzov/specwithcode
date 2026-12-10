// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  FolderCopyRow,
  FolderCopySourceSummary,
  FolderCopyStatus,
} from "@specweave-studio/contracts";
import { CopyClassPicker, CopyPlanPreview } from "./HandoffCopyPreview";
import { DEFAULT_COPY_SELECTION, EXACT_COPY_SELECTION } from "../../studio/folderCopy";

const total = (files: number, bytes: number) => ({ files, bytes });
const summary: FolderCopySourceSummary = {
  totals: {
    repository: total(10, 5_000_000),
    tracked: total(100, 2_000_000),
    untracked: total(5, 1_000),
    ignoredData: total(3, 16_000_000_000),
    rebuildable: total(9000, 900_000_000),
    secret: total(2, 300),
  },
  repositories: [],
  secretFiles: [{ path: ".env", size: 120 }],
  linksOutside: 1,
  warnings: [],
};
const row = (overrides: Partial<FolderCopyRow> = {}): FolderCopyRow => ({
  id: "repo:api",
  kind: "repository",
  path: "repositories/api",
  status: "diverged",
  detail: "",
  filesToMove: 3,
  bytesToMove: 3000,
  bytesPresent: 0,
  choices: [],
  decision: null,
  needsDecision: false,
  conflicts: [],
  moreConflicts: 0,
  cloneAvailable: false,
  clone: false,
  ...overrides,
});
const status = (rows: ReadonlyArray<FolderCopyRow>): FolderCopyStatus => ({
  operationId: "7307ab55-fc59-4e07-abeb-de54be69215f",
  sourceEnvironmentId: "m4" as never,
  sourceProjectId: "source" as never,
  sourceMachine: "M4",
  mode: "copy-only",
  targetFolder: "/target",
  title: "Project",
  selection: [...DEFAULT_COPY_SELECTION],
  mirror: false,
  state: "previewed",
  failedStep: null,
  error: null,
  progress: null,
  disk: null,
  rows: [...rows],
  totals: { filesToMove: 3, bytesToMove: 3000, bytesPresent: 0, decisionsNeeded: 1 },
  checks: [],
  warnings: [],
  unstable: [],
  committed: false,
  projectId: null,
  createdAt: "2026-10-19T20:00:00.000Z",
  updatedAt: "2026-10-19T20:00:00.000Z",
});

let root: Root;
let container: HTMLDivElement;
const render = (node: ReactNode) => act(async () => root.render(node));
const checkbox = (slot: string, klass?: string) => {
  const host = container.querySelector(
    klass ? `[data-slot="${slot}"][data-class="${klass}"]` : `[data-slot="${slot}"]`,
  );
  const element = host?.querySelector<HTMLElement>('[role="checkbox"]');
  if (!element) throw new Error(`Missing checkbox ${slot} ${klass ?? ""}`);
  return element;
};
const button = (label: string) => {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Missing button ${label}: ${container.textContent}`);
  return element;
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("copy class picker", () => {
  it("selects everything but rebuildable folders by default and never offers secrets", async () => {
    const onChange = vi.fn();
    await render(
      <CopyClassPicker
        summary={summary}
        selection={DEFAULT_COPY_SELECTION}
        onChange={onChange}
        disabled={false}
      />,
    );
    expect(checkbox("copy-class", "tracked").getAttribute("aria-checked")).toBe("true");
    expect(checkbox("copy-class", "ignoredData").getAttribute("aria-checked")).toBe("true");
    expect(checkbox("copy-class", "rebuildable").getAttribute("aria-checked")).toBe("false");
    const secret = checkbox("copy-class", "secret");
    expect(secret.getAttribute("aria-checked")).toBe("false");
    expect(secret.getAttribute("aria-disabled") ?? secret.getAttribute("data-disabled")).not.toBe(
      null,
    );
    await act(async () => secret.click());
    expect(onChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Selected: 16.0 GB in 118 files.");
    expect(container.textContent).toContain("outside the folder");
  });

  it("switches to an exact copy and back", async () => {
    const onChange = vi.fn();
    await render(
      <CopyClassPicker
        summary={summary}
        selection={DEFAULT_COPY_SELECTION}
        onChange={onChange}
        disabled={false}
      />,
    );
    await act(async () => checkbox("copy-exact").click());
    expect(onChange).toHaveBeenLastCalledWith(EXACT_COPY_SELECTION);
    await render(
      <CopyClassPicker
        summary={summary}
        selection={EXACT_COPY_SELECTION}
        onChange={onChange}
        disabled={false}
      />,
    );
    expect(checkbox("copy-class", "rebuildable").getAttribute("aria-checked")).toBe("true");
    await act(async () => checkbox("copy-exact").click());
    expect(onChange).toHaveBeenLastCalledWith(DEFAULT_COPY_SELECTION);
  });
});

describe("copy plan preview", () => {
  it("answers every conflict in a row, including unlisted ones, with one choice", async () => {
    const onDecide = vi.fn();
    await render(
      <CopyPlanPreview
        status={status([
          row({
            status: "conflict",
            conflicts: [
              {
                id: "repo:api:a.txt",
                path: "a.txt",
                reason: "differs",
                choices: ["keep-mine", "take-theirs", "keep-both"],
                decision: null,
              },
              {
                id: "repo:api:b",
                path: "b",
                reason: "type-differs",
                choices: ["keep-mine", "take-theirs"],
                decision: null,
              },
            ],
            moreConflicts: 40,
          }),
        ])}
        onDecide={onDecide}
        onClone={vi.fn()}
        disabled={false}
      />,
    );
    expect(container.textContent).toContain("42 files differ on both machines");
    expect(container.textContent).toContain("40 more not listed");
    // "Keep both" is not valid for every conflict, so it is not offered for the row.
    expect(() => button("All: Keep both (source copy beside it)")).toThrow();
    await act(async () => button("All: Keep this machine’s version").click());
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ "all:repo:api": "keep-mine" });
  });

  it("offers a clone per clean repository", async () => {
    const onClone = vi.fn();
    await render(
      <CopyPlanPreview
        status={status([row({ status: "new", cloneAvailable: true })])}
        onDecide={vi.fn()}
        onClone={onClone}
        disabled={false}
      />,
    );
    const download = container.querySelector<HTMLElement>(
      '[data-slot="copy-clone"] [role="radio"][value="download"], [data-slot="copy-clone"] [data-value="download"]',
    );
    expect(container.querySelector('[data-slot="copy-clone"]')?.textContent).toContain(
      "Download from GitHub, local changes from",
    );
    const radios = container.querySelectorAll<HTMLElement>(
      '[data-slot="copy-clone"] [role="radio"]',
    );
    await act(async () => (download ?? radios[1]!).click());
    expect(onClone).toHaveBeenCalledExactlyOnceWith("repo:api", true);
  });
});

describe("repository choices", () => {
  const repositories = [
    row({ id: "repo:.", path: ".", status: "new", cloneAvailable: true }),
    row({ id: "repo:api", path: "repositories/api", status: "new", cloneAvailable: true }),
    row({ id: "repo:ec", path: "repositories/ec", status: "new", cloneAvailable: true }),
  ];

  it("leaves all repositories out or clones them all in one change", async () => {
    const onRepositories = vi.fn();
    await render(
      <CopyPlanPreview
        status={status(repositories)}
        onDecide={vi.fn()}
        onClone={vi.fn()}
        onRepositories={onRepositories}
        machines={{ here: "ministorm", source: "M4" }}
        disabled={false}
      />,
    );
    expect(container.querySelector('[data-slot="copy-repositories-count"]')?.textContent).toBe(
      "3 copied from M4 · 0 downloaded from GitHub",
    );
    expect(container.querySelector('[data-slot="copy-clone-explained"]')?.textContent).toContain(
      "bring unpushed commits, local-only branches and stashes, which Download from GitHub leaves on M4",
    );
    await act(async () => button("Leave all out").click());
    expect(onRepositories).toHaveBeenLastCalledWith({
      clone: [],
      skip: ["repo:api", "repo:ec"],
    });
    await act(async () => button("Download all from GitHub").click());
    expect(onRepositories).toHaveBeenLastCalledWith({
      clone: ["repo:.", "repo:api", "repo:ec"],
      skip: [],
    });
  });

  it("shows a pending choice at once and hides the clone option of a left-out repository", async () => {
    const onRepositories = vi.fn();
    await render(
      <CopyPlanPreview
        status={status(repositories)}
        onDecide={vi.fn()}
        onClone={vi.fn()}
        repositories={{ clone: ["repo:api"], skip: ["repo:ec"] }}
        onRepositories={onRepositories}
        replanning
        disabled={false}
      />,
    );
    const rows = [...container.querySelectorAll('[data-slot="copy-row"]')];
    expect(rows.map((item) => item.getAttribute("data-copied"))).toEqual([null, "true", "false"]);
    expect(rows[2]?.querySelector('[data-slot="copy-clone"]')).toBeNull();
    expect(rows[2]?.textContent).toContain("Not copied");
    expect(container.textContent).toContain("Updating sizes…");
    const copyEc = rows[2]?.querySelector<HTMLButtonElement>('[aria-label="Copy repositories/ec"]');
    await act(async () => copyEc?.click());
    expect(onRepositories).toHaveBeenLastCalledWith({ clone: ["repo:api"], skip: [] });
  });
});

describe("copy preview clarity", () => {

  it("keeps bulk decisions visible while collapsing individual conflicts without choosing for the person", async () => {
    const onDecide = vi.fn();
    const conflicts = Array.from({ length: 46 }, (_, n) => ({
      id: `file:${n}`,
      path: `.specweave/increments/0001-example/${n}/ledger.jsonl`,
      reason: "differs" as const,
      choices: ["keep-mine", "take-theirs", "keep-both"] as const,
      decision: null,
    }));
    const copy = {
      ...status([row({ conflicts, status: "conflict", needsDecision: true })]),
      totals: { filesToMove: 3, bytesToMove: 3000, bytesPresent: 0, decisionsNeeded: 46 },
    };
    await render(
      <CopyPlanPreview status={copy} onDecide={onDecide} onClone={vi.fn()} disabled={false} />,
    );
    const details = container.querySelector<HTMLDetailsElement>(
      '[data-slot="copy-conflict-details"]',
    )!;
    expect(details.open).toBe(false);
    expect(container.textContent).toContain("Choose for 46 files before copying.");
    expect(details.contains(button("All: Keep this machine’s version"))).toBe(false);
    expect(onDecide).not.toHaveBeenCalled();
    await act(async () => {
      details.open = true;
    });
    expect(details.querySelectorAll('[role="radiogroup"]')).toHaveLength(46);
    // Pick one file's keep-both option, preserving every other unresolved choice.
    const firstGroup = details.querySelector('[role="radiogroup"]')!;
    const radios = firstGroup.querySelectorAll<HTMLElement>('[role="radio"]');
    await act(async () => radios[2]!.click());
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ "file:0": "keep-both" });
    onDecide.mockClear();
    await act(async () => button("All: Take the source version (back up this one)").click());
    expect(onDecide).toHaveBeenCalledExactlyOnceWith({ "all:repo:api": "take-theirs" });
  });
});

