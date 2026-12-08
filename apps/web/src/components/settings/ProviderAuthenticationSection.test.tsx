import type { ReactElement } from "react";
import {
  ProviderInstanceId,
  ProviderDriverKind,
  type ProviderAuthState,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { visitElements } from "../../test/reactElementTree";
import { reactHookHarness as hooks } from "../../test/reactHookHarness";

const effects = vi.hoisted(() => [] as Array<() => void>);
const state = vi.hoisted(() => ({
  auth: null as ProviderAuthState | null,
  queryError: null as string | null,
  command: vi.fn(),
  copy: vi.fn(),
  open: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
    useState: reactHookHarness.useState,
    useRef: reactHookHarness.useRef,
    useEffect: (effect: () => void) => void effects.push(effect),
  };
});
vi.mock("react/compiler-runtime", async () => {
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return { c: reactHookHarness.useMemoCache };
});
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: state.auth, error: state.queryError }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    providerAuthState: (target: unknown) => target,
    startProviderAuth: "start",
    respondProviderAuth: "respond",
    completeProviderAuth: "complete",
    cancelProviderAuth: "cancel",
    logoutProviderAuth: "logout",
    refreshProviders: "refresh",
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (target: unknown) => state.command(command, target),
}));
vi.mock("../../hooks/useCopyToClipboard", () => ({
  writeTextToClipboard: (...args: unknown[]) => state.copy(...args),
}));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({
    shell: { openExternal: state.open },
    dialogs: { confirm: state.confirm },
  }),
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: () => new Error("Sign-in failed"),
}));
vi.mock("./settingsLayout", () => ({ SettingsRow: () => null }));
import { CopilotSignInHints, type CopilotHostChoice } from "./CopilotSignInHints";
import {
  activeSignInMethod,
  ProviderAuthenticationSection,
  signInAccountName,
  signInMethodShortName,
} from "./ProviderAuthenticationSection";

const provider = {
  instanceId: ProviderInstanceId.make("copilot-m1"),
  driver: ProviderDriverKind.make("acpRegistry"),
  displayName: "GitHub Copilot",
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "unknown" },
  setup: { canAuthenticate: true, canInstall: false },
  checkedAt: "2026-10-14T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
} as ServerProvider;
function render(overrides: Partial<Parameters<typeof ProviderAuthenticationSection>[0]> = {}) {
  hooks.beginRender();
  effects.length = 0;
  return ProviderAuthenticationSection({
    environmentId: "m1" as never,
    environmentLabel: "M1",
    instanceId: "copilot-m1" as never,
    provider,
    readOnly: false,
    ...overrides,
  });
}
function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(" ");
  if (value && typeof value === "object" && "props" in value)
    return text((value as ReactElement<{ children: unknown }>).props.children);
  return "";
}
function button(tree: unknown, name: string) {
  return visitElements(
    tree,
    (element) =>
      typeof element.props.onClick === "function" &&
      (element.props["aria-label"] === name || text(element.props.children).trim() === name),
  );
}
function click(tree: unknown, name: string) {
  const element = button(tree, name);
  expect(element, name).not.toBeNull();
  (element!.props.onClick as () => void)();
}
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
beforeEach(() => {
  hooks.reset();
  state.command.mockReset().mockResolvedValue({ _tag: "Success" });
  state.copy.mockReset().mockResolvedValue(undefined);
  state.open.mockReset().mockResolvedValue(undefined);
  state.confirm.mockReset().mockResolvedValue(true);
  state.queryError = null;
  state.auth = {
    instanceId: provider.instanceId,
    phase: "waiting",
    flowId: "flow-m1",
    authorizationUrl: null,
    expiresAt: null,
    message: null,
    methods: [{ id: "github", name: "GitHub", type: "terminal", description: null }],
    interaction: {
      type: "terminal",
      id: "pty-m1",
      output: "Confirm native credential storage",
      deviceCode: { url: "https://github.com/login/device", userCode: "MONE-1111" },
    } as ProviderAuthState["interaction"],
  };
});

const runEffects = () => {
  for (const effect of effects.splice(0)) effect();
};

