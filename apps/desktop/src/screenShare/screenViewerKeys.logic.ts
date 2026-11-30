/**
 * While a viewer's keys go to the machine it controls (1519), its window's own menu shortcuts
 * (Cmd+Q, Cmd+W, Cmd+H, Cmd+M) stand aside, so they reach that machine instead of quitting or
 * closing anything here. The page asks for it and asks for it back; a page that reloads, goes to
 * another page or crashes cannot ask back, so the window gets its shortcuts back on its own then.
 * A subframe or same-page navigation is not that: `did-navigate` fires only for the main frame's
 * cross-document navigations.
 */

/** The page events that give a window its shortcuts back, or forget a closed one. */
export type MenuShortcutReset = "did-navigate" | "render-process-gone" | "destroyed";

/** The part of Electron's WebContents this needs. */
export interface MenuShortcutContents {
  readonly id: number;
  readonly isDestroyed: () => boolean;
  readonly setIgnoreMenuShortcuts: (ignore: boolean) => void;
  readonly on: (event: MenuShortcutReset, listener: () => void) => void;
  readonly removeListener: (event: MenuShortcutReset, listener: () => void) => void;
}

const RESETS: ReadonlyArray<MenuShortcutReset> = [
  "did-navigate",
  "render-process-gone",
  "destroyed",
];

export class ViewerMenuShortcuts {
  /** Windows whose shortcuts stand aside now, by WebContents id. */
  private readonly away = new Map<number, () => void>();

  /**
   * Whether this window's keys go to a machine now. The app window's own Cmd+Q hold handler
   * reads it: it runs before the menu, so ignoring menu shortcuts alone would not stop it.
   */
  keysAway(id: number): boolean {
    return this.away.has(id);
  }

  /** `on`: keys go to the machine now. */
  set(contents: MenuShortcutContents, on: boolean): void {
    if (contents.isDestroyed()) return;
    contents.setIgnoreMenuShortcuts(on);
    if (!on) {
      this.stopWatching(contents);
      return;
    }
    if (this.away.has(contents.id)) return;
    const back = () => {
      this.stopWatching(contents);
      if (!contents.isDestroyed()) contents.setIgnoreMenuShortcuts(false);
    };
    this.away.set(contents.id, back);
    for (const event of RESETS) contents.on(event, back);
  }

  /** Forgets the window and takes its reset listeners off, so asking again never piles them up. */
  private stopWatching(contents: MenuShortcutContents): void {
    const back = this.away.get(contents.id);
    if (back === undefined) return;
    this.away.delete(contents.id);
    if (!contents.isDestroyed()) for (const event of RESETS) contents.removeListener(event, back);
  }
}

/** The one record for the app: the IPC handler writes it, app windows read it. */
export const viewerMenuShortcuts = new ViewerMenuShortcuts();
