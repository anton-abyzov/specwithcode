import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { ChromePeerNotifications } from "./ChromePeerNotifications";

const state = vi.hoisted(() => ({
  add: vi.fn(),
  close: vi.fn(),
  update: vi.fn(),
  answer: vi.fn(),
  refresh: vi.fn(),
  native: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock("./ui/toast", () => ({ toastManager: state }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }));
vi.mock("../studio/projectWorkspace", () => ({
  projectWorkspace: { browserExtensionStatus: () => "status", browserExtensionPeer: "peer" },
}));
vi.mock("../state/environments", () => ({
  usePrimaryEnvironmentId: () => "owner",
  useEnvironment: () => ({
    entry: { target: { _tag: "PrimaryConnectionTarget", httpBaseUrl: "http://localhost:4000" } },
    connection: { phase: "connected" },
    label: "Owner hostname",
  }),
}));
vi.mock("../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => state.answer }));
vi.mock("../state/query", () => ({
  useEnvironmentQuery: (query: unknown) => ({
    refresh: state.refresh,
    data: query
      ? {
          peers: [
            { id: "grant", environmentId: "peer", machine: "Peer hostname", state: "pending" },
          ],
        }
      : null,
  }),
}));
vi.mock("../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: object) => unknown) =>
    select({ inAppNotificationsEnabled: true, notificationMode: "notifications" }),
}));
vi.mock("../studio/machineIdentity", () => ({
  useMachineIdentities: () => (id: string) => ({ name: id === "owner" ? "m4" : "m1" }),
}));
vi.mock("../notificationConnection", () => ({ notificationsConnected: () => true }));

let renderer: ReactTestRenderer | undefined;
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});

it("keeps the grant actionable after a failed reply and sends only one answer at a time", async () => {
  vi.stubGlobal("window", {
    desktopBridge: { showThreadNotification: state.native.mockResolvedValue(true) },
  });
  state.add.mockReturnValue("toast-id");
  await act(() => {
    renderer = create(<ChromePeerNotifications />);
  });
  const toast = state.add.mock.calls[0]![0];
  expect(toast.description).toBe("m1 wants to use Chrome on m4.");
  expect(state.native).toHaveBeenCalledWith(expect.objectContaining({ body: toast.description }));
  let fail!: (value: { _tag: "Failure" }) => void;
  state.answer.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        fail = resolve;
      }),
  );
  const first = toast.actionProps.onClick();
  await toast.data.additionalActions[0].props.onClick();
  expect(state.answer).toHaveBeenCalledTimes(1);
  fail({ _tag: "Failure" });
  await first;
  expect(state.close).not.toHaveBeenCalled();
  expect(state.update).toHaveBeenCalledWith(
    "toast-id",
    expect.objectContaining({ description: expect.stringContaining("Try again") }),
  );
  state.answer.mockResolvedValue({ _tag: "Success" });
  await toast.data.additionalActions[0].props.onClick();
  expect(state.answer).toHaveBeenLastCalledWith({
    environmentId: "owner",
    input: { id: "grant", allow: false },
  });
  expect(state.close).toHaveBeenCalledWith("toast-id");
  expect(state.refresh).toHaveBeenCalledOnce();
});
