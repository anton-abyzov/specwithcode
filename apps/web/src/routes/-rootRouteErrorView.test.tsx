// @vitest-environment jsdom
import type { ErrorComponentProps } from "@tanstack/react-router";
import { act, createElement, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  invalidate: vi.fn(),
  reload: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  createRootRoute: (config: object) => config,
  useRouter: () => ({ invalidate: state.invalidate }),
  useLocation: (options: { select: (location: { pathname: string }) => unknown }) =>
    options.select({ pathname: "/" }),
  useRouterState: (options: { select: (routerState: { matches: [] }) => unknown }) =>
    options.select({ matches: [] }),
}));

import { HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";

import { PrimaryEnvironmentRequestError } from "../environments/primary";
import { DESKTOP_LOGIN_UNAVAILABLE } from "../environments/primary/httpLayer";
import { endStartupWait } from "../lib/startupRetry";
import { Route } from "./__root";

const errorView = (Route as unknown as { errorComponent: ComponentType<ErrorComponentProps> })
  .errorComponent;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
  state.invalidate.mockReset();
  state.reload.mockReset();
  vi.stubGlobal("location", { ...window.location, reload: state.reload });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function clickTryAgain(error: Error) {
  await act(async () =>
    root.render(createElement(errorView, { error, reset: () => {} } as ErrorComponentProps)),
  );
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === "Try again",
  );
  if (!button) throw new Error("Try again is not on the error page");
  await act(async () => button.click());
}

it("reloads the page when a split chunk failed to load", async () => {
  await clickTryAgain(
    new TypeError("Failed to fetch dynamically imported module: https://app.test/assets/a-1.js"),
  );
  expect(state.reload).toHaveBeenCalledTimes(1);
  expect(state.invalidate).not.toHaveBeenCalled();
});

it("runs the route again for any other error", async () => {
  await clickTryAgain(new Error("Thread not found"));
  expect(state.invalidate).toHaveBeenCalledTimes(1);
  expect(state.reload).not.toHaveBeenCalled();
});

function sessionReadFailure(status: number | null): PrimaryEnvironmentRequestError {
  const request = HttpClientRequest.get("http://127.0.0.1:8319/api/auth/session");
  const reason =
    status === null
      ? new HttpClientError.TransportError({ request, cause: new TypeError("Failed to fetch") })
      : new HttpClientError.StatusCodeError({
          request,
          response: HttpClientResponse.fromWeb(request, new Response("", { status })),
        });
  return PrimaryEnvironmentRequestError.fromCause({
    operation: "fetch-session-state",
    cause: new HttpClientError.HttpClientError({ reason }),
  });
}

async function renderError(error: Error) {
  await act(async () =>
    root.render(createElement(errorView, { error, reset: () => {} } as ErrorComponentProps)),
  );
}

describe("a service that is starting after an update", () => {
  let backendReady: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    endStartupWait();
    backendReady = undefined;
    state.invalidate.mockImplementation(async () => {});
    (window as { desktopBridge?: unknown }).desktopBridge = {
      onBackendReady: (listener: () => void) => {
        backendReady = listener;
        return () => {
          backendReady = undefined;
        };
      },
    };
  });

  afterEach(() => {
    delete (window as { desktopBridge?: unknown }).desktopBridge;
    endStartupWait();
    vi.useRealTimers();
  });

  it("shows Starting… instead of the error screen and retries on its own with backoff", async () => {
    await renderError(sessionReadFailure(null));

    expect(container.textContent).toContain("Starting…");
    expect(container.textContent).not.toContain("Something went wrong.");
    expect(container.textContent).not.toContain("fetch-session-state");

    // No backend-ready event arrives (a same-port restart, or one the window
    // missed while its gate was still polling): the timer alone retries.
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(state.invalidate).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(state.invalidate).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(state.invalidate).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(state.invalidate).toHaveBeenCalledTimes(3);
    await act(async () => vi.advanceTimersByTimeAsync(8_000));
    expect(state.invalidate).toHaveBeenCalledTimes(4);
    // Capped at 15 seconds, with no end while the window is open.
    await act(async () => vi.advanceTimersByTimeAsync(15_000 * 20));
    expect(state.invalidate).toHaveBeenCalledTimes(24);
  });

  it("keeps its backoff across the remount a failed retry causes", async () => {
    await renderError(sessionReadFailure(null));
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(state.invalidate).toHaveBeenCalledTimes(1);

    // The re-run failed again: the router mounts a new error view.
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderError(sessionReadFailure(null));
    await act(async () => vi.advanceTimersByTimeAsync(1_999));
    expect(state.invalidate).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(state.invalidate).toHaveBeenCalledTimes(2);
  });

  it("retries at once when the desktop says the service is ready", async () => {
    await renderError(sessionReadFailure(503));
    expect(container.textContent).toContain("Starting…");
    await act(async () => backendReady?.());
    expect(state.invalidate).toHaveBeenCalledTimes(1);
  });

  it("after two minutes says the service has not answered, offers a reload and keeps trying", async () => {
    await renderError(sessionReadFailure(null));
    expect(container.textContent).not.toContain("Reload app");

    await act(async () => vi.advanceTimersByTimeAsync(2 * 60_000));

    expect(container.textContent).toContain("has not answered for over 2 minutes");
    expect(container.textContent).toContain("Reload app");
    expect(container.querySelector("details")?.textContent).toContain(
      "Primary environment request failed during fetch-session-state (no HTTP response).",
    );
    expect(container.textContent).not.toContain("Something went wrong.");
    const calls = state.invalidate.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(state.invalidate.mock.calls.length).toBe(calls + 1);
  });

  it("keeps the last failure's details in the Starting view while the next attempt runs", async () => {
    await renderError(sessionReadFailure(null));
    await act(async () => vi.advanceTimersByTimeAsync(2 * 60_000));
    // A real retry swaps the error view for the root's pending view.
    const pendingView = (Route as unknown as { pendingComponent: ComponentType }).pendingComponent;
    await act(async () => root.render(createElement(pendingView)));
    expect(container.textContent).toContain("Starting…");
    expect(container.querySelector("details")?.textContent).toContain(
      "fetch-session-state (no HTTP response)",
    );
  });

  it("says the app could not sign in when the desktop gave the window no login", async () => {
    const request = HttpClientRequest.get("http://127.0.0.1:8319/api/auth/session");
    const error = PrimaryEnvironmentRequestError.fromCause({
      operation: "fetch-session-state",
      cause: new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("SpecWithCode is installing an update."),
          description: DESKTOP_LOGIN_UNAVAILABLE,
        }),
      }),
    });
    await renderError(error);
    expect(container.textContent).toContain("Starting…");
    await act(async () => vi.advanceTimersByTimeAsync(2 * 60_000));
    expect(container.textContent).toContain("could not sign in to the service on this machine");
    expect(container.textContent).not.toContain("has not answered");

    // The next attempt fails differently: its own words, not the sign-in ones.
    await renderError(sessionReadFailure(503));
    expect(container.textContent).toContain("has not answered for over 2 minutes");
    expect(container.textContent).not.toContain("could not sign in");
  });

  it.each([401, 403, 500])("still shows the error screen for an HTTP %s answer", async (status) => {
    await renderError(sessionReadFailure(status));
    expect(container.textContent).toContain("Something went wrong.");
    expect(container.textContent).toContain(`(HTTP ${status})`);
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(state.invalidate).not.toHaveBeenCalled();
  });
});
