import * as Electron from "electron";

import {
  type GlobalShortcutRegistry,
  makeGlobalShortcutRegistry,
} from "./GlobalShortcutRegistry.ts";

let appRegistry: GlobalShortcutRegistry | undefined;

/** The app's one registry over Electron's global shortcut table. */
export function appGlobalShortcuts(): GlobalShortcutRegistry {
  appRegistry ??= makeGlobalShortcutRegistry(
    {
      register: (accelerator, onPress) => Electron.globalShortcut.register(accelerator, onPress),
      unregister: (accelerator) => Electron.globalShortcut.unregister(accelerator),
    },
    process.platform,
  );
  return appRegistry;
}
