"use client";

import { FILL_PREVIEW_VIEWPORT, type ScopedThreadRef } from "@specweave-studio/contracts";
import { GripVerticalIcon, PanelRightIcon, PictureInPicture2, XIcon } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useChatCanvas } from "../chat/ChatCanvasContext";
import type { ChatCanvasLane } from "../chat/chatCanvasLayout";
import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import {
  findActiveBrowserRecordingRuntimeTabId,
  useActiveBrowserRecordingTabIds,
} from "~/browser/browserRecording";
import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";
import type { BrowserViewportResizeDirection } from "~/browser/browserViewportLayout";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { useRendersServerTabNatively } from "~/browser/previewRuntime";
import { type ServerBrowserHandle, ServerBrowserSurface } from "~/browser/ServerBrowserSurface";
import {
  closeServerPictureInPicture,
  openServerPictureInPicture,
  serverPictureInPictureKey,
  supportsServerPictureInPicture,
  useServerPictureInPictureKey,
} from "~/browser/serverPictureInPicture";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { useThreadPreviewState } from "~/previewStateStore";
import {
  DEFAULT_PREVIEW_MINI_PLAYER_PLACEMENT,
  type PreviewMiniPlayerPlacement,
  type PreviewMiniPlayerSize,
  type PreviewMiniPlayerSource,
  type PreviewMiniPlayerState,
  previewMiniPlayerSourceKey,
  usePreviewMiniPlayerStore,
} from "~/previewMiniPlayerStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { useDeviceState } from "~/state/device";

import { DeviceStreamView } from "../device/DeviceStreamView";
import type { DeviceScreenSize } from "@specweave-studio/client-runtime/device/stream";
import type { PreviewStreamViewport } from "@specweave-studio/client-runtime/preview/server-browser-stream";
import { previewBridge } from "./previewBridge";
import {
  clampPreviewMiniPlayerPosition,
  NO_PREVIEW_MINI_PLAYER_OBSTACLES,
  PREVIEW_MINI_PLAYER_BAR_HEIGHT,
  PREVIEW_MINI_PLAYER_CORNER_RADIUS,
  PREVIEW_MINI_PLAYER_EDGE_GAP,
  PREVIEW_MINI_PLAYER_KEY_STEP,
  PREVIEW_MINI_PLAYER_WEBVIEW_Z_INDEX,
  type PreviewMiniPlayerFrame,
  resizePreviewMiniPlayer,
  resolveDeviceMiniPlayerCornerRadius,
  resolveDeviceMiniPlayerSourceSize,
  resolvePreviewMiniPlayerSourceSize,
} from "./previewMiniPlayerLayout";

interface PointerGesture {
  readonly pointerId: number;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly frame: PreviewMiniPlayerFrame;
  readonly direction: BrowserViewportResizeDirection | null;
  /** What Escape puts back. */
  readonly origin: PreviewMiniPlayerPlacement;
  /** Holds the pointer capture, so a press on a button still clicks it. */
  readonly target: Element;
  readonly onKeyDown: (event: KeyboardEvent) => void;
  moved: boolean;
}

// A pointer that travels less than this is a click on the bar, not a drag.
const HANDLE_TAP_SLOP_PX = 6;

interface Props {
  readonly threadRef: ScopedThreadRef;
  readonly miniPlayer: PreviewMiniPlayerState;
}

const frameCornerRadius = () => PREVIEW_MINI_PLAYER_CORNER_RADIUS;

// Invisible grab zones straddling each edge; the cursor is the only affordance.
// The top corners stay 16px so they end before the bar's first and last button.
const RESIZE_HANDLES: ReadonlyArray<{
  readonly direction: BrowserViewportResizeDirection;
  readonly className: string;
}> = [
  { direction: "north", className: "inset-x-0 -top-1.5 h-2.5 cursor-ns-resize" },
  { direction: "south", className: "inset-x-0 -bottom-1.5 h-2.5 cursor-ns-resize" },
  { direction: "west", className: "inset-y-0 -left-1.5 w-2.5 cursor-ew-resize" },
  { direction: "east", className: "inset-y-0 -right-1.5 w-2.5 cursor-ew-resize" },
  { direction: "northwest", className: "-left-2 -top-2 size-4 cursor-nwse-resize" },
  { direction: "northeast", className: "-right-2 -top-2 size-4 cursor-nesw-resize" },
  { direction: "southwest", className: "-bottom-2 -left-2 size-5 cursor-nesw-resize" },
  { direction: "southeast", className: "-bottom-2 -right-2 size-5 cursor-nwse-resize" },
];

