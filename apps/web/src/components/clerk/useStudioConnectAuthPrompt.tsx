import { useClerk } from "@clerk/react";

import {
  type ConnectSignInOrigin,
  markConnectSignInStarted,
  readConnectSignInStartedNote,
} from "../../cloud/connectSignInStarted";
import { isElectron } from "../../env";
import { resolveClerkSignInProps } from "./authRedirect";
import { settleStaleSignIn } from "./settleStaleSignIn";

export function useStudioConnectAuthPrompt() {
  const clerk = useClerk();
  const open = (origin: ConnectSignInOrigin, renewing?: string) => {
    // Read before this attempt's note replaces it: a sign-in this window began
    // in the last 15 minutes, whose return from the browser may have been lost.
    const recent = readConnectSignInStartedNote() !== null;
    // Signing in through another site reloads this window; the note says a sign-in was under way.
    markConnectSignInStarted(origin, Date.now(), renewing);
    const props = resolveClerkSignInProps(window.location.href, isElectron);
    void settleStaleSignIn(clerk, { recent }).then((outcome) => {
      // A finished sign-up is signed in already; the modal would refuse to open.
      if (outcome !== "signed-up") clerk.openSignIn(props);
    });
  };
  return {
    authPrompt: null,
    // Takes no argument: it is passed to buttons as their click handler.
    openAuthPrompt: () => open("app"),
    /** For the first-run setup, which links this machine in its own step. */
    openSetupAuthPrompt: () => open("setup"),
    /** For Sign in again now, after its sign-out (1417): the account being renewed. */
    openRenewAuthPrompt: (accountId: string) => open("renew", accountId),
  };
}
