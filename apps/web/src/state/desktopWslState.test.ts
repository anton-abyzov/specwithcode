import type { DesktopWslState } from "@specweave-studio/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { createDesktopWslStateAtom } from "./desktopWslState";

const wslState: DesktopWslState = {
  available: true,
  distro: null,
  distros: [
    {
      isDefault: true,
      name: "Ubuntu",
      version: 2,
    },
  ],
  enabled: true,
  preflightError: null,
  wslOnly: false,
};

describe("desktopWslState", () => {
  it("replaces cached state with refreshed live desktop state", async () => {
    const refreshedState: DesktopWslState = {
      ...wslState,
      preflightError: "WSL backend stopped unexpectedly.",
    };
    let currentState = wslState;
    const getWslState = vi.fn(async () => currentState);
    const atom = createDesktopWslStateAtom(() => ({ getWslState }));
    const registry = AtomRegistry.make();
    registry.mount(atom);

    await vi.waitFor(() => {
      expect(AsyncResult.value(registry.get(atom))).toEqual(
        expect.objectContaining({ _tag: "Some", value: wslState }),
      );
    });

    currentState = refreshedState;
    registry.refresh(atom);

    await vi.waitFor(() => {
      expect(AsyncResult.value(registry.get(atom))).toEqual(
        expect.objectContaining({ _tag: "Some", value: refreshedState }),
      );
    });
    expect(getWslState).toHaveBeenCalledTimes(2);
    registry.dispose();
  });
});
