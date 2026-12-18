import type { EnvironmentId, MachineResourcesFrame } from "@specweave-studio/contracts";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  hotThreadSummary,
  quietSummary,
} from "../components/machineResources/machineResources.fixtures";

const state = vi.hoisted(() => ({
  capability: true as boolean | undefined,
  canRead: true,
  /** What the stream has sent for the atom currently held, if any. */
  frame: null as MachineResourcesFrame | null,
  error: null as string | null,
  /** Every atom the hook asked for, in render order; null means no subscription. */
  atoms: [] as Array<{ environmentId: string; input: { detail: string } } | null>,
}));

vi.mock("../state/environments", () => ({
  useEnvironment: (environmentId: string | null) =>
    environmentId === null
      ? null
      : {
          serverConfig: {
            environment: {
              capabilities:
                state.capability === undefined ? {} : { machineResources: state.capability },
            },
          },
        },
}));
vi.mock("../state/session", () => ({ useEnvironmentScope: () => state.canRead }));
vi.mock("../state/server", () => ({
  serverEnvironment: { machineResources: (target: unknown) => target },
}));
vi.mock("../state/query", () => ({
  useEnvironmentQuery: (atom: (typeof state.atoms)[number]) => {
    state.atoms.push(atom);
    return { data: atom === null ? null : state.frame, error: atom === null ? null : state.error };
  },
}));

import { useMachineResources, useMachineResourcesHot } from "./machineResourcesState";

class FakeDocument extends EventTarget {
  visibilityState: "visible" | "hidden" = "visible";
}
let fakeDocument: FakeDocument;
let renderer: ReactTestRenderer | null = null;
const views: Array<ReturnType<typeof useMachineResources>> = [];
const hot: Array<boolean> = [];

function Probe(props: { readonly environmentId: EnvironmentId | null }) {
  views.push(useMachineResources(props.environmentId, "summary"));
  hot.push(useMachineResourcesHot(props.environmentId));
  return null;
}

async function render(environmentId: string | null = "m5") {
  await act(() => {
    renderer = create(<Probe environmentId={environmentId as EnvironmentId | null} />);
  });
}

async function setVisibility(visibility: "visible" | "hidden") {
  await act(() => {
    fakeDocument.visibilityState = visibility;
    fakeDocument.dispatchEvent(new Event("visibilitychange"));
  });
}

const lastAtom = () => state.atoms.at(-1);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fakeDocument = new FakeDocument();
  vi.stubGlobal("document", fakeDocument);
  state.capability = true;
  state.canRead = true;
  state.frame = { summary: quietSummary };
  state.error = null;
  state.atoms.length = 0;
  views.length = 0;
  hot.length = 0;
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe("useMachineResources (AC-08, client side)", () => {
  it("asks for the machine's summary stream and unwraps the frame", async () => {
    await render();
    expect(lastAtom()).toEqual({ environmentId: "m5", input: { detail: "summary" } });
    expect(views.at(-1)?.summary).toBe(quietSummary);
    expect(views.at(-1)?.supported).toBe(true);
  });

  it("renders a new frame once and never reuses it across machines", async () => {
    await render();
    const before = views.length;
    state.frame = { summary: hotThreadSummary };
    await act(() => {
      renderer!.update(<Probe environmentId={"m5" as EnvironmentId} />);
    });
    expect(views.length - before).toBe(1);
    expect(views.at(-1)?.summary).toBe(hotThreadSummary);
    await setVisibility("hidden");
    expect(views.at(-1)?.summary).toBe(hotThreadSummary);
    await act(() => {
      renderer!.update(<Probe environmentId={"m4" as EnvironmentId} />);
    });
    expect(views.at(-1)?.summary).toBeNull();
  });

  it("drops the stream while the window is hidden, keeps the last frame and takes it back on return", async () => {
    await render();
    await setVisibility("hidden");
    expect(lastAtom()).toBeNull();
    expect(views.at(-1)?.summary).toBe(quietSummary);
    state.frame = { summary: hotThreadSummary };
    await setVisibility("visible");
    expect(lastAtom()).toEqual({ environmentId: "m5", input: { detail: "summary" } });
    expect(views.at(-1)?.summary).toBe(hotThreadSummary);
    expect(hot.at(-1)).toBe(true);
  });

  it("never subscribes to a server without the capability or a session without diagnostics read", async () => {
    state.capability = undefined;
    await render();
    expect(state.atoms.every((atom) => atom === null)).toBe(true);
    expect(views.at(-1)).toMatchObject({ supported: false, summary: null });
    await act(() => renderer?.unmount());

    state.capability = true;
    state.canRead = false;
    state.atoms.length = 0;
    await render();
    expect(state.atoms.every((atom) => atom === null)).toBe(true);
    expect(views.at(-1)).toMatchObject({ supported: false, summary: null });
  });

  it("drops the kept frame when the stream fails", async () => {
    await render();
    state.frame = null;
    state.error = "Lost connection";
    await setVisibility("hidden");
    await setVisibility("visible");
    expect(views.at(-1)).toMatchObject({ summary: null, error: "Lost connection" });
    expect(hot.at(-1)).toBe(false);
  });
});
