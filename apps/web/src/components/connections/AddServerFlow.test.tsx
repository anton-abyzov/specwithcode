import type { ReactNode } from "react";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthTerminalOperateScope,
  EnvironmentId,
} from "@specweave-studio/contracts";

import { AddServerFlow } from "./AddServerFlow";

const laptop = EnvironmentId.make("laptop");
const base = {
  observedAt: "2026-11-28T00:00:00Z",
  runtime: "unverified" as const,
  truncated: false,
  sources: [],
  connections: [],
  plugins: [],
  otherTools: [{ tool: "claude-desktop" as const, status: "read" as const, connections: [] }],
};
const { plugins: _plugins, ...legacy } = base;

const state = vi.hoisted(() => ({
  machines: [] as Array<{
    environmentId: string;
    label: string;
    connected: boolean;
    canChange: boolean;
    snapshot: unknown;
    denied?: string[];
  }>,
  apply: vi.fn(),
  connectors: vi.fn(),
  queried: [] as string[],
}));
const machine = (id: string) => state.machines.find((item) => item.environmentId === id);
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock("../../studio/mcpSignIn", () => ({
  useMcpAccountConnectorsSupported: () => true,
  mcpSignIn: { accountConnectors: "accountConnectors" },
}));
vi.mock("../../studio/projectWorkspace", () => ({
  projectWorkspace: {
    nativeConnections: (input: { environmentId: string }) => input,
    nativeConnectionApply: {},
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) =>
    command === "accountConnectors" ? state.connectors : state.apply,
}));
vi.mock("../../state/session", () => ({
  // Each right is answered by itself, so dropping any one check from the flow fails a test.
  useEnvironmentScope: (id: string, scope: string) =>
    (machine(id)?.canChange ?? true) && !(machine(id)?.denied ?? []).includes(scope),
}));
vi.mock("../../state/environments", () => ({
  useEnvironment: (id: string) => ({
    label: machine(id)?.label ?? "Laptop",
    connection: { phase: (machine(id)?.connected ?? true) ? "connected" : "available" },
  }),
  useEnvironments: () => ({ environments: state.machines }),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: { environmentId: string } | null) => {
    if (atom === null) return { data: null, error: null, isPending: false, refresh: () => {} };
    if (!state.queried.includes(atom.environmentId)) state.queried.push(atom.environmentId);
    return {
      data: machine(atom.environmentId)?.snapshot ?? null,
      error: null,
      isPending: false,
      refresh: () => {},
    };
  },
}));

let renderer: ReactTestRenderer;
const onChanged = vi.fn();
const onByHand = vi.fn();
const change = (label: string, id?: string) => ({
  ...(id ? { id } : {}),
  preview: !id,
  endpointId: "endpoint-" + label,
  ...(id ? {} : { review: `seen-${label}` }),
  files: [{ tool: "Claude Code", path: `~/.claude.json`, lines: [`Add higgsfield on ${label}`] }],
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  state.queried = [];
  state.machines = [
    { environmentId: laptop, label: "Laptop", connected: true, canChange: true, snapshot: base },
    { environmentId: "studio", label: "Studio", connected: true, canChange: true, snapshot: base },
    { environmentId: "old", label: "Old", connected: true, canChange: true, snapshot: legacy },
    { environmentId: "guest", label: "Guest", connected: true, canChange: false, snapshot: base },
    { environmentId: "away", label: "Away", connected: false, canChange: true, snapshot: base },
    { environmentId: "taken", label: "Taken", connected: true, canChange: true, snapshot: base },
  ];
  state.apply.mockImplementation(
    async ({ environmentId, input }: { environmentId: string; input: Record<string, unknown> }) => {
      const label = machine(environmentId)!.label;
      if (environmentId === "taken")
        return {
          _tag: "Failure",
          cause: { _tag: "Fail", error: Object.assign(new Error("taken"), { code: "exists" }) },
        };
      return {
        _tag: "Success",
        value: {
          ...base,
          change: input.preview ? change(label) : change(label, `change-${environmentId}`),
        },
      };
    },
  );
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  squashAtomCommandFailure: (result: { cause: { error: unknown } }) => result.cause.error,
}));

const flow = (existing: ReadonlyArray<string> = []) => (
  <AddServerFlow
    environmentId={laptop}
    machine="Laptop"
    snapshot={base}
    existing={existing}
    onManage={vi.fn()}
    onChanged={onChanged}
    onByHand={onByHand}
  />
);
const render = (existing: ReadonlyArray<string> = []) =>
  act(() => {
    renderer = create(flow(existing));
  });
