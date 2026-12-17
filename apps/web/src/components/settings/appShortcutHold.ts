/**
 * Lets the app's global shortcuts go while a page needs the whole chord, such as the shortcut
 * practice keyboard or a shortcut recorder. Holds are counted, so one owner letting go never
 * gives the shortcuts back while another still needs them. Each release is safe to call twice
 * and resolves once the desktop has the shortcuts back.
 */
let holds = 0;

function suppress(next: boolean): Promise<void> {
  const set = window.desktopBridge?.setSnapShotShortcutSuppressed;
  if (typeof set !== "function") return Promise.resolve();
  try {
    return Promise.resolve(set(next)).then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return Promise.resolve();
  }
}

export function holdAppShortcuts(): () => Promise<void> {
  holds += 1;
  if (holds === 1) void suppress(true);
  let released: Promise<void> | null = null;
  return () => {
    if (released) return released;
    holds -= 1;
    released = holds === 0 ? suppress(false) : Promise.resolve();
    return released;
  };
}
