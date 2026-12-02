// Synthetic data only: no server, account or webview. The canvas, the layout
// rules, the store and the player shell are the production ones.
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { BrowserSurfaceSlot } from "../../src/browser/BrowserSurfaceSlot";
import { useBrowserSurfaceStore } from "../../src/browser/browserSurfaceStore";
import { resolveHostedBrowserWebviewWrapperStyle } from "../../src/browser/hostedBrowserWebviewStyle";
import { ChatCanvas } from "../../src/components/chat/ChatCanvas";
import { useChatCanvas } from "../../src/components/chat/ChatCanvasContext";
import { resolveDeviceMiniPlayerCornerRadius } from "../../src/components/preview/previewMiniPlayerLayout";
import { MiniPlayerShell } from "../../src/components/preview/ThreadPreviewMiniPlayer";
import {
  browserMiniPlayerSource,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "../../src/previewMiniPlayerStore";
import { applyThemePalette } from "../../src/themePalette";
import "../../src/components/studio/shell/shell.css";
import "./fixture.css";

const params = new URLSearchParams(location.search);
const dark = params.get("theme") === "dark";
const recording = params.get("recording") === "1";
const portrait = params.get("source") === "portrait";
const device = params.get("kind") === "device";
const width = Number(params.get("w") ?? 760);
const height = Number(params.get("h") ?? 560);
const composerHeight = 120;
// Electron only: a real <webview> guest, placed the way the desktop app places it.
const guest = params.get("guest");
document.documentElement.classList.toggle("dark", dark);
applyThemePalette("studio-chat", dark ? "dark" : "light");

const threadRef = { environmentId: "env-1", threadId: "thread-1" } as never;
// A letter page for portrait, a desktop viewport for landscape.
const sourceSize = portrait ? { width: 612, height: 792 } : { width: 1280, height: 800 };
usePreviewMiniPlayerStore.getState().open(threadRef, browserMiniPlayerSource("tab-1"));

function ChatStandIn() {
  const canvas = useChatCanvas();
  const chat = canvas?.layout.chat;
  if (!chat) return null;
  document.body.dataset.chatLeft = String(chat.left);
  return (
    <>
      <div
        data-chat-lane=""
        className="absolute inset-y-0 space-y-3 py-4 text-sm text-muted-foreground"
        style={{ left: chat.left, width: chat.width }}
      >
        {Array.from({ length: 9 }, (_, index) => (
          <p key={index} className="rounded-md bg-muted/60 p-2">
            Chat stand-in, message {index + 1}. The floating preview moves over or beside it.
          </p>
        ))}
      </div>
    </>
  );
}

function Player() {
  const miniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, threadRef),
  );
  if (!miniPlayer) return null;
  return (
    <MiniPlayerShell
      threadRef={threadRef}
      miniPlayer={miniPlayer}
      sourceSize={sourceSize}
      label="Floating browser preview"
      title={portrait ? "Resume.pdf" : "localhost:3000"}
      recording={recording}
      {...(device
        ? {
            cornerRadius: (content: { width: number; height: number }) =>
              resolveDeviceMiniPlayerCornerRadius("android", content),
          }
        : {})}
      toolbarActions={
        <button
          type="button"
          aria-label="Pop preview into separate window"
          className="flex size-6 shrink-0 items-center justify-center rounded-sm text-xs"
          onClick={() => {
            document.body.dataset.popped = String(Number(document.body.dataset.popped ?? 0) + 1);
          }}
        >
          ⧉
        </button>
      }
      onOpenInPanel={() => {
        document.body.dataset.docked = String(Number(document.body.dataset.docked ?? 0) + 1);
      }}
    >
      {(frame) =>
        guest ? (
          <BrowserSurfaceSlot
            tabId="tab-1"
            visible
            cornerRadius={12}
            zIndex={48}
            fitSourceContent
            layoutVersion={`${frame.x}:${frame.y}`}
            className="absolute inset-0"
          />
        ) : (
          <div
            data-page=""
            className="pointer-events-auto absolute inset-0 z-[48] flex flex-col overflow-hidden rounded-[inherit] bg-white text-sm text-neutral-800"
            onPointerMove={() => {
              document.body.dataset.pageMoves = String(
                Number(document.body.dataset.pageMoves ?? 0) + 1,
              );
            }}
          >
            <div
              data-page-toolbar=""
              className="flex h-7 shrink-0 items-center gap-3 bg-neutral-800 px-2 text-xs text-white"
            >
              <span>1 / 2</span>
              <span>−</span>
              <span>+</span>
              <span className="ms-auto">⤓</span>
            </div>
            <div className="p-3">
              <h1 className="text-base font-semibold">The page's own toolbar stays visible</h1>
              <p>A busy page renders under the title bar.</p>
            </div>
          </div>
        )
      }
    </MiniPlayerShell>
  );
}

/** Stands in for the desktop host: one guest, fixed at the rect its slot reports. */
function GuestHost({ src }: { src: string }) {
  const presentation = useBrowserSurfaceStore((state) => state.byTabId["tab-1"] ?? null);
  const style = resolveHostedBrowserWebviewWrapperStyle({
    active: Boolean(presentation?.visible),
    renderingActive: true,
    cornerRadius: presentation?.cornerRadius ?? 0,
    zIndex: presentation?.zIndex ?? 30,
    rect: presentation?.rect ?? null,
    hiddenSize: { width: 320, height: 240 },
  });
  return (
    <div className="fixed overflow-hidden bg-muted/35" style={style} data-guest-wrapper="">
      <webview src={src} webpreferences="plugins" style={{ width: "100%", height: "100%" }} />
    </div>
  );
}

function App() {
  const [composer, setComposer] = useState<HTMLElement | null>(null);
  return (
    <div
      data-case="floating"
      className="relative flex bg-background text-foreground"
      style={{ width, height }}
    >
      <ChatCanvas composerOverlayElement={composer}>
        <ChatStandIn />
        <div
          ref={setComposer}
          data-composer=""
          className="absolute inset-x-0 bottom-0 flex justify-center"
          style={{ height: composerHeight }}
        >
          <div className="m-3 w-full max-w-(--chat-content-max-width) rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">
            Message box stand-in
          </div>
        </div>
        <Player />
      </ChatCanvas>
      {guest ? <GuestHost src={guest} /> : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