const text = () => JSON.stringify(renderer.toJSON());
type Node = ReactTestRenderer["root"];
/** The words a node shows, without its markup. */
const words = (node: Node | string): string =>
  typeof node === "string" ? node : node.children.map(words).join("");
const change$ = (value: string) => ({ target: { value }, currentTarget: { value } });
const byTestId = (id: string) => renderer.root.findAll((n) => n.props["data-testid"] === id);
const rendered = (id: string) => byTestId(id).filter((n) => typeof n.type === "string");
const button = (label: string) =>
  renderer.root
    .findAllByType("button")
    .find(
      (b) =>
        b.props["aria-label"] === label ||
        JSON.stringify(b.props.children) === JSON.stringify(label),
    )!;
const box = (label: string) =>
  renderer.root.findAll(
    (n) => n.props["aria-label"] === label && typeof n.props.onCheckedChange === "function",
  )[0]!;
const calls = () =>
  state.apply.mock.calls.map(([call]) => {
    const { environmentId, input } = call as {
      environmentId: string;
      input: { action: string; preview?: boolean };
    };
    return `${environmentId}:${input.action}${input.preview ? ":preview" : ""}`;
  });
async function paste(value: string) {
  const area = renderer.root.find((n) => n.type === "textarea");
  await act(() => area.props.onChange(change$(value)));
  await act(() => renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }));
}

it("checks a selected second machine only on request and requires Add anyway for a match", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  expect(state.connectors).not.toHaveBeenCalled();
  expect(button("Save on Laptop and Studio")).toBeDefined();
  state.connectors.mockResolvedValueOnce({
    _tag: "Success",
    value: {
      status: "read",
      checkedAt: 1,
      connectors: [
        {
          name: "Higgsfield",
          address: "https://mcp.higgsfield.ai",
          endpointId: "endpoint-Studio",
          state: "needs_sign_in",
        },
      ],
    },
  });
  await act(async () => button("Check connectors").props.onClick());
  expect(state.connectors).toHaveBeenCalledWith({ environmentId: "studio", input: {} });
  expect(rendered("connector-overlap").map(words)).toEqual([
    "Claude Code on Studio also has this from your claude.ai account.",
  ]);
  expect(button("Save on Laptop and Studio")).toBeUndefined();
  expect(calls()).toEqual(["laptop:add:preview", "studio:add:preview"]);
  await act(() => button("Add anyway").props.onClick());
  expect(calls().slice(2)).toEqual(["laptop:add", "studio:add"]);
});

it("does not offer the connector check without settings access on that machine", async () => {
  machine("studio")!.denied = ["settings:write"];
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  expect(button("Check connectors")).toBeUndefined();
  expect(state.connectors).not.toHaveBeenCalled();
  expect(button("Save on Laptop and Studio").props.disabled).toBe(false);
});

it("adds a pasted address on two machines, each with its own files, result and Undo", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  expect(words(rendered("add-kind")[0]!)).toBe("Web address");
  expect(text()).toContain("On Laptop only.");
  // Every other machine starts unticked; the ones that cannot be asked say why.
  expect(box("Studio").props.checked).toBe(false);
  expect(box("Old").props.disabled).toBe(true);
  expect(text()).toContain("Update Persi on Old to add servers from here.");
  expect(text()).toContain("This sign-in cannot change files on Guest");
  expect(text()).toContain("Away is offline");
  await act(() => box("Studio").props.onCheckedChange(true));
  expect(text()).toContain("On Laptop and Studio.");
  expect(state.apply).not.toHaveBeenCalled();
  await act(() => button("Review").props.onClick());
  const machines = rendered("add-review-machine").map(words);
  expect(machines).toHaveLength(2);
  expect(machines[0]).toContain("Add higgsfield on Laptop");
  expect(machines[1]).toContain("Add higgsfield on Studio");
  expect(calls()).toEqual(["laptop:add:preview", "studio:add:preview"]);
  await act(() => button("Save on Laptop and Studio").props.onClick());
  expect(calls().slice(2)).toEqual(["laptop:add", "studio:add"]);
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "added",
  ]);
  expect(onChanged).toHaveBeenCalledOnce();
  // Claude Desktop cannot take a web address, so it was never sent.
  expect(state.apply.mock.calls[2]![0].input.tools).toEqual(["codex", "claude"]);
  const commands = rendered("sign-in-command").map(words);
  expect(commands).toHaveLength(4);
  expect(commands.filter((line) => line.includes("claude mcp login higgsfield"))).toHaveLength(2);
  expect(commands.filter((line) => line.includes("codex mcp login higgsfield"))).toHaveLength(2);
  expect(commands.filter((line) => line.includes("Studio"))).toHaveLength(2);
  await act(() => button("Undo: Studio").props.onClick());
  expect(state.apply).toHaveBeenLastCalledWith({
    environmentId: "studio",
    input: { action: "undo", changeId: "change-studio" },
  });
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "undone",
  ]);
  expect(button("Undo: Studio")).toBeUndefined();
  expect(button("Undo: Laptop")).toBeDefined();
  // No preview, write or undo ever reached the machines that could not be ticked.
  expect(calls().some((call) => /^(old|guest|away):/.test(call))).toBe(false);
  // The offline and no-write machines were not even read.
  expect(state.queried.toSorted()).toEqual(["old", "studio", "taken"]);
});

