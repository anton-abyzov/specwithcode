/**
 * While a viewer's keys go to the machine it controls (1519), its window's own menu shortcuts
 * (Cmd+Q, Cmd+W, Cmd+H, Cmd+M) stand aside, so they reach that machine instead of quitting or
 * closing anything here. The page asks for it and asks for it back; a page that reloads or
 * crashes cannot ask back, so the window gets its shortcuts back on its own then.
 */

/** The part of Electron's WebContents this needs. */
export interface MenuShortcutContents {
  readonly id: number;
  readonly isDestroyed: () => boolean;
  readonly setIgnoreMenuShortcuts: (ignore: boolean) => void;
  readonly once: (
    event: "did-start-navigation" | "render-process-gone",
    listener: () => void,
  ) => void;
}

export class ViewerMenuShortcuts {
  /** Windows whose shortcuts stand aside now, by WebContents id. */
  private readonly away = new Set<number>();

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
      this.away.delete(contents.id);
      return;
    }
    if (this.away.has(contents.id)) return;
    this.away.add(contents.id);
    const back = () => {
      if (!this.away.has(contents.id)) return;
      this.away.delete(contents.id);
      if (!contents.isDestroyed()) contents.setIgnoreMenuShortcuts(false);
    };
    contents.once("did-start-navigation", back);
    contents.once("render-process-gone", back);
  }
}

/** The one record for the app: the IPC handler writes it, app windows read it. */
export const viewerMenuShortcuts = new ViewerMenuShortcuts();
