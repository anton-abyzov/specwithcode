import { act } from "react";
import { create } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  primary: { environmentId: "env-here", label: "M4" } as { environmentId: string } | null,
  canApprove: true,
  acceptsBrowsers: true,
  scopeAskedFor: [] as Array<string | null>,
}));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironment: () => state.primary }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (environmentId: string | null) => {
    state.scopeAskedFor.push(environmentId);
    return state.canApprove;
  },
  useEnvironmentAcceptsBrowserSignIn: () => state.acceptsBrowsers,
}));
vi.mock("../account/SignInAnotherDeviceDialog", () => ({
  SignInAnotherDeviceDialog: (props: { open: boolean; acceptsBrowsers: boolean }) => (
    <div
      data-dialog=""
      data-open={String(props.open)}
      data-accepts={String(props.acceptsBrowsers)}
    />
  ),
}));

import type { EnvironmentId } from "@specweave-studio/contracts";

import { useCanAddDeviceWithCode } from "./AddDeviceWithCodeRow";

async function mount(element: React.ReactElement) {
  let renderer: ReturnType<typeof create> | null = null;
  await act(async () => {
    renderer = create(element);
  });
  return renderer!;
}

beforeEach(() => {
  state.primary = { environmentId: "env-here" };
  state.canApprove = true;
  state.acceptsBrowsers = true;
  state.scopeAskedFor = [];
});

describe("Add a device with a code, in Settings > Machines", () => {

  it("is offered only for the machine this window is served from, to a window that may approve", async () => {
    const answers: boolean[] = [];
    function Probe({ id }: { id: string | null }) {
      answers.push(useCanAddDeviceWithCode(id as EnvironmentId | null));
      return null;
    }
    const check = async (id: string | null) => {
      answers.length = 0;
      const renderer = await mount(<Probe id={id} />);
      await act(async () => renderer.unmount());
      return answers.at(-1);
    };
    expect(await check("env-here")).toBe(true);
    // Another machine's page: its own address and approvals are not this window's to offer.
    expect(await check("env-other")).toBe(false);
    expect(await check(null)).toBe(false);
    state.canApprove = false;
    expect(await check("env-here")).toBe(false);
    state.canApprove = true;
    state.primary = null;
    expect(await check("env-here")).toBe(false);
    // The permission asked about is this machine's, never the viewed machine's.
    state.primary = { environmentId: "env-here" };
    state.scopeAskedFor = [];
    await check("env-other");
    expect(new Set(state.scopeAskedFor)).toEqual(new Set(["env-here"]));
  });
});
