/**
 * Whether this machine's SpecWithCode Connect link belongs to an account other
 * than the one signed in to this window (1652).
 *
 * The window's sign-in and the machine's link are separate: signing out of one
 * account and in to another leaves the machine linked to the first. Linking or
 * unlinking from the second would move the machine away from the first
 * account's phones, or orphan its link on the relay, so neither is offered.
 */
export function isLinkedToAnotherAccount(
  link: { readonly linked: boolean; readonly cloudUserId?: string | null | undefined } | null,
  windowUserId: string | null | undefined,
): boolean {
  if (link === null || !link.linked) return false;
  const linkedTo = link.cloudUserId ?? null;
  // An older server that does not say who it is linked to is not second-guessed.
  if (linkedTo === null) return false;
  // A signed-out window may still turn Connect off, as before: it holds no
  // account to move the machine to.
  return windowUserId != null && windowUserId !== linkedTo;
}

export const LINKED_TO_ANOTHER_ACCOUNT_MESSAGE =
  "This machine is linked to another SpecWithCode Connect account. Sign in with that account to change it.";
