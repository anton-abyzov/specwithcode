// @vitest-environment jsdom
import { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { NativeConnectionsSnapshot, NativeTool } from "@specweave-studio/contracts";

import { useMcpSignIn } from "./McpSignIn";
import { checkTargets, linkParts, lookalikeHost, remoteServers } from "./mcpSignIn.logic";
import { serverListRows } from "./serverRows";

const state = vi.hoisted(() => ({
  supported: true,
  allowed: true,
  calls: [] as Array<{ command: string; request: unknown }>,
  replies: {} as Record<string, Array<unknown>>,
  opened: [] as string[],
  copied: [] as string[],
  server: undefined as unknown,
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.allowed }));
vi.mock("../../studio/mcpSignIn", () => ({
  useMcpSignInSupported: () => state.supported,
  mcpSignIn: {
    clearCopilotFailure: "clearCopilotFailure",
    check: "check",
    start: "start",
    status: "status",
    submit: "submit",
    cancel: "cancel",
  },
}));
const commands = new Map<string, (request: unknown) => Promise<unknown>>();
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => {
    let run = commands.get(command);
    if (!run) {
      run = async (request: unknown) => {
        state.calls.push({ command, request });
        const next = state.replies[command]?.shift();
        if (next instanceof Error) return { _tag: "Failure", error: next };
        // Like the machine: status repeats the last sign-in it knows of.
        const value = next ?? (command === "status" ? state.server : undefined);
        if (command !== "check" && value) state.server = value;
        return { _tag: "Success", value: value ?? flow({ phase: "idle", flowId: null }) };
      };
      commands.set(command, run);
    }
    return run;
  },
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  squashAtomCommandFailure: (failure: { error: unknown }) => failure.error,
}));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({
    shell: { openExternal: async (url: string) => void state.opened.push(url) },
  }),
}));
vi.mock("../../hooks/useCopyToClipboard", () => ({
  writeTextToClipboard: async (text: string) => void state.copied.push(text),
}));

const LINK = "https://auth.example/oauth/authorize?response_type=code&state=s1&client_id=c";
const flow = (patch: Record<string, unknown>) => ({
  flowId: "f1",
  phase: "starting",
  tool: "codex",
  name: "hf",
  link: null,
  failure: null,
  message: null,
  expiresAt: 600_000,
  ...patch,
});
const conn = (provider: "codex" | "claude", name: string, transport: string) => ({
  id: `${provider}-${name}`,
  name,
  provider,
  sourceId: `${provider}-user`,
  scope: "user",
  transport,
  state: "configured",
  shadowed: false,
});
const SNAPSHOT = {
  observedAt: "2026-11-28T00:00:00.000Z",
  sources: [],
  connections: [
    conn("codex", "hf", "http"),
    conn("claude", "hf", "http"),
    conn("codex", "local", "stdio"),
  ],
  plugins: [],
  truncated: false,
  runtime: "unverified",
  otherTools: [
    {
      tool: "gemini",
      status: "read",
      connections: [{ id: "g-hf", name: "hf", transport: "http", state: "configured" }],
    },
    {
      tool: "copilot",
      status: "read",
      connections: [{ id: "c-hf", name: "hf", transport: "http", state: "configured" }],
    },
  ],
} as unknown as NativeConnectionsSnapshot;
const TOOLS: ReadonlyArray<NativeTool> = ["codex", "claude", "gemini", "copilot"];

function Harness({ list = false, snapshot = SNAPSHOT } = {}) {
  const rows = useMemo(() => serverListRows(snapshot), [snapshot]);
  const view = useMcpSignIn({
    environmentId: "m1" as never,
    environmentLabel: "m1",
    rows,
    list,
  });
  return (
    <div>
      {view.bar}
      {list ? view.rowCheck("hf") : null}
      {["hf", "local"].flatMap((name) =>
        TOOLS.map((tool) => (
          <div key={`${name}-${tool}`} data-cell={`${name}:${tool}`}>
            {view.cell(name, tool)}
          </div>
        )),
      )}
    </div>
  );
}

let root: Root;
let container: HTMLDivElement;
const settle = () =>
  act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  });
