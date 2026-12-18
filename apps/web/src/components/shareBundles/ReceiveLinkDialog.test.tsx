import * as Cause from "effect/Cause";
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
  await act(async () => root.render(node));
}
async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text);
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
afterEach(() => {
  act(() => root.unmount());
  root = createRoot(host);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
vi.mock("../ui/dialog", () => {
  const part = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: part,
    DialogHeader: part,
    DialogPanel: part,
    DialogTitle: part,
    DialogPopup: part,
    DialogFooter: part,
  };
});
const run = vi.hoisted(() => vi.fn());
const signal = vi.hoisted(() => vi.fn());
vi.mock("@specweave-studio/client-runtime/state/runtime", async (original) => ({
  ...(await original<typeof import("@specweave-studio/client-runtime/state/runtime")>()),
  runAtomCommand: (
    _registry: unknown,
    _command: unknown,
    input: unknown,
    options: { signal: AbortSignal },
  ) => {
    signal(options.signal);
    return run(input);
  },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
import { ReceiveLinkDialog } from "./ReceiveLinkDialog";
vi.mock("./ImportBundleDialog", () => ({ SenderNotice: () => null }));
const props = { environmentId, onClose: vi.fn(), onView: vi.fn(), refreshList: vi.fn() };
const link = "hidden-token";
it.each([true, false])("waits for exact host confirmation, desktop launch %s", async (launch) => {
  run.mockResolvedValueOnce({ _tag: "Success", value: { host: "sender.example.test" } });
  await render(<ReceiveLinkDialog {...props} {...(launch ? { initialLink: link } : {})} />);
  if (!launch) {
    expect(run).not.toHaveBeenCalled();
    host.querySelector("input")!.value = link;
    await click("Check host");
  }
  expect(run.mock.calls).toEqual([[{ environmentId, input: { step: "look", link } }]]);
  expect(host.textContent).toContain("sender.example.test");
  const field = host.querySelector("input")!;
  expect(field.type).toBe("password");
  field.value = "hidden-words";
  run.mockResolvedValueOnce({
    _tag: "Success",
    value: { manifest: { id: "one", title: "Workshop" } },
  });
  await click("Download bundle");
  expect(run).toHaveBeenLastCalledWith({
    environmentId,
    input: { step: "fetch", link, confirmedHost: "sender.example.test", passcode: "hidden-words" },
  });
  expect(props.refreshList).toHaveBeenCalledOnce();
  expect(field.value).toBe("");
  expect(host.innerHTML).not.toContain("hidden-");
});
it.each([
  ["invalid", "Check the passcode.", "Check the passcode."],
  ["failed", "Too many attempts. Try again later.", "Too many attempts. Try again later."],
  ["changed", link, "share changed"],
  ["too_large", link, "too large"],
  ["quota", link, "Not enough space"],
  ["path_conflict", link, "could not be verified"],
  ["integrity", link, "could not be verified"],
  ["person_only", link, "desktop app"],
  ["too_many_entries", link, "too large"],
  ["invalid", link, "must allow copies"],
  ["failed", "This share is busy. Try again later.", "This share is busy. Try again later."],
  ["failed", "Socket is not connected", "Connection lost. Check your bundle list"],
  ["failed", link, "Could not receive"],
])("renders only safe feedback for %s", async (code, message, text) => {
  run
    .mockResolvedValueOnce({ _tag: "Success", value: { host: "sender.example.test" } })
    .mockRejectedValueOnce({ code, message });
  await render(<ReceiveLinkDialog {...props} initialLink={link} />);
  const codeField = host.querySelector("input")!;
  codeField.value = "secret";
  await click("Download bundle");
  const rejected =
    message === "Check the passcode." || message === "Too many attempts. Try again later.";
  expect(codeField.value).toBe(rejected ? "" : "secret");
  expect(host.textContent).toContain(text);
  expect(host.innerHTML).not.toContain(link);
});

it.each(["This share is busy. Try again later.", "Socket is not connected"])(
  "keeps the masked passcode for a retry after %s and clears on close",
  async (message) => {
    run
      .mockResolvedValueOnce({ _tag: "Success", value: { host: "sender.example.test" } })
      .mockRejectedValueOnce({ code: "failed", message })
      .mockRejectedValueOnce({ code: "failed", message });
    await render(<ReceiveLinkDialog {...props} initialLink={link} />);
    const field = host.querySelector("input")!;
    field.value = "retry-code";
    await click("Download bundle");
    await click("Download bundle");
    expect(run.mock.lastCall?.[0]).toMatchObject({
      input: { step: "fetch", passcode: "retry-code" },
    });
    await click("Cancel");
    expect(field.value).toBe("");
    expect(props.onClose).toHaveBeenCalledOnce();
  },
);
it.each([true, false])(
  "waits for cancellation and honours a committed import %s",
  async (committed) => {
    let finish!: (result: unknown) => void;
    run
      .mockResolvedValueOnce({ _tag: "Success", value: { host: "sender.example.test" } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    await render(<ReceiveLinkDialog {...props} initialLink={link} />);
    const field = host.querySelector("input")!;
    field.value = "retry-code";
    await click("Download bundle");
    const request = signal.mock.lastCall![0] as AbortSignal;
    expect(request.aborted).toBe(false);
    await click("Cancel");
    expect(request.aborted).toBe(true);
    expect(props.refreshList).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Loading");
    await act(async () =>
      finish(
        !committed
          ? { _tag: "Failure", cause: Cause.interrupt() }
          : { _tag: "Success", value: { manifest: { id: "one", title: "Workshop" } } },
      ),
    );
    expect(props.refreshList).toHaveBeenCalledOnce();
    expect(field.value).toBe(committed ? "" : "retry-code");
    expect(host.textContent).toContain(
      committed
        ? "Bundle imported"
        : "Download stopped. If it had already finished, the bundle is in your list.",
    );
  },
);
it("does not offer download after a failed look", async () => {
  run.mockRejectedValueOnce({ code: "invalid" });
  await render(<ReceiveLinkDialog {...props} initialLink={link} />);
  expect(host.textContent).toContain("must allow copies");
  expect(host.textContent).not.toContain("Download bundle");
  expect(run).toHaveBeenCalledOnce();
});
const list = vi.hoisted(() => vi.fn((_request: unknown) => "list"));
vi.mock("../../studio/shareBundles", () => ({ shareBundles: { list } }));
import { RegistryContext } from "@effect/atom-react";
import { useContext, useMemo } from "react";
import { DesktopOpenFileCoordinator } from "../desktop/DesktopOpenFileCoordinator";
vi.mock("../../hooks/useSettings", () => ({ useClientSettings: () => ({}) }));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironment: () => ({
    environmentId,
    connection: { phase: "connected" },
    serverConfig: {},
  }),
}));
vi.mock("../../state/shell", () => ({ environmentShell: { stateAtom: () => null } }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: { snapshot: { _tag: "Some" } } }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success", value: { matches: [] } }),
}));
vi.mock("../../state/projects", () => ({ projectEnvironment: {} }));
vi.mock("../../state/entities", () => ({ useProjects: () => [] }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../LazyFeature", () => ({
  FeatureSlot: ({ children }: { children: ReactNode }) => children,
  lazyFeature: (load: () => unknown) =>
    String(load).includes("ReceiveLinkDialog") ? ReceiveProxy : Board,
}));
function ReceiveProxy(props: React.ComponentProps<typeof ReceiveLinkDialog>) {
  return <ReceiveLinkDialog {...props} />;
}
function Board() {
  return <textarea aria-label="board" />;
}
it("retains the open board and queues the first 32 desktop links in order", async () => {
  const make = (i: number) => ({
    kind: "link",
    url:
      "studio://app/share?link=" +
      encodeURIComponent(
        "https://s" + i + ".example.test/s/" + "a".repeat(32) + "." + "b".repeat(64) + "/",
      ),
  });
  const take = vi
    .fn()
    .mockResolvedValueOnce([{ kind: "file", path: "/fixture/plan.excalidraw" }])
    .mockResolvedValueOnce([make(0)])
    .mockResolvedValueOnce(Array.from({ length: 32 }, (_, i) => make(i + 1)));
  let drain!: () => void;
  vi.stubGlobal("desktopBridge", {
    takeOpenRequests: take,
    onOpenRequest: (f: () => void) => {
      drain = f;
    },
  });
  run.mockImplementation(({ input }) => ({
    _tag: "Success",
    value: { host: new URL(input.link).hostname },
  }));
  await render(<DesktopOpenFileCoordinator />);
  const board = host.querySelector("textarea")!;
  board.value = "unsaved";
  await act(async () => drain());
  expect(host.textContent).toContain("s0.example.test");
  await act(async () => drain());
  for (let i = 0; i < 32; i++) {
    expect(host.textContent).toContain("s" + i + ".example.test");
    expect(run).toHaveBeenCalledTimes(i + 1);
    expect(host.querySelector("textarea")).toBe(board);
    await click("Cancel");
  }
  expect(run).toHaveBeenCalledTimes(32);
  expect(host.textContent).not.toContain("Receive from a link");
  expect(host.querySelector("textarea")?.value).toBe("unsaved");
});
vi.mock("../../logicalProject", () => ({ selectProjectGroupingSettings: () => ({}) }));
vi.mock("../../studio/projectCoordinatorMachine", () => ({}));
vi.mock("../../studio/projectWorkspace", () => ({}));
vi.mock("../../studio/projectPaneThreads", () => ({}));
vi.mock("../files/filePreviewMode", () => ({}));
vi.mock("../files/projectFilesQueryState", () => ({}));
vi.mock("../ui/toast", () => ({ toastManager: { add: vi.fn() } }));

it("refreshes the primary machine list after a desktop link import", async () => {
  const refresh = vi.fn();
  function Fixture() {
    const registry = useContext(RegistryContext);
    const value = useMemo(() => Object.assign(Object.create(registry), { refresh }), [registry]);
    return (
      <RegistryContext.Provider value={value}>
        <DesktopOpenFileCoordinator />
      </RegistryContext.Provider>
    );
  }
  const url =
    "studio://app/share?link=" +
    encodeURIComponent(
      "https://sender.example.test/s/" + "a".repeat(32) + "." + "b".repeat(64) + "/",
    );
  vi.stubGlobal("desktopBridge", {
    takeOpenRequests: vi.fn().mockResolvedValueOnce([{ kind: "link", url }]),
    onOpenRequest: vi.fn(),
  });
  run
    .mockResolvedValueOnce({ _tag: "Success", value: { host: "sender.example.test" } })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { manifest: { id: "one", title: "Workshop" } },
    });
  await render(<Fixture />);
  expect(refresh).not.toHaveBeenCalled();
  await click("Download bundle");
  expect(list).toHaveBeenCalledExactlyOnceWith({ environmentId, input: {} });
  expect(refresh).toHaveBeenCalledExactlyOnceWith("list");
});
