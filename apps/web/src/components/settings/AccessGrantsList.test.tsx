import type { ReactElement } from "react";
import { AccessRequestError, EnvironmentId } from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { visitElements } from "../../test/reactElementTree";
import { reactHookHarness as hooks } from "../../test/reactHookHarness";

const atoms = vi.hoisted(() => ({
  list: Symbol("list-access-grants"),
  revoke: Symbol("revoke-access-grant"),
}));
const commands = vi.hoisted(() => ({ list: vi.fn(), revoke: vi.fn() }));
const effects = vi.hoisted(() => ({ pending: [] as Array<() => unknown> }));
const rows = vi.hoisted(() => ({ locked: false }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
    useState: reactHookHarness.useState,
    useEffect: (effect: () => unknown) => {
      effects.pending.push(effect);
    },
  };
});
vi.mock("react/compiler-runtime", async () => {
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return { c: reactHookHarness.useMemoCache };
});
vi.mock("./settingsRowsLocked", () => ({ useSettingsRowsLocked: () => rows.locked }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { listAccessGrants: atoms.list, revokeAccessGrant: atoms.revoke },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (atom: symbol) => (atom === atoms.list ? commands.list : commands.revoke),
}));

import { AccessGrantsList } from "./AccessGrantsList";

type Tree = ReactElement<Record<string, unknown>>;
const environmentId = EnvironmentId.make("env-m4");
const hourAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
const notes = {
  kind: "app",
  key: "app-bundle:com.apple.notes",
  label: "Notes",
  grantedAt: hourAgo,
} as const;
const finder = {
  kind: "app",
  key: "app-bundle:com.apple.finder",
  label: "Finder",
  grantedAt: hourAgo,
} as const;
const iphone = {
  kind: "device",
  key: "device:iphone 17 pro",
  label: "iPhone 17 Pro",
  grantedAt: hourAgo,
} as const;

function render(kind: "app" | "device", machine = environmentId): Tree {
  hooks.beginRender();
  effects.pending = [];
  return AccessGrantsList({ kind, environmentId: machine }) as Tree;
}

async function mount(kind: "app" | "device"): Promise<Tree> {
  render(kind);
  for (const effect of effects.pending) effect();
  await flush();
  return render(kind);
}

async function flush() {
  for (let index = 0; index < 4; index += 1) await Promise.resolve();
}

function text(tree: Tree): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") parts.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object" && "props" in node) {
      walk((node as Tree).props.children);
    }
  };
  walk(tree);
  return parts.join(" ");
}

function button(tree: Tree, label: string): Tree {
  const found = visitElements(tree, (element) => element.props["aria-label"] === label);
  expect(found).not.toBeNull();
  return found!;
}

beforeEach(() => {
  rows.locked = false;
  hooks.reset();
  commands.list.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { grants: [notes, finder, iphone] },
  });
  commands.revoke.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { grants: [finder, iphone] },
  });
});

describe("AccessGrantsList", () => {
  it("lists this machine's app grants with when each was allowed", async () => {
    const tree = await mount("app");
    expect(commands.list).toHaveBeenCalledWith({ environmentId, input: {} });
    const shown = text(tree);
    expect(shown).toContain("Notes");
    expect(shown).toContain("Finder");
    expect(shown).not.toContain("iPhone 17 Pro");
    expect(shown).toContain("Allowed 2h ago");
  });

  it("AC-08 shows each app's bundle id beneath its label, and none for a device", async () => {
    const tree = await mount("app");
    const ids = (root: Tree) => {
      const found: Array<unknown> = [];
      visitElements(root, (element) => {
        if (element.props["data-access-grant-bundle-id"] !== undefined) {
          found.push(element.props.children);
        }
        return false;
      });
      return found;
    };
    expect(ids(tree)).toEqual(["com.apple.notes", "com.apple.finder"]);
    expect(ids(await mount("device"))).toEqual([]);
  });

  it("removes a grant and shows the list the machine returns", async () => {
    let tree = await mount("app");
    (button(tree, "Remove Notes").props.onClick as () => void)();
    await flush();
    expect(commands.revoke).toHaveBeenCalledWith({
      environmentId,
      input: { key: "app-bundle:com.apple.notes" },
    });
    tree = render("app");
    expect(text(tree)).not.toContain("Notes");
    expect(text(tree)).toContain("Finder");
  });

  it("reports a failed lookup instead of saying no apps have access", async () => {
    commands.list.mockResolvedValue({
      _tag: "Failure",
      cause: Cause.fail(new AccessRequestError({ reason: "load_failed" })),
    });

    const tree = await mount("app");
    const alert = visitElements(tree, (element) => element.props.role === "alert");
    expect(alert?.props.children).toBe("Could not load the apps allowed on this machine.");
    expect(text(tree)).not.toContain("No apps allowed");
  });

  it("shows a failed removal inline and keeps the grant", async () => {
    commands.revoke.mockResolvedValue({
      _tag: "Failure",
      cause: Cause.fail(new AccessRequestError({ reason: "grant_failed" })),
    });
    let tree = await mount("device");
    (button(tree, "Remove iPhone 17 Pro").props.onClick as () => void)();
    await flush();
    tree = render("device");
    const alert = visitElements(tree, (element) => element.props.role === "alert");
    expect(alert?.props.children).toBe("Could not save the access.");
    expect(text(tree)).toContain("iPhone 17 Pro");
  });
});