describe("after and during sign-in", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens the page once, only in the desktop window that started the sign-in", async () => {
    vi.stubGlobal("window", { desktopBridge: {} });
    const waiting = state.auth!;
    render();
    runEffects();
    expect(state.open).not.toHaveBeenCalled();

    state.auth = { ...waiting, phase: "idle", flowId: null, interaction: null };
    state.command.mockResolvedValue({ _tag: "Success", value: { flowId: "flow-m1" } });
    click(render(), "Check sign-in");
    for (let i = 0; i < 4; i += 1) await flush();
    state.auth = waiting;
    render();
    runEffects();
    render();
    runEffects();
    expect(state.open.mock.calls).toEqual([["https://github.com/login/device"]]);
  });

  it("never opens the page by itself in a browser", () => {
    vi.stubGlobal("window", {});
    render();
    runEffects();
    expect(state.open).not.toHaveBeenCalled();
  });

  it("opens the page for a sign-in this window started from outside the section", () => {
    vi.stubGlobal("window", { desktopBridge: {} });
    render({ autoStartedFlowId: "flow-m1" });
    runEffects();
    expect(state.open).toHaveBeenCalledTimes(1);
  });

  it("says why a check during a sign-in could not verify it", async () => {
    const message = "Copilot did not start.";
    const checked = { ...provider, auth: { status: "unknown" }, status: "warning", message };
    state.command.mockResolvedValue({ _tag: "Success", value: { providers: [checked] } });
    click(render(), "Check status");
    for (let i = 0; i < 4; i += 1) await flush();
    const tree = render() as ReactElement<{ status: unknown }>;
    expect(text(tree.props.status)).toContain("Checked: sign-in could not be verified.");
    expect(text(tree.props.status)).toContain(message);
    // A finished sign-in page is not a verified sign-in.
    state.auth = { ...state.auth!, phase: "succeeded", interaction: null };
    const later = render() as ReactElement<{ status: unknown }>;
    expect(text(later.props.status)).toContain("Checked: sign-in could not be verified.");
    expect(text(later.props.status)).not.toContain("Checked: signed in.");
  });

  it("says an agent that is not installed is not installed", async () => {
    state.auth = { ...state.auth!, phase: "idle", flowId: null, interaction: null };
    state.command.mockResolvedValue({
      _tag: "Success",
      value: { providers: [{ ...provider, installed: false }] },
    });
    const props = { provider: { ...provider, installed: false } as ServerProvider };
    click(render(props), "Check status");
    for (let i = 0; i < 4; i += 1) await flush();
    const tree = render(props) as ReactElement<{ status: unknown }>;
    expect(text(tree.props.status)).toContain("Not installed on M1 yet.");
  });

  it("reads the status again when a sign-in ends", async () => {
    vi.stubGlobal("window", {});
    render();
    runEffects();
    state.command.mockResolvedValue({ _tag: "Success", value: { providers: [] } });
    state.auth = { ...state.auth!, phase: "failed", interaction: null, message: "Expired" };
    render();
    runEffects();
    await flush();
    expect(state.command).toHaveBeenCalledWith("refresh", {
      environmentId: "m1",
      input: { instanceId: "copilot-m1", fresh: true },
    });
  });

  it.each([
    [{ status: "authenticated" }, "Success", "Checked: signed in."],
    [{ status: "unauthenticated" }, "Success", "Checked: not signed in yet."],
    [{ status: "unknown" }, "Success", "Checked: sign-in could not be verified."],
    [{ status: "unknown" }, "Success", "The check did not finish. Try again in a moment.", true],
    [{ status: "unknown" }, "Failure", "Could not check the sign-in. Try again."],
  ])(
    "always offers a check with a clear result: %j %s %s",
    async (auth, tag, message, probing = false) => {
      state.auth = { ...state.auth!, phase: "idle", flowId: null, interaction: null };
      state.command.mockResolvedValue({
        _tag: tag,
        value: { providers: [{ ...provider, auth, probing }] },
      });
      // The row itself still shows the older state; the answer is what the check returned.
      const props = { readOnly: true };
      click(render(props), "Check status");
      for (let i = 0; i < 4; i += 1) await flush();
      const tree = render(props) as ReactElement<{ status: unknown }>;
      expect(text(tree.props.status)).toContain(message);
    },
  );
});