it("enables a disabled Copilot server only on the machine that reported it after add", async () => {
  const withCopilot = {
    ...base,
    otherTools: [{ tool: "copilot" as const, status: "read" as const, connections: [] }],
  };
  machine("studio")!.snapshot = withCopilot;
  await act(() => {
    renderer = create(
      <AddServerFlow
        environmentId={laptop}
        machine="Laptop"
        snapshot={withCopilot}
        existing={[]}
        onManage={vi.fn()}
        onChanged={onChanged}
        onByHand={onByHand}
      />,
    );
  });
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  state.apply
    .mockResolvedValueOnce({ _tag: "Success", value: { ...base, change: change("Laptop", "a") } })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: {
        ...base,
        change: change("Studio", "b"),
        otherTools: [
          {
            tool: "copilot",
            status: "read",
            connections: [
              {
                name: "higgsfield",
                id: "copilot:example",
                state: "disabled",
                transport: "http",
                copilotDisabled: true,
              },
            ],
          },
        ],
      },
    });
  await act(() => button("Save on Laptop and Studio").props.onClick());
  await act(() => button("Enable").props.onClick());
  expect(state.apply).toHaveBeenLastCalledWith({
    environmentId: "studio",
    input: { action: "enable", connectionId: "copilot:example", preview: true },
  });
});
it("needs all three rights on another machine: read, write and terminal", async () => {
  for (const scope of [
    AuthFilesystemReadScope,
    AuthFilesystemWriteScope,
    AuthTerminalOperateScope,
  ]) {
    state.queried = [];
    state.machines = state.machines.map((item) =>
      item.environmentId === "studio" ? { ...item, denied: [scope] } : item,
    );
    await render();
    await paste("https://mcp.higgsfield.ai/mcp");
    expect(box("Studio").props.disabled, scope).toBe(true);
    expect(text(), scope).toContain("This sign-in cannot change files on Studio");
    expect(state.queried, scope).not.toContain("studio");
    await act(() => renderer.unmount());
  }
  expect(state.apply).not.toHaveBeenCalled();
});

it("keeps a refused undo as Added and shows the machine's reason", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => button("Review").props.onClick());
  await act(() => button("Save on Laptop").props.onClick());
  state.apply.mockResolvedValueOnce({
    _tag: "Failure",
    cause: {
      _tag: "Fail",
      error: Object.assign(new Error("The backup is gone."), { code: "undo_unavailable" }),
    },
  });
  await act(() => button("Undo: Laptop").props.onClick());
  const row = rendered("add-result-machine")[0]!;
  expect(row.props["data-state"]).toBe("added");
  expect(words(row)).toContain("Laptop: The backup is gone.");
  expect(button("Undo: Laptop")).toBeDefined();
});

it("skips a machine that went offline between the review and Save, without calling it", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  state.machines = state.machines.map((item) =>
    item.environmentId === "studio" ? { ...item, connected: false } : item,
  );
  // The probe reports the change on the next render.
  await act(() => renderer.update(flow()));
  await act(() => button("Save on Laptop and Studio").props.onClick());
  expect(calls().filter((call) => call.startsWith("studio:"))).toEqual(["studio:add:preview"]);
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "skipped",
  ]);
  expect(words(rendered("add-result-machine")[1]!)).toContain("Studio is offline");
});

