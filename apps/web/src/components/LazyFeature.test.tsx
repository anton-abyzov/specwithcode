import type { ComponentType } from "react";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { FEATURE_LOADING_DELAY_MS, FeatureSlot, lazyFeature } from "./LazyFeature";

type Props = { readonly label: string };

/** A chunk loader the test settles by hand; each call is a new download. */
function controlledChunk() {
  const calls: Array<{ resolve: (c: ComponentType<Props>) => void; reject: (e: Error) => void }> =
    [];
  const load = () =>
    new Promise<ComponentType<Props>>((resolve, reject) => calls.push({ resolve, reject }));
  return { calls, load };
}

const Loaded = (props: Props) => `loaded ${props.label}`;

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  // React reports errors a boundary caught; they are expected here.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const byTestId = (id: string) =>
  renderer!.root.findAll(
    (node) => typeof node.type === "string" && node.props["data-testid"] === id,
  );
const text = () => JSON.stringify(renderer!.toJSON());

async function mount(element: React.ReactElement) {
  await act(async () => {
    renderer = create(
      <div>
        <span>shell</span>
        {element}
      </div>,
    );
  });
}

describe("lazyFeature in a FeatureSlot", () => {
  it("shows a spinner only once a held chunk takes longer than the delay", async () => {
    const chunk = controlledChunk();
    const Feature = lazyFeature(chunk.load);
    await mount(
      <FeatureSlot feature={Feature} placement="overlay">
        <Feature label="a" />
      </FeatureSlot>,
    );
    expect(byTestId("feature-loading")).toHaveLength(0);
    await act(async () => vi.advanceTimersByTimeAsync(FEATURE_LOADING_DELAY_MS));
    expect(byTestId("feature-loading")).toHaveLength(1);

    await act(async () => chunk.calls[0]!.resolve(Loaded));
    expect(text()).toContain("loaded a");
    expect(byTestId("feature-loading")).toHaveLength(0);
  });

  it("keeps a rejected chunk inside the slot and loads it again on Try again", async () => {
    const chunk = controlledChunk();
    const Feature = lazyFeature(chunk.load);
    await mount(
      <FeatureSlot feature={Feature} placement="overlay">
        <Feature label="b" />
      </FeatureSlot>,
    );
    await act(async () => chunk.calls[0]!.reject(new Error("blocked by a proxy")));
    expect(text()).toContain("shell");
    expect(byTestId("feature-load-error")).toHaveLength(1);

    const tryAgain = renderer!.root.findAll(
      (node) => node.type === "button" && node.children.includes("Try again"),
    )[0]!;
    await act(async () => tryAgain.props.onClick());
    // A new download, not the cached failure.
    expect(chunk.calls).toHaveLength(2);
    await act(async () => chunk.calls[1]!.resolve(Loaded));
    expect(text()).toContain("loaded b");
    expect(byTestId("feature-load-error")).toHaveLength(0);
  });

  it("dismisses the error through the caller, and the shell stays", async () => {
    const chunk = controlledChunk();
    const Feature = lazyFeature(chunk.load);
    const onDismiss = vi.fn();
    await mount(
      <FeatureSlot feature={Feature} placement="inline" onDismiss={onDismiss}>
        <Feature label="c" />
      </FeatureSlot>,
    );
    await act(async () => chunk.calls[0]!.reject(new Error("offline")));
    const dismiss = renderer!.root.findAll(
      (node) => node.type === "button" && node.props["aria-label"] === "Dismiss",
    )[0]!;
    await act(async () => dismiss.props.onClick());
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(byTestId("feature-load-error")).toHaveLength(0);
    expect(text()).toContain("shell");
  });

  it("stays silent for a quiet load that fails, and loads again once asked for", async () => {
    const chunk = controlledChunk();
    const Feature = lazyFeature(chunk.load);
    const slot = (quiet: boolean) => (
      <div>
        <span>shell</span>
        <FeatureSlot feature={Feature} placement="overlay" quiet={quiet}>
          <Feature label="d" />
        </FeatureSlot>
      </div>
    );
    await act(async () => {
      renderer = create(slot(true));
    });
    await act(async () => vi.advanceTimersByTimeAsync(FEATURE_LOADING_DELAY_MS));
    expect(byTestId("feature-loading")).toHaveLength(0);
    await act(async () => chunk.calls[0]!.reject(new Error("offline")));
    expect(byTestId("feature-load-error")).toHaveLength(0);
    expect(text()).toContain("shell");

    await act(async () => renderer!.update(slot(false)));
    expect(chunk.calls).toHaveLength(2);
    await act(async () => chunk.calls[1]!.resolve(Loaded));
    expect(text()).toContain("loaded d");
  });
});
