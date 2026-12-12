import * as Context from "effect/Context";

import {
  makeKeychainSecretStorage,
  makeKeychainStore,
  unavailableKeychain,
  type KeychainStoreShape,
} from "../keychainSecrets.ts";

/**
 * OS Keychain storage for Google OAuth secrets (refresh tokens and OAuth client
 * credentials), on the shared Keychain helper in `keychainSecrets.ts` under
 * Google's own service name. When Keychain is unavailable (non-macOS, locked
 * Keychain, or tests), callers fall back to `ServerSecretStore`.
 */
const SERVICE = "SpecWithCode Google OAuth";

export type GoogleKeychainStoreShape = KeychainStoreShape;

export const unavailableGoogleKeychain: GoogleKeychainStoreShape = unavailableKeychain;

/**
 * `namespace` separates multiple servers running on the same Mac (using their
 * `secretsDir` or `stateDir`), while `key` identifies the specific Google secret
 * (e.g. `google-refresh-token` or `google-oauth-client`).
 */
export const makeGoogleKeychainStore = (
  namespace: string,
  platform: string,
): GoogleKeychainStoreShape => makeKeychainStore({ service: SERVICE, namespace, platform });

/**
 * Optional override for tests; when absent, `GoogleAccountService` builds a
 * real macOS Keychain store in production and stays unavailable under Vitest.
 */
export class GoogleKeychainStore extends Context.Reference<GoogleKeychainStoreShape | null>(
  "specweave-studio/integrations/google/GoogleKeychainStore",
  { defaultValue: () => null },
) {}

/** Keychain storage with `ServerSecretStore` as the fallback; see `makeKeychainSecretStorage`. */
export const makeGoogleOAuthSecretStorage = makeKeychainSecretStorage;
