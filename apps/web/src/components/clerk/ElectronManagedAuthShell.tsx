import { passkeys } from "@clerk/electron/passkeys";
import { ClerkProvider } from "@clerk/electron/react";
import { useAuth } from "@clerk/react";
import type { ReactNode } from "react";

import { ManagedRelayAuthProvider } from "../../cloud/managedAuth";
import { clerkAppearance } from "./clerkAppearance";
import { useConnectSignInNotice } from "./useConnectSignInNotice";

/**
 * Electron half of the managed-auth boundary. The Electron provider statically
 * bundles the full clerk-js runtime, so this module must only ever load
 * lazily, and only inside the desktop shell — importing it eagerly would put
 * clerk-js back into every client's startup graph.
 */
/**
 * A relative sign-in URL keeps Clerk's sign-up step in the modal: its "Already
 * have an account? Sign in" link goes back to the first step only when
 * `signInUrl` is relative. Otherwise it is the hosted sign-in page, which the
 * window hands to the system browser, out of the app. Nothing navigates to
 * this path: the app opens sign-in only as a modal.
 */
export const ELECTRON_CLERK_SIGN_IN_URL = "/sign-in";

export default function ElectronManagedAuthShell({
  publishableKey,
  children,
}: {
  readonly publishableKey: string;
  readonly children: ReactNode;
}) {
  return (
    <ClerkProvider
      appearance={clerkAppearance}
      publishableKey={publishableKey}
      passkeys={passkeys}
      signInUrl={ELECTRON_CLERK_SIGN_IN_URL}
    >
      <ConnectSignInNotice />
      <ManagedRelayAuthProvider>{children}</ManagedRelayAuthProvider>
    </ClerkProvider>
  );
}

/** Signing in through another site continues in the system browser; this says so. */
function ConnectSignInNotice(): null {
  const { isSignedIn } = useAuth();
  useConnectSignInNotice(isSignedIn === true);
  return null;
}