const ARROW_KEYS: Readonly<Record<string, { readonly x: number; readonly y: number }>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

function pageLabel(title: string, url: string): string {
  if (title.trim()) return title;
  try {
    const parsed = new URL(url);
    return parsed.host || parsed.pathname.split("/").pop() || url;
  } catch {
    return url;
  }
}

/** Floats the thread's browser tab or device stream over chat. */
export function ThreadPreviewMiniPlayer({ threadRef, miniPlayer }: Props) {
  const { source } = miniPlayer;
  return source.kind === "browser" ? (
    <BrowserMiniPlayer
      key={source.tabId}
      threadRef={threadRef}
      tabId={source.tabId}
      miniPlayer={miniPlayer}
    />
  ) : (
    <DeviceMiniPlayer
      key={previewMiniPlayerSourceKey(source)}
      threadRef={threadRef}
      source={source}
      miniPlayer={miniPlayer}
    />
  );
}

function BrowserMiniPlayer({ threadRef, tabId, miniPlayer }: Props & { readonly tabId: string }) {
  const previewState = useThreadPreviewState(threadRef);
  const snapshot = previewState.sessions[tabId] ?? null;
  const runtimeTabId = previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId);
  const recordingTabIds = useActiveBrowserRecordingTabIds();
  const recording =
    recordingTabIds.has(runtimeTabId) ||
    findActiveBrowserRecordingRuntimeTabId(threadRef, tabId) !== null;
  const desktopOverlay = previewState.desktopByTabId[tabId] ?? null;
  const fittedSourceContent = useBrowserSurfaceStore(
    (state) => state.byTabId[runtimeTabId]?.fittedSourceContent ?? null,
  );
  const nativeServerTab = useRendersServerTabNatively(threadRef.environmentId, snapshot);
  const serverTab = snapshot?.runtime === "server" && !nativeServerTab;
  const [streamViewport, setStreamViewport] = useState<PreviewStreamViewport | null>(null);
  const serverSurfaceRef = useRef<ServerBrowserHandle | null>(null);
  const serverPictureInPicture =
    useServerPictureInPictureKey() === serverPictureInPictureKey(threadRef.threadId, tabId);
  const sourceSize =
    serverTab && streamViewport
      ? streamViewport
      : resolvePreviewMiniPlayerSourceSize(
          snapshot?.viewport ?? FILL_PREVIEW_VIEWPORT,
          fittedSourceContent,
          desktopOverlay?.zoomFactor ?? 1,
        );

  const openInPanel = () => {
    usePreviewMiniPlayerStore.getState().close(threadRef);
    useRightPanelStore.getState().openBrowser(threadRef, tabId);
  };

  const toggleNativePictureInPicture = async () => {
    try {
      if (serverTab) {
        if (serverPictureInPicture) closeServerPictureInPicture();
        else
          await openServerPictureInPicture({
            ...threadRef,
            tabId,
            seed: serverSurfaceRef.current?.canvas() ?? null,
          });
      } else if (previewBridge) {
        const operation = desktopOverlay?.pictureInPicture
          ? previewBridge.pictureInPicture.close
          : previewBridge.pictureInPicture.open;
        await operation(runtimeTabId);
      }
    } catch (error) {
      toastManager.add({
        type: "error",
        title: serverTab ? "Unable to pop out preview" : "Unable to update popped-out preview",
        description: error instanceof Error ? error.message : "An error occurred.",
      });
    }
  };

  if (!snapshot) return null;
  const title =
    snapshot.navStatus._tag === "Idle"
      ? "Preview"
      : pageLabel(snapshot.navStatus.title, snapshot.navStatus.url);
  const poppedOut = serverTab ? serverPictureInPicture : Boolean(desktopOverlay?.pictureInPicture);
  const canPopOut = serverTab ? supportsServerPictureInPicture() : true;

  return (
    <MiniPlayerShell
      threadRef={threadRef}
      miniPlayer={miniPlayer}
      sourceSize={sourceSize}
      label="Floating browser preview"
      title={title}
      recording={recording}
      onOpenInPanel={openInPanel}
      toolbarActions={
        canPopOut ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant={poppedOut ? "secondary" : "ghost"}
                  size="icon-xs"
                  aria-label={
                    poppedOut ? "Close popped-out preview" : "Pop preview into separate window"
                  }
                  disabled={!serverTab && !desktopOverlay?.hasWebContents}
                  onClick={toggleNativePictureInPicture}
                />
              }
            >
              <PictureInPicture2 />
            </TooltipTrigger>
            <TooltipPopup side="top">
              {poppedOut ? "Close separate window" : "Pop into separate window"}
            </TooltipPopup>
          </Tooltip>
        ) : null
      }
    >
      {(frame) =>
        serverTab ? (
          <div
            className="pointer-events-auto absolute inset-0 overflow-hidden rounded-[inherit]"
            style={{ zIndex: PREVIEW_MINI_PLAYER_WEBVIEW_Z_INDEX }}
          >
            <ServerBrowserSurface
              ref={serverSurfaceRef}
              environmentId={threadRef.environmentId}
              threadId={threadRef.threadId}
              tabId={tabId}
              visible
              followSize={false}
              controlPosition="bottom"
              onViewport={setStreamViewport}
              className="size-full"
            />
          </div>
        ) : (
          <>
            <BrowserSurfaceSlot
              tabId={runtimeTabId}
              visible={Boolean(desktopOverlay?.hasWebContents)}
              cornerRadius={PREVIEW_MINI_PLAYER_CORNER_RADIUS}
              zIndex={PREVIEW_MINI_PLAYER_WEBVIEW_Z_INDEX}
              fitSourceContent
              layoutVersion={`${frame.x}:${frame.y}`}
              className="absolute inset-0"
            />
            {!desktopOverlay?.hasWebContents ? (
              <div className="pointer-events-none absolute inset-0 z-[49] flex items-center justify-center rounded-[inherit] bg-muted text-xs text-muted-foreground">
                Reconnecting preview…
              </div>
            ) : null}
          </>
        )
      }
    </MiniPlayerShell>
  );
}

