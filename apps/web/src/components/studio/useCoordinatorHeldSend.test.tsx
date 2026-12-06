// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { HELD_SEND_READY_GRACE_MS, type ComposerSubmitOutcome } from "../../lib/heldSend";
import { HELD_SEND_TOAST, heldSendStoppedToast } from "../../lib/machineStatus";
import { getProjectCoordinatorComposer } from "../../studio/projectCoordinatorComposer";
import { useCoordinatorHeldSend } from "./useCoordinatorHeldSend";

const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));
vi.mock("../ui/toast", () => ({ toastManager: toasts }));

type Phase = Parameters<typeof useCoordinatorHeldSend>[0]["phase"];
const HELD_TOAST_ID = "coordinator-send-held";

let root: Root, container: HTMLDivElement;
let composer: ReturnType<typeof getProjectCoordinatorComposer>;
let current: ReturnType<typeof useCoordinatorHeldSend>;
const send = vi.fn<() => Promise<ComposerSubmitOutcome>>();

function Probe(props: { phase: Phase; ready: boolean; loading?: boolean }) {
  current = useCoordinatorHeldSend({
    composer,
    phase: props.phase,
    ready: props.ready,
    loading: props.loading === true,
    send,
  });
  return null;
}
const render = (phase: Phase, ready: boolean, strict = false, loading = false) =>
  act(async () =>
    root.render(
      strict ? (
        <StrictMode>
          <Probe phase={phase} ready={ready} loading={loading} />
        </StrictMode>
      ) : (
        <Probe phase={phase} ready={ready} loading={loading} />
      ),
    ),
  );
const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const hold = () => act(async () => current.hold());
/** The form leaves; `remount` puts a new one for the same composer in its place at once. */
const leave = async (remount?: () => Promise<void>) => {
  await act(async () => root.unmount());
  root = createRoot(container);
  await remount?.();
  await pass(0);
};
const notices = (type: string) =>
  toasts.add.mock.calls.flatMap(([toast]) => (toast.type === type ? [toast.title] : []));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  composer = getProjectCoordinatorComposer("host", `atlas-${Math.random()}`);
  composer.setPrompt("Ship it");
  toasts.add.mockReset();
  toasts.close.mockReset();
  send.mockReset().mockResolvedValue("sent");
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

it("holds a send while this machine is out and sends it once when it is back", async () => {
  await render("reconnecting", false);
  expect(current.held).toBe(false);
  await hold();
  await hold();
  expect(current.held).toBe(true);
  // Two presses, one notice.
  expect(notices("info")).toEqual([HELD_SEND_TOAST.title]);

  await pass(5_000);
  expect(send).not.toHaveBeenCalled();
  // Back, and the composer is not ready yet.
  await render("connected", false);
  expect(send).not.toHaveBeenCalled();

  await render("connected", true);
  expect(send).toHaveBeenCalledOnce();
  expect(current.held).toBe(false);
  expect(toasts.close).toHaveBeenCalledWith(HELD_TOAST_ID);
  await pass(5_000);
  expect(send).toHaveBeenCalledOnce();
  expect(notices("warning")).toEqual([]);
});

it("an unknown connection reads as still out", async () => {
  await render(undefined, true);
  await hold();
  await pass(2_000);
  expect(send).not.toHaveBeenCalled();
  expect(current.held).toBe(true);
});

it("never sends a draft that changed while it was held", async () => {
  await render("reconnecting", false);
  await hold();
  composer.setPrompt("Ship it tomorrow");
  await pass(1_000);
  expect(current.held).toBe(false);
  expect(notices("warning")).toEqual([heldSendStoppedToast("edited", "project").title]);
  await render("connected", true);
  expect(send).not.toHaveBeenCalled();
});

it("Cancel ends the hold without a word", async () => {
  await render("reconnecting", false);
  await hold();
  const [toast] = toasts.add.mock.calls[0]!;
  await act(async () => toast.actionProps.onClick());
  expect(current.held).toBe(false);
  expect(toasts.close).toHaveBeenCalledWith(HELD_TOAST_ID);
  await render("connected", true);
  expect(send).not.toHaveBeenCalled();
  expect(notices("warning")).toEqual([]);
});

it("says the message was not sent when the person leaves the project", async () => {
  await render("reconnecting", false);
  await hold();
  await leave();
  expect(toasts.close).toHaveBeenCalledWith(HELD_TOAST_ID);
  expect(notices("warning")).toEqual([heldSendStoppedToast("left", "project").title]);
  await render("connected", true);
  expect(send).not.toHaveBeenCalled();
});

