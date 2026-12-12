import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const now = Date.parse("2026-12-11T18:00:00.000Z");
const checkedAt = "2026-12-11T17:58:00.000Z";
const sessionReset = "2026-12-11T20:00:00.000Z";
const weeklyReset = "2026-12-15T08:00:00.000Z";
const monthlyReset = "2027-01-01T00:00:00.000Z";

const state = vi.hoisted(() => ({
  refresh: vi.fn(() => Promise.resolve()),
  openExternal: vi.fn(() => Promise.resolve()),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));
vi.mock("../../state/server", () => ({
  EMPTY_SERVER_PROVIDERS: [],
  serverEnvironment: { refreshProviders: {} },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.refresh }));
vi.mock("../../providerInstances", () => ({
  deriveProviderInstanceEntries: () => [],
  applyProviderInstanceSettings: () => [],
}));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({ shell: { openExternal: state.openExternal } }),
}));
// The trigger's own element, with the hint's words beside it (no window here).
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render }: { render: ReactNode }) => <>{render}</>,
  TooltipPopup: ({ children }: { children: ReactNode }) => <i data-hint>{children}</i>,
}));
vi.mock("../chat/ProviderInstanceIcon", () => ({ ProviderInstanceIcon: () => null }));
vi.mock("./useScopedSettings", () => ({ useScopedSettings: () => ({}) }));
vi.mock("./settingsLayout", () => ({ useRelativeTimeTick: () => now }));
// The clock's own format is FallbackOrderList's to test; the card only places it.
vi.mock("./FallbackOrderList", () => ({ clock: (ms: number) => `T${ms}` }));

import { ModelProviderStrip } from "./ModelProviderStrip";

function provider(
  id: string,
  driver: string,
  displayName: string,
  usageLimits: ServerProviderUsageLimits | undefined,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    displayName,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    version: null,
    models: [],
    slashCommands: [],
    skills: [],
    ...(usageLimits === undefined ? {} : { usageLimits }),
    ...over,
  };
}

const copilotIcon = "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg";

/** The M5 shapes from the 1804 research, one per reading kind. */
const m5: ReadonlyArray<ServerProvider> = [
  provider("claudeAgent", "claudeAgent", "Claude", {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent: 40,
        resetsAt: sessionReset,
      },
      { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 77, resetsAt: weeklyReset },
    ],
  }),
  provider(
    "acpRegistry_github_copilot",
    "acpRegistry",
    "GitHub Copilot",
    {
      checkedAt,
      ordinaryUsageAllowed: true,
      windows: [
        {
          id: "premium_interactions",
          kind: "monthly",
          label: "Premium requests",
          usedPercent: 100,
          resetsAt: monthlyReset,
          used: 175000,
          limit: 175000,
          unit: "premium requests",
        },
      ],
    },
    { iconUrl: copilotIcon, auth: { status: "unknown" } },
  ),
  provider("antigravity", "antigravity", "Antigravity", {
    checkedAt,
    windows: [
      {
        id: "Gemini%20Pro/Weekly",
        kind: "weekly",
        label: "Gemini Pro: Weekly",
        usedPercent: 38,
        resetsAt: weeklyReset,
        modelScope: "Gemini Pro",
        modelIds: ["gemini-3-pro"],
      },
    ],
  }),
  provider(
    "claudeAgent_deepseek",
    "claudeAgent",
    "DeepSeek",
    {
      checkedAt,
      windows: [],
      deepSeekBalance: {
        isAvailable: true,
        balances: [
          { currency: "USD", total: "12.50", granted: "0", toppedUp: "12.50" },
          { currency: "CNY", total: "3.00", granted: "3.00", toppedUp: "0" },
        ],
      },
    },
    { openModelPreset: "deepseek", auth: { status: "authenticated", type: "apiKey" } },
  ),
  provider("codex", "codex", "Codex", {
    checkedAt,
    windows: [],
    externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com/codex/settings/usage" },
    unavailable: {
      reason: "unsupported",
      message: "Usage limits are not available for this sign-in.",
    },
  }),
  provider("acpRegistry_gemini", "acpRegistry", "Gemini CLI", undefined, {
    auth: { status: "unknown", type: "vertex-ai" },
  }),
  provider("muse", "muse", "Muse Code", undefined),
  provider("cursor", "cursor", "Cursor", {
    checkedAt,
    windows: [],
    unavailable: { reason: "probeFailed", message: "Cursor answered 502" },
  }),
];