function DeviceMiniPlayer({
  threadRef,
  source,
  miniPlayer,
}: Props & { readonly source: Extract<PreviewMiniPlayerSource, { kind: "device" }> }) {
  const { state: deviceState } = useDeviceState(threadRef.environmentId);
  const [screen, setScreen] = useState<DeviceScreenSize | null>(null);
  const sourceSize = resolveDeviceMiniPlayerSourceSize(source.platform, screen);
  const device = deviceState.devices.find(
    (entry) => entry.hostId === source.hostId && entry.id === source.deviceId,
  );
  const hostLabel =
    deviceState.hosts.find((host) => host.id === source.hostId)?.label ?? "Device host";
  const cornerRadius = useCallback(
    (player: PreviewMiniPlayerSize) => resolveDeviceMiniPlayerCornerRadius(source.platform, player),
    [source.platform],
  );

  const openInPanel = () => {
    usePreviewMiniPlayerStore.getState().close(threadRef);
    useRightPanelStore.getState().openDevice(threadRef, {
      hostId: source.hostId,
      deviceId: source.deviceId,
      platform: source.platform,
      name: source.name,
    });
  };

  return (
    <MiniPlayerShell
      threadRef={threadRef}
      miniPlayer={miniPlayer}
      sourceSize={sourceSize}
      label="Floating device preview"
      title={device?.name ?? source.name}
      onOpenInPanel={openInPanel}
      cornerRadius={cornerRadius}
    >
      {() => (
        // The stream is DOM, so it takes the band the browser's native webview would.
        <div
          className="pointer-events-auto absolute inset-0 overflow-hidden rounded-[inherit]"
          style={{ zIndex: PREVIEW_MINI_PLAYER_WEBVIEW_Z_INDEX }}
        >
          <DeviceStreamView
            environmentId={threadRef.environmentId}
            platform={source.platform}
            deviceId={source.deviceId}
            hostId={source.hostId}
            deviceName={device?.name ?? source.name}
            deviceModel={device?.model}
            deviceDescription={`${hostLabel} · ${device?.version ?? source.platform}`}
            visible
            onScreen={setScreen}
          />
        </div>
      )}
    </MiniPlayerShell>
  );
}

