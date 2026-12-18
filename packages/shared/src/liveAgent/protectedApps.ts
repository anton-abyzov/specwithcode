/** Shared between the capture selector and the action rules. */
export const DENYLIST_BUNDLE_IDS: ReadonlySet<string> = new Set([
  "com.1password.1password",
  "com.agilebits.onepassword7",
  "com.agilebits.onepassword-osx",
  "com.bitwarden.desktop",
  "com.lastpass.LastPass",
  "com.dashlane.Dashlane",
  "com.dashlane.dashlanephonefinal",
  "org.keepassxc.keepassxc",
  "com.apple.keychainaccess",
  "com.apple.Passwords",
  "com.apple.systempreferences",
  "com.apple.Settings",
  "com.apple.SecurityAgent",
]);

export const PERSI_BUNDLE_PREFIXES: ReadonlyArray<string> = [
  "com.specweave.studio",
  "com.specweave.SpecWeaveStudio",
];

const lower = (value: string) => value.toLowerCase();

/** Bundle ids compare without regard to case, as macOS treats them. */
const DENYLIST_LOWER = new Set([...DENYLIST_BUNDLE_IDS].map(lower));

export function isPersiBundleId(bundleId: string): boolean {
  const id = lower(bundleId);
  return PERSI_BUNDLE_PREFIXES.some((prefix) => {
    const p = lower(prefix);
    return id === p || id.startsWith(`${p}.`);
  });
}

export function isDeniedApp(bundleId: string): boolean {
  return DENYLIST_LOWER.has(lower(bundleId)) || isPersiBundleId(bundleId);
}
