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

// Windows (increment 1954). Apps are named by `windowsAppId`: the executable's file name in lower
// case, `-` for any other character. The `denylistWindows` section of fixtures.json holds the
// same lists; liveAgent.test.ts compares them.

/** Never captured, shared or driven on Windows: password managers, sign-in and system prompts. */
export const WINDOWS_DENIED_APP_IDS: ReadonlySet<string> = new Set([
  "1password.exe",
  "bitwarden.exe",
  "keepass.exe",
  "keepassxc.exe",
  "dashlane.exe",
  "lastpass.exe",
  "credentialuibroker.exe",
  "consent.exe",
  "lockapp.exe",
  "logonui.exe",
  "systemsettings.exe",
]);

/** Persi's own executables on Windows, every channel. */
export const WINDOWS_PERSI_APP_IDS: ReadonlySet<string> = new Set([
  "persi.exe",
  "persi--nightly-.exe",
  "specwithcode.exe",
  "specwithcode--nightly-.exe",
  "persi-live-control.exe",
]);

/** Terminals and shells Persi Jarvis never types in on Windows. */
export const WINDOWS_TERMINAL_APP_IDS: ReadonlySet<string> = new Set([
  "windowsterminal.exe",
  "wt.exe",
  "openconsole.exe",
  "conhost.exe",
  "cmd.exe",
  "powershell.exe",
  "pwsh.exe",
  "wsl.exe",
  "bash.exe",
]);

export function isDeniedWindowsApp(appId: string): boolean {
  const id = lower(appId);
  return WINDOWS_DENIED_APP_IDS.has(id) || WINDOWS_PERSI_APP_IDS.has(id);
}

export function isWindowsTerminalApp(appId: string): boolean {
  return WINDOWS_TERMINAL_APP_IDS.has(lower(appId));
}
