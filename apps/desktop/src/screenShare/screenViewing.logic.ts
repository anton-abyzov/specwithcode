/**
 * Which of this app's windows show another machine's screen right now (1490,
 * 1519). While any does, computer use on this machine holds off: its
 * screenshots would carry the other machine's screen into a thread.
 *
 * Counted per view, not per window: a window can show two views, and closing
 * one must not resume computer use while the other is still on screen. Each
 * view has a token its page chose; starting or ending it twice changes
 * nothing. A page that reloads, crashes or closes loses its views. A viewer
 * window of its own counts from creation to close, whatever its page says.
 *
 * It also keeps one view per machine across the app: a second view of the
 * same machine would only get "busy" from that machine, so the one already
 * open is brought forward instead.
 */

/** Tokens a page may name a view by: short, plain, never empty. */
const TOKEN = /^[A-Za-z0-9_-]{8,64}$/;
/** Machine ids as the app writes them. */
const ENVIRONMENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export const isScreenViewToken = (value: unknown): value is string =>
  typeof value === "string" && TOKEN.test(value);

export const isScreenViewEnvironmentId = (value: unknown): value is string =>
  typeof value === "string" && ENVIRONMENT_ID.test(value);

/** What a page hears when it asks to start a view. */
export type ScreenViewBegin =
  | { readonly kind: "ok" }
  /** Another window already shows this machine; that window is brought forward. */
  | { readonly kind: "elsewhere"; readonly owner: number }
  | { readonly kind: "invalid" };

export class ScreenViewingRegistry {
  /** owner (a renderer's id) → token → machine */
  private readonly views = new Map<number, Map<string, string>>();
  /** owner → machine, for viewer windows of their own */
  private readonly windows = new Map<number, string>();
  /** owner → token → the latest receipt its page noted (1519), for a view that ends unsaid. */
  private readonly notes = new Map<number, Map<string, unknown>>();
  private keep: (receipt: unknown) => void = () => {};

  /** Where the noted receipt of a view that went away without ending is written. */
  keepReceipts(keep: (receipt: unknown) => void): void {
    this.keep = keep;
  }

  /** Keeps what a view this window holds measured so far; false for one it does not hold. */
  note(owner: number, token: unknown, receipt: unknown): boolean {
    if (!this.holds(owner, token)) return false;
    const notes = this.notes.get(owner) ?? new Map<string, unknown>();
    notes.set(token as string, receipt);
    this.notes.set(owner, notes);
    return true;
  }

  /** The views of this window are gone without ending: their noted receipts are written. */
  private lose(owner: number): void {
    const notes = this.notes.get(owner);
    this.notes.delete(owner);
    if (notes === undefined) return;
    for (const receipt of notes.values()) this.keep(receipt);
  }

  /** Viewer windows still being made: they count from the moment the open was admitted. */
  private openings = 0;

  /**
   * A viewer window is being made: it counts as showing a remote screen before it exists, so
   * nothing that needs this screen alone can start in between (1884 H-11). Returns the release.
   */
  beginOpening(): () => void {
    this.openings++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.openings--;
    };
  }

  /** True while any window shows another machine's screen, or one is still being made. */
  active(): boolean {
    if (this.openings > 0 || this.windows.size > 0) return true;
    for (const tokens of this.views.values()) if (tokens.size > 0) return true;
    return false;
  }

  /** The window that shows this machine now, if any. */
  ownerOf(environmentId: string): number | undefined {
    for (const [owner, machine] of this.windows) if (machine === environmentId) return owner;
    for (const [owner, tokens] of this.views)
      for (const machine of tokens.values()) if (machine === environmentId) return owner;
    return undefined;
  }

  /**
   * `seed` (1519) is the receipt kept from the moment the view is accepted, so
   * a view that goes away before its page noted anything still leaves a line.
   */
  begin(owner: number, token: unknown, environmentId: unknown, seed?: unknown): ScreenViewBegin {
    if (!isScreenViewToken(token) || !isScreenViewEnvironmentId(environmentId))
      return { kind: "invalid" };
    const tokens = this.views.get(owner);
    const same = tokens?.get(token);
    if (same !== undefined) return same === environmentId ? { kind: "ok" } : { kind: "invalid" };
    const holder = this.ownerOf(environmentId);
    if (holder !== undefined && holder !== owner) return { kind: "elsewhere", owner: holder };
    // One view of a machine per window too: the second would only hear "busy".
    if (holder === owner && tokens !== undefined && [...tokens.values()].includes(environmentId))
      return { kind: "elsewhere", owner };
    const next = tokens ?? new Map<string, string>();
    next.set(token, environmentId);
    this.views.set(owner, next);
    if (seed !== undefined) this.note(owner, token, seed);
    return { kind: "ok" };
  }

  /** Whether this window began this view and has not ended it. */
  holds(owner: number, token: unknown): boolean {
    return isScreenViewToken(token) && this.views.get(owner)?.has(token) === true;
  }

  /** Ends the view; gives back what it last noted, which is no longer kept. */
  end(owner: number, token: unknown): unknown {
    if (!isScreenViewToken(token)) return undefined;
    const notes = this.notes.get(owner);
    const noted = notes?.get(token);
    notes?.delete(token);
    if (notes?.size === 0) this.notes.delete(owner);
    const tokens = this.views.get(owner);
    if (tokens === undefined) return noted;
    tokens.delete(token);
    if (tokens.size === 0) this.views.delete(owner);
    return noted;
  }

  /** The page was replaced or its process ended: its views are gone. Its own window, if any, stays counted. */
  dropViews(owner: number): void {
    this.views.delete(owner);
    this.lose(owner);
  }

  /** A viewer window of its own, counted until `release`. */
  holdWindow(owner: number, environmentId: string): void {
    this.windows.set(owner, environmentId);
  }

  /** The window closed: nothing of it counts any more. */
  release(owner: number): void {
    this.windows.delete(owner);
    this.views.delete(owner);
    this.lose(owner);
  }
}

/** The one registry of this app's main process. */
export const screenViewing = new ScreenViewingRegistry();
