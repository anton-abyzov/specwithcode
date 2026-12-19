// @vitest-environment jsdom
import { act, createContext, useContext, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { setConnectAccountState } from "../../cloud/connectAccountState";
const access = vi.hoisted(() => ({
  authenticated: true as boolean | undefined,
  blocked: false,
  reapproval: false,
  signIn: false,
  removed: false,
  ready: true,
  relay: false,
  hosted: false,
}));
const state = vi.hoisted(() => ({ phase: "connected", enabled: true, linked: true }));
// Production hooks subscribe to machine changes. A parent rerender alone
// does not update a receipt reused by React Compiler.
const machineSnapshot = () => ({ ...access, ...state });
const MachineContext = createContext(machineSnapshot());
const environmentId = EnvironmentId.make("local");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
let root = createRoot(host);
async function render(node: ReactNode) {
  const machine = machineSnapshot();
  await act(async () =>
    root.render(
      <AppAtomRegistryProvider>
        <MachineContext.Provider value={machine}>
          <AuthenticatedLinkReceipts status={machine.hosted ? "hosted-static" : "authenticated"}>
            {node}
          </AuthenticatedLinkReceipts>
        </MachineContext.Provider>
      </AppAtomRegistryProvider>,
    ),
  );
}
async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text);
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
afterEach(() => {
  Object.assign(state, { phase: "connected", enabled: true, linked: true });
  act(() => root.unmount());
  vi.useRealTimers();
  setConnectAccountState("unknown");
  Object.assign(access, {
    authenticated: true,
    blocked: false,
    reapproval: false,
    signIn: false,
    removed: false,
    ready: true,
    relay: false,
    hosted: false,
  });
  root = createRoot(host);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
vi.mock("../ui/dialog", () => {
  const part = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({
      children,
      onOpenChange,
    }: {
      children: ReactNode;
      onOpenChange?: (v: boolean, details: { cancel: () => void }) => void;
    }) => (
      <div>
        <button onClick={() => onOpenChange?.(false, { cancel: () => {} })}>Dismiss</button>
        {children}
      </div>
    ),
    DialogHeader: part,
    DialogPanel: part,
    DialogTitle: part,
    DialogPopup: part,
    DialogFooter: part,
  };
});
const run = vi.hoisted(() => vi.fn());
vi.mock("../../state/use-atom-command", async (load) => ({
  ...(await load<typeof import("../../state/use-atom-command")>()),
  useAtomCommand: () => run,
}));
vi.mock("../../state/session", async (load) => ({
  ...(await load<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
  useEnvironmentSessionState(id: string) {
    const { authenticated } = useContext(MachineContext);
    return {
      data:
        id !== environmentId
          ? { authenticated: true }
          : authenticated === undefined
            ? null
            : { authenticated },
    };
  },
}));
import { AuthenticatedLinkReceipts, QuickAskWindowLayout } from "../../routes/__root";
import { LinkReceipts, LinkActions } from "./LinkGrantDialog";
vi.mock("../../state/presentation", async (load) => ({
  ...(await load<typeof import("../../state/presentation")>()),
  useEnvironmentPresentation: () => ({ isReady: useContext(MachineContext).ready }),
}));
vi.mock("../../state/environments", async (load) => ({
  ...(await load<typeof import("../../state/environments")>()),
  useEnvironment(id: string) {
    const machine = useContext(MachineContext);
    return id === environmentId && machine.removed
      ? null
      : {
          label: id === environmentId ? "Workshop laptop" : "Office desktop",
          relayManaged: machine.relay && id === environmentId,
          connection: {
            phase: machine.phase,
            reapprovalRequired: machine.reapproval,
            connectSignInRequired: machine.signIn,
            blockedReason: machine.blocked ? "authentication" : undefined,
          },
          serverConfig: { settings: { shareWebLinks: machine.enabled } },
        };
  },
}));
vi.mock("../../cloud/primaryCloudLinkState", () => ({
  usePrimaryCloudLinkState: () => ({
    target: { environmentId },
    data: { linked: useContext(MachineContext).linked, managedTunnelActive: true },
  }),
}));
const prepare = vi.fn(async () => ({
  bundleId: ShareBundleId.make("a".repeat(32)),
  rootHash: "hash",
}));
import { ShareBundleId } from "@specweave-studio/contracts";
const props = { environmentId, title: "Workshop", prepare, onCreated: vi.fn() };
it("creates a private link and keeps its receipt in the authenticated Quick Ask layout", async () => {
  run.mockResolvedValueOnce({
    _tag: "Success",
    value: { url: "fixture-link", passcode: "fixture-code" },
  });
  await act(async () =>
    root.render(
      <QuickAskWindowLayout authenticated>
        <LinkActions {...props} />
      </QuickAskWindowLayout>,
    ),
  );
  await click("Private link");
  await click("Create link");
  expect(run).toHaveBeenCalledOnce();
  await act(async () =>
    root.render(
      <QuickAskWindowLayout authenticated>
        <p>Another thread</p>
      </QuickAskWindowLayout>,
    ),
  );
  expect(Array.from(host.querySelectorAll("textarea"), (field) => field.value)).toEqual([
    "fixture-link",
    "fixture-code",
  ]);
  await act(async () =>
    root.render(
      <QuickAskWindowLayout authenticated={false}>
        <LinkActions {...props} />
      </QuickAskWindowLayout>,
    ),
  );
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.textContent).toContain("Quick ask needs Persi");
});
it("disables creation when the window cannot display the receipt", async () => {
  await act(async () => root.render(<LinkActions {...props} />));
  await click("Private link");
  const create = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Create link",
  );
  expect(create?.disabled).toBe(true);
  await click("Create link");
  expect(prepare).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});
