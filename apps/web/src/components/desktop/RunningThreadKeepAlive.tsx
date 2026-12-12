import { RegistryContext, useAtomMount } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { useContext, useEffect } from "react";

import { readHeap } from "../../connection/cacheWriteGuard";
import { runtime } from "../../lib/runtime";
import { hasDelegate } from "../../observability/clientTracer";
import { runningThreadKeepAliveAtom, threadRetentionCounts } from "../../state/threads";

/** Keep the most recent running threads subscribed without rendering their updates. */
export function RunningThreadKeepAlive() {
  const registry = useContext(RegistryContext);
  useAtomMount(runningThreadKeepAliveAtom);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!hasDelegate()) return;
      runtime.runFork(
        Effect.void.pipe(
          Effect.withSpan("web.threadRetention", {
            attributes: { ...threadRetentionCounts(registry), ...readHeap() },
          }),
        ),
      );
    }, 60_000);
    return () => clearInterval(timer);
  }, [registry]);
  return null;
}
