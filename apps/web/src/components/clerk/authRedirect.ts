export interface ClerkSignInProps {
  forceRedirectUrl?: string;
  signUpForceRedirectUrl?: string;
  /**
   * Always true: one "continue" step for a new and a returning person. A new
   * email goes on to create the account in the same modal, and a new Google or
   * Apple identity finishes its sign-up there too (clerk-js otherwise sends
   * those steps to the hosted sign-up page, outside the app). Without it the
   * modal is sign-in only and a new email ends on "Couldn't find your account".
   */
  withSignUp: true;
}

/** Where to land after signing out: this same page, as after signing in. */
export function resolveClerkSignOutRedirectUrl(href: string, isElectron: boolean): string {
  return resolveClerkSignInProps(href, isElectron).forceRedirectUrl ?? href;
}

export function resolveClerkSignInProps(href: string, isElectron: boolean): ClerkSignInProps {
  if (isElectron) {
    // Electron routes through the hash, so reset any Clerk virtual pathname without losing the Studio page.
    const redirectUrl = new URL(href);
    redirectUrl.pathname = "/";
    redirectUrl.search = "";

    return {
      forceRedirectUrl: redirectUrl.toString(),
      signUpForceRedirectUrl: redirectUrl.toString(),
      withSignUp: true,
    };
  }
  // A sign-up inside the modal follows its own redirect target; without one
  // Clerk falls back to the URL the modal was opened from.
  return { forceRedirectUrl: href, signUpForceRedirectUrl: href, withSignUp: true };
}
