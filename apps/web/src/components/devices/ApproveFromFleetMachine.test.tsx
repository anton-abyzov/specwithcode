// @vitest-environment jsdom
import type { EnvironmentId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { approveDeviceOnFleetMachine, usePrimaryFleetSnapshot } from "../../studio/fleet";
import { useEnvironmentScope } from "../../state/session";
import { ApproveFromFleetMachine } from "./ApproveFromFleetMachine";

const retry = vi.fn(async (_environmentId: unknown) => ({ _tag: "Success" }));

vi.mock("../../studio/fleet", () => ({
  approveDeviceOnFleetMachine: vi.fn(),
  usePrimaryFleetSnapshot: vi.fn(),
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => "env-m5",
  useEnvironment: () => ({ label: "M5" }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: vi.fn() }));
vi.mock("../../connection/catalog", () => ({ environmentCatalog: { retryNow: "retryNow" } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => retry }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vm = "env-vm" as EnvironmentId;
const fleet = {
  machines: [{ id: "fleet-vm", environmentId: "env-vm", label: "build-box" }],
} as never;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const mount = (environmentId: EnvironmentId = vm) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <ApproveFromFleetMachine environmentId={environmentId} machine="build-box" code="PJ2SEV" />,
    ),
  );
};
const button = () => host?.querySelector("button") ?? null;
const click = async () => {
  await act(async () => {
    button()!.click();
  });
};

beforeEach(() => {
  vi.mocked(usePrimaryFleetSnapshot).mockReturnValue(fleet);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(approveDeviceOnFleetMachine).mockReset();
  retry.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("ApproveFromFleetMachine", () => {
  it("approves the code on the fleet machine from this one, then connects at once", async () => {
    vi.mocked(approveDeviceOnFleetMachine).mockResolvedValue({ status: "approved" });
    mount();
    expect(button()?.textContent).toBe("Approve from M5");
    await click();
    // The local server takes the fleet machine's id; the retry is for the VM's environment.
    expect(approveDeviceOnFleetMachine).toHaveBeenCalledWith("env-m5", {
      machineId: "fleet-vm",
      code: "PJ2SEV",
    });
    expect(retry).toHaveBeenCalledWith("env-vm");
    expect(host?.querySelector("[data-approve-from-fleet-done]")?.textContent).toContain(
      "build-box approved this device",
    );
    expect(button()?.disabled).toBe(true);
  });

  it("offers the button again for a new code after an approval", async () => {
    vi.mocked(approveDeviceOnFleetMachine).mockResolvedValue({ status: "approved" });
    mount();
    await click();
    expect(button()?.disabled).toBe(true);
    act(() =>
      root!.render(
        <ApproveFromFleetMachine environmentId={vm} machine="build-box" code="NEW123" />,
      ),
    );
    expect(button()?.disabled).toBe(false);
    expect(host?.querySelector("[data-approve-from-fleet-done]")).toBeNull();
  });

  it("shows the server's own words when it refuses", async () => {
    vi.mocked(approveDeviceOnFleetMachine).mockRejectedValue(
      new Error(
        "No management key for build-box is saved here, so it cannot be approved from here.",
      ),
    );
    mount();
    await click();
    expect(host?.querySelector('[role="alert"]')?.textContent).toBe(
      "No management key for build-box is saved here, so it cannot be approved from here.",
    );
    expect(retry).not.toHaveBeenCalled();
  });

  it("says when the machine no longer waits on the code", async () => {
    vi.mocked(approveDeviceOnFleetMachine).mockResolvedValue({ status: "not-found" });
    mount();
    await click();
    expect(host?.querySelector('[role="alert"]')?.textContent).toContain(
      "build-box no longer waits on this code",
    );
    expect(retry).not.toHaveBeenCalled();
  });

  it("stays away from a machine outside this machine's fleet", () => {
    mount("env-other" as EnvironmentId);
    expect(button()).toBeNull();
  });

  it("stays away from this machine itself and without Manage access", () => {
    mount("env-m5" as EnvironmentId);
    expect(button()).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    vi.mocked(useEnvironmentScope).mockReturnValue(false);
    mount();
    expect(button()).toBeNull();
  });
});
