/**
 * What is left of an earlier sign-in attempt in this window, settled before the
 * sign-in modal opens again.
 *
 * A Google or Apple sign-in for an identity with no account comes back from the
 * browser as `external_account_not_found`, with the attempt marked
 * `transferable`: clerk-js then creates the account from it. When that return
 * never reaches the app (the browser's "Open SpecWithCode?" prompt dismissed,
 * the tab closed, the wait timed out), the attempt stays on the client and the
 * modal reopens on it, showing "Account not found. Please sign up or try
 * signing in to a different account." over an empty form: a dead end for a new
 * person (December 4, 2026, on a brand-new Mac).
 *
 * - A transferable attempt this window started recently (`recent`) is finished:
 *   the account is created from it and signed in, as the lost return would have
 *   done. Never an older one: on a shared machine it could be someone else's.
 * - Any other attempt that carries an error is replaced by an empty one, so the
 *   modal opens clean.
 */

/** The part of a sign-in attempt this reads. */
export interface StaleSignInAttempt {
  readonly firstFactorVerification?: {
    readonly status?: string | null;
    readonly error?: { readonly code?: string } | null;
  } | null;
  create(params: Record<string, never>): Promise<unknown>;
}

/** The part of a loaded Clerk this uses. */
export interface StaleSignInClerk {
  readonly client?:
    | {
        readonly signIn: StaleSignInAttempt;
        readonly signUp: {
          create(params: { transfer: true }): Promise<{
            readonly status?: string | null;
            readonly createdSessionId?: string | null;
          }>;
        };
      }
    | null
    | undefined;
  setActive(params: { session: string }): Promise<void>;
}

export type StaleSignInOutcome = "none" | "signed-up" | "cleared";

export async function settleStaleSignIn(
  clerk: StaleSignInClerk,
  options: { readonly recent: boolean },
): Promise<StaleSignInOutcome> {
  const client = clerk.client;
  const verification = client?.signIn.firstFactorVerification;
  if (!client || !verification) return "none";
  const transferable = verification.status === "transferable";
  if (!transferable && !verification.error) return "none";
  if (transferable && options.recent) {
    try {
      const signUp = await client.signUp.create({ transfer: true });
      if (signUp.status === "complete" && signUp.createdSessionId) {
        await clerk.setActive({ session: signUp.createdSessionId });
        return "signed-up";
      }
    } catch {
      // Falls through: the modal opens clean and the person signs in again.
    }
  }
  try {
    await client.signIn.create({});
  } catch {
    // The modal still opens; at worst it shows the old message as before.
  }
  return "cleared";
}