/**
 * The frame, title bar and drag/resize gestures shared by every floating
 * source (exported for the floating-preview fixture). The bar sits above the
 * content, so the player's controls never cover the page's own, and it is
 * always shown: hiding Dock behind a hover target left people with no visible
 * way back to the panel. The whole bar drags, its buttons included; a press
 * that stays inside the tap slop is still a click.
 */
export function MiniPlayerShell({
  threadRef,
  miniPlayer,
  sourceSize,
  label,
  title,
  onOpenInPanel,
  toolbarActions,
  recording = false,
  cornerRadius = frameCornerRadius,
  children,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly miniPlayer: PreviewMiniPlayerState;
  readonly sourceSize: PreviewMiniPlayerSize;
  readonly label: string;
  /** What the bar names: the page or the device. */
  readonly title?: string;
  readonly onOpenInPanel: () => void;
  readonly toolbarActions?: ReactNode;
  readonly recording?: boolean;
  /** The clip radius of the content for a given content size. */
  readonly cornerRadius?: (content: PreviewMiniPlayerSize) => number;
  readonly children: (frame: PreviewMiniPlayerFrame) => ReactNode;
}) {
  const canvas = useChatCanvas();
  const gestureRef = useRef<PointerGesture | null>(null);
  const suppressClickRef = useRef(false);
  const [gesture, setGesture] = useState<{
    readonly kind: "drag" | "resize";
    /** Where chat was when the gesture began; a drag holds it there. */
    readonly chat: ChatCanvasLane | null;
  } | null>(null);
  const gesturing = gesture?.kind ?? null;
  const heldChat = gesture?.kind === "drag" ? gesture.chat : null;
  const container = canvas?.container ?? null;
  const obstacles = NO_PREVIEW_MINI_PLAYER_OBSTACLES;
  const chrome = PREVIEW_MINI_PLAYER_BAR_HEIGHT;
  const sourceKey = previewMiniPlayerSourceKey(miniPlayer.source);
  const frame = canvas?.previewKey === sourceKey ? canvas.layout.frame : null;
  const { width: sourceWidth, height: sourceHeight } = sourceSize;
  const reportPreview = canvas?.reportPreview;
  const clearPreview = canvas?.clearPreview;
  useLayoutEffect(() => {
    reportPreview?.({
      key: sourceKey,
      width: miniPlayer.width,
      position: miniPlayer.position,
      lastInteraction: miniPlayer.lastInteraction,
      source: { width: sourceWidth, height: sourceHeight },
      chrome,
      ...(heldChat ? { heldChat } : {}),
    });
  }, [
    reportPreview,
    sourceKey,
    miniPlayer.width,
    miniPlayer.position,
    miniPlayer.lastInteraction,
    sourceWidth,
    sourceHeight,
    chrome,
    heldChat,
  ]);
  useLayoutEffect(() => () => clearPreview?.(sourceKey), [clearPreview, sourceKey]);
  // A gesture cut short by an unmount must not leave its Escape listener behind.
  useLayoutEffect(
    () => () => {
      const gesture = gestureRef.current;
      if (gesture) window.removeEventListener("keydown", gesture.onKeyDown, true);
      gestureRef.current = null;
    },
    [],
  );

  const contentRadius = frame
    ? cornerRadius({ width: frame.width, height: Math.max(1, frame.height - chrome) })
    : PREVIEW_MINI_PLAYER_CORNER_RADIUS;

  const close = () => {
    usePreviewMiniPlayerStore.getState().close(threadRef);
  };

  /** Ends the gesture however it stopped; `cancel` puts back what it started from. */
  const finishGesture = (cancel: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    gestureRef.current = null;
    window.removeEventListener("keydown", gesture.onKeyDown, true);
    if (gesture.target.hasPointerCapture(gesture.pointerId)) {
      gesture.target.releasePointerCapture(gesture.pointerId);
    }
    if (gesture.moved) {
      if (cancel) {
        usePreviewMiniPlayerStore.getState().place(threadRef, sourceKey, gesture.origin);
      }
      // The click that follows a drag belongs to the drag, not to the button under it.
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
    setGesture(null);
  };

  const beginGesture = (
    event: ReactPointerEvent<HTMLElement>,
    direction: BrowserViewportResizeDirection | null,
  ) => {
    if (event.button !== 0 || !frame || !(event.target instanceof Element)) return;
    finishGesture(false);
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      finishGesture(true);
    };
    // Capturing on the pressed element keeps a button's own click intact,
    // while its pointer events still bubble to the handlers on the bar.
    const target = direction === null ? event.target : event.currentTarget;
    gestureRef.current = {
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      frame,
      direction,
      origin: {
        position: miniPlayer.position,
        width: miniPlayer.width,
        lastInteraction: miniPlayer.lastInteraction,
      },
      target,
      onKeyDown,
      moved: false,
    };
    target.setPointerCapture(event.pointerId);
    window.addEventListener("keydown", onKeyDown, true);
    event.stopPropagation();
    if (direction !== null) event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !container) return;
    // The release happened where no event reached us; do not follow a bare hover.
    if (event.buttons === 0) {
      finishGesture(false);
      return;
    }
    const delta = { x: event.clientX - gesture.pointerX, y: event.clientY - gesture.pointerY };
    if (!gesture.moved && Math.hypot(delta.x, delta.y) < HANDLE_TAP_SLOP_PX) return;
    if (!gesture.moved) {
      gesture.moved = true;
      setGesture({
        kind: gesture.direction === null ? "drag" : "resize",
        chat: canvas?.layout.chat ?? null,
      });
    }
    const store = usePreviewMiniPlayerStore.getState();
    if (gesture.direction === null) {
      store.move(
        threadRef,
        sourceKey,
        clampPreviewMiniPlayerPosition(
          { x: gesture.frame.x + delta.x, y: gesture.frame.y + delta.y },
          container,
          gesture.frame,
          obstacles,
        ),
      );
      return;
    }
    const next = resizePreviewMiniPlayer({
      start: gesture.frame,
      direction: gesture.direction,
      delta,
      source: sourceSize,
      container,
      obstacles,
      chrome,
    });
    store.resize(threadRef, sourceKey, next.width, { x: next.x, y: next.y });
  };

  const endGesture = (event: ReactPointerEvent<HTMLElement>) => {
    if (gestureRef.current?.pointerId === event.pointerId) finishGesture(false);
  };

  const gestureHandlers = {
    onPointerMove: handlePointerMove,
    onPointerUp: endGesture,
    onPointerCancel: endGesture,
    onLostPointerCapture: endGesture,
  };

  const handleBarClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const handleBarDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest("button:not([data-preview-mini-player-handle])")
    ) {
      return;
    }
    usePreviewMiniPlayerStore
      .getState()
      .place(threadRef, sourceKey, DEFAULT_PREVIEW_MINI_PLAYER_PLACEMENT);
  };

  /** Arrows move; Shift plus arrows resize, growing toward whichever side has room. */
  const handleHandleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const arrow = ARROW_KEYS[event.key];
    if (!arrow || !frame || !container || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const store = usePreviewMiniPlayerStore.getState();
    const step = PREVIEW_MINI_PLAYER_KEY_STEP;
    if (!event.shiftKey) {
      store.move(
        threadRef,
        sourceKey,
        clampPreviewMiniPlayerPosition(
          { x: frame.x + arrow.x * step, y: frame.y + arrow.y * step },
          container,
          frame,
          obstacles,
        ),
      );
      return;
    }
    const grow = (arrow.x || arrow.y) * step;
    const limit = PREVIEW_MINI_PLAYER_EDGE_GAP;
    const direction: BrowserViewportResizeDirection = arrow.x
      ? frame.x + frame.width + Math.max(0, grow) <= container.width - limit
        ? "east"
        : "west"
      : frame.y + frame.height + Math.max(0, grow) <= container.height - limit
        ? "south"
        : "north";
    const towardStart = direction === "west" || direction === "north";
    const next = resizePreviewMiniPlayer({
      start: frame,
      direction,
      delta: {
        x: arrow.x ? (towardStart ? -grow : grow) : 0,
        y: arrow.y ? (towardStart ? -grow : grow) : 0,
      },
      source: sourceSize,
      container,
      obstacles,
      chrome,
    });
    store.resize(threadRef, sourceKey, next.width, { x: next.x, y: next.y });
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      {frame ? (
        <section
          aria-label={label}
          data-preview-mini-player={sourceKey}
          data-preview-mini-player-gesture={gesturing ?? undefined}
          className="pointer-events-none absolute select-none"
          style={{
            left: frame.x,
            top: frame.y,
            width: frame.width,
            height: frame.height,
            // The bottom corners follow the content, so a phone-shaped stream has no backing showing.
            borderRadius: `${PREVIEW_MINI_PLAYER_CORNER_RADIUS}px ${PREVIEW_MINI_PLAYER_CORNER_RADIUS}px ${contentRadius}px ${contentRadius}px`,
          }}
        >
          <div className="absolute inset-0 z-[47] rounded-[inherit] bg-muted shadow-2xl/35" />
          <div
            role="toolbar"
            aria-label="Floating preview controls"
            data-preview-mini-player-toolbar=""
            className={cn(
              "pointer-events-auto absolute inset-x-0 top-0 z-[49] flex touch-none items-center gap-0.5 rounded-t-[inherit] px-2 text-foreground",
              gesturing === "drag" ? "cursor-grabbing" : "cursor-grab",
            )}
            style={{ height: chrome }}
            onPointerDown={(event) => beginGesture(event, null)}
            onClickCapture={handleBarClickCapture}
            onDoubleClick={handleBarDoubleClick}
            {...gestureHandlers}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    data-preview-mini-player-handle=""
                    aria-label="Move floating preview"
                    aria-description="Arrow keys move it. Shift and arrow keys resize it."
                    className="flex h-6 w-5 shrink-0 cursor-[inherit] items-center justify-center rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onKeyDown={handleHandleKeyDown}
                  />
                }
              >
                <GripVerticalIcon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="top">
                Drag the bar to move · drag an edge to resize · double-click to reset
              </TooltipPopup>
            </Tooltip>
            <span
              data-preview-mini-player-title=""
              className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground"
            >
              {title}
            </span>
            {recording ? (
              <span
                role="status"
                aria-label="Recording preview"
                className="flex size-6 shrink-0 items-center justify-center"
              >
                <span className="size-2 rounded-full bg-destructive motion-safe:animate-status-pulse" />
              </span>
            ) : null}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label="Dock preview in right panel"
                    className="gap-1 px-1.5"
                    onClick={onOpenInPanel}
                  />
                }
              >
                <PanelRightIcon />
                Dock
              </TooltipTrigger>
              <TooltipPopup side="top">Dock back in the right panel</TooltipPopup>
            </Tooltip>
            {toolbarActions}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Close floating preview"
                    onClick={close}
                  />
                }
              >
                <XIcon />
              </TooltipTrigger>
              <TooltipPopup side="top">Close floating preview</TooltipPopup>
            </Tooltip>
          </div>

          <div
            data-preview-mini-player-content=""
            className="pointer-events-none absolute inset-x-0 bottom-0"
            style={{ top: chrome, borderRadius: contentRadius }}
          >
            {children(frame)}
            {gesturing ? (
              // Keeps the page from taking the pointer while the frame moves under it.
              <div
                data-preview-mini-player-shield=""
                className="pointer-events-auto absolute inset-0 z-[49] rounded-[inherit]"
              />
            ) : null}
          </div>
          <div
            className={cn(
              "pointer-events-none absolute inset-0 z-[49] rounded-[inherit] ring-1 ring-inset",
              gesturing ? "ring-ring" : "ring-border/80",
            )}
          />
          {RESIZE_HANDLES.map(({ direction, className }) => (
            <div
              key={direction}
              role="presentation"
              data-preview-mini-player-resize={direction}
              className={cn("pointer-events-auto absolute z-[49] touch-none", className)}
              onPointerDown={(event) => beginGesture(event, direction)}
              {...gestureHandlers}
            />
          ))}
        </section>
      ) : null}
    </div>
  );
}