it("sends each machine the review it showed, so a file changed since is refused there", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  await act(() => button("Save on Laptop and Studio").props.onClick());
  expect(state.apply.mock.calls.slice(2).map(([call]) => call.input.review)).toEqual([
    "seen-Laptop",
    "seen-Studio",
  ]);
});

it("does not save on a machine whose review carries no receipt", async () => {
  const answer = state.apply.getMockImplementation()!;
  state.apply.mockImplementation(async (call: { environmentId: string }) => {
    const result = await answer(call as never);
    if (call.environmentId !== "studio" || result._tag !== "Success") return result;
    const { review: _none, ...change } = result.value.change;
    return { ...result, value: { ...result.value, change } };
  });
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  expect(text()).toContain("Update Persi on Studio to add servers from here.");
  await act(() => button("Save on Laptop").props.onClick());
  expect(calls().filter((call) => call.startsWith("studio:"))).toEqual(["studio:add:preview"]);
});

it("offers another review when a machine refused the save", async () => {
  const answer = state.apply.getMockImplementation()!;
  state.apply.mockImplementation(async (call: { input: { preview?: boolean } }) =>
    call.input.preview
      ? answer(call as never)
      : {
          _tag: "Failure",
          cause: { _tag: "Fail", error: Object.assign(new Error("changed"), { code: "changed" }) },
        },
  );
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => button("Review").props.onClick());
  await act(() => button("Save on Laptop").props.onClick());
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual(["failed"]);
  await act(() => button("Review").props.onClick());
  expect(calls().at(-1)).toBe("laptop:add:preview");
  expect(button("Save on Laptop")).toBeDefined();
});

it("reviews only the machine that failed again, and keeps the other machine's result and Undo", async () => {
  const answer = state.apply.getMockImplementation()!;
  let refuse = true;
  state.apply.mockImplementation(
    async (call: { environmentId: string; input: { preview?: boolean } }) =>
      call.environmentId === "studio" && !call.input.preview && refuse
        ? {
            _tag: "Failure",
            cause: {
              _tag: "Fail",
              error: Object.assign(new Error("changed"), { code: "changed" }),
            },
          }
        : answer(call as never),
  );
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  await act(() => button("Save on Laptop and Studio").props.onClick());
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "failed",
  ]);
  refuse = false;
  const before = calls().length;
  await act(() => button("Review").props.onClick());
  expect(calls().slice(before)).toEqual(["studio:add:preview"]);
  // Back returns to the results, never to a draft that Laptop already saved.
  await act(() => button("Back").props.onClick());
  expect(rendered("add-result-machine")).toHaveLength(2);
  expect(button("Undo: Laptop")).toBeDefined();
  await act(() => button("Review").props.onClick());
  expect(calls().slice(before)).toEqual(["studio:add:preview", "studio:add:preview"]);
  state.machines = state.machines.map((item) =>
    item.environmentId === "studio" ? { ...item, connected: false } : item,
  );
  await act(() => renderer.update(flow()));
  await act(() => button("Save on Studio").props.onClick());
  // Offline at the second save: still failed, still offered another review.
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "failed",
  ]);
  state.machines = state.machines.map((item) =>
    item.environmentId === "studio" ? { ...item, connected: true } : item,
  );
  await act(() => renderer.update(flow()));
  await act(() => button("Review").props.onClick());
  await act(() => button("Save on Studio").props.onClick());
  expect(calls().slice(before)).toEqual([
    "studio:add:preview",
    "studio:add:preview",
    "studio:add:preview",
    "studio:add",
  ]);
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "added",
  ]);
  expect(button("Undo: Laptop")).toBeDefined();
  expect(button("Undo: Studio")).toBeDefined();
});

it("shows a failed machine that went offline in the next review, without calling it", async () => {
  const answer = state.apply.getMockImplementation()!;
  state.apply.mockImplementation(
    async (call: { environmentId: string; input: { preview?: boolean } }) =>
      call.environmentId === "studio" && !call.input.preview
        ? {
            _tag: "Failure",
            cause: {
              _tag: "Fail",
              error: Object.assign(new Error("changed"), { code: "changed" }),
            },
          }
        : answer(call as never),
  );
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  await act(() => button("Save on Laptop and Studio").props.onClick());
  state.machines = state.machines.map((item) =>
    item.environmentId === "studio" ? { ...item, connected: false } : item,
  );
  await act(() => renderer.update(flow()));
  const before = calls().length;
  await act(() => button("Review").props.onClick());
  expect(calls()).toHaveLength(before);
  expect(text()).toContain("Studio is offline");
});

