// The Persi Jarvis first-call hint and steps beside a stand-in launcher. Query:
//   ?view=hint|coach&step=1|2|3|4|5&theme=light|dark&shortcut=0|1&bar=shown|open|failed
// verify.mjs checks the words and shoots each view cropped to the popup. "Show the bar" only
// records its call in window.showBar: nothing reaches a helper.
import { useRef } from "react";
import { createRoot } from "react-dom/client";

import {
  FirstCallCoach,
  FirstCallHint,
  type ShowBarResult,
} from "../../src/components/sidebar/SidebarHandsGuide";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const view = params.get("view") ?? "coach";
const step = Math.max(0, Number(params.get("step") ?? "1") - 1);
const shortcut = params.get("shortcut") === "0" ? undefined : "CommandOrControl+Shift+Space";
const bar: ShowBarResult =
  params.get("bar") === "open" ? "open" : params.get("bar") === "failed" ? "failed" : "shown";
const calls: unknown[] = [];
Object.assign(window, { showBar: calls });

function Page() {
  const anchor = useRef<HTMLButtonElement>(null);
  const props = {
    anchor,
    open: true,
    shortcut,
    initialStep: step,
    onShowBar: async (card: unknown) => {
      calls.push(card);
      return bar;
    },
  };
  return (
    <div className="flex h-screen items-end p-6">
      <button
        ref={anchor}
        type="button"
        className="size-8 rounded-full bg-muted"
        aria-label="Launcher"
      />
      {view === "hint" ? (
        <FirstCallHint {...props} onDismiss={() => undefined} />
      ) : (
        <FirstCallCoach {...props} onDone={() => undefined} />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
