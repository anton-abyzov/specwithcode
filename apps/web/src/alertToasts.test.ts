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

  it("leaves other threads' toasts alone", () => {
    const close = vi.fn();
    const toasts = createAlertToastRegistry(close);
    toasts.remember("m1:worker", "ask-1", "toast-1");
    toasts.withdraw("m1:other");
    expect(close).not.toHaveBeenCalled();
  });
});