it("blocks both channels when off or disconnected", async () => {
  for (const [enabled, linked] of [
    [false, true],
    [true, false],
  ] as const) {
    Object.assign(state, { enabled, linked });
    await render(<LinkActions {...props} />);
    await click("Private link");
    await click("Public link");
    expect(host.textContent).not.toContain("Create link");
  }
});
it("requires the exact public title and sends the reviewed hash, access and lifetime", async () => {
  await render(<LinkActions {...props} />);
  await click("Public link");
  expect(host.textContent).toContain("without a passcode");
  const field = host.querySelector("input")!;
  for (const value of ["", "workshop", "Workshop"]) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    if (value === "Workshop") break;
    await click("Create link");
    expect(prepare).not.toHaveBeenCalled();
  }
  const select = host.querySelector("select")!;
  await act(async () => {
    select.value = "copy";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  run.mockResolvedValueOnce({ _tag: "Success", value: { url: "hidden-token" } });
  await click("Create link");
  expect(run).toHaveBeenCalledWith({
    environmentId,
    input: {
      bundleId: "a".repeat(32),
      rootHash: "hash",
      channel: "public-link",
      permission: "copy",
      expiresInSeconds: 604800,
      confirmedTitle: "Workshop",
    },
  });
  expect(host.querySelector("textarea")?.value).toBe("hidden-token");
});
it("defaults to view and keeps private copy actions through a disconnect and retries", async () => {
  const copy = vi.fn().mockRejectedValueOnce(new Error("hidden-token"));
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  run.mockResolvedValueOnce({
    _tag: "Success",
    value: { url: "hidden-token", passcode: "hidden-words" },
  });
  await render(<LinkActions {...props} />);
  await click("Private link");
  await click("Create link");
  expect(run.mock.calls[0]?.[0].input.permission).toBe("view");
  await render(<p>Reconnecting</p>);
  await click("Copy link");
  expect(host.textContent).toContain("Could not copy");
  await click("Copy link");
  await click("Copy passcode");
  expect(copy.mock.calls).toEqual([["hidden-token"], ["hidden-token"], ["hidden-words"]]);
  const fields = Array.from(host.querySelectorAll("textarea"));
  expect(fields.map((f) => [f.readOnly, f.value])).toEqual([
    [true, "hidden-token"],
    [true, "hidden-words"],
  ]);
  await click("Close");
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.textContent).not.toMatch(/Link created|Copy link|Copy passcode/);
  expect(host.innerHTML).not.toContain("hidden-");
});

