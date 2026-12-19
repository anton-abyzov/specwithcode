/**
 * Whether this machine's Persi link belongs to an account other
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
  "This machine is linked to another Persi account. Sign in with that account to change it.";

/** The guide for a person who changed accounts, or who shares this computer (1736). */
export const SHARE_A_COMPUTER_GUIDE_URL =
  "https://github.com/anton-abyzov/persi/blob/main/docs/user/share-a-computer.md";

/** Heads the notice shown where this window cannot change the link (1736). */
export const LINKED_TO_ANOTHER_ACCOUNT_TITLE = "This machine belongs to another Persi account";

export const LINKED_TO_ANOTHER_ACCOUNT_LEAD =
  "Only that account can change Persi remote access for this machine. Choose what fits:";

export interface LinkedToAnotherAccountChoice {
  readonly key: "sign-in" | "changed-accounts" | "shared-computer";
  readonly title: string;
  readonly description: string;
  /** A guide to open, as the other guide links do. */
  readonly href?: string;
}

/**
 * What a person can do instead, in this order (1736). No email address or
 * account id: the machine stores only an id, and a second person does not
 * need the owner's address (D-02).
 */
export const LINKED_TO_ANOTHER_ACCOUNT_CHOICES: ReadonlyArray<LinkedToAnotherAccountChoice> = [
  {
    key: "sign-in",
    title: "Sign in with that account",
    description:
      "Sign out of Persi in this window, then sign in with the account this machine is linked to.",
  },
  {
    key: "changed-accounts",
    title: "This is my computer and I changed accounts",
    description:
      "Sign in with the earlier account and remove the link there: turn off both Persi remote access and activity for phone notifications on this computer, or choose Deregister this machine under Manage account > Machines. Then sign in with the new account.",
  },
  {
    key: "shared-computer",
    title: "Someone else uses this computer too",
    description:
      "One Persi serves one account. The other person gets their own OS user on this computer, with their own Persi and their own account.",
    href: SHARE_A_COMPUTER_GUIDE_URL,
  },
];

/** The label of a choice's guide link. */
export const SHARE_A_COMPUTER_GUIDE_LABEL = "Read the guide";
