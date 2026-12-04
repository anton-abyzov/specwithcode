import { lazy, Suspense, useEffect, useState } from "react";

import { useViewerOverlayStore } from "~/viewerOverlayStore";

const ViewerOverlayHost = lazy(() =>
  import("./ViewerOverlayHost").then((module) => ({ default: module.ViewerOverlayHost })),
);

/**
 * The viewer overlay, kept out of the startup code: it mounts once the window is
 * idle after the first paint, or at once when something opens in it before then.
 * Until it mounts, a file link opens in the side panel, as in a shell without an
 * overlay. Once mounted it stays.
 */
export function DeferredViewerOverlayHost() {
  const requested = useViewerOverlayStore((state) => state.active !== null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    if (requested) {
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
  }, [ready, requested]);
  if (!ready && !requested) return null;
  return (
    <Suspense fallback={null}>
      <ViewerOverlayHost />
    </Suspense>
  );
}
