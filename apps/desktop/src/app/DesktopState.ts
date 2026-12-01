import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

/**
 * Work that must be at rest before Electron's updater quits the app. That quit skips the app's own
 * shutdown and waits on every window, so a window only its owner closes (the screen sharing banner)
 * and the helper it stands for are brought down here first.
 */
export interface UpdateQuitGuard {
  /**
   * Resolves true once nothing is left that the updater's quit could strand. `endLive` is set
   * when a person asked for the install: a live session is ended. An automatic install never
   * ends one and gets false instead. False leaves the install for later.
   */
  readonly quiet: (options: { readonly endLive: boolean }) => Promise<boolean>;
  /** The install did not go ahead after `quiet`: back to normal. */
  readonly resume: () => void;
}

export class DesktopState extends Context.Service<
  DesktopState,
  {
    readonly backendReady: Ref.Ref<boolean>;
    /** Set while the app refuses new work: an install is under way or the app is quitting. */
    readonly quitting: Ref.Ref<boolean>;
    /**
     * Set once the app really started to quit (before-quit,
     * before-quit-for-update, a signal or a relaunch). Unlike `quitting`, an
     * install that has not quit the app yet leaves it unset.
     */
    readonly shutdownBegun: Ref.Ref<boolean>;
    /**
     * Set by before-quit-for-update: Electron's updater owns that quit, so
     * before-quit lets it through. An install that did not quit clears it.
     */
    readonly updaterQuitAllowed: Ref.Ref<boolean>;
    /** Run, in order, after an install is admitted and before the updater quits the app. */
    readonly updateQuitGuards: Ref.Ref<ReadonlyArray<UpdateQuitGuard>>;
  }
>()("@specweave-studio/desktop/app/DesktopState") {}

const make = Effect.all({
  backendReady: Ref.make(false),
  quitting: Ref.make(false),
  shutdownBegun: Ref.make(false),
  updaterQuitAllowed: Ref.make(false),
  updateQuitGuards: Ref.make<ReadonlyArray<UpdateQuitGuard>>([]),
});

export const layer = Layer.effect(DesktopState, make);
