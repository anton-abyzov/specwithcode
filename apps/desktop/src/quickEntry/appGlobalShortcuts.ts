import * as Electron from "electron";

import {
  type GlobalShortcutRegistry,
  makeGlobalShortcutRegistry,
} from "./GlobalShortcutRegistry.ts";

/** Every accelerator the app menu shows, submenus included. */
export function menuAccelerators(menu: Electron.Menu | null): ReadonlyArray<string> {
  const found: Array<string> = [];
  const visit = (items: ReadonlyArray<Electron.MenuItem>, depth: number) => {
    if (depth > 6) return;
    for (const item of items) {
      if (typeof item.accelerator === "string") found.push(item.accelerator);
      if (item.submenu) visit(item.submenu.items, depth + 1);
    }
  };
  if (menu !== null) visit(menu.items, 0);
  return found;
}

let appRegistry: GlobalShortcutRegistry | undefined;

/** The app's one registry over Electron's global shortcut table. */
export function appGlobalShortcuts(): GlobalShortcutRegistry {
  appRegistry ??= makeGlobalShortcutRegistry(
    {
      register: (accelerator, onPress) => Electron.globalShortcut.register(accelerator, onPress),
      unregister: (accelerator) => Electron.globalShortcut.unregister(accelerator),
    },
    process.platform,
    { appAccelerators: () => menuAccelerators(Electron.Menu.getApplicationMenu()) },
  );
  return appRegistry;
}
