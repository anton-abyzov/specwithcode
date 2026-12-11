// @effect-diagnostics-next-line nodeBuiltinImport:off - a synchronous folder check at store construction.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/**
 * Whether `/usr/bin/security` has a login Keychain to work with.
 *
 * `security` finds the user's keychains under `$HOME/Library/Keychains`. A
 * scratch or verification server runs with `HOME` pointed at a temporary
 * folder, where that folder does not exist: a write there stores nothing and
 * makes macOS show "Keychain Not Found" with a "Reset To Defaults" button on
 * the user's screen. Every Keychain-backed store asks this first and keeps its
 * secret in the server's file store when the answer is no.
 *
 * @module loginKeychain
 */
export const loginKeychainReachable = (
  input: {
    readonly platform?: string;
    readonly home?: string;
    readonly exists?: (path: string) => boolean;
  } = {},
): boolean => {
  if ((input.platform ?? process.platform) !== "darwin") return false;
  const home = input.home ?? NodeOS.homedir();
  if (home === "") return false;
  const exists = input.exists ?? NodeFS.existsSync;
  try {
    return exists(NodePath.join(home, "Library", "Keychains"));
  } catch {
    return false;
  }
};
