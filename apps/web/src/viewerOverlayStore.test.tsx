import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { EnvironmentId } from "@specweave-studio/contracts";

import {
  MAX_VIEWER_LINK_HISTORY,
  useViewerOverlay,
  useViewerOverlayStore,
  type ViewerLinkTarget,
  type ViewerOverlaySlots,
} from "./viewerOverlayStore";

const slot = {} as HTMLElement;
const actionsSlot = {} as HTMLElement;
let renderer: ReactTestRenderer | undefined;
const seen: Record<string, HTMLElement | null> = {};

function Viewer(props: {
  name: string;
  open: boolean;
  onClose: () => void;
  file?: string | null;
  onBack?: () => void;
}) {
  const slots: ViewerOverlaySlots | null = useViewerOverlay({
    open: props.open,
    title: props.file ?? props.name,
    kind: props.file ? "File" : "Report",
    badge: "MD",
    detail: "Oct 16 · 55 words",
    trail: props.file ? [{ kind: "Report", title: props.name }] : undefined,
    onBack: props.file ? props.onBack : null,
    onClose: props.onClose,
  });
  seen[props.name] = slots?.content ?? null;
  return null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useViewerOverlayStore.setState({ active: null, slot, actionsSlot });
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  vi.unstubAllGlobals();
});

it("shows one viewer at a time: opening another closes the first", async () => {
  const closeReport = vi.fn();
  const closeVideo = vi.fn();
  const tree = (videoOpen: boolean) => (
    <>
      <Viewer name="report" open onClose={closeReport} />
      <Viewer name="video" open={videoOpen} onClose={closeVideo} />
    </>
  );
  await act(async () => {
    renderer = create(tree(false));
  });
  expect(seen.report).toBe(slot);
  expect(useViewerOverlayStore.getState().active?.title).toBe("report");
  await act(async () => renderer!.update(tree(true)));
  expect(closeReport).toHaveBeenCalledOnce();
  expect(useViewerOverlayStore.getState().active?.title).toBe("video");
  expect(closeVideo).not.toHaveBeenCalled();
});