describe("provider device consent", () => {
  it("only sends the chosen Copilot host when the server confirms owner access", async () => {
    state.auth = {
      ...state.auth!,
      phase: "idle",
      flowId: null,
      copilotExistingSignIns: { vscodeCopilot: false, ghAccounts: [] },
      copilotCanSelectHost: true,
    };
    const hostPicker = (tree: unknown) =>
      visitElements(tree, (element) => element.type === CopilotSignInHints);
    const pick = hostPicker(render())?.props.onHostChange as (choice: CopilotHostChoice) => void;
    pick({ choice: "other", typed: "company.ghe.com" });
    state.auth = { ...state.auth, copilotCanSelectHost: false };
    const remote = render();
    expect(hostPicker(remote)?.props.onHostChange).toBeUndefined();
    click(remote, "Check sign-in");
    await flush();
    expect(state.command).toHaveBeenCalledWith("start", {
      environmentId: "m1",
      input: { instanceId: "copilot-m1" },
    });
    state.auth = { ...state.auth, copilotCanSelectHost: true };
    click(render(), "Sign in");
    await flush();
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m1",
      input: { instanceId: "copilot-m1", host: "company.ghe.com" },
    });
  });

  it("opens only on an explicit controlling-client action and copies the code separately from the URL", async () => {
    const tree = render();
    expect(state.open).not.toHaveBeenCalled();
    expect(state.command).not.toHaveBeenCalled();
    expect(JSON.stringify(tree)).toContain("Device sign-in for M1");
    click(tree, "Copy code");
    click(tree, "Open browser");
    await flush();
    expect(state.copy).toHaveBeenCalledWith("MONE-1111", "Provider sign-in code");
    expect(state.open).toHaveBeenCalledWith("https://github.com/login/device");
    expect(state.command).not.toHaveBeenCalled();
  });

  it.each(["succeeded", "cancelled", "failed"] as const)(
    "hides stale code, URL and terminal in %s state",
    (phase) => {
      state.auth = { ...state.auth!, phase, authorizationUrl: "https://github.com/login/device" };
      const tree = render();
      expect(button(tree, "Open browser")).toBeNull();
      expect(button(tree, "Copy code")).toBeNull();
      expect(JSON.stringify(tree)).not.toContain("MONE-1111");
      expect(
        visitElements(tree, (element) => typeof element.props.onResponse === "function"),
      ).toBeNull();
    },
  );

  it("keeps cancellation and retry bound to the selected environment and instance", async () => {
    click(render(), "Cancel sign-in");
    await flush();
    expect(state.command).toHaveBeenCalledWith("cancel", {
      environmentId: "m1",
      input: { instanceId: "copilot-m1", flowId: "flow-m1" },
    });
    state.auth = {
      ...state.auth!,
      phase: "failed",
      message: "Device sign-in is unsupported. Update Copilot.",
    };
    click(render(), "Retry sign-in");
    await flush();
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m1",
      input: { instanceId: "copilot-m1" },
    });
  });

  it("does not show an old copy completion on a replacement flow", async () => {
    let finish!: () => void;
    state.copy.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    click(render(), "Copy code");
    state.auth = { ...state.auth!, flowId: "replacement-m1" };
    render();
    finish();
    await flush();
    expect(JSON.stringify(render())).not.toContain("Code copied");
  });

  it("keeps device actions disabled when settings are read-only or disconnected", () => {
    for (const disconnected of [false, true]) {
      state.queryError = disconnected ? "Environment disconnected" : null;
      const tree = render({ readOnly: !disconnected });
      for (const name of ["Open browser", "Copy sign-in link", "Copy code", "Cancel sign-in"])
        expect(button(tree, name)?.props.disabled).toBe(true);
    }
    expect(state.open).not.toHaveBeenCalled();
    expect(state.copy).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "refuses a sign-in link that is not a web address (consent required: %s)",
    async (requiresConsent) => {
      const pendingTab = { opener: {}, location: { href: "" }, close: vi.fn() };
      const open = vi.fn().mockReturnValue(pendingTab);
      vi.stubGlobal("window", { open });
      try {
        state.auth = {
          ...state.auth!,
          interaction: {
            type: "browser",
            id: "browser-m1",
            url: "javascript:alert(document.domain)",
            requiresConsent,
          },
        };
        click(render(), "Open browser");
        await flush();
        expect(pendingTab.location.href).toBe("");
        expect(state.open).not.toHaveBeenCalled();
        expect(state.command).not.toHaveBeenCalled();
        expect(JSON.stringify(render())).toContain("not a web address");
        click(render(), "Copy sign-in link");
        await flush();
        expect(state.copy).not.toHaveBeenCalled();
        expect(state.command).not.toHaveBeenCalled();
        expect(JSON.stringify(render())).toContain("so it was not copied");
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("names the GitHub login the instance is signed in as", () => {
    state.auth = { ...state.auth!, phase: "succeeded", interaction: null };
    const tree = render({
      provider: { ...provider, auth: { status: "authenticated", login: "work-account" } },
    }) as ReactElement<{ description: unknown }>;
    expect(text(tree.props.description).replace(/\s+/g, " ")).toContain(
      "Signed in as work-account",
    );
    expect(button(tree, "Change account")).not.toBeNull();
  });
});

describe("sign-in states on a remote machine", () => {
  const remote = { environmentId: "m3" as never, environmentLabel: "m3" };
  const idle = (patch: Partial<ProviderAuthState> = {}): ProviderAuthState => ({
    instanceId: provider.instanceId,
    phase: "idle",
    flowId: null,
    authorizationUrl: null,
    expiresAt: null,
    message: null,
    methods: [
      { id: "oauth-personal", name: "Log in with Google", type: "agent", description: null },
    ],
    ...patch,
  });
  const row = (tree: unknown) => {
    const props = (tree as ReactElement<Record<string, unknown>>).props;
    return { description: text(props.description), status: text(props.status) };
  };
  const hints = (tree: unknown) =>
    visitElements(tree, (element) => "found" in element.props)!.props.found;
  const existing = { vscodeCopilot: false, ghAccounts: [{ host: "github.com", account: "sam" }] };

  it("names the credential a signed-in provider runs on", () => {
    state.auth = idle({ copilotExistingSignIns: existing });
    const tree = render({
      ...remote,
      provider: {
        ...provider,
        auth: { status: "authenticated", label: "Gemini API key (saved in Gemini CLI)" },
      },
    });
    expect(row(tree).description).toBe("Signed in with Gemini API key (saved in Gemini CLI).");
  });

  it("shows a provider already verified on that machine as signed in, with no sign-in to do", () => {
    state.auth = idle({ copilotExistingSignIns: existing });
    const tree = render({
      ...remote,
      provider: { ...provider, auth: { status: "authenticated" } },
    });
    expect(row(tree)).toEqual({ description: "Signed in.", status: "" });
    expect(button(tree, "Sign in")).toBeNull();
    expect(button(tree, "Retry sign-in")).toBeNull();
    expect(button(tree, "Change account")).not.toBeNull();
    expect(hints(tree)).toBeUndefined();
    expect(state.command).not.toHaveBeenCalled();
  });

  it("clears the earlier failure when the sign-in is verified afterwards", () => {
    state.auth = idle({ phase: "failed", message: "The ACP agent could not complete sign-in." });
    const before = render(remote);
    expect(row(before).status).toBe("The ACP agent could not complete sign-in.");
    expect(button(before, "Retry sign-in")).not.toBeNull();
    const after = render({
      ...remote,
      provider: { ...provider, auth: { status: "authenticated" } },
    });
    expect(row(after)).toEqual({ description: "Signed in.", status: "" });
    expect(button(after, "Retry sign-in")).toBeNull();
  });

  it("keeps the reason when an account change fails on a signed-in provider", async () => {
    const signedIn = { ...remote, provider: { ...provider, auth: { status: "authenticated" } } };
    state.auth = idle();
    state.command.mockResolvedValue({ _tag: "Success", value: { flowId: "flow-change" } });
    click(render(signedIn as never), "Change account");
    await flush();
    const failed = (flowId: string) =>
      idle({ phase: "failed", flowId: flowId as never, message: "Copilot did not accept it." });
    state.auth = failed("flow-change");
    const tree = render(signedIn as never);
    expect(row(tree)).toEqual({ description: "Signed in.", status: "Copilot did not accept it." });
    expect(button(tree, "Change account")).not.toBeNull();
    // Another flow's failure (started elsewhere, or before this sign-in) is not this change's.
    state.auth = failed("flow-elsewhere");
    expect(row(render(signedIn as never)).status).toBe("");
  });

  it("does not take a sign-in started while signed out for an account change", async () => {
    state.auth = idle();
    state.command.mockResolvedValue({ _tag: "Success", value: { flowId: "flow-first" } });
    click(render(remote), "Check Google sign-in");
    await flush();
    state.auth = idle({ phase: "failed", flowId: "flow-first" as never, message: "Old failure." });
    const later = render({
      ...remote,
      provider: { ...provider, auth: { status: "authenticated" } },
    });
    expect(row(later)).toEqual({ description: "Signed in.", status: "" });
  });

  it("says unknown or not installed before anything about sign-in methods", () => {
    const noSignIn = { ...provider, setup: { canAuthenticate: false, canInstall: false } };
    state.auth = idle({ methods: [] });
    state.queryError = "m3 is not connected.";
    const unread = row(render({ ...remote, provider: noSignIn }));
    expect(unread.description).toBe("Could not read the sign-in state on m3.");
    state.queryError = null;
    // The driver reports no in-app sign-in for a program that is not there.
    const missing = render({ ...remote, provider: { ...noSignIn, installed: false } });
    expect(row(missing).description).toBe("Not installed on m3 yet.");
    expect(JSON.stringify(missing)).not.toContain("No in-app sign-in advertised");
    // Installed, with no sign-in of its own, keeps the docs wording.
    expect(row(render({ ...remote, provider: noSignIn })).description).toBe(
      "No in-app sign-in advertised. Follow the provider's docs to finish setup.",
    );
  });

  it("never says installed above a failure that says the program is missing", () => {
    state.auth = idle({
      phase: "failed",
      message: "Copilot CLI is not installed or not prepared on this machine.",
      retryable: false,
    });
    const tree = render({ ...remote, provider: { ...provider, installed: false } });
    expect(row(tree)).toEqual({
      description: "Not installed on m3 yet.",
      status: "Copilot CLI is not installed or not prepared on this machine.",
    });
  });

  it("keeps Check again when the failed attempt listed no sign-in methods", () => {
    state.auth = idle({
      phase: "failed",
      methods: [],
      message: "Prepare this ACP agent before signing in.",
      retryable: false,
    });
    const tree = render(remote);
    expect(button(tree, "Check again")).not.toBeNull();
    expect(row(tree).description).toBe("Installed on m3. Not signed in yet.");
  });

  it("says installed, not signed in, for a provider that only has its program on that machine", () => {
    state.auth = idle({ copilotExistingSignIns: existing });
    const unverified = render(remote);
    expect(row(unverified).description).toBe("Installed on m3. Sign-in not verified yet.");
    expect(button(unverified, "Check Google sign-in")).not.toBeNull();
    expect(hints(unverified)).toEqual(existing);
    const signedOut = render({
      ...remote,
      provider: { ...provider, auth: { status: "unauthenticated" } },
    });
    expect(row(signedOut).description).toBe("Installed on m3. Not signed in yet.");
    expect(JSON.stringify(signedOut)).not.toContain("Signed in.");
    // A finished browser page alone changes nothing: no flow succeeded.
    state.auth = idle({ authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth" });
    expect(row(render(remote)).description).toBe("Installed on m3. Sign-in not verified yet.");
  });

  const settle = () => {
    vi.stubGlobal("window", {});
    try {
      runEffects();
    } finally {
      vi.unstubAllGlobals();
    }
  };
  const antigravity = {
    ...provider,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Google Antigravity",
  } as ServerProvider;

  it("ends the check when its flow disappears or the machine is unreachable", async () => {
    const view = () => render({ ...remote, provider: antigravity });
    state.auth = idle();
    state.command.mockResolvedValue({
      _tag: "Success",
      value: { flowId: "flow-agy", providers: [] },
    });
    click(view(), "Check Google sign-in");
    await flush();
    state.auth = idle({ phase: "starting", flowId: "flow-agy" as never });
    view();
    settle();
    expect(row(view()).description).toBe("Checking your Google sign-in on m3…");
    // Unreachable: the error shows, not the check.
    state.queryError = "m3 is not connected.";
    expect(row(view()).description).not.toBe("Checking your Google sign-in on m3…");
    state.queryError = null;
    // The server restarted: the flow is gone, so the check ends.
    state.auth = idle();
    view();
    settle();
    // The ended flow reads the status again (Check status shows Checking… until then).
    await flush();
    const after = view();
    expect(button(after, "Checking…")).toBeNull();
    expect(button(after, "Check Google sign-in")).not.toBeNull();
  });

  it("checks an unchecked Google account instead of promising a sign-in page", async () => {
    const view = (patch: Partial<ServerProvider> = {}) =>
      render({ ...remote, provider: { ...antigravity, ...patch } as ServerProvider });
    state.auth = idle();
    let finish!: (value: unknown) => void;
    state.command.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const unchecked = view();
    expect(button(unchecked, "Sign in")).toBeNull();
    click(unchecked, "Check Google sign-in");
    const checkingRow = "Checking your Google sign-in on m3…";
    const sent = view();
    expect(button(sent, "Checking…")?.props["aria-busy"]).toBe(true);
    expect(row(sent).description).toBe(checkingRow);
    // The server answers at once; its first state may not have arrived yet.
    finish({ _tag: "Success", value: { flowId: "flow-agy", providers: [] } });
    await flush();
    const answered = view();
    expect(button(answered, "Checking…")?.props.disabled).toBe(true);
    expect(row(answered).description).toBe(checkingRow);
    // The runtime takes about 16 s to start, and signs in with no page.
    state.auth = idle({ phase: "starting", flowId: "flow-agy" as never });
    expect(row(view()).description).toBe(checkingRow);
    settle();
    state.auth = idle({ phase: "verifying", flowId: "flow-agy" as never });
    expect(row(view()).description).toBe(checkingRow);
    state.auth = idle({ phase: "succeeded", flowId: "flow-agy" as never });
    const signedIn = view({ auth: { status: "authenticated", login: "anton@example.com" } });
    expect(row(signedIn).description.replace(/\s+/g, " ")).toContain(
      "Signed in as anton@example.com",
    );
    // A failed check says so, and offers a retry.
    state.auth = idle({ phase: "failed", flowId: "flow-agy" as never, message: "No account." });
    view();
    settle();
    const failed = view();
    expect(row(failed).status).toBe("No account.");
    expect(button(failed, "Retry sign-in")).not.toBeNull();
    // A confirmed signed-out account keeps Sign in.
    state.auth = idle();
    const signedOut = view({ auth: { status: "unauthenticated" } });
    expect(button(signedOut, "Sign in")).not.toBeNull();
    expect(button(signedOut, "Check Google sign-in")).toBeNull();
  });

  it("names the account to check from the sign-in method, else says sign-in", () => {
    const named = (name: string) => signInAccountName("acpRegistry", { name });
    expect(signInAccountName("codex", undefined)).toBe("ChatGPT");
    expect(named("Sign in with Cursor")).toBe("Cursor");
    expect(named("Log in with Google.")).toBe("Google");
    expect(named("Log in with Copilot CLI")).toBe("Copilot CLI");
    for (const name of ["Browser", "oauth-personal", "Sign in to continue", "Use environment"])
      expect(named(name)).toBeNull();
    state.auth = idle({
      methods: [{ id: "env", name: "Use environment", type: "credentials", description: null }],
    });
    expect(button(render(remote), "Check sign-in")).not.toBeNull();
  });

  it("keeps Sign in when the picked method asks for credentials", () => {
    state.auth = idle({
      methods: [
        { id: "oauth", name: "Log in with Google", type: "agent", description: null },
        { id: "key", name: "API key", type: "credentials", description: null },
      ],
    });
    const picker = visitElements(
      render(remote),
      (element) => typeof element.props.onValueChange === "function",
    );
    (picker!.props.onValueChange as (value: string) => void)("key");
    const tree = render(remote);
    expect(button(tree, "Sign in with API key")).not.toBeNull();
    expect(button(tree, "Check Google sign-in")).toBeNull();
  });

  it("names a state it could not read, and a program that is not there", () => {
    state.auth = idle();
    state.queryError = "m3 is not connected.";
    const unread = render(remote);
    expect(row(unread).description).toBe("Could not read the sign-in state on m3.");
    // No dead Sign in beside the error: Check status asks again.
    expect(button(unread, "Sign in")).toBeNull();
    expect(button(unread, "Check status")?.props.disabled).toBe(false);
    state.queryError = null;
    const missing = render({ ...remote, provider: { ...provider, installed: false } });
    expect(row(missing).description).toBe("Not installed on m3 yet.");
  });

  it("offers Check again when only an install or update can fix the failure", async () => {
    state.auth = idle({
      phase: "failed",
      message: "Copilot CLI 1.0.94 is too old: sign-in needs Copilot CLI 1.0.95 or newer.",
      retryable: false,
    });
    const tree = render(remote);
    expect(button(tree, "Retry sign-in")).toBeNull();
    click(tree, "Check again");
    await flush();
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m3",
      input: { instanceId: "copilot-m1" },
    });
  });
});

describe("an account the provider refuses", () => {
  const refusedProvider = {
    ...provider,
    instanceId: ProviderInstanceId.make("gemini-m1"),
    displayName: "Gemini CLI",
    auth: { status: "unauthenticated", refusal: "personal_account_unsupported" },
  } as ServerProvider;
  const refusedAuth = (): ProviderAuthState => ({
    instanceId: refusedProvider.instanceId,
    phase: "failed",
    flowId: null,
    authorizationUrl: null,
    expiresAt: null,
    message: "Google accepted the sign-in, but no longer serves Gemini CLI.",
    retryable: false,
    refusal: "personal_account_unsupported",
    methods: [
      { id: "oauth-personal", name: "Log in with Google", type: "agent", description: null },
      { id: "env-config", name: "Use environment", type: "credentials", description: null },
      { id: "gemini-api-key", name: "Gemini API key", type: "credentials", description: null },
      { id: "vertex-ai", name: "Vertex AI", type: "agent", description: null },
    ],
  });
  const renderRefused = () =>
    render({ instanceId: refusedProvider.instanceId, provider: refusedProvider });

  it("offers the API-key method instead of a retry that cannot work", async () => {
    state.auth = refusedAuth();
    const tree = renderRefused();
    expect(button(tree, "Retry sign-in")).toBeNull();
    expect(button(tree, "Check again")).toBeNull();
    click(tree, "Use an API key");
    await flush();
    // The method that names an API key, never the environment-variable one listed first.
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m1",
      input: { instanceId: "gemini-m1", methodId: "gemini-api-key" },
    });
  });

  it("still signs in with another method picked from the list", async () => {
    state.auth = refusedAuth();
    const picker = visitElements(
      renderRefused(),
      (element) => typeof element.props.onValueChange === "function",
    );
    expect(picker).not.toBeNull();
    (picker!.props.onValueChange as (value: string) => void)("vertex-ai");
    const tree = renderRefused();
    expect(button(tree, "Use an API key")).toBeNull();
    click(tree, "Sign in with Vertex AI");
    await flush();
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m1",
      input: { instanceId: "gemini-m1", methodId: "vertex-ai" },
    });
  });

  it("keeps the refused actions after a sign-in started on the refused method", async () => {
    state.auth = { ...refusedAuth(), phase: "idle" };
    const picker = visitElements(
      renderRefused(),
      (element) => typeof element.props.onValueChange === "function",
    );
    (picker!.props.onValueChange as (value: string) => void)("oauth-personal");
    click(renderRefused(), "Sign in with Google");
    await flush();
    state.auth = refusedAuth();
    const tree = renderRefused();
    expect(button(tree, "Use an API key")).not.toBeNull();
    expect(button(tree, "Sign in")).toBeNull();
    expect(button(tree, "Sign in with Google")).toBeNull();
  });

  it("shows the refused actions when the status check alone found the refusal", () => {
    state.auth = { ...refusedAuth(), phase: "idle", methods: [], refusal: undefined };
    delete (state.auth as { refusal?: unknown }).refusal;
    const tree = render({
      instanceId: refusedProvider.instanceId,
      provider: {
        ...refusedProvider,
        setup: { ...refusedProvider.setup!, documentationUrl: "https://example.com/docs" },
      } as ServerProvider,
    });
    expect(button(tree, "Retry sign-in")).toBeNull();
    expect(JSON.stringify(tree)).not.toContain("https://example.com/docs");
  });
});

