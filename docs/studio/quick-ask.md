# Quick ask

A small window that opens over any app, so a question reaches an agent without switching to SpecWithCode first. Press the shortcut, type or speak, press Enter. The answer arrives in the same window, which grows to show it.

## Shortcut

| System  | Default                |
| ------- | ---------------------- |
| macOS   | Option+Shift+Space     |
| Windows | Alt+Shift+Space        |
| Linux   | Alt+Shift+Space on X11 |

The chord is registered with the system while the app runs. It also opens from File > Quick Ask and from the tray icon, which is the only way on Wayland: a Wayland session gives an app no shortcut that works in every other app.

Change the chord in Settings > Quick ask. The recorder refuses a chord the system keeps for itself, one the app menu uses, one with no Control, Alt or Command key, and one that capture or an installed page already holds, and names the holder. It records in the main window only. When the saved chord cannot be registered, for example because another app took it, the page says "No shortcut is active." and nothing else is tried in its place.

Capture's shortcut and this one go through one registry (`apps/desktop/src/quickEntry/GlobalShortcutRegistry.ts`), so two features can never hold the same chord.

## Where a message goes

**Send to** has two values.

- **Percy**, the personal assistant, when this machine has one. Percy remembers you and your work.
- **Plain chat**: a chat with no memory and no project.

The window never creates or joins a personal assistant. Without one on the chosen machine it sends to a plain chat and says so on the chip. Conversations started here are ordinary threads: "Open in SpecWithCode" shows the same one in the main window, with everything the window has.

The machine is this one unless another is chosen in Settings; a machine that is offline falls back to this one.

## Window

- Opens on the display the pointer is on, in its upper third, centred, or where it was last dragged.
- Three widths (560, 680 and 820 px). It is 196 px tall while it is only an input and up to 620 px, at most 70% of the display, with a conversation.
- Escape or a click elsewhere hides it. It stays open while a file picker it opened is in front.
- It hides when the screen locks or the computer sleeps, and does not open over a locked screen.
- It keeps its conversation until "New" is pressed, so reopening continues it.
- Glass shows the desktop blurred through it on macOS and Windows 11; Windows 10 and Linux get the plain surface. It follows the system's Reduce transparency setting and can be turned off.

## Limits

- Dropping a file from another app is unreliable, because the window hides when another app takes focus. Paste or the attach button work.
- No shortcut on Wayland.
- One window and one conversation at a time.

## Checking it

`node apps/desktop/tests/quick-entry/check.mjs /absolute/evidence-dir-outside-the-checkout` runs the built desktop app headless against a private home and an offline agent: open, size, send, reply, growth, open in the main window, shortcut rules, the settings page, reopen and turning it off. It registers the real chord while it runs. Offscreen windows have no system glass, no real focus and no app in front of them, so the material, the return of focus and the overlay on a full-screen app need a look on a real desktop.