it("tells the header what is open and where: kind, badge, detail, trail and Back", async () => {
  const onClose = vi.fn();
  const onBack = vi.fn();
  await act(async () => {
    renderer = create(<Viewer name="Release notes" open onClose={onClose} />);
  });
  const opened = useViewerOverlayStore.getState().active!;
  expect(opened).toMatchObject({
    title: "Release notes",
    kind: "Report",
    badge: "MD",
    detail: "Oct 16 · 55 words",
    trail: [],
    onBack: null,
  });

  // Opening a linked file inside the report deepens the trail in place.
  await act(async () =>
    renderer!.update(
      <Viewer name="Release notes" open onClose={onClose} file="cds.css" onBack={onBack} />,
    ),
  );
  const deeper = useViewerOverlayStore.getState().active!;
  expect(deeper.key).toBe(opened.key);
  expect(deeper).toMatchObject({
    title: "cds.css",
    kind: "File",
    trail: [{ kind: "Report", title: "Release notes" }],
  });
  deeper.onBack!();
  expect(onBack).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

it("maintains a bounded linked history stack with step-back and direct breadcrumb jump", () => {
  const fileTarget = (path: string): ViewerLinkTarget => ({
    kind: "file",
    file: {
      environmentId: "env-1" as EnvironmentId,
      threadRef: null,
      cwd: "/repo",
      path,
      line: undefined,
    },
  });
  useViewerOverlayStore.getState().open({
    key: "base",
    title: "trial-lab.html",
    kind: "HTML",
    badge: "HTML",
    detail: null,
    threadRef: null,
    origin: "Library",
    trail: [],
    onBack: null,
  });

  const first = fileTarget("docs/guide-1.md");
  const second = fileTarget("docs/guide-2.md");
  const third = fileTarget("docs/guide-3.md");

  useViewerOverlayStore.getState().showLinked(first);
  useViewerOverlayStore.getState().showLinked(first); // deduplicates identical consecutive click
  expect(useViewerOverlayStore.getState().linkedHistory).toHaveLength(1);

  useViewerOverlayStore.getState().showLinked(second);
  useViewerOverlayStore.getState().showLinked(third);
  expect(useViewerOverlayStore.getState().linkedHistory).toHaveLength(3);
  expect(useViewerOverlayStore.getState().linked).toEqual(third);

  // Back steps one level at a time
  useViewerOverlayStore.getState().closeLinked();
  expect(useViewerOverlayStore.getState().linkedHistory).toHaveLength(2);
  expect(useViewerOverlayStore.getState().linked).toEqual(second);

  // Direct jump to depth 0 returns to base viewer
  useViewerOverlayStore.getState().popLinkedTo(0);
  expect(useViewerOverlayStore.getState().linked).toBeNull();
  expect(useViewerOverlayStore.getState().linkedHistory).toHaveLength(0);

  // History stays bounded at MAX_VIEWER_LINK_HISTORY and preserves base focus anchor
  const focus = vi.fn();
  class MockHtmlElement {
    readonly isConnected = true;
    readonly focus = focus;
  }
  const baseTrigger = new MockHtmlElement();
  vi.stubGlobal("HTMLElement", MockHtmlElement);
  vi.stubGlobal("document", { activeElement: baseTrigger });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  try {
    for (let i = 0; i < MAX_VIEWER_LINK_HISTORY + 5; i += 1) {
      useViewerOverlayStore.getState().showLinked(fileTarget(`docs/file-${i}.md`));
    }
    expect(useViewerOverlayStore.getState().linkedHistory).toHaveLength(MAX_VIEWER_LINK_HISTORY);
    expect(useViewerOverlayStore.getState().linkedFrom).toBe(baseTrigger);
    useViewerOverlayStore.getState().popLinkedTo(0);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("nested Back focuses a visible overlay control instead of the hidden base slot when the link trigger unmounted", () => {
  const hiddenSlotFocus = vi.fn();
  const visibleBackFocus = vi.fn();
  const disconnectedTriggerFocus = vi.fn();

  class MockElement {
    isConnected: boolean;
    hidden: boolean;
    readonly focus: ReturnType<typeof vi.fn>;
    private readonly candidates: ReadonlyArray<MockElement>;
    constructor(opts: {
      isConnected: boolean;
      hidden?: boolean;
      focus: ReturnType<typeof vi.fn>;
      candidates?: ReadonlyArray<MockElement>;
    }) {
      this.isConnected = opts.isConnected;
      this.hidden = opts.hidden ?? false;
      this.focus = opts.focus;
      this.candidates = opts.candidates ?? [];
    }
    closest(selector: string) {
      return this.hidden && selector.includes("[hidden]") ? this : null;
    }
    querySelectorAll() {
      return this.candidates;
    }
  }

  const hiddenBaseSlot = new MockElement({
    isConnected: true,
    hidden: true,
    focus: hiddenSlotFocus,
  });
  const unmountedTrigger = new MockElement({
    isConnected: true,
    focus: disconnectedTriggerFocus,
  });
  const hiddenInsideOverlay = new MockElement({
    isConnected: true,
    hidden: true,
    focus: hiddenSlotFocus,
  });
  const visibleBackButton = new MockElement({
    isConnected: true,
    hidden: false,
    focus: visibleBackFocus,
  });
  const overlayRoot = new MockElement({
    isConnected: true,
    focus: vi.fn(),
    candidates: [hiddenInsideOverlay, visibleBackButton],
  });

  vi.stubGlobal("HTMLElement", MockElement);
  vi.stubGlobal("document", {
    activeElement: unmountedTrigger,
    querySelector: (selector: string) =>
      selector === "[data-viewer-overlay]" ? overlayRoot : null,
  });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });

  try {
    useViewerOverlayStore.setState({
      slot: hiddenBaseSlot as unknown as HTMLElement,
    });
    useViewerOverlayStore.getState().open({
      key: "base",
      title: "Report",
      kind: "Report",
      badge: "MD",
      detail: null,
      threadRef: null,
      origin: "Library",
      trail: [],
      onBack: null,
    });

    const target = (path: string): ViewerLinkTarget => ({
      kind: "file",
      file: {
        environmentId: "env-1" as EnvironmentId,
        threadRef: null,
        cwd: "/repo",
        path,
        line: undefined,
      },
    });

    // Open A from base, then follow a link to B, then unmount A's link trigger.
    useViewerOverlayStore.getState().showLinked(target("docs/a.md"));
    useViewerOverlayStore.getState().showLinked(target("docs/b.md"));
    unmountedTrigger.isConnected = false;

    useViewerOverlayStore.getState().closeLinked();
    expect(useViewerOverlayStore.getState().linked?.kind).toBe("file");
    expect(hiddenSlotFocus).not.toHaveBeenCalled();
    expect(disconnectedTriggerFocus).not.toHaveBeenCalled();
    expect(visibleBackFocus).toHaveBeenCalledWith({ preventScroll: true });
  } finally {
    vi.unstubAllGlobals();
  }
});
