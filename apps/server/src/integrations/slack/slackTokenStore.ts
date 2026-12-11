/**
 * Where the Slack user token lives: the macOS login Keychain under its own
 * service name, else the server's secret store. The shared Keychain helper is
 * in `keychainSecrets.ts`; Google uses it under another service name.
 *
 * @module slackTokenStore
 */
import * as Context from "effect/Context";

import { makeKeychainStore, type KeychainStoreShape } from "../keychainSecrets.ts";

const SERVICE = "Persi Slack OAuth";

export const makeSlackKeychainStore = (namespace: string, platform: string): KeychainStoreShape =>
  makeKeychainStore({ service: SERVICE, namespace, platform });

/**
 * Optional override for tests; when absent, `SlackAccountService` builds a
 * real macOS Keychain store in production and stays unavailable under Vitest.
 */
export class SlackKeychainStore extends Context.Reference<KeychainStoreShape | null>(
  "specweave-studio/integrations/slack/SlackKeychainStore",
  { defaultValue: () => null },
) {}
