import { useLocation } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef } from "react";

import { readSettingsOpener, restoreSettingsFocus } from "../settings/settingsReturnFocus";
import { closeUsageSheet, useUsageSheetRequest } from "./usageSheetStore";
import type { UsageMetric } from "./usageShortcuts";

// Loaded on first open: the host mounts with every window, the sheet only on request.
const UsagePage = lazy(() =>
  import("./UsagePage").then((module) => ({ default: module.UsagePage })),
);

function UsageSheet({ metric }: { readonly metric: UsageMetric }) {
  // The opener tracker skips popups, so this is the chip that opened the popover.
  const opener = useRef(readSettingsOpener());
  useEffect(() => {
    const returnTo = opener.current;
    return () => restoreSettingsFocus(returnTo);
  }, []);
  return (
    <Suspense fallback={null}>
      <UsagePage variant="sheet" initialMetric={metric} onClose={closeUsageSheet} />
    </Suspense>
  );
}

/** Renders the sheet `openUsageSheet` asks for, over whatever page is open. */
export function UsageSheetHost() {
  const request = useUsageSheetRequest((state) => state.request);
  const pathname = useLocation({ select: (location) => location.pathname });
  // A sheet belongs to the page it opened over; navigating elsewhere closes it.
  const openedOn = useRef(pathname);
  useEffect(() => {
    if (request === null) openedOn.current = pathname;
    else if (openedOn.current !== pathname) closeUsageSheet();
  }, [pathname, request]);
  useEffect(() => () => closeUsageSheet(), []);
  return request ? <UsageSheet key={request.key} metric={request.metric} /> : null;
}