it("sends one hour when selected and only explicit Close discards the receipt", async () => {
  await render(<LinkActions {...props} />);
  await click("Private link");
  const select = host.querySelectorAll("select")[1]!;
  expect(Array.from(select.options, (o) => Number(o.value))).toEqual([
    3600, 86400, 604800, 2592000, 7776000,
  ]);
  expect(select.value).toBe("604800");
  await act(async () => {
    select.value = "3600";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  run.mockResolvedValueOnce({ _tag: "Success", value: { url: "link", passcode: "words" } });
  await click("Create link");
  expect(run.mock.calls[0]?.[0].input.expiresInSeconds).toBe(3600);
  await click("Dismiss");
  expect(host.textContent).toContain("Copy passcode");
});
it.each(["off", "offline"])(
  "blocks submission and a late prepared bundle when %s",
  async (mode) => {
    let finish!: (value: Awaited<ReturnType<typeof prepare>>) => void;
    prepare.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = () => render(<LinkActions {...props} />);
    await view();
    await click("Private link");
    await click("Create link");
    expect(prepare).toHaveBeenCalledOnce();
    if (mode === "off") state.enabled = false;
    else state.phase = "disconnected";
    await view();
    await act(async () =>
      finish({ bundleId: ShareBundleId.make("a".repeat(32)), rootHash: "hash" }),
    );
    await click("Create link");
    expect(prepare).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    Object.assign(state, { enabled: true, phase: "connected" });
  },
);
it.each([
  [{ code: "not_found" }, "no longer exists"],
  [new Error("Socket is not connected"), "Check Sharing before trying again"],
])("explains grant failure %s", async (error, text) => {
  run.mockRejectedValueOnce(error);
  await render(<LinkActions {...props} />);
  await click("Private link");
  await click("Create link");
  expect(host.textContent).toContain(text);
});

import { ReceiveLinkDialog } from "./ReceiveLinkDialog";
it("keeps the receipt beneath a dismissed incoming link", async () => {
  run.mockResolvedValueOnce({ _tag: "Success", value: { url: "one", passcode: "two" } });
  await render(<LinkActions {...props} />);
  await click("Private link");
  await click("Create link");
  const closed = vi.fn();
  await render(
    <ReceiveLinkDialog
      environmentId={environmentId}
      onClose={closed}
      refreshList={vi.fn()}
      onView={vi.fn()}
    />,
  );
  await click("Cancel");
  expect(closed).toHaveBeenCalledOnce();
  await render(null);
  expect(host.textContent).not.toContain("Receive from a link");
  expect(Array.from(host.querySelectorAll("textarea"), (f) => f.value)).toEqual(["one", "two"]);
});

it("queues receipts and resets the copy status for each grant", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  await render(<LinkActions {...props} />);
  for (const url of ["first", "second"]) {
    run.mockResolvedValueOnce({ _tag: "Success", value: { url, passcode: url + " words" } });
    await click("Private link");
    await click("Create link");
    if (url === "first") await click("Copy passcode");
  }
  expect(host.querySelector("textarea")?.value).toBe("first");
  expect(host.textContent).toContain("Passcode copied");
  await click("Close");
  expect(host.querySelector("textarea")?.value).toBe("second");
  expect(host.textContent).not.toContain("Passcode copied");
});
it.each([
  [new Error("Socket is not connected"), "Connection lost. Try again."],
  [{ code: "invalid" }, "Could not share"],
])("distinguishes a failed freeze %s", async (error, text) => {
  prepare.mockRejectedValueOnce(error);
  await render(<LinkActions {...props} />);
  await click("Private link");
  await click("Create link");
  expect(host.textContent).toContain(text);
  expect(host.textContent).not.toMatch(/may already exist|zip destination/);
  expect(run).not.toHaveBeenCalled();
});
it("keeps the settings receipt at the shell when the machine panel unmounts", async () => {
  run.mockResolvedValueOnce({ _tag: "Success", value: { url: "first", passcode: "second" } });
  await render(
    <LinkReceipts>
      <LinkActions {...props} />
    </LinkReceipts>,
  );
  await click("Private link");
  await click("Create link");
  await render(null);
  expect(Array.from(host.querySelectorAll("textarea"), (field) => field.value)).toEqual([
    "first",
    "second",
  ]);
  await click("Close");
  expect(host.querySelector("textarea")).toBeNull();
});

async function issue(id = environmentId) {
  await render(<LinkActions {...props} environmentId={id} />);
  run.mockResolvedValueOnce({
    _tag: "Success",
    value: { url: "fixture-link", passcode: "fixture-code" },
  });
  await click("Private link");
  await click("Create link");
}
it.each(["session", "reapproval", "sign-in required", "removed", "relay", "hosted"])(
  "discards the receipt permanently on %s loss",
  async (reason) => {
    access.relay = reason === "relay";
    access.hosted = reason === "hosted";
    await issue();
    expect(host.querySelector("textarea")?.value).toBe("fixture-link");
    if (reason === "session") access.authenticated = false;
    if (reason === "reapproval") access.reapproval = true;
    if (reason === "sign-in required") access.signIn = true;
    if (reason === "removed") access.removed = true;
    if (access.relay || access.hosted) act(() => setConnectAccountState("signed-out"));
    await render(null);
    expect(host.querySelector("textarea")).toBeNull();
    Object.assign(access, {
      authenticated: true,
      blocked: false,
      reapproval: false,
      signIn: false,
      removed: false,
    });
    act(() => setConnectAccountState("signed-in"));
    await render(null);
    expect(host.querySelector("textarea")).toBeNull();
  },
);
it("purges a hidden signed-out receipt without closing another machine's receipt", async () => {
  await issue(EnvironmentId.make("other"));
  await issue();
  access.authenticated = false;
  await render(null);
  expect(host.textContent).toContain("Office desktop");
  access.authenticated = true;
  await render(null);
  await click("Close");
  expect(host.querySelector("textarea")).toBeNull();
});
it("names the issuing machine after a late result and keeps local access through reconnect", async () => {
  let finish!: (value: unknown) => void;
  run.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render(<LinkActions {...props} />);
  await click("Private link");
  await click("Create link");
  await render(<LinkActions key="other" {...props} environmentId={EnvironmentId.make("other")} />);
  await act(async () =>
    finish({ _tag: "Success", value: { url: "fixture-link", passcode: "fixture-code" } }),
  );
  expect(host.textContent).toContain("Workshop laptop");
  state.phase = "disconnected";
  access.authenticated = undefined;
  act(() => setConnectAccountState("signed-out"));
  await render(null);
  expect(host.querySelector("textarea")?.value).toBe("fixture-link");
  state.phase = "connected";
  access.authenticated = true;
  await render(null);
  expect(host.textContent).toContain("Workshop laptop");
  expect(host.querySelectorAll("textarea")[1]?.value).toBe("fixture-code");
});
it("waits for a ready catalog before deciding a machine was removed", async () => {
  await issue();
  Object.assign(access, { ready: false, removed: true });
  await render(null);
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.textContent).not.toContain("Link created");
  Object.assign(access, { ready: true, removed: false });
  await render(null);
  expect(host.querySelector("textarea")?.value).toBe("fixture-link");
});
it.each(["relay", "hosted", "local"])(
  "only offers links with a usable receipt while signed out of Connect (%s)",
  async (kind) => {
    access.relay = kind === "relay";
    access.hosted = kind === "hosted";
    setConnectAccountState("signed-out");
    await render(<LinkActions {...props} />);
    const buttons = Array.from(host.querySelectorAll("button")).filter((b) =>
      ["Private link", "Public link"].includes(b.textContent ?? ""),
    );
    expect(buttons.map((b) => b.disabled)).toEqual([kind !== "local", kind !== "local"]);
    expect(host.textContent?.includes("Sign in to Connect to create links.")).toBe(
      kind !== "local",
    );
    if (kind === "local") {
      await issue();
      expect(host.querySelector("textarea")?.value).toBe("fixture-link");
    }
  },
);

