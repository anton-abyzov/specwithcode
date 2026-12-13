import { act, createElement, useLayoutEffect } from "react";
import { create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ComposerHandleContext, type ComposerHandleRef } from "../../composerHandleContext";
import { useComposerMenuProps } from "./composerEventScope";

class FakeElement {
  constructor(private readonly matchingSelector: string | null) {}

  closest(selector: string): FakeElement | null {
    return this.matchingSelector !== null &&
      selector.split(",").some((candidate) => candidate === this.matchingSelector)
      ? this
      : null;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("composer menu focus", () => {
  it.each([
    ["an open menu", '[data-chat-composer-floating-layer="true"]', true],
    ["an unmounted menu", null, true],
    ["another control", "input", false],
  ])("closes while focus is on %s", async (_label, selector, shouldFocusComposer) => {
    const body = new FakeElement(null);
    const editor = new FakeElement(null);
    const activeElement = selector === null ? body : new FakeElement(selector);
    const document = { body, activeElement };
    const composerRef = {
      current: { focusAtEnd: () => (document.activeElement = editor) },
    } as unknown as ComposerHandleRef;
    vi.stubGlobal("Element", FakeElement);
    vi.stubGlobal("document", document);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let menuProps: ReturnType<typeof useComposerMenuProps> | undefined;
    function Probe() {
      const props = useComposerMenuProps();
      useLayoutEffect(() => {
        menuProps = props;
      }, [props]);
      return null;
    }
    const renderer = await act(() =>
      create(createElement(ComposerHandleContext, { value: composerRef }, createElement(Probe))),
    );
    try {
      expect(menuProps?.finalFocus?.()).toBe(false);
      expect(document.activeElement).toBe(shouldFocusComposer ? editor : activeElement);
    } finally {
      await act(() => renderer.unmount());
    }
  });
});

