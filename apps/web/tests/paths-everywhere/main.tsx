/* Isolated fixture: file paths in a chat reply, on this machine, another one, offline and missing. */
import { createRoot } from "react-dom/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ScopedThreadRef } from "@specweave-studio/contracts";

import ChatMarkdown from "../../src/components/ChatMarkdown";
import { ViewerOverlayHost } from "../../src/components/ViewerOverlayHost";
import { TooltipProvider } from "../../src/components/ui/tooltip";
import { AnchoredToastProvider, ToastProvider } from "../../src/components/ui/toast";
import { EDL, OFFICE_MAC, PLAN, SUMMARY, THIS_MAC, UMB } from "./hostFiles";
import "./fixture.css";

// ?thread=office puts the thread on the office machine; ?offline=1 takes it offline.
const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const threadRef = {
  environmentId: params.get("thread") === "office" ? OFFICE_MAC : THIS_MAC,
  threadId: "thread-1",
} as unknown as ScopedThreadRef;

// An agent's reply: paths as plain prose, in backticks and under the home folder.
const REPLY = [
  `Done. The summary is at ${SUMMARY} and the plan I followed is ${PLAN.replace("/Users/you", "~")}.`,
  "",
  `**Evidence:** the cut list is \`${EDL}\`.`,
].join("\n");

function Root() {
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <TooltipProvider>
          <main className="mx-auto max-w-3xl p-6" data-reply="true">
            <ChatMarkdown text={REPLY} cwd={UMB} threadRef={threadRef} isStreaming={false} />
          </main>
          <ViewerOverlayHost />
        </TooltipProvider>
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

const router = createRouter({
  routeTree: createRootRoute({ component: Root }),
  history: createMemoryHistory({ initialEntries: ["/"] }),
});

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
