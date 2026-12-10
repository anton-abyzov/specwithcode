// @vitest-environment jsdom
import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import { PageHiddenContext, useAtomValueWhileShown } from "./shownPage";

it("a hidden page keeps its last value and never reads the atom", async () => {
  let reads = 0;
  // Like a thread state atom: built on each read that nothing keeps subscribed.
  const source = Atom.make(() => {
    reads += 1;
    return `value-${reads}`;
  });
  const registry = AtomRegistry.make();
  const seen: string[] = [];
  function Reader({ tick }: { readonly tick: number }) {
    seen.push(`${tick}:${useAtomValueWhileShown(source, "fallback")}`);
    return null;
  }
  const render = (hidden: boolean, tick: number) => (
    <RegistryContext.Provider value={registry}>
      <PageHiddenContext value={hidden}>
        <Reader tick={tick} />
      </PageHiddenContext>
    </RegistryContext.Provider>
  );
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(render(false, 1)));
    expect(seen.at(-1)).toBe("1:value-1");
    const shownReads = reads;

    // Hidden: re-renders return the value last shown and build nothing.
    await act(() => root.render(render(true, 2)));
    await act(() => root.render(render(true, 3)));
    expect(seen.at(-1)).toBe("3:value-1");
    expect(reads).toBe(shownReads);

    // Shown again: it reads the atom again.
    await act(() => root.render(render(false, 4)));
    expect(seen.at(-1)?.startsWith("4:value-")).toBe(true);
  } finally {
    await act(() => root.unmount());
  }
});

it("a component first rendered while hidden gets the fallback and reads nothing", async () => {
  let reads = 0;
  const source = Atom.make(() => {
    reads += 1;
    return "live";
  });
  const registry = AtomRegistry.make();
  let seen = "";
  function Reader() {
    seen = useAtomValueWhileShown(source, "none", (value) => value.toUpperCase());
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <PageHiddenContext value={true}>
            <Reader />
          </PageHiddenContext>
        </RegistryContext.Provider>,
      ),
    );
    expect(seen).toBe("none");
    expect(reads).toBe(0);
    await act(() =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <PageHiddenContext value={false}>
            <Reader />
          </PageHiddenContext>
        </RegistryContext.Provider>,
      ),
    );
    expect(seen).toBe("LIVE");
  } finally {
    await act(() => root.unmount());
  }
});