const button = (label: string) => {
  const element = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Missing button ${label}: ${container.textContent}`);
  return element;
};
const cell = (key: string) => container.querySelector(`[data-cell="${key}"]`)?.textContent ?? "";
const mount = async () => {
  await act(async () => root.render(<Harness />));
  await settle();
};
const poll = async () => {
  await act(async () => vi.advanceTimersByTime(1_500));
  await settle();
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  Object.assign(state, {
    supported: true,
    allowed: true,
    calls: [],
    replies: {},
    opened: [],
    copied: [],
    server: undefined,
  });
  commands.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

it("lists only web-address servers, and only Claude Code and Codex are asked", () => {
  const servers = remoteServers(serverListRows(SNAPSHOT));
  expect([...(servers.get("codex") ?? [])]).toEqual(["hf"]);
  expect(checkTargets(servers)).toEqual([
    { tool: "claude", name: "hf" },
    { tool: "codex", name: "hf" },
  ]);
});

it("ignores remote declarations hidden by a disabled, invalid or local entry", async () => {
  const snapshot = {
    ...SNAPSHOT,
    connections: [
      { ...conn("claude", "hf", "http"), plugin: "Example" },
      { ...conn("claude", "hf", "http"), state: "disabled", parked: true },
      { ...conn("codex", "hf", "sse"), project: "other" },
      conn("codex", "hf", "stdio"),
      { ...conn("claude", "broken", "http"), state: "invalid" },
      { ...conn("claude", "broken", "http"), project: "other" },
      { ...conn("claude", "available", "http"), plugin: "Example" },
      conn("codex", "available", "stdio"),
    ],
  } as NativeConnectionsSnapshot;
  await act(async () => root.render(<Harness list snapshot={snapshot} />));
  expect(container.textContent).not.toContain("Check sign-in");
  expect(cell("hf:codex")).toBe("");
  expect(cell("hf:claude")).toBe("");
  expect(checkTargets(remoteServers(serverListRows(snapshot)))).toEqual([
    { tool: "claude", name: "available" },
  ]);
});

it("checks only the chosen row and drops stale status after a configuration refresh", async () => {
  const snapshot = {
    ...SNAPSHOT,
    connections: [
      ...SNAPSHOT.connections,
      conn("codex", "other", "http"),
      { ...conn("claude", "off", "http"), state: "disabled" },
    ],
  } as NativeConnectionsSnapshot;
  await act(async () => root.render(<Harness list snapshot={snapshot} />));
  expect(cell("hf:codex")).toContain("Not checked");
  expect(state.calls.some((c) => c.command === "check")).toBe(false);
  expect(remoteServers(serverListRows(snapshot)).get("claude")?.has("off")).toBe(false);
  state.replies.check = [
    {
      checkedAt: 1,
      entries: [
        { tool: "codex", name: "hf", state: "needs-sign-in" },
        { tool: "claude", name: "hf", state: "signed-in" },
      ],
    },
  ];
  await act(async () => button("Check sign-in").click());
  expect(state.calls.find((c) => c.command === "check")?.request).toMatchObject({
    input: {
      servers: [
        { tool: "claude", name: "hf" },
        { tool: "codex", name: "hf" },
      ],
    },
  });
  expect(cell("hf:claude")).toContain("Connected");
  expect(cell("hf:codex")).toContain("Sign-in needed");
  state.replies.start = [flow({ phase: "waiting", link: LINK })];
  await act(async () => button("Sign in").click());
  expect(document.activeElement).toBe(container.querySelector('[data-slot="mcp-sign-in-card"]'));
  expect(button("Open link")).toBeTruthy();
  expect(state.opened).toHaveLength(0);
  await act(async () => root.render(<Harness list />));
  expect(cell("hf:claude")).toContain("Not checked");
  expect(button("Cancel")).toBeTruthy();
});

it("checks on demand and shows each tool's state, with instructions for the others", async () => {
  await mount();
  expect(state.calls.some((c) => c.command === "check")).toBe(false);
  expect(cell("hf:codex")).toBe("");
  expect(cell("hf:gemini")).toContain("Not checked");
  expect(cell("local:codex")).toBe("");
  state.replies.check = [
    {
      checkedAt: 0,
      entries: [
        { tool: "codex", name: "hf", state: "needs-sign-in" },
        { tool: "claude", name: "hf", state: "signed-in" },
      ],
    },
  ];
  await act(async () => button("Check sign-in").click());
  await settle();
  expect(state.calls.find((c) => c.command === "check")?.request).toEqual({
    environmentId: "m1",
    input: {
      servers: [
        { tool: "claude", name: "hf" },
        { tool: "codex", name: "hf" },
      ],
    },
  });
  expect(cell("hf:codex")).toContain("Sign-in needed");
  expect(cell("hf:claude")).toContain("Connected");
  expect(cell("hf:claude")).not.toContain("Sign in");

  const copy = container.querySelector<HTMLButtonElement>(
    '[data-cell="hf:gemini"] button[aria-label^="Copy command"]',
  );
  await act(async () => copy?.click());
  await settle();
  expect(state.copied).toEqual(["/mcp auth hf"]);
  expect(cell("hf:copilot")).toContain("/mcp auth hf");
  expect(container.querySelector('[data-cell="hf:copilot"] button')).toBeNull();
});

it("takes the user to a delayed approval in the comparison view without opening a browser", async () => {
  await mount();
  state.replies.check = [
    { checkedAt: 0, entries: [{ tool: "codex", name: "hf", state: "needs-sign-in" }] },
  ];
  await act(async () => button("Check sign-in").click());
  state.replies.start = [flow({ phase: "starting" })];
  await act(async () => button("Sign in").click());
  const card = container.querySelector('[data-slot="mcp-sign-in-card"]');
  expect(document.activeElement).toBe(card);
  state.replies.status = [flow({ phase: "waiting", link: LINK })];
  await poll();
  expect(card?.contains(button("Open link"))).toBe(true);
  expect(state.opened).toEqual([]);
  button("Copy link").focus();
  await poll();
  expect(document.activeElement).toBe(button("Copy link"));
});

it("shows link readiness only for the active tool and lets the row return to the card after a refresh", async () => {
  await act(async () => root.render(<Harness list />));
  state.replies.check = [
    { checkedAt: 0, entries: [{ tool: "codex", name: "hf", state: "needs-sign-in" }] },
  ];
  await act(async () => button("Check sign-in").click());
  state.replies.start = [flow({ phase: "starting" })];
  await act(async () => button("Sign in").click());
  expect(cell("hf:codex")).toBe("Preparing link…");
  expect(container.textContent).not.toContain("Approval link ready");
  button("Cancel").focus();
  state.replies.status = [flow({ phase: "waiting", link: LINK })];
  await poll();
  expect(document.activeElement).toBe(button("Cancel"));
  const card = container.querySelector('[data-slot="mcp-sign-in-card"]');
  expect(card?.textContent).toContain("Approval link ready");
  await act(async () => root.render(<Harness list snapshot={{ ...SNAPSHOT }} />));
  expect(cell("hf:codex")).toContain("Approval link ready");
  expect(cell("hf:claude")).toBe("Not checked");
  await act(async () => button("Show link").click());
  expect(document.activeElement).toBe(card);
  expect(state.opened).toEqual([]);
  expect(state.calls.filter((c) => c.command === "start")).toHaveLength(1);
  state.replies.status = [flow({ phase: "verifying", link: LINK })];
  await poll();
  expect(cell("hf:codex")).not.toContain("Show link");
  expect(container.textContent).not.toContain("Approval link ready");
});

it("reveals an error if sign-in cannot start", async () => {
  await mount();
  state.replies.check = [
    { checkedAt: 0, entries: [{ tool: "codex", name: "hf", state: "needs-sign-in" }] },
  ];
  await act(async () => button("Check sign-in").click());
  state.replies.start = [new Error("Sign-in could not start.")];
  await act(async () => button("Sign in").click());
  expect(document.activeElement).toBe(container.querySelector('[role="alert"]'));
  expect(document.activeElement?.textContent).toContain("Sign-in could not start.");
});

it("runs the sign-in, shows the link, opens it only on click and sends the pasted address", async () => {
  await mount();
  state.replies.check = [
    { checkedAt: 0, entries: [{ tool: "codex", name: "hf", state: "needs-sign-in" }] },
    { checkedAt: 1, entries: [{ tool: "codex", name: "hf", state: "signed-in" }] },
  ];
  await act(async () => button("Check sign-in").click());
  await settle();

  state.replies.start = [flow({ phase: "starting" })];
  state.replies.status = [flow({ phase: "waiting", link: LINK })];
  await act(async () => button("Sign in").click());
  await settle();
  expect(state.calls.find((c) => c.command === "start")?.request).toEqual({
    environmentId: "m1",
    input: { tool: "codex", name: "hf" },
  });
  await poll();
  expect(container.querySelector("strong")?.textContent).toBe("auth.example");
  expect(state.opened).toEqual([]);
  await act(async () => button("Open link").click());
  await settle();
  expect(state.opened).toEqual([LINK]);

  const input = container.querySelector<HTMLInputElement>("input")!;
  expect(input.type).toBe("password");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, "http://localhost:1/callback?code=c&state=s1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  state.replies.submit = [flow({ phase: "waiting", link: LINK })];
  await act(async () => button("Send").click());
  await settle();
  expect(state.calls.find((c) => c.command === "submit")?.request).toEqual({
    environmentId: "m1",
    input: { flowId: "f1", redirectUrl: "http://localhost:1/callback?code=c&state=s1" },
  });

  state.replies.status = [flow({ phase: "succeeded", link: LINK })];
  await poll();
  expect(container.textContent).toContain("Codex on m1 is signed in to hf.");
  expect(state.calls.filter((c) => c.command === "check")).toHaveLength(2);
  expect(cell("hf:codex")).toContain("Signed in");
});

it("shows a sign-in another window started, and says when the machine stops answering", async () => {
  await mount();
  const focus = document.activeElement;
  expect(container.querySelector("strong")).toBeNull();
  state.replies.status = [flow({ phase: "waiting", link: LINK })];
  await act(async () => vi.advanceTimersByTime(10_000));
  await settle();
  expect(container.querySelector("strong")?.textContent).toBe("auth.example");
  expect(button("Cancel")).toBeTruthy();
  expect(document.activeElement).toBe(focus);

  state.replies.status = Array.from({ length: 5 }, () => new Error("offline"));
  for (let index = 0; index < 5; index += 1) await poll();
  expect(container.textContent).toContain(
    "m1 stopped answering. Check sign-in again when it is back.",
  );
  const before = state.calls.filter((c) => c.command === "status").length;
  await poll();
  expect(state.calls.filter((c) => c.command === "status")).toHaveLength(before);
});

it("clears the pasted address when the machine refuses it", async () => {
  await mount();
  state.replies.check = [
    { checkedAt: 0, entries: [{ tool: "codex", name: "hf", state: "needs-sign-in" }] },
  ];
  await act(async () => button("Check sign-in").click());
  await settle();
  state.replies.start = [flow({ phase: "waiting", link: LINK })];
  await act(async () => button("Sign in").click());
  await settle();
  const input = container.querySelector<HTMLInputElement>("input")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, "http://localhost:1/callback?code=c&state=wrong");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  state.replies.submit = [new Error("This sign-in is no longer waiting. Start again.")];
  await act(async () => button("Send").click());
  await settle();
  expect(container.textContent).toContain("This sign-in is no longer waiting. Start again.");
  expect(container.querySelector<HTMLInputElement>("input")!.value).toBe("");
});

it("alternates the tools so a long list in one never crowds out the other", () => {
  const many = new Map([
    ["claude", new Set(Array.from({ length: 70 }, (_, index) => `c${index}`))],
    ["codex", new Set(["x0"])],
  ]) as unknown as Parameters<typeof checkTargets>[0];
  const targets = checkTargets(many);
  expect(targets).toHaveLength(64);
  expect(targets.slice(0, 3)).toEqual([
    { tool: "claude", name: "c0" },
    { tool: "codex", name: "x0" },
    { tool: "claude", name: "c1" },
  ]);
});

it("never checks on its own for a sign-in that finished before this window opened", async () => {
  state.server = flow({ phase: "succeeded", link: LINK });
  await mount();
  await act(async () => vi.advanceTimersByTime(10_000));
  await settle();
  expect(state.calls.some((c) => c.command === "check")).toBe(false);
  expect(container.querySelector("strong")).toBeNull();
});

it("says so when the machine no longer has the sign-in this window shows", async () => {
  await mount();
  state.replies.start = [flow({ phase: "waiting", link: LINK })];
  state.server = flow({ phase: "waiting", link: LINK });
  state.replies.check = [
    { checkedAt: 0, entries: [{ tool: "codex", name: "hf", state: "needs-sign-in" }] },
  ];
  await act(async () => button("Check sign-in").click());
  await settle();
  await act(async () => button("Sign in").click());
  await settle();
  expect(container.querySelector("strong")?.textContent).toBe("auth.example");
  state.replies.status = [flow({ phase: "idle", flowId: null })];
  state.server = undefined;
  await poll();
  expect(container.textContent).toContain("The sign-in stopped on m1. Start again.");
  expect(container.querySelector("strong")).toBeNull();
});

it("shows why the check is not offered on an older machine or without the grant", async () => {
  state.supported = false;
  await mount();
  expect(container.textContent).toContain("Update Persi on m1 to check sign-in from here.");
  expect(container.textContent).not.toContain("Check sign-in");
  await act(async () => root.unmount());
  root = createRoot(container);
  state.supported = true;
  state.allowed = false;
  await mount();
  expect(container.textContent).toContain(
    "Checking sign-in needs permission to change settings on m1.",
  );
  expect(state.calls).toEqual([]);
});

it("hides the approval card and drops an unsent address when the grant is lost", async () => {
  state.server = flow({ phase: "waiting", link: LINK });
  const renderList = () => act(async () => root.render(<Harness list />));
  await renderList();
  const input = container.querySelector<HTMLInputElement>("input")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, "http://localhost:1/callback?code=unsent");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button("Send").disabled).toBe(false);
  state.allowed = false;
  await renderList();
  expect(container.querySelector('[data-slot="mcp-sign-in-card"]')).toBeNull();
  expect(container.textContent).not.toContain("auth.example");
  state.allowed = true;
  await renderList();
  expect(container.querySelector<HTMLInputElement>("input")!.value).toBe("");
  expect(state.calls.every(({ command }) => command === "status")).toBe(true);
});

it("highlights the link's host and warns about a lookalike", () => {
  expect(linkParts(LINK)).toEqual({
    before: "https://",
    host: "auth.example",
    after: "/oauth/authorize?response_type=code&state=s1&client_id=c",
  });
  expect(linkParts("http://auth.example/x")).toBeNull();
  expect(lookalikeHost("xn--hggsfield-x0a.ai")).toBe(true);
  expect(lookalikeHost("higgsfield.ai")).toBe(false);
});

it("shows the recorded Copilot reason and clears it only when the owner retries", async () => {
  state.server = flow({
    phase: "idle",
    flowId: null,
    canRetryCopilot: true,
    copilotFailures: [
      { homeId: "first", name: "hf", reason: "Cancelled by owner", failedAt: 1234 },
    ],
  });
  await mount();
  expect(cell("hf:copilot")).toContain("Sign-in did not finish");
  expect(cell("hf:copilot")).toContain("Cancelled by owner");
  expect(state.calls.map((c) => c.command)).toEqual(["status"]);
  await act(async () => button("Try again").click());
  expect(cell("hf:copilot")).toContain("/mcp auth hf");
  expect(state.calls.at(-1)).toEqual({
    command: "clearCopilotFailure",
    request: { environmentId: "m1", input: { name: "hf", homeId: "first" } },
  });
});

it("shows separate homes and withholds retry from a delegated settings session", async () => {
  state.server = flow({
    phase: "idle",
    flowId: null,
    canRetryCopilot: false,
    copilotFailures: [
      { name: "hf", homeId: "first", instanceId: "work", reason: "Denied", failedAt: 1234 },
      { name: "hf", homeId: "second", instanceId: "personal", reason: "Cancelled", failedAt: 1235 },
      {
        name: "extra",
        homeId: "second",
        instanceId: "personal",
        reason: "Expired",
        failedAt: 1236,
      },
    ],
  });
  await mount();
  expect(cell("hf:copilot")).toContain("work");
  expect(cell("hf:copilot")).toContain("personal");
  expect(container.textContent).toContain("extra");
  expect(container.textContent).not.toContain("Try again");
});

it("keeps displayed Copilot failure rows when a later poll omits the snapshot", async () => {
  state.server = flow({
    phase: "idle",
    flowId: null,
    canRetryCopilot: true,
    copilotFailures: [
      { homeId: "first", name: "hf", reason: "Cancelled by owner", failedAt: 1234 },
      { homeId: "second", name: "extra", reason: "Expired", failedAt: 1235 },
    ],
  });
  await mount();
  expect(cell("hf:copilot")).toContain("Cancelled by owner");
  expect(container.textContent).toContain("extra");
  expect(button("Try again")).toBeTruthy();

  state.replies.status = [flow({ phase: "idle", flowId: null })];
  await act(async () => vi.advanceTimersByTime(10_000));
  await settle();
  expect(cell("hf:copilot")).toContain("Cancelled by owner");
  expect(container.textContent).toContain("extra");
  expect(button("Try again")).toBeTruthy();

  state.replies.status = [
    flow({ phase: "idle", flowId: null, canRetryCopilot: true, copilotFailures: [] }),
  ];
  await act(async () => vi.advanceTimersByTime(10_000));
  await settle();
  expect(cell("hf:copilot")).toContain("/mcp auth hf");
  expect(container.textContent).not.toContain("extra");
});
