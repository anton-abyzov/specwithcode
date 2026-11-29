// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentId } from "@specweave-studio/contracts";

import { AccountConnectors } from "./AccountConnectors";
import { connectorSignInCommand, connectorStateLabel } from "./accountConnectors.logic";

const state = vi.hoisted(() => ({
  supported: true,
  allowed: true,
  requests: [] as unknown[],
  replies: [] as unknown[],
  copied: [] as string[],
}));
vi.mock("../../i18n", () => ({
  useTx: () => (text: string, values?: Record<string, string>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => values?.[key] ?? `{${key}}`),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.allowed }));
vi.mock("../../studio/mcpSignIn", () => ({
  useMcpAccountConnectorsSupported: () => state.supported,
  mcpSignIn: { accountConnectors: "accountConnectors" },
}));
const run = async (request: unknown) => {
  state.requests.push(request);
  const next = state.replies.shift();
  return next === "fail" ? { _tag: "Failure" } : { _tag: "Success", value: next };
};
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => run }));

const answer = (status: string, connectors: Array<Record<string, string>> = []) => ({
  status,
  checkedAt: Date.parse("2026-11-28T21:05:00Z"),
  connectors,
});
const CONNECTORS = [
  { name: "Example Images", address: "https://mcp.images.example", state: "connected" },
  { name: "Example Pay", address: "https://mcp.pay.example", state: "needs_sign_in" },
  { name: "Slow One", address: "https://slow.example", state: "failed" },
  { name: "Newer", address: "https://newer.example", state: "paused_by_admin" },
  { name: 'Odd "One"', address: "https://odd.example", state: "needs_sign_in" },
];

let host: HTMLDivElement;
let root: Root;
const text = () => host.textContent ?? "";
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name);
/** Opens the group and, as a person would, asks for the read. */
const mount = async (ask = true) => {
  await act(async () => {
    root.render(<AccountConnectors environmentId={"desk" as EnvironmentId} machine="Desk" />);
  });
  if (ask)
    await act(async () => {
      button("Check connectors")?.click();
    });
};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(state, { supported: true, allowed: true, requests: [], replies: [], copied: [] });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (value: string) => void state.copied.push(value) },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("connector words", () => {
  it("names each state, and a state it does not know as not checked", () => {
    expect(
      ["connected", "needs_sign_in", "failed", "unknown", "something_new"].map(connectorStateLabel),
    ).toEqual(["Connected", "Needs sign-in", "Not responding", "Not checked", "Not checked"]);
  });

  it("quotes the name as one argument and refuses a name a shell would change", () => {
    expect(connectorSignInCommand("Example Pay")).toBe(
      'claude mcp login "claude.ai Example Pay" --no-browser',
    );
    for (const name of [
      'a"b',
      "a'b",
      "a\\b",
      "a$b",
      "a`b",
      "a!b",
      "a%USERNAME%b",
      "a^b",
      "a\u0007b",
      "  ",
    ])
      expect(connectorSignInCommand(name)).toBeNull();
  });
});