it("keeps the hold when the form is mounted again in the same moment", async () => {
  await render("reconnecting", false);
  await hold();
  await leave(() => render("reconnecting", false));
  expect(current.held).toBe(true);
  expect(notices("warning")).toEqual([]);
  await render("connected", true);
  expect(send).toHaveBeenCalledOnce();
});

it("sends once when a form is mounted twice with its hold already due", async () => {
  await render("reconnecting", false);
  await hold();
  // The second call is what the composer answers while the first is on its way.
  send.mockResolvedValueOnce("sent").mockResolvedValue("skipped");
  await leave(() => render("connected", true, true));
  expect(send).toHaveBeenCalledOnce();
  expect(current.held).toBe(false);
  expect(notices("warning")).toEqual([]);
});

it("stops waiting when the machine is back and something else blocks the send", async () => {
  await render("reconnecting", false);
  await hold();
  await pass(120_000);
  expect(current.held).toBe(true);

  await render("connected", false);
  await pass(HELD_SEND_READY_GRACE_MS - 1_000);
  expect(current.held).toBe(true);
  expect(notices("warning")).toEqual([]);

  await pass(2_000);
  expect(current.held).toBe(false);
  expect(toasts.close).toHaveBeenCalledWith(HELD_TOAST_ID);
  expect(notices("warning")).toEqual([heldSendStoppedToast("not-ready", "project").title]);
  await render("connected", true);
  expect(send).not.toHaveBeenCalled();
});

it("waits as long as it takes for the host's first reads, then counts", async () => {
  await render("reconnecting", false);
  await hold();
  // Back, and the access check and settings are still on their way.
  await render("connected", false, false, true);
  await pass(HELD_SEND_READY_GRACE_MS * 3);
  expect(current.held).toBe(true);
  expect(notices("warning")).toEqual([]);

  // They are in, and something else still blocks the send: the wait starts here.
  await render("connected", false);
  await pass(HELD_SEND_READY_GRACE_MS - 1_000);
  expect(current.held).toBe(true);
  await pass(2_000);
  expect(current.held).toBe(false);
  expect(notices("warning")).toEqual([heldSendStoppedToast("not-ready", "project").title]);
  expect(send).not.toHaveBeenCalled();
});

it("a read that fails and is read again on a timer does not start the wait over", async () => {
  await render("reconnecting", false);
  await hold();
  // The session read failed: nothing is loading, and the composer stays blocked.
  await render("connected", false);
  await pass(20_000);
  // It is read again, fails again, and so on.
  await render("connected", false, false, true);
  await pass(15_000);
  expect(current.held).toBe(true);
  await render("connected", false);
  await pass(9_000);
  expect(current.held).toBe(true);
  expect(notices("warning")).toEqual([]);
  await pass(3_000);
  expect(current.held).toBe(false);
  expect(notices("warning")).toEqual([heldSendStoppedToast("not-ready", "project").title]);
  expect(send).not.toHaveBeenCalled();
});

it("sends as soon as the host's first reads are in", async () => {
  await render("reconnecting", false);
  await hold();
  await render("connected", false, false, true);
  await pass(HELD_SEND_READY_GRACE_MS * 2);
  await render("connected", true);
  expect(send).toHaveBeenCalledOnce();
  expect(notices("warning")).toEqual([]);
});

it("a connection that drops again gets the full wait after it is back", async () => {
  await render("reconnecting", false);
  await hold();
  await render("connected", false);
  await pass(HELD_SEND_READY_GRACE_MS - 5_000);
  await render("reconnecting", false);
  await pass(10_000);
  await render("connected", false);
  await pass(HELD_SEND_READY_GRACE_MS - 5_000);
  expect(current.held).toBe(true);
  await render("connected", true);
  expect(send).toHaveBeenCalledOnce();
});

it("a held send never ends without a word", async () => {
  await render("reconnecting", false);
  await hold();
  send.mockResolvedValue("skipped");
  await render("connected", true);
  expect(send).toHaveBeenCalledOnce();
  expect(notices("warning")).toEqual([heldSendStoppedToast("not-ready", "project").title]);
});

it("leaves a failed send to the composer, which says why beside the box", async () => {
  await render("reconnecting", false);
  await hold();
  send.mockResolvedValue("failed");
  await render("connected", true);
  expect(send).toHaveBeenCalledOnce();
  expect(notices("warning")).toEqual([]);
});
