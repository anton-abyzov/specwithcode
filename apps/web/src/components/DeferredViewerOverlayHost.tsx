import { useEffect, useState } from "react";

import { useFocusedFileHost, useFocusedFileStore } from "~/lib/openInFront";
import { useViewerOverlayStore } from "~/viewerOverlayStore";
import { FeatureSlot, lazyFeature } from "./LazyFeature";

const ViewerOverlayHost = lazyFeature<object>(() =>
  import("./ViewerOverlayHost").then((module) => module.ViewerOverlayHost),
);

/** Closes whatever asked for the viewer, after its code failed to load. */
function dismissViewerRequests() {
  const overlay = useViewerOverlayStore.getState();
  if (overlay.active) overlay.close(overlay.active.key);
  useFocusedFileStore.setState({ file: null, from: null });
}

/**
 * The viewer overlay, kept out of the startup code. The shell takes file opens
 * from the start: it registers as the focused file viewer here, so a link sends
 * its file to the focused viewer rather than the side panel, and the click that
 * opened it is remembered. The renderer loads once the window is idle after the
 * first paint, quietly, or at once when an overlay or a focused file is asked
 * for. A failed idle load shows nothing; a failed load someone asked for shows
 * an error with Try again in the viewer's place, and the shell stays.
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
    <FeatureSlot
      feature={ViewerOverlayHost}
      placement="overlay"
      quiet={!wanted}
      onDismiss={dismissViewerRequests}
    >
      <ViewerOverlayHost />
    </FeatureSlot>
  );
}
