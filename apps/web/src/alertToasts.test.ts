import { describe, expect, it, vi } from "vite-plus/test";

import { createAlertToastRegistry } from "./alertToasts";

describe("needs-you toasts (1552)", () => {
  it("closes a thread's toast when its question is withdrawn", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:worker", "ask-1", "toast-1");
    toasts.withdraw("m1:worker", "ask-1");
    expect(close).toHaveBeenCalledWith("toast-1");
    toasts.withdraw("m1:worker", "ask-1");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("keeps a newer question's toast when an older question ends", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:worker", "ask-2", "toast-2");
    toasts.withdraw("m1:worker", "ask-1");
    expect(close).not.toHaveBeenCalled();
  });

  it("closes the toast whatever its question when the thread is opened or gone", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:worker", "ask-1", "toast-1");
    toasts.withdraw("m1:worker");
    expect(close).toHaveBeenCalledWith("toast-1");
  });

  it("keeps one toast per thread", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:worker", "ask-1", "toast-1");
    toasts.remember("m1:worker", "ask-2", "toast-2");
    expect(close).toHaveBeenCalledWith("toast-1");
    toasts.remember("m1:other", "ask-3", "toast-3");
    expect(close).toHaveBeenCalledTimes(1);
  });

  // 1936: a host and its subagents share one tag, one toast per request family.
  it("keeps a parent's toast when its subagent asks something else", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:host", "ask-1", "toast-1", "input:ask-1");
    toasts.remember("m1:host", "access-2", "toast-2", "approval:access-2");
    expect(close).not.toHaveBeenCalled();
    toasts.withdraw("m1:host", "access-2");
    expect(close).toHaveBeenCalledWith("toast-2");
    expect(close).not.toHaveBeenCalledWith("toast-1");
    toasts.remember("m1:host", "access-3", "toast-3", "approval:access-3");
    toasts.withdraw("m1:host");
    expect(close).toHaveBeenCalledWith("toast-1");
    expect(close).toHaveBeenCalledWith("toast-3");
    expect(close).toHaveBeenCalledTimes(3);
  });

  it("still replaces a toast for the same request family", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:host", "ask-1", "toast-1", "input:family");
    toasts.remember("m1:host", "ask-2", "toast-2", "input:family");
    expect(close).toHaveBeenCalledWith("toast-1");
    expect(close).toHaveBeenCalledTimes(1);
  });

  // D-06: one toast per pending request, keyed by its request family.
  it("keeps one toast per pending request of a thread, the newest for each", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:thread", "ask-1", "toast-1", "input:ask-1");
    toasts.remember("m1:thread", "access-2", "toast-2", "approval:access-2");
    expect(close).not.toHaveBeenCalled();
    // A newer toast for the first request replaces only that request's toast.
    toasts.remember("m1:thread", "ask-1:again", "toast-3", "input:ask-1");
    expect(close).toHaveBeenCalledWith("toast-1");
    expect(close).toHaveBeenCalledTimes(1);
    toasts.withdraw("m1:thread");
    expect(close).toHaveBeenCalledWith("toast-2");
    expect(close).toHaveBeenCalledWith("toast-3");
    expect(close).toHaveBeenCalledTimes(3);
  });
});
