// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@specweave-studio/contracts";
const environmentId = EnvironmentId.make("local");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
let root = createRoot(host);
async function render(node: ReactNode) {
  await act(async () => root.render(<LinkReceipts>{node}</LinkReceipts>));
}
async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text);
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
afterEach(() => {
  Object.assign(state, { phase: "connected", enabled: true, linked: true });
  act(() => root.unmount());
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
}));
import { QuickAskWindowLayout } from "../../routes/__root";
import { LinkReceipts, LinkActions } from "./LinkGrantDialog";
const state = vi.hoisted(() => ({ phase: "connected", enabled: true, linked: true }));
vi.mock("../../state/environments", async (load) => ({
  ...(await load<typeof import("../../state/environments")>()),
  useEnvironment: () => ({
    connection: { phase: state.phase },
    serverConfig: { settings: { shareWebLinks: state.enabled } },
  }),
}));
vi.mock("../../cloud/primaryCloudLinkState", () => ({
  usePrimaryCloudLinkState: () => ({
    target: { environmentId },
    data: { linked: state.linked, managedTunnelActive: true },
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