describe("sign-in method, action and target", () => {
  const geminiMethods = [
    { id: "oauth-personal", name: "Log in with Google", type: "agent", description: null },
    { id: "gemini-api-key", name: "Use Gemini API key", type: "credentials", description: null },
    { id: "vertex-ai", name: "Vertex AI", type: "agent", description: null },
  ] as const;
  const gemini = {
    ...provider,
    instanceId: ProviderInstanceId.make("gemini-m3"),
    displayName: "Gemini CLI",
    auth: { status: "authenticated", label: "Vertex AI" },
  } as ServerProvider;
  const idle = (patch: Partial<ProviderAuthState> = {}): ProviderAuthState => ({
    instanceId: gemini.instanceId,
    phase: "idle",
    flowId: null,
    authorizationUrl: null,
    expiresAt: null,
    message: null,
    methods: [...geminiMethods],
    ...patch,
  });
  const view = (patch: Partial<ServerProvider> = {}) =>
    render({
      environmentId: "m3" as never,
      environmentLabel: "m3",
      instanceId: gemini.instanceId,
      provider: { ...gemini, ...patch } as ServerProvider,
    });
  const picker = (tree: unknown) =>
    visitElements(tree, (element) => typeof element.props.onValueChange === "function");
  const pick = (id: string) => (picker(view())!.props.onValueChange as (value: string) => void)(id);
  const target = (tree: unknown) => {
    const element = visitElements(tree, (candidate) => "data-sign-in-target" in candidate.props);
    return element ? text(element.props.children) : null;
  };

  it("names the method from its label, and the active one only when it is certain", () => {
    expect(signInMethodShortName("Log in with Google.")).toBe("Google");
    expect(signInMethodShortName("Use Gemini API key")).toBe("Gemini API key");
    expect(signInMethodShortName("Vertex AI")).toBe("Vertex AI");
    expect(signInMethodShortName("Sign in to continue")).toBe("Sign in to continue");
    const active = (auth: { type?: string; label?: string }) =>
      activeSignInMethod(auth, geminiMethods)?.id;
    expect(active({ label: "Vertex AI" })).toBe("vertex-ai");
    expect(active({ label: "Gemini API key (saved in Gemini CLI)" })).toBe("gemini-api-key");
    expect(active({ label: "Sign in with Google." })).toBe("oauth-personal");
    // The saved method id wins over a label that names no listed method.
    expect(active({ type: "vertex-ai", label: "AI API Gateway" })).toBe("vertex-ai");
    expect(active({ type: "agent", label: "AI API Gateway" })).toBeUndefined();
    expect(active({})).toBeUndefined();
    expect(active({ label: "Google Cloud default credentials" })).toBeUndefined();
  });

  it("shows the active method and says what Change account does on that machine", () => {
    state.auth = idle();
    const tree = view();
    expect(text((tree as ReactElement<{ description: unknown }>).props.description)).toBe(
      "Signed in with Vertex AI.",
    );
    expect(JSON.stringify(picker(tree)!.props.children)).toContain("Vertex AI (current)");
    expect(button(tree, "Change account")).not.toBeNull();
    expect(target(tree)).toBe(
      "Change account starts Gemini CLI's default sign-in on m3. Pick a method to choose another.",
    );
  });

  it("starts exactly the picked method on the selected machine", async () => {
    state.auth = idle();
    pick("oauth-personal");
    const tree = view();
    expect(button(tree, "Change account")).toBeNull();
    expect(target(tree)).toBe("Starts Log in with Google sign-in for Gemini CLI on m3.");
    click(tree, "Switch to Google");
    await flush();
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m3",
      input: { instanceId: "gemini-m3", methodId: "oauth-personal" },
    });
    // Picking the method already in use signs in with it again.
    pick("vertex-ai");
    const again = view();
    expect(target(again)).toBe("Starts Vertex AI sign-in for Gemini CLI on m3.");
    click(again, "Sign in again with Vertex AI");
    await flush();
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m3",
      input: { instanceId: "gemini-m3", methodId: "vertex-ai" },
    });
  });

  it("names the default and unchecked actions without choosing a method or claiming success", async () => {
    state.auth = idle();
    const signedOut = view({ auth: { status: "unauthenticated" } });
    expect(target(signedOut)).toBe("Uses Gemini CLI's default sign-in method on m3.");
    click(signedOut, "Sign in");
    await flush();
    // The default sends no method: the provider, not the app, picks it.
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m3",
      input: { instanceId: "gemini-m3" },
    });
    const unchecked = view({ auth: { status: "unknown" } });
    expect(target(unchecked)).toBe("Checks whether Gemini CLI is already signed in on m3.");
    expect(target(unchecked)).not.toMatch(/signed in with|project/iu);
    // A provider with one method and no account to change gets no extra line.
    state.auth = idle({ methods: [geminiMethods[0]] });
    expect(target(view({ auth: { status: "unauthenticated" } }))).toBeNull();
    // No line while a sign-in runs, or when the state could not be read.
    state.auth = idle({ phase: "waiting", flowId: "flow-m3" as never });
    expect(target(view())).toBeNull();
    state.auth = idle();
    state.queryError = "Could not reach m3.";
    expect(target(view({ auth: { status: "unknown" } }))).toBeNull();
  });

  it("names the picked method after a failure, and promises nothing on Check again", async () => {
    state.auth = idle({ phase: "failed", flowId: "flow-old" as never, message: "Cancelled." });
    const signedOut = { auth: { status: "unauthenticated" } } as Partial<ServerProvider>;
    expect(button(view(signedOut), "Retry sign-in")).not.toBeNull();
    pick("vertex-ai");
    const picked = view(signedOut);
    expect(button(picked, "Retry sign-in")).toBeNull();
    expect(target(picked)).toBe("Starts Vertex AI sign-in for Gemini CLI on m3.");
    click(picked, "Sign in with Vertex AI");
    await flush();
    expect(state.command).toHaveBeenLastCalledWith("start", {
      environmentId: "m3",
      input: { instanceId: "gemini-m3", methodId: "vertex-ai" },
    });
    // Only an install or update fixes it: Check again, with no sign-in line.
    state.auth = idle({ phase: "failed", retryable: false, message: "Update Gemini CLI." });
    const outdated = view(signedOut);
    expect(button(outdated, "Check again")).not.toBeNull();
    expect(target(outdated)).toBeNull();
  });

  it("checks an unchecked account with the picked method, named on the button", () => {
    state.auth = idle();
    const unknown = { auth: { status: "unknown" } } as Partial<ServerProvider>;
    expect(button(view(unknown), "Check Google sign-in")).not.toBeNull();
    pick("vertex-ai");
    const picked = view(unknown);
    expect(button(picked, "Check Vertex AI sign-in")).not.toBeNull();
    expect(target(picked)).toBe("Checks the Vertex AI sign-in for Gemini CLI on m3.");
    // A driver's own account names only the default, never a picked method.
    const agy = view({ ...unknown, driver: ProviderDriverKind.make("antigravity") });
    expect(button(agy, "Check Vertex AI sign-in")).not.toBeNull();
  });
});

