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
const props = { environmentId, onClose: vi.fn(), onView: vi.fn(), onImported: vi.fn() };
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
  expect(props.onImported).toHaveBeenCalledOnce();
  expect(host.innerHTML).not.toContain("hidden-");
});
it.each([
  ["invalid", "Check the passcode.", "Check the passcode."],
  ["invalid", "This share is busy or locked. Try again later.", "busy or locked"],
  ["changed", link, "share changed"],
  ["too_large", link, "too large"],
  ["quota", link, "storage is full"],
  ["failed", link, "Could not receive"],
])("renders only safe feedback for %s", async (code, message, text) => {
  run
    .mockResolvedValueOnce({ _tag: "Success", value: { host: "sender.example.test" } })
    .mockRejectedValueOnce({ code, message });
  await render(<ReceiveLinkDialog {...props} initialLink={link} />);
  await click("Download bundle");
  expect(host.textContent).toContain(text);
  expect(host.innerHTML).not.toContain(link);
});

it("cancels an ongoing download without importing a late result", async () => {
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
  await click("Download bundle");
  const request = signal.mock.lastCall![0] as AbortSignal;
  expect(request.aborted).toBe(false);
  await click("Cancel");
  expect(request.aborted).toBe(true);
  await act(async () =>
    finish({ _tag: "Success", value: { manifest: { id: "one", title: "Workshop" } } }),
  );
  expect(props.onImported).not.toHaveBeenCalled();
});
