import { lazy, Suspense, useEffect, useState } from "react";

import { useFocusedFileHost, useFocusedFileStore } from "~/lib/openInFront";
import { useViewerOverlayStore } from "~/viewerOverlayStore";

const ViewerOverlayHost = lazy(() =>
  import("./ViewerOverlayHost").then((module) => ({ default: module.ViewerOverlayHost })),
);

/**
 * The viewer overlay, kept out of the startup code. The shell takes file opens
 * from the start: it registers as the focused file viewer here, so a link sends
 * its file to the focused viewer rather than the side panel, and the click that
 * opened it is remembered. The renderer mounts once the window is idle after the
 * first paint, or at once when an overlay or a focused file is asked for before
 * then. Once mounted it stays.
 */
export function DeferredViewerOverlayHost() {
  useFocusedFileHost();
  const requested = useViewerOverlayStore((state) => state.active !== null);
  const fileRequested = useFocusedFileStore((state) => state.file !== null);
  const wanted = requested || fileRequested;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    if (wanted) {
      setReady(true);
      return;
    }
    const mount = () => setReady(true);
    if (typeof requestIdleCallback !== "function") {
      const timer = setTimeout(mount, 1_000);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(mount, { timeout: 2_000 });
    return () => cancelIdleCallback(idle);
  }, [ready, wanted]);
  if (!ready && !wanted) return null;
  return (
    <Suspense fallback={null}>
      <ViewerOverlayHost />
    </Suspense>
  );
}
