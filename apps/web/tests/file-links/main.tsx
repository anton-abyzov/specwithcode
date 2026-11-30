/*
 * Isolated fixture: an HTML file page from a real server's signed URL, in the app's own
 * BrowserDocumentFrame with the server's real wrapper, link script and relay. Only the
 * viewer's entry point is recorded instead of opened (stubs/openInFront.ts).
 *
 * ?src=<signed page URL>&path=<the page's absolute path>&cwd=<project folder>
 */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";

import { BrowserDocumentFrame } from "../../src/components/files/BrowserDocumentFrame";
import { AnchoredToastProvider, ToastProvider } from "../../src/components/ui/toast";
import "./fixture.css";

const params = new URLSearchParams(location.search);
const environmentId = "fixture-host" as EnvironmentId;
const threadRef = { environmentId, threadId: "thread-1" } as unknown as ScopedThreadRef;

function Opened() {
  const [paths, setPaths] = useState<string[]>([]);
  useEffect(() => {
    const onOpen = (event: Event) =>
      setPaths((list) => [...list, (event as CustomEvent<{ path: string }>).detail.path]);
    window.addEventListener("fixture-opened", onOpen);
    return () => window.removeEventListener("fixture-opened", onOpen);
  }, []);
  return (
    <div className="border-t bg-muted/40 px-4 py-2 font-mono text-xs" data-testid="opened">
      {paths.length === 0
        ? "Opened in the viewer: nothing yet"
        : paths.map((path) => <div key={path}>Opened in the viewer: {path}</div>)}
    </div>
  );
}

function Root() {
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <div className="flex h-screen flex-col bg-background text-foreground">
          <div className="border-b px-4 py-2 text-sm">
            <span className="text-muted-foreground">Coordinator › HTML Page </span>
            <span className="font-medium">{params.get("path")?.split("/").at(-1)}</span>
          </div>
          <BrowserDocumentFrame
            src={params.get("src") ?? ""}
            title="HTML page"
            pdf={false}
            lockedFile
            fileLinks={{
              environmentId,
              threadRef,
              cwd: params.get("cwd") ?? "",
              filePath: params.get("path") ?? "",
            }}
          />
          <Opened />
        </div>
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

// Toasts read the router, as they do in the app.
const router = createRouter({
  routeTree: createRootRoute({ component: Root }),
  history: createMemoryHistory({ initialEntries: ["/"] }),
});

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
