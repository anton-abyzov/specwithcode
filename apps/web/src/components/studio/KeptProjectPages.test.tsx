// @vitest-environment jsdom

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { hiddenPageCounts, useProjectionReader } from "../../state/pageRetention";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { whiteboardRequestOf, type WhiteboardRequest } from "../office/whiteboard/quickWhiteboard";
import { KEPT_PROJECT_PAGES_HIDDEN_EVICT_MS, KeptProjectPages } from "./KeptProjectPages";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const popup = () => document.querySelector("[data-slot='popover-popup']");

/** A page whose effect acts on a selection prop, as the thread pane's correction does. */
function Page({
  name,
  selected,
  select,
}: {
  name: string;
  selected: string;
  select: (id: string) => void;
}) {
  useProjectionReader(name);
  useProjectionReader(name);
  useEffect(() => {
    if (selected !== "host") select("host");
  }, [selected, select]);
  return (
    <div data-page={name}>
      <Popover>
        <PopoverTrigger>Open {name}</PopoverTrigger>
        <PopoverPopup>{name} details</PopoverPopup>
      </Popover>
    </div>
  );
}

async function show(name: string, selected: string, select: (id: string) => void) {
  await act(async () =>
    root.render(
      <KeptProjectPages
        pageKey={name}
        page={<Page key={name} name={name} selected={selected} select={select} />}
        isLive={() => true}
      />,
    ),
  );
}

describe("kept project pages", () => {
  it("counts distinct hidden thread readers and releases them with their pages", async () => {
    const select = vi.fn();
    await show("a", "host", select);
    expect(hiddenPageCounts()).toEqual({ hiddenPages: 0, hiddenThreads: 0 });
    await show("b", "host", select);
    expect(hiddenPageCounts()).toEqual({ hiddenPages: 1, hiddenThreads: 1 });
    await show("c", "host", select);
    expect(hiddenPageCounts()).toEqual({ hiddenPages: 1, hiddenThreads: 1 });
    await act(async () => root.render(null));
    expect(hiddenPageCounts()).toEqual({ hiddenPages: 0, hiddenThreads: 0 });
  });

  it("closes a popup of the page left without rendering it with the props it was entered with", async () => {
    const selectA = vi.fn();
    // Entered from a link to a subagent; its effect moves the selection to the host.
    await show("a", "subagent", selectA);
    expect(selectA).toHaveBeenCalledWith("host");
    await show("a", "host", selectA);
    await act(async () =>
      container.querySelector<HTMLButtonElement>("[data-page='a'] button")?.click(),
    );
    expect(popup()).not.toBeNull();
    selectA.mockClear();

    await show("b", "host", vi.fn());

    expect(popup()).toBeNull();
    expect(selectA).not.toHaveBeenCalled();
    // The page left is kept, hidden.
    expect(container.querySelector<HTMLElement>("[data-page='a']")?.style.display).toBe("none");
    expect(container.querySelector<HTMLElement>("[data-page='b']")?.style.display).not.toBe("none");
  });

  it("gives a page left with a popup open nothing of the next page's whiteboard request", async () => {
    const made: string[] = [];
    function BoardPage({ name, request }: { name: string; request: WhiteboardRequest }) {
      useEffect(() => {
        if (request === "new") made.push(name);
      }, [name, request]);
      return <Page name={name} selected="host" select={() => undefined} />;
    }
    const showBoards = (name: string, request: WhiteboardRequest) =>
      act(async () =>
        root.render(
          <KeptProjectPages
            pageKey={name}
            page={<BoardPage key={name} name={name} request={request} />}
            isLive={() => true}
          />,
        ),
      );
    await showBoards("a", null);
    await act(async () =>
      container.querySelector<HTMLButtonElement>("[data-page='a'] button")?.click(),
    );
    expect(popup()).not.toBeNull();
    await showBoards("b", whiteboardRequestOf({ new: "whiteboard" }));
    expect(made).toEqual(["b"]);
  });

  it("hides a page left without popups at once", async () => {
    await show("a", "host", vi.fn());
    await show("b", "host", vi.fn());
    expect(container.querySelector<HTMLElement>("[data-page='a']")?.style.display).toBe("none");
    expect(container.querySelector<HTMLElement>("[data-page='b']")?.style.display).not.toBe("none");
  });

  it("keeps hidden pages across brief hides and drops them after a sustained hide", async () => {
    vi.useFakeTimers();
    await show("a", "host", vi.fn());
    await show("b", "host", vi.fn());
    expect(container.querySelector("[data-page='a']")).not.toBeNull();
    let state: DocumentVisibilityState = "hidden";
    const descriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    try {
      // Brief hide and return keeps the hidden project page warm.
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        vi.advanceTimersByTime(KEPT_PROJECT_PAGES_HIDDEN_EVICT_MS - 1_000);
      });
      expect(container.querySelector("[data-page='a']")).not.toBeNull();
      state = "visible";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        vi.advanceTimersByTime(KEPT_PROJECT_PAGES_HIDDEN_EVICT_MS + 1_000);
      });
      expect(container.querySelector("[data-page='a']")).not.toBeNull();

      // Sustained hide past the threshold drops the hidden project page.
      state = "hidden";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        vi.advanceTimersByTime(KEPT_PROJECT_PAGES_HIDDEN_EVICT_MS);
      });
      expect(container.querySelector("[data-page='a']")).toBeNull();
      expect(container.querySelector("[data-page='b']")).not.toBeNull();
    } finally {
      vi.useRealTimers();
      if (descriptor) {
        Object.defineProperty(document, "visibilityState", descriptor);
      } else {
        delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
      }
    }
  });
});
