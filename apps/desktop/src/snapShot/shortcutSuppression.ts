/**
 * While a shortcut recorder listens, Persi's global shortcuts stand aside so the recorder hears
 * them. Each window asks for it and asks for it back; a window that closes, reloads, goes to
 * another page, crashes or hides cannot ask back, so its claim ends on its own then. The
 * shortcuts stand aside while any window still holds a claim.
 */

/** The page events that end a window's claim. `did-navigate` is the main frame's own navigation. */
export type SuppressionReset = "did-navigate" | "render-process-gone" | "destroyed";

/** The part of Electron's WebContents this needs. */
export interface SuppressingContents {
  readonly id: number;
  readonly isDestroyed: () => boolean;
  readonly on: (event: SuppressionReset, listener: () => void) => void;
  readonly removeListener: (event: SuppressionReset, listener: () => void) => void;
}

/** The part of the window around it this needs: hiding it ends the claim too. */
export interface SuppressingWindow {
  readonly on: (event: "hide", listener: () => void) => void;
  readonly removeListener: (event: "hide", listener: () => void) => void;
}

export interface SuppressionOwner {
  readonly contents: SuppressingContents;
  readonly window?: SuppressingWindow | null;
}

const RESETS: ReadonlyArray<SuppressionReset> = [
  "did-navigate",
  "render-process-gone",
  "destroyed",
];

/** A caller with no window (a test, an internal call) holds one claim of its own. */
const NO_OWNER = -1;

export class ShortcutSuppression {
  /** Claims by WebContents id, each with the call that drops it and its listeners. */
  private readonly claims = new Map<number, () => void>();

  private readonly apply: (suppressed: boolean) => void;

  constructor(apply: (suppressed: boolean) => void) {
    this.apply = apply;
  }

  get suppressed(): boolean {
    return this.claims.size > 0;
  }

  set(owner: SuppressionOwner | null, on: boolean): void {
    const id = owner?.contents.id ?? NO_OWNER;
    const before = this.suppressed;
    if (!on) this.claims.get(id)?.();
    else if (!this.claims.has(id) && !owner?.contents.isDestroyed()) this.watch(id, owner);
    if (this.suppressed !== before) this.apply(this.suppressed);
  }

  private watch(id: number, owner: SuppressionOwner | null): void {
    const release = () => {
      if (this.claims.get(id) !== release) return;
      this.claims.delete(id);
      if (owner) {
        if (!owner.contents.isDestroyed())
          for (const event of RESETS) owner.contents.removeListener(event, lost);
        owner.window?.removeListener("hide", lost);
      }
    };
    const lost = () => {
      const before = this.suppressed;
      release();
      if (this.suppressed !== before) this.apply(this.suppressed);
    };
    this.claims.set(id, release);
    if (!owner) return;
    for (const event of RESETS) owner.contents.on(event, lost);
    owner.window?.on("hide", lost);
  }
}

/** Electron's window and its page, as the claim watches them. */
export function suppressionOwnerOf(window: {
  readonly webContents: {
    readonly id: number;
    isDestroyed(): boolean;
    on(event: "destroyed", listener: () => void): unknown;
    removeListener(event: "destroyed", listener: () => void): unknown;
  };
  on(event: "hide", listener: () => void): unknown;
  removeListener(event: "hide", listener: () => void): unknown;
}): SuppressionOwner {
  const contents = window.webContents;
  // Each reset is one of WebContents' own events; Electron types them one overload at a time.
  return {
    contents: {
      id: contents.id,
      isDestroyed: () => contents.isDestroyed(),
      on: (event, listener) => void contents.on(event as "destroyed", listener),
      removeListener: (event, listener) =>
        void contents.removeListener(event as "destroyed", listener),
    },
    window: {
      on: (event, listener) => void window.on(event, listener),
      removeListener: (event, listener) => void window.removeListener(event, listener),
    },
  };
}