it("skips a machine that lost its rights while an earlier machine was saving", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  const answer = state.apply.getMockImplementation()!;
  state.apply.mockImplementation(
    async (call: { environmentId: string; input: { preview?: boolean } }) => {
      if (call.environmentId === laptop && !call.input.preview) {
        state.machines = state.machines.map((item) =>
          item.environmentId === "studio" ? { ...item, canChange: false } : item,
        );
        await act(() => renderer.update(flow()));
      }
      return answer(call as never);
    },
  );
  await act(() => button("Save on Laptop and Studio").props.onClick());
  expect(calls().filter((call) => call.startsWith("studio:"))).toEqual(["studio:add:preview"]);
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "skipped",
  ]);
});

it("matches a pasted catalog address with a trailing slash", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp/");
  // The catalog's own line shows only for a draft made from the catalog entry.
  const { SERVER_CATALOG } = await import("./serverCatalog");
  expect(text()).toContain(SERVER_CATALOG.find((entry) => entry.id === "higgsfield")!.line);
});

it("shows a refused machine in the review and skips it on Save", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Taken").props.onCheckedChange(true));
  await act(() => button("Review").props.onClick());
  expect(text()).toContain("Cannot be added on Taken");
  expect(text()).toContain("already has a server named higgsfield");
  await act(() => button("Save on Laptop").props.onClick());
  expect(calls()).toEqual(["laptop:add:preview", "taken:add:preview", "laptop:add"]);
  expect(rendered("add-result-machine").map((n) => n.props["data-state"])).toEqual([
    "added",
    "skipped",
  ]);
});

it("opens every new add with the other machines unticked", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  await act(() => box("Studio").props.onCheckedChange(true));
  await act(() => button("Cancel").props.onClick());
  await act(() => button("Add: Linear").props.onClick());
  expect(box("Studio").props.checked).toBe(false);
  expect(text()).toContain("On Laptop only.");
});

it("says which tools get a web address and why one cannot", async () => {
  await render();
  await paste("https://mcp.higgsfield.ai/mcp");
  expect(box("Codex").props.checked).toBe(true);
  expect(box("Claude Code").props.checked).toBe(true);
  expect(box("Claude Desktop").props.disabled).toBe(true);
  expect(box("Claude Desktop").props.checked).toBe(false);
  expect(byTestId("add-program-note")).toEqual([]);
});

it("says a program runs with the account's rights and masks its secrets", async () => {
  await render();
  await paste("API_KEY=abc npx -y docs-mcp");
  expect(words(rendered("add-kind")[0]!)).toBe("Program on this machine");
  expect(box("Claude Desktop").props.checked).toBe(true);
  const secret = renderer.root.find(
    (n) => n.type === "input" && n.props["aria-label"] === "API_KEY",
  );
  expect(secret.props.type).toBe("password");
  expect(secret.props.value).toBe("abc");
});

it("refuses what it cannot read with the reason and keeps the by-hand form one click away", async () => {
  await render();
  await paste("claude mcp add --client-id x a https://example.com/mcp");
  expect(text()).toContain("cannot carry the claude mcp add option --client-id");
  expect(rendered("add-summary")).toEqual([]);
  await act(() => button("Enter details by hand").props.onClick());
  expect(onByHand).toHaveBeenCalledOnce();
});

it("stops at a server that overlaps a built-in tool until Add anyway", async () => {
  await render();
  await paste("npx -y chrome-devtools-mcp@latest");
  expect(rendered("add-summary")).toEqual([]);
  await act(() => button("Add anyway").props.onClick());
  expect(rendered("add-summary")).toHaveLength(1);
});

it("marks a catalog server that is already on the machine and asks GitHub for its token", async () => {
  await render(["higgsfield"]);
  const entries = rendered("catalog-entry").map(words);
  expect(entries[0]).toContain("Higgsfield");
  expect(button("Add: Higgsfield")).toBeUndefined();
  expect(button("Manage: Higgsfield")).toBeDefined();
  expect(entries).toHaveLength(6);
  await act(() => button("Show all").props.onClick());
  expect(rendered("catalog-entry")).toHaveLength(7);
  await act(() => button("Add: GitHub").props.onClick());
  await act(() => button("Review").props.onClick());
  expect(text()).toContain("Fill in Authorization first.");
  expect(state.apply).not.toHaveBeenCalled();
});