let renderer: ReactTestRenderer | null = null;

function render(providers: ReadonlyArray<ServerProvider>) {
  const environment = {
    environmentId: "mac",
    serverConfig: { providers },
  } as unknown as Parameters<typeof ModelProviderStrip>[0]["environment"];
  act(() => {
    renderer = create(<ModelProviderStrip environment={environment} />);
  });
  return { environment, renderer: renderer! };
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");

function card(root: ReactTestRenderer, id: string): ReactTestInstance {
  return root.root.find((node) => node.props["data-overview-provider"] === id);
}

function usage(root: ReactTestRenderer, id: string): ReactTestInstance {
  return card(root, id).find((node) => typeof node.props["data-usage-kind"] === "string");
}

const readOnly = (node: ReactTestInstance) =>
  typeof node.props.className === "string" && node.props.className.split(" ").includes("sr-only");

/** The visible words, without the hover hints' or screen-reader-only text. */
const shownText = (node: ReactTestInstance | string): string =>
  typeof node === "string"
    ? node
    : node.props["data-hint"] || readOnly(node)
      ? ""
      : node.children.map(shownText).join("");

/** Words only a screen reader gets, outside the hover hints. */
const spoken = (node: ReactTestInstance) =>
  node
    .findAll((child) => readOnly(child) && child.parent?.props["data-hint"] === undefined)
    .map(textOf);

const hints = (node: ReactTestInstance) =>
  node.findAll((child) => child.props["data-hint"] === true).map(textOf);

beforeEach(() => {
  state.refresh.mockClear();
  state.openExternal.mockClear();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

describe("ModelProviderStrip", () => {
  it("words every reading kind and never says Usage unknown", () => {
    const { renderer: root } = render(m5);
    const line = (id: string) => shownText(usage(root, id));
    expect(usage(root, "claudeAgent").props["data-usage-kind"]).toBe("room");
    expect(line("claudeAgent")).toBe(`23% left · resets T${Date.parse(weeklyReset)}`);
    expect(
      card(root, "claudeAgent").find((node) => node.props.role === "img").props["aria-label"],
    ).toBe("77% used");
    expect(line("acpRegistry_github_copilot")).toBe(
      `Used up · resets T${Date.parse(monthlyReset)} · included models still run`,
    );
    expect(line("antigravity")).toBe(`Gemini Pro: 62% left · resets T${Date.parse(weeklyReset)}`);
    expect(line("claudeAgent_deepseek")).toBe("Per tokenBalance 12.50 USD, 3.00 CNY");
    expect(line("codex")).toContain("Not reported by Codex · with this sign-in");
    expect(line("acpRegistry_gemini")).toBe("Per tokenno plan limit to show");
    expect(line("muse")).toBe("Not reported by Muse Code");
    expect(line("cursor")).toBe("Could not read usage");
    expect(textOf(root.root)).not.toContain("Usage unknown");
  });

  it("says when a balance is too low to run or names no amount", () => {
    const deepSeek = (deepSeekBalance: ServerProviderUsageLimits["deepSeekBalance"]) =>
      provider(
        "claudeAgent_deepseek",
        "claudeAgent",
        "DeepSeek",
        { checkedAt, windows: [], deepSeekBalance },
        { openModelPreset: "deepseek", auth: { status: "authenticated", type: "apiKey" } },
      );
    const low = render([
      deepSeek({
        isAvailable: false,
        balances: [{ currency: "USD", total: "0.00", granted: "0", toppedUp: "0" }],
      }),
    ]).renderer;
    const lowLine = usage(low, "claudeAgent_deepseek");
    expect(shownText(lowLine)).toBe("Per tokenBalance 0.00 USD · too low to run");
    const words = lowLine.findAll(
      (node) => node.type === "span" && node.props.children === "Balance 0.00 USD · too low to run",
    );
    expect(words[0]?.props.className).toContain("text-warning-foreground");
    act(() => renderer?.unmount());
    const empty = render([deepSeek({ isAvailable: true, balances: [] })]).renderer;
    expect(shownText(usage(empty, "claudeAgent_deepseek"))).toBe("Per tokenBalance not reported");
  });

  it("puts the reason in the title and opens the vendor's usage page outside", () => {
    const { renderer: root } = render(m5);
    // The hint keeps the card's own words beside the reason, and the reason is read out.
    expect(hints(usage(root, "cursor"))).toEqual(["Could not read usageCursor answered 502"]);
    expect(spoken(usage(root, "cursor"))).toEqual([", Cursor answered 502"]);
    // A line with a reason opens it from the keyboard; one without stays out of the tab order.
    const focusable = (id: string) =>
      usage(root, id).findAll((node) => node.type === "span" && node.props.tabIndex === 0);
    expect(focusable("cursor")).toHaveLength(1);
    expect(focusable("cursor")[0]!.props.className).toContain("focus-visible:ring-2");
    expect(focusable("claudeAgent")).toHaveLength(0);
    expect(hints(usage(root, "codex"))[0]).toContain(
      "Usage limits are not available for this sign-in.",
    );
    const link = usage(root, "codex").findByType("a");
    expect(link.props.href).toBe("https://chatgpt.com/codex/settings/usage");
    expect(link.props.rel).toBe("noreferrer");
    expect(shownText(link)).toBe("Open usage page");
    // Every card has this link; its read-out name says whose page it is.
    expect(textOf(link)).toBe("Open usage page (Codex)");
    const preventDefault = vi.fn();
    act(() => link.props.onClick({ preventDefault }));
    expect(preventDefault).toHaveBeenCalled();
    expect(state.openExternal).toHaveBeenCalledWith("https://chatgpt.com/codex/settings/usage");
  });

  it("marks a per-token provider in every reading kind, never a subscription", () => {
    const apiKey = { auth: { status: "authenticated" as const, type: "apiKey" } };
    const window = (usedPercent: number) => ({
      checkedAt,
      windows: [
        {
          id: "five_hour",
          kind: "session" as const,
          label: "Session",
          usedPercent,
          resetsAt: sessionReset,
        },
      ],
    });
    const { renderer: root } = render([
      ...m5,
      provider(
        "claudeAgent_deepseek_failed",
        "claudeAgent",
        "DeepSeek 2",
        { checkedAt, windows: [], unavailable: { reason: "probeFailed", message: "HTTP 503" } },
        { openModelPreset: "deepseek", ...apiKey },
      ),
      provider("claudeAgent_key_room", "claudeAgent", "Claude key", window(30), apiKey),
      provider("claudeAgent_key_spent", "claudeAgent", "Claude key 2", window(100), apiKey),
    ]);
    const marked = (id: string) =>
      usage(root, id).findAll((node) => node.props["data-per-token"] === true).length;
    expect(usage(root, "claudeAgent_deepseek_failed").props["data-usage-kind"]).toBe(
      "check-failed",
    );
    expect(usage(root, "claudeAgent_key_room").props["data-usage-kind"]).toBe("room");
    expect(usage(root, "claudeAgent_key_spent").props["data-usage-kind"]).toBe("spent");
    for (const id of [
      "claudeAgent_deepseek_failed",
      "claudeAgent_key_room",
      "claudeAgent_key_spent",
      "claudeAgent_deepseek",
      "acpRegistry_gemini",
    ])
      expect(marked(id), id).toBe(1);
    expect(shownText(usage(root, "claudeAgent_deepseek_failed"))).toBe(
      "Per tokenCould not read usage",
    );
    expect(shownText(usage(root, "claudeAgent_key_spent"))).toBe(
      `Per tokenUsed up · resets T${Date.parse(sessionReset)}`,
    );
    for (const id of ["claudeAgent", "acpRegistry_github_copilot", "codex", "muse", "cursor"])
      expect(marked(id), id).toBe(0);
    // The mark says why on hover, from the keyboard too, and is read out.
    const room = usage(root, "claudeAgent_key_room");
    expect(hints(room)).toContain(
      "Per tokenBilled per use. Persi never picks this source by itself.",
    );
    expect(spoken(room)).toEqual([", Billed per use. Persi never picks this source by itself."]);
    expect(room.find((node) => node.props["data-per-token"] === true).props.tabIndex).toBe(0);
  });

  it("says why a no-reader card has no usage, and a server message wins", () => {
    const { renderer: root } = render(m5);
    expect(hints(usage(root, "muse"))).toEqual([
      "Not reported by Muse CodeMuse Code reports no plan usage to Persi",
    ]);
    expect(spoken(usage(root, "muse"))).toEqual([", Muse Code reports no plan usage to Persi"]);
    // A reason from the server replaces the generic hint.
    expect(hints(usage(root, "codex"))).toEqual([
      "Not reported by Codex · with this sign-inUsage limits are not available for this sign-in.",
    ]);
    expect(textOf(usage(root, "codex"))).not.toContain("reports no plan usage");
  });

  it("says Ready for an agent that cannot prove sign-in, Signed in once its account read", () => {
    const pi = provider("acpRegistry_pi", "acpRegistry", "Pi", undefined, {
      auth: { status: "unknown" },
    });
    const { renderer: root } = render([...m5, pi]);
    const word = (id: string) =>
      card(root, id).find((node) => typeof node.props["data-sign-in"] === "string");
    expect(textOf(word("acpRegistry_pi"))).toBe("Ready");
    expect(spoken(card(root, "acpRegistry_pi"))).toContain(", Pi does not report its sign-in");
    expect(textOf(word("acpRegistry_github_copilot"))).toBe("Signed in");
    // A ready agent still gets its usage line.
    expect(shownText(usage(root, "acpRegistry_pi"))).toBe("Not reported by Pi");
  });

  it("opens only a web page from a card, never another scheme", () => {
    const { renderer: root } = render([
      provider("codex", "codex", "Codex", {
        checkedAt,
        windows: [],
        externalUsage: { label: "ChatGPT usage", url: "javascript:alert(1)" },
        unavailable: { reason: "unsupported" },
      }),
    ]);
    expect(shownText(usage(root, "codex"))).toBe("Not reported by Codex · with this sign-in");
    expect(usage(root, "codex").findAllByType("a")).toHaveLength(0);
  });

  it("shows no usage line under Sign in needed, and usage for a card not ready yet", () => {
    const { renderer: root } = render([
      provider("claudeAgent", "claudeAgent", "Claude", undefined, {
        auth: { status: "unauthenticated" },
      }),
      provider("muse", "muse", "Muse Code", undefined, {
        status: "warning",
        auth: { status: "unknown" },
      }),
    ]);
    expect(textOf(card(root, "claudeAgent"))).toContain("Sign in needed");
    // Never "Not reported by Claude" under "Sign in needed": the card has no usage line.
    expect(
      card(root, "claudeAgent").findAll((node) => node.props["data-usage-kind"] !== undefined),
    ).toHaveLength(0);
    expect(textOf(card(root, "claudeAgent"))).not.toContain("Not reported");
    expect(shownText(usage(root, "muse"))).toBe("No usage reading yet");
    expect(textOf(card(root, "muse"))).toContain("Sign-in not checked yet");
  });

  it("asks each on-demand reader with nothing read once per mount", () => {
    const empty = (id: string) =>
      provider(id, "antigravity", id, { checkedAt, windows: [] }, { auth: { status: "unknown" } });
    const providers = [...m5, empty("antigravity_2"), empty("antigravity_3")];
    const { environment } = render(providers);
    expect(state.refresh).toHaveBeenCalledTimes(2);
    expect(state.refresh).toHaveBeenCalledWith({
      environmentId: "mac",
      input: { instanceId: "antigravity_2", fresh: true },
    });
    expect(state.refresh).toHaveBeenCalledWith({
      environmentId: "mac",
      input: { instanceId: "antigravity_3", fresh: true },
    });
    // A re-render with the read still empty asks nothing more.
    act(() => {
      renderer!.update(
        <ModelProviderStrip
          environment={{ ...environment, serverConfig: { providers: [...providers] } } as never}
        />,
      );
    });
    expect(state.refresh).toHaveBeenCalledTimes(2);
  });

  it("never asks a signed-out or failing on-demand reader", () => {
    const empty = (id: string, over: Partial<ServerProvider>) =>
      provider(id, "antigravity", id, { checkedAt, windows: [] }, over);
    render([
      empty("antigravity_out", { auth: { status: "unauthenticated" } }),
      empty("antigravity_error", { status: "error", auth: { status: "unknown" } }),
    ]);
    expect(state.refresh).not.toHaveBeenCalled();
  });
});
