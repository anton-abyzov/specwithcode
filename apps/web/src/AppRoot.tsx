import { RouterProvider } from "@tanstack/react-router";

import { FeatureSlot, lazyFeature } from "./components/LazyFeature";
import { QuitHoldOverlay } from "./components/QuitHoldOverlay";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";
import type { AppRouter } from "./router";
import { isElectron } from "./env";

// Only the desktop app hosts native preview webviews; a browser never loads their code.
const ElectronBrowserHost = lazyFeature<object>(() =>
  import("./browser/ElectronBrowserHost").then((module) => module.ElectronBrowserHost),
);

/**
 * Owns renderer-wide providers. The Electron browser host intentionally sits
 * outside the router so its webviews survive route transitions, but it must
 * share the same atom registry as routed UI.
 */
export function AppRoot({ router }: { readonly router: AppRouter }) {
  return (
    <AppAtomRegistryProvider>
      <RouterProvider router={router} />
      {isElectron ? (
        <FeatureSlot feature={ElectronBrowserHost} placement="overlay" quiet>
          <ElectronBrowserHost />
        </FeatureSlot>
      ) : null}
      <QuitHoldOverlay />
    </AppAtomRegistryProvider>
  );
}