describe("account details, a fresh sign-in and sign-out", () => {
  const methods = [
    { id: "oauth-personal", name: "Log in with Google", type: "agent", description: null },
    { id: "vertex-ai", name: "Vertex AI", type: "agent", description: null },
  ] as const;
  const warning = "Gemini CLI keeps its Google login in the .gemini folder of this machine's home.";
  const gemini = {
    ...provider,
    instanceId: ProviderInstanceId.make("gemini-m3"),
    displayName: "Gemini CLI",
    auth: {
      status: "authenticated",
      type: "vertex-ai",
      label: "Vertex AI",
      vertexTarget: {
        project: "work-project",
        projectSource: "instance",
        location: "global",
        locationSource: "machine",
      },
      quotaProject: "billing-quota",
      signOut: "app",
      freshSignIn: true,
      sharedCredentialWarning: warning,
    },
  } as ServerProvider;
  const view = (auth: Partial<ServerProvider["auth"]> = {}) =>
    render({
      environmentId: "m3" as never,
      environmentLabel: "m3",
      instanceId: gemini.instanceId,
      provider: { ...gemini, auth: { ...gemini.auth, ...auth } } as ServerProvider,
    });
  const children = (tree: unknown, key: string) => {
    const element = visitElements(tree, (candidate) => key in candidate.props);
    return element ? text(element.props.children) : null;
  };
  const started = () => state.command.mock.calls.filter(([name]) => name === "start");
  const loggedOut = () => state.command.mock.calls.filter(([name]) => name === "logout");
  beforeEach(() => {
    state.auth = {
      instanceId: gemini.instanceId,
      phase: "idle",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
      methods: [...methods],
    };
  });

  it("shows the method, the Vertex AI target and the quota project apart", () => {
    const tree = view();
    expect(children(tree, "data-account-details")).toContain("Method: Vertex AI");
    expect(children(tree, "data-vertex-target")).toBe(
      "Vertex AI project / location: work-project / global, from this machine's environment.",
    );
    expect(children(tree, "data-quota-project")).toContain("billing-quota");
    expect(children(tree, "data-quota-project")).toContain("billed to the Vertex AI project");
    const unset = view({ vertexTarget: { location: "global", locationSource: "instance" } });
    expect(children(unset, "data-vertex-target")).toBe(
      "Vertex AI project / location: not set / global",
    );
    // Another method signs in: no Vertex AI target or quota project is claimed.
    const google = view({ type: "oauth-personal", label: "Log in with Google" });
    expect(children(google, "data-vertex-target")).toBeNull();
    expect(children(google, "data-quota-project")).toBeNull();
  });

  it("asks before a fresh sign-in that moves a shared login, then sends fresh", async () => {
    const google = {
      type: "oauth-personal",
      label: "Log in with Google",
      freshSignInWarning: "Change account moves Gemini CLI's Google login.",
    } as const;
    state.confirm.mockResolvedValue(false);
    click(view(google), "Change account");
    await flush();
    expect(state.confirm).toHaveBeenCalledWith(
      "Change account moves Gemini CLI's Google login. Continue?",
    );
    expect(started()).toEqual([]);
    state.confirm.mockResolvedValue(true);
    click(view(google), "Change account");
    for (let i = 0; i < 3; i += 1) await flush();
    expect(started()).toEqual([
      ["start", { environmentId: "m3", input: { instanceId: "gemini-m3", fresh: true } }],
    ]);
  });

  it("sends fresh on Vertex AI without a warning, so the server says what to do", async () => {
    click(view(), "Change account");
    for (let i = 0; i < 3; i += 1) await flush();
    expect(state.confirm).not.toHaveBeenCalled();
    expect(started()).toEqual([
      ["start", { environmentId: "m3", input: { instanceId: "gemini-m3", fresh: true } }],
    ]);
  });

  it("never sends fresh for a switch to another method, or where it is not offered", async () => {
    const tree = view({ freshSignIn: undefined, sharedCredentialWarning: undefined });
    const target = visitElements(tree, (element) => "data-sign-in-target" in element.props);
    expect(text(target!.props.children)).toContain("may use the credential it already has");
    click(tree, "Change account");
    await flush();
    expect(started()[0]![1]).toEqual({ environmentId: "m3", input: { instanceId: "gemini-m3" } });
    expect(state.confirm).not.toHaveBeenCalled();
  });

  it("signs out of the instance alone unless clearing the shared login is confirmed too", async () => {
    state.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    click(view(), "Sign out");
    for (let i = 0; i < 3; i += 1) await flush();
    expect(state.confirm.mock.calls[1]![0]).toBe(`Also clear the shared sign-in? ${warning}`);
    expect(loggedOut()).toEqual([
      ["logout", { environmentId: "m3", input: { instanceId: "gemini-m3" } }],
    ]);
    state.confirm.mockReset().mockResolvedValue(true);
    click(view(), "Sign out");
    for (let i = 0; i < 3; i += 1) await flush();
    expect(loggedOut()[1]).toEqual([
      "logout",
      { environmentId: "m3", input: { instanceId: "gemini-m3", clearShared: true } },
    ]);
  });

  it("says where to sign out when the app cannot, and offers no dead button", () => {
    const external = view({ signOut: "external" });
    expect(button(external, "Sign out")).toBeNull();
    expect(children(external, "data-sign-out-note")).toContain("own command on m3");
    const unsupported = view({ signOut: "unsupported" });
    expect(button(unsupported, "Sign out")).toBeNull();
    expect(children(unsupported, "data-sign-out-note")).toContain("no sign-out the app can run");
  });

  it("offers Switch project, Sign out and another method for a suspended project", () => {
    const tree = view({
      status: "unauthenticated",
      refusal: "project_suspended",
      suspendedProject: "wor…ect",
    });
    const description = text((tree as ReactElement<{ description: unknown }>).props.description);
    expect(description).toBe(
      "Google Cloud refused the Vertex AI project wor…ect on m3: it is suspended.",
    );
    expect(description).not.toContain("this account");
    expect(button(tree, "Switch project")).not.toBeNull();
    expect(button(tree, "Sign out")).not.toBeNull();
    expect(children(tree, "data-vertex-target")).toContain("work-project / global");
    expect(
      visitElements(tree, (element) => typeof element.props.onValueChange === "function"),
    ).not.toBeNull();
  });
});
