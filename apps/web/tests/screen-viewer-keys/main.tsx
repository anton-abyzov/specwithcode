// The screen viewer's Keys bar and Mac shortcuts chip while controlling a machine (increment 1975).
// The model comes from the viewer's own reducer, fed the records a machine sends.
//   ?features=windows|older&capture=armed|needsAccess|off|idle&theme=light|dark
// verify.mjs asserts the bar, the chip and where focus is, and screenshots each scene.
import { SCREEN_SHARE_RECORD, type ScreenShareAction } from "@specweave-studio/contracts";
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { ScreenViewerView } from "../../src/components/screenShare/ScreenViewer";
import {
  initialScreenViewer,
  reduceScreenViewer,
  type ScreenViewerEvent,
  type ScreenViewerModel,
} from "../../src/components/screenShare/screenViewer.logic";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
for (const element of [document.documentElement, document.body]) {
  element.style.background = "var(--background)";
}
const windows = params.get("features") !== "older";
const capture = params.get("capture") ?? "armed";

const NOW = 1_000_000;
const encoder = new TextEncoder();
const record = (type: number, value: unknown): ScreenViewerEvent => ({
  t: "record",
  type,
  data: encoder.encode(JSON.stringify(value)),
  now: NOW,
});
const EVENTS: ReadonlyArray<ScreenViewerEvent> = [
  { t: "handshake", code: "482913", machineKey: "machine-key-1", pinned: true },
  record(SCREEN_SHARE_RECORD.state, {
    phase: "live",
    displays: [{ id: "1", label: "Built-in display", primary: true }],
    displayId: "1",
    endsAt: NOW + 7_200_000,
    features: [
      "viewport",
      "control",
      "control_status",
      "keys2",
      "actions",
      ...(windows ? ["window_keys"] : []),
    ],
  }),
  { t: "request_control" },
  record(SCREEN_SHARE_RECORD.control, { mode: "controlling" }),
  record(SCREEN_SHARE_RECORD.apps, {
    apps: [
      { bundleId: "com.example.browser", name: "Browser", active: true, hidden: false },
      { bundleId: "com.example.notes", name: "Notes", active: false, hidden: false },
    ],
  }),
];
const START = EVENTS.reduce<ScreenViewerModel>(
  (model, event) => reduceScreenViewer(model, event).model,
  initialScreenViewer(NOW),
);

const sentActions: Array<ScreenShareAction> = [];
(window as unknown as { sent: Array<ScreenShareAction> }).sent = sentActions;

function Page() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const [keyboardHere, setKeyboardHere] = useState(false);
  const [send, setSend] = useState(capture !== "off");
  const nothing = () => {};
  return (
    <div
      className="flex h-[560px] flex-col"
      // As the viewer does: keys go to the machine while the picture has focus.
      onFocusCapture={() => setKeyboardHere(document.activeElement === areaRef.current)}
      onBlurCapture={() =>
        queueMicrotask(() => setKeyboardHere(document.activeElement === areaRef.current))
      }
    >
      <ScreenViewerView
        machine="studio-host"
        model={START}
        now={NOW}
        canvasRef={canvasRef}
        areaRef={areaRef}
        keyboardHere={keyboardHere}
        macShortcuts={{
          // The capture runs only while the picture has focus, the switch is on and access is given.
          captured: capture === "armed" && send && keyboardHere,
          needsAccess: capture === "needsAccess",
          send,
          toggle: () => setSend((value) => !value),
        }}
        onRequestControl={nothing}
        onStopControl={nothing}
        onAction={(action) => sentActions.push(action)}
        keysMode="keys"
        onKeysMode={nothing}
        onTypedCode={nothing}
        onChooseDisplay={nothing}
        onEnd={nothing}
        onClose={nothing}
        onRetry={nothing}
        onForgetKey={nothing}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
