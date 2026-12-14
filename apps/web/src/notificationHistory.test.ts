import { beforeEach, afterEach, expect, it, vi } from "vite-plus/test";
import { deliverNotificationOnce, __resetNotificationHistoryForTests } from "./notificationHistory";
beforeEach(() => {
  __resetNotificationHistoryForTests();
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  vi.stubGlobal("navigator", {});
});
afterEach(() => vi.unstubAllGlobals());
it("deduplicates a pending event and persists across renderer restart", async () => {
  const deliver = vi.fn().mockResolvedValue(true);
  await Promise.all([
    deliverNotificationOnce("env-a:thread:request-1", deliver),
    deliverNotificationOnce("env-a:thread:request-1", deliver),
  ]);
  __resetNotificationHistoryForTests();
  await deliverNotificationOnce("env-a:thread:request-1", deliver);
  expect(deliver).toHaveBeenCalledTimes(1);
});
it("keeps machine identities and distinct requests separate", async () => {
  const deliver = vi.fn().mockResolvedValue(true);
  for (const key of ["a:t:r1", "b:t:r1", "a:t:r2"]) await deliverNotificationOnce(key, deliver);
  expect(deliver).toHaveBeenCalledTimes(3);
});
it("refusals and exceptions can retry", async () => {
  const deliver = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error("permission"))
    .mockResolvedValue(true);
  for (let i = 0; i < 4; i++) await deliverNotificationOnce("event", deliver);
  expect(deliver).toHaveBeenCalledTimes(3);
});
it("skips JSON.parse when localStorage is unchanged between checks and re-parses when another tab updates it", async () => {
  const deliver = vi.fn().mockResolvedValue(true);
  await deliverNotificationOnce("a:t:r1", deliver);
  const parseSpy = vi.spyOn(JSON, "parse");
  await deliverNotificationOnce("a:t:r1", deliver);
  await deliverNotificationOnce("a:t:r2", deliver);
  expect(parseSpy).not.toHaveBeenCalled();

  window.localStorage.setItem(
    "specwithcode.notifications.events.v1",
    JSON.stringify([["other-tab:event", Date.now()]]),
  );
  await deliverNotificationOnce("other-tab:event", deliver);
  expect(parseSpy).toHaveBeenCalledTimes(1);
  expect(deliver).toHaveBeenCalledTimes(2);
  parseSpy.mockRestore();
});