async function blockReceipt() {
  await issue();
  vi.useFakeTimers();
  state.phase = "blocked";
  access.blocked = true;
  access.authenticated = false;
  await render(null);
}

it("keeps the passcode when bearer rotation clears the block at nine seconds", async () => {
  await blockReceipt();
  act(() => {
    vi.advanceTimersByTime(9_000);
  });
  expect(host.querySelectorAll("textarea")[1]?.value).toBe("fixture-code");
  state.phase = "connected";
  access.blocked = false;
  access.authenticated = true;
  await render(null);
  act(() => {
    vi.advanceTimersByTime(10_000);
  });
  expect(host.querySelectorAll("textarea")[1]?.value).toBe("fixture-code");
});

it("drops a continuously blocked receipt ten seconds after the first block", async () => {
  await blockReceipt();
  act(() => {
    vi.advanceTimersByTime(9_999);
  });
  await render(<p>Another page</p>);
  expect(host.querySelectorAll("textarea")[1]?.value).toBe("fixture-code");
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(host.querySelector("textarea")).toBeNull();
  expect(host.textContent).not.toContain("Link created");
});

it("cancels the authentication deadline when the receipt queue unmounts", async () => {
  await blockReceipt();
  expect(vi.getTimerCount()).toBe(1);
  await act(async () => root.render(null));
  expect(vi.getTimerCount()).toBe(0);
});

it("clears on Connect sign-out when a relay was added after issue", async () => {
  await issue();
  access.relay = true;
  await render(null);
  expect(host.querySelector("textarea")?.value).toBe("fixture-link");
  act(() => setConnectAccountState("signed-out"));
  expect(host.querySelector("textarea")).toBeNull();
});
