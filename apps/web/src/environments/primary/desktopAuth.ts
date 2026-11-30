let desktopBearerTokenPromise: Promise<string> | null = null;
let stopListening: (() => void) | undefined;

export function readDesktopPrimaryBearerToken(): Promise<string | null> {
  if (typeof window === "undefined") {
    return Promise.resolve(null);
  }
  const bridge = window.desktopBridge;
  if (!bridge) {
    return Promise.resolve(null);
  }

  // The desktop says the service is back, perhaps a new process it attached to
  // with a login of its own: ask it again instead of reusing the old one.
  stopListening ??= bridge.onBackendReady?.(() => {
    desktopBearerTokenPromise = null;
  });
  desktopBearerTokenPromise ??= bridge.getLocalEnvironmentBearerToken().catch((error) => {
    desktopBearerTokenPromise = null;
    throw error;
  });
  return desktopBearerTokenPromise;
}

export function __resetDesktopPrimaryAuthForTests(): void {
  desktopBearerTokenPromise = null;
  stopListening?.();
  stopListening = undefined;
}
