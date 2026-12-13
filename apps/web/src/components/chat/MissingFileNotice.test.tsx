import { EnvironmentId, ProjectReadFileError } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  folders: new Map<string, ReadonlyArray<string>>(),
  /** Folders on the other machine, `office`. */
  officeFolders: new Map<string, ReadonlyArray<string>>(),
  reach: new Map<string, string>([
    ["host", "connected"],
    ["office", "connected"],
  ]),
}));
vi.mock("./useExistingFileLinks", () => ({
  folderEntriesOnHost: async (environmentId: unknown, folder: string) => {
    const names = (environmentId === "office" ? state.officeFolders : state.folders).get(folder);
    // A name ending in "/" is a folder.
    return names
      ? names.map((path) =>
          path.endsWith("/")
            ? { path: path.slice(0, -1), kind: "directory" }
            : { path, kind: "file" },
        )
      : null;
  },
}));
vi.mock("../../state/machineReach", () => ({
  useMachineReachStates: () => state.reach,
  isEnvironmentUnreachable: (reach: string) => reach === "offline",
}));
vi.mock("../../studio/machineIdentity", () => ({
  useMachineIdentities: () => (id: string) => ({
    environmentId: id,
    name: id === "host" ? "Studio Mac" : "Office Mac",
  }),
}));

import { mayBeMissing, MissingFileNotice, similarFileNames } from "./MissingFileNotice";

const AUDIT = "/Users/me/.specwithcode/audits/2026-10-20";
const BRACE = `${AUDIT}/findings-{B,C,D,E}.md`;
const environmentId = EnvironmentId.make("host");

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.officeFolders = new Map();
  state.reach = new Map([
    ["host", "connected"],
    ["office", "connected"],
  ]);
  state.folders = new Map([
    [
      AUDIT,
      [
        "findings-A.md",
        "findings-B.md",
        "findings-C.md",
        "findings-D.md",
        "findings-E.md",
        "INVENTORY.md",
        "brief.md",
      ],
    ],
  ]);
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

async function render(
  path: string,
  onOpen = vi.fn(),
  error: string | null = "Failed",
  onOpenFrom?: (machine: { environmentId: string; name: string }, path: string) => void,
) {
  await act(async () => {
    renderer = create(
      <MissingFileNotice
        environmentId={environmentId}
        path={path}
        error={error}
        onOpen={onOpen}
        onOpenFrom={onOpenFrom}
      />,
    );
  });
  return onOpen;
}

function text() {
  return JSON.stringify(renderer!.toJSON());
}

it("offers the real files beside a shorthand path that is not a file", async () => {
  const onOpen = await render(BRACE);
  expect(text()).toContain("File not found on Studio Mac.");
  expect(text()).toContain(BRACE);
  const buttons = renderer!.root.findAllByType("button");
  expect(buttons.map((button) => button.props.children)).toEqual([
    "findings-A.md",
    "findings-B.md",
    "findings-C.md",
    "findings-D.md",
    "findings-E.md",
  ]);
  await act(async () => buttons[2]!.props.onClick());
  expect(onOpen).toHaveBeenCalledWith(`${AUDIT}/findings-C.md`);
});

it("says when the folder itself is not there", async () => {
  await render("/Users/me/gone/report.md");
  expect(text()).toContain("File not found on Studio Mac: its folder does not exist");
});

it("explains a file the list knows is missing even when its folder is gone too", async () => {
  await render("/Users/me/gone/report.md", vi.fn(), null);
  expect(text()).toContain("File not found on Studio Mac: its folder does not exist");
  expect(text()).toContain("/Users/me/gone/report.md");
  expect(renderer!.root.findAll((node) => node.props.role === "alert")).toHaveLength(0);
});

it("keeps the server's words when the file is there but did not read", async () => {
  await render(`${AUDIT}/brief.md`, vi.fn(), "Failed to read file 'x'.");
  expect(text()).toContain("Failed to read file 'x'.");
  expect(text()).not.toContain("File not found");
});

it("offers the file from another machine that has it, read-only", async () => {
  state.officeFolders = new Map([["/Users/me/reports", ["gallery.html"]]]);
  const onOpenFrom = vi.fn();
  await render("/Users/me/reports/gallery.html", vi.fn(), "Failed", onOpenFrom);
  expect(text()).toContain("File not found on Studio Mac");
  expect(text()).toContain("gallery.html is on Office Mac.");
  const open = renderer!.root
    .findAllByType("button")
    .find((button) => button.props.children === "Open from Office Mac");
  expect(open).toBeDefined();
  await act(async () => open!.props.onClick());
  expect(onOpenFrom).toHaveBeenCalledWith(
    { environmentId: "office", name: "Office Mac" },
    "/Users/me/reports/gallery.html",
  );
});

it("does not offer a folder on another machine that has the file's name", async () => {
  state.officeFolders = new Map([["/Users/me/reports", ["gallery.html/"]]]);
  await render("/Users/me/reports/gallery.html", vi.fn(), "Failed", vi.fn());
  expect(text()).toContain("File not found on Studio Mac");
  expect(text()).not.toContain("Open from");
});

it("does not look on other machines without a way to open from them", async () => {
  state.officeFolders = new Map([["/Users/me/reports", ["gallery.html"]]]);
  await render("/Users/me/reports/gallery.html");
  expect(text()).not.toContain("Open from");
});

it("says the machine is offline instead of reading it", async () => {
  state.reach = new Map([
    ["host", "offline"],
    ["office", "connected"],
  ]);
  await render(`${AUDIT}/brief.md`, vi.fn(), null, vi.fn());
  expect(text()).toContain("Studio Mac is offline, so brief.md cannot be opened now.");
  expect(text()).toContain(`${AUDIT}/brief.md`);
  expect(text()).not.toContain("File not found");
});

it("picks similar names by extension and shared start", () => {
  expect(
    similarFileNames("findings-{B,C}.md", ["findings-B.md", "INVENTORY.md", "fin.txt"]),
  ).toEqual(["findings-B.md"]);
  expect(similarFileNames("report.md", ["notes.md"])).toEqual([]);
});

it("never treats a protected refusal as a missing file", () => {
  const base = { cwd: "/w", relativePath: BRACE, failure: "operation_failed" } as const;
  expect(mayBeMissing(new ProjectReadFileError({ ...base, operation: "realpath-target" }))).toBe(
    true,
  );
  expect(
    mayBeMissing(new ProjectReadFileError({ ...base, operation: "open", reason: "protected" })),
  ).toBe(false);
  expect(mayBeMissing(new ProjectReadFileError({ ...base, failure: "binary_file" }))).toBe(false);
  expect(mayBeMissing(null)).toBe(false);
});
