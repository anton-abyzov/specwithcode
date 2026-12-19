import { it, expect } from "vite-plus/test";
import {
  initialScreenViewer,
  reduceScreenViewer as step,
  screenViewerCanRequestControl,
} from "./screenViewer.logic";
import { screenViewerCanUnlock, screenViewerLockScreen } from "./screenViewerLock.logic";

// Fixed 1519 wire values. The older machine would close on an unfamiliar record.
it("leaves an installed viewer on the old machine's locked placard without sending new records", () => {
  const now = 10000;
  const state = (value: unknown) => ({
    t: "record" as const,
    type: 32,
    data: new TextEncoder().encode(JSON.stringify(value)),
    now,
  });
  const ready = step(initialScreenViewer(now, true), {
    t: "handshake",
    code: "123456",
    machineKey: "fixture",
    pinned: true,
  });
  const viewport = { width: 640, height: 480, picture: "auto" } as const;
  const sized = step(ready.model, { t: "viewport", viewport });
  const live = step(
    sized.model,
    state({
      phase: "live",
      displayId: "1",
      displays: [{ id: "1", label: "Display", primary: true }],
      features: ["viewport", "control", "actions", "text", "keys2", "held_keys"],
      endsAt: now + 60000,
    }),
  );
  expect(live.effects).toContainEqual({ t: "send", type: 20, body: viewport });
  const locked = step(live.model, state({ phase: "locked" }));
  expect(locked.model.phase).toMatchObject({ kind: "live", locked: true });
  expect(locked.model.lockOptIn).toBe(false);
  expect(screenViewerLockScreen(locked.model)).toBeNull();
  expect(screenViewerCanUnlock(locked.model, now)).toBe(false);
  expect(screenViewerCanRequestControl(locked.model)).toBe(false);
  expect(step(locked.model, { t: "submit_unlock", now }).effects).toEqual([]);
  expect(step(locked.model, { t: "request_control" }).effects).toEqual([]);
  expect(locked.effects.some((e) => e.t === "send" || e.t === "send_unlock")).toBe(false);
});