describe("AccountConnectors", () => {
  it("asks the machine nothing until the person asks, and says what asking does", async () => {
    state.replies = [answer("read", CONNECTORS)];
    await mount(false);
    expect(state.requests).toEqual([]);
    expect(host.querySelector('[data-testid="connectors-note"]')?.textContent).toBe(
      "Checking asks Claude Code on Desk, which contacts each of its servers.",
    );
    expect(button("Check again")).toBeUndefined();
    await act(async () => {
      button("Check connectors")!.click();
    });
    expect(state.requests).toEqual([{ environmentId: "desk", input: {} }]);
    expect(host.querySelectorAll('[data-testid="account-connector"]')).toHaveLength(5);
  });

  it("waits to be asked again when the page turns to another machine", async () => {
    state.replies = [answer("read", CONNECTORS)];
    await mount();
    await act(async () => {
      root.render(<AccountConnectors environmentId={"other" as EnvironmentId} machine="Other" />);
    });
    expect(state.requests).toHaveLength(1);
    expect(host.querySelectorAll('[data-testid="account-connector"]')).toHaveLength(0);
    expect(button("Check connectors")).toBeDefined();
  });

  it("lists what Claude Code reported, read-only, with its source and time", async () => {
    state.replies = [answer("read", CONNECTORS)];
    await mount();
    expect(text()).toContain("From your claude.ai account (Desk)");
    // The rows stay folded under one line until asked for.
    const list = host.querySelector<HTMLDetailsElement>('[data-testid="connectors-list"]')!;
    expect(list.open).toBe(false);
    expect(list.querySelector("summary")?.textContent).toBe("Connectors: 5. Need sign-in: 2.");
    const rows = [...host.querySelectorAll('[data-testid="account-connector"]')];
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^Example ImagesConnectedhttps:\/\/mcp\.images\.example$/),
      expect.stringContaining("Example PayNeeds sign-in"),
      expect.stringContaining("Slow OneNot responding"),
      expect.stringContaining("NewerNot checked"),
      expect.stringContaining('Odd "One"Needs sign-in'),
    ]);
    expect(host.querySelector('[data-testid="connectors-source"]')?.textContent).toMatch(
      /^As reported by Claude Code on Desk, /,
    );
    // No switch, no tick and no Remove: only Check again and the two Copy buttons' worth.
    expect(host.querySelectorAll('[role="switch"], [role="checkbox"], input').length).toBe(0);
    expect([...host.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Check again",
      "Copy",
    ]);
    expect(state.requests).toEqual([{ environmentId: "desk", input: {} }]);
  });

  it("gives the sign-in command with Copy, or the /mcp line for a name it cannot quote", async () => {
    state.replies = [answer("read", CONNECTORS)];
    await mount();
    const steps = [...host.querySelectorAll('[data-testid="connector-sign-in"]')];
    expect(steps).toHaveLength(2);
    expect(steps[0]!.textContent).toContain(
      'claude mcp login "claude.ai Example Pay" --no-browser',
    );
    expect(steps[0]!.textContent).toContain("Run it in a terminal on Desk");
    expect(steps[1]!.textContent).toBe("Sign in onceSign in from Claude Code on Desk: /mcp");
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[aria-label="Copy command: Example Pay"]')!.click();
    });
    expect(state.copied).toEqual(['claude mcp login "claude.ai Example Pay" --no-browser']);
    expect(steps[0]!.textContent).toContain("Copied");
  });

  it("asks for a fresh read on Check again", async () => {
    state.replies = [answer("read", []), answer("read", CONNECTORS.slice(0, 1))];
    await mount();
    expect(text()).toContain("This claude.ai account has no connectors.");
    await act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === "Check again")!.click();
    });
    expect(state.requests[1]).toEqual({ environmentId: "desk", input: { fresh: true } });
    expect(host.querySelectorAll('[data-testid="account-connector"]')).toHaveLength(1);
  });

  it("says why there is no list", async () => {
    for (const [reply, words] of [
      [answer("unavailable"), "Claude Code on Desk did not answer."],
      [answer("signed_out"), "Claude Code on Desk is not signed in to claude.ai."],
      ["fail", "Claude Code on Desk did not answer."],
    ] as const) {
      state.replies = [reply];
      await mount();
      expect(host.querySelector('[data-testid="connectors-note"]')?.textContent).toBe(words);
      expect(host.querySelectorAll('[data-testid="account-connector"]')).toHaveLength(0);
      act(() => root.unmount());
      root = createRoot(host);
    }
  });

  it("asks nothing of a machine that cannot answer, and says to update it", async () => {
    state.supported = false;
    await mount();
    expect(text()).toContain("Update SpecWithCode on Desk to see its claude.ai connectors.");
    expect(state.requests).toEqual([]);
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it("drops one machine's rows when the page turns to a machine that cannot answer", async () => {
    state.replies = [answer("read", CONNECTORS)];
    await mount();
    expect(host.querySelectorAll('[data-testid="account-connector"]')).toHaveLength(5);
    state.supported = false;
    await act(async () => {
      root.render(<AccountConnectors environmentId={"old" as EnvironmentId} machine="Old" />);
    });
    expect(text()).toContain("From your claude.ai account (Old)");
    expect(text()).toContain("Update SpecWithCode on Old to see its claude.ai connectors.");
    expect(host.querySelectorAll('[data-testid="account-connector"]')).toHaveLength(0);
    expect(host.querySelector('[data-testid="connectors-list"]')).toBeNull();
  });

  it("asks nothing where the sign-in may not read", async () => {
    state.allowed = false;
    await mount();
    expect(text()).toContain("Your sign-in cannot read the tools on Desk.");
    expect(state.requests).toEqual([]);
  });
});
