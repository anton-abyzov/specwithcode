// @vitest-environment jsdom
import type { EnvironmentId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useEnvironment } from "../../state/environments";
import { CloudMachineSignIn } from "./CloudMachineSignIn";

const register = vi.fn(async (_registration: unknown) => ({ _tag: "Success" }));
const retry = vi.fn(async (_environmentId: unknown) => ({ _tag: "Success" }));
let providers: unknown = [];
let canManage = true;

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => providers }));
vi.mock("../../state/environments", () => ({ useEnvironment: vi.fn() }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { providersValueAtom: () => "providers" },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => canManage }));
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: { register: "register", retryNow: "retryNow" },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (command === "register" ? register : retry),
}));
vi.mock("../devices/inlineApprovalCode", () => ({
  InlineDeviceApprovalCode: (props: { environmentId: string; code: string }) => (
    <div data-code-for={props.environmentId}>{props.code}</div>
  ),
}));
vi.mock("./ClaudeSignIn", () => ({
  ClaudeSignIn: (props: { environmentId: string; instanceId: string; command: string }) => (
    <div data-claude-sign-in={props.environmentId} data-instance={props.instanceId}>
      {props.command}
    </div>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vm = "env-vm" as EnvironmentId;
let root: Root | null = null;
let host: HTMLDivElement | null = null;
const render = () =>
  act(() => root!.render(<CloudMachineSignIn environmentId={vm} label="build-box" />));
const mount = () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  render();
};
const open = async () => {
  await act(async () => {
    (host!.querySelector("[data-cloud-claude-sign-in]") as HTMLButtonElement).click();
  });
};
const saved = (connection: Record<string, unknown>) =>
  ({ label: "build-box", connection, serverConfig: null }) as never;

beforeEach(() => {
  register.mockClear();
  retry.mockClear();
  providers = [];
  canManage = true;
  vi.mocked(useEnvironment).mockReturnValue(null);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("CloudMachineSignIn", () => {
  it("opens the VM through Persi Connect when this app has not opened it yet", async () => {
    mount();
    expect(host?.textContent).toBe("Sign in to Claude Code");
    await open();
    expect(register).toHaveBeenCalledTimes(1);
    expect(host?.textContent).toContain("Opening build-box through Persi Connect");
  });

  it("shows the VM's device code, which carries the Approve from button", async () => {
    vi.mocked(useEnvironment).mockReturnValue(
      saved({ phase: "backoff", deviceApprovalCode: "PJ2SEV" }),
    );
    mount();
    await open();
    // Already saved: no second registration, and it asks again at once.
    expect(register).not.toHaveBeenCalled();
    expect(retry).toHaveBeenCalledWith("env-vm");
    expect(host?.querySelector('[data-code-for="env-vm"]')?.textContent).toBe("PJ2SEV");
  });

  it("says why and offers Retry when the connection stopped for good", async () => {
    vi.mocked(useEnvironment).mockReturnValue(saved({ phase: "error", error: null }));
    mount();
    await open();
    expect(host?.querySelector("[data-cloud-claude-failed]")?.textContent).toContain(
      "Could not open build-box through Persi Connect",
    );
    expect(host?.textContent).not.toContain("Opening build-box");
  });

  it("runs Claude Code's sign-in on the VM once it is connected", async () => {
    vi.mocked(useEnvironment).mockReturnValue(saved({ phase: "connected" }));
    providers = [
      { driver: "claudeAgent", instanceId: "claude-work" },
      { driver: "claudeAgent", instanceId: "claudeAgent" },
      { driver: "codex", instanceId: "codex" },
    ];
    mount();
    await open();
    const signIn = host?.querySelector('[data-claude-sign-in="env-vm"]');
    expect(signIn?.getAttribute("data-instance")).toBe("claudeAgent");
    expect(signIn?.textContent).toBe("claude auth login");
  });

  it("says so, with no dead sign-in, when this connection cannot manage agents there", async () => {
    vi.mocked(useEnvironment).mockReturnValue(saved({ phase: "connected" }));
    providers = [{ driver: "claudeAgent", instanceId: "claudeAgent" }];
    canManage = false;
    mount();
    await open();
    expect(host?.querySelector("[data-claude-sign-in]")).toBeNull();
    expect(host?.querySelector("[data-cloud-claude-no-scope]")?.textContent).toBe(
      "This connection cannot sign agents in on build-box.",
    );
  });

  it("says so when Claude Code is not on the VM", async () => {
    vi.mocked(useEnvironment).mockReturnValue(saved({ phase: "connected" }));
    mount();
    await open();
    expect(host?.querySelector("[data-cloud-claude-missing]")?.textContent).toBe(
      "Claude Code is not set up on build-box yet.",
    );
  });
});
