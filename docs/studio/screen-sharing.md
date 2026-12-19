# Screen sharing

See the screen of one of your own machines from another of your own devices, through Persi. The machine being viewed must be a Mac. A device that views it can also ask to control it
(pointer, scroll and keys), which a person at the Mac allows separately. Windows and Linux machines
and the phone viewer come in later versions.

Screen sharing is off on every machine until a person turns it on at that machine.

## Turn it on

1. At the Mac you want to view, open Settings > Machines and find this Mac's card.
2. Turn on "Screen sharing". macOS asks for Touch ID or your account password. That is the app
   checking that a person is at the machine; a click alone never turns it on.
3. The first time, macOS also asks for Screen Recording for Persi
   (System Settings > Privacy & Security > Screen & System Audio Recording). Without it there is
   nothing to show, and the card says so.

There is no way to turn it on from another machine, from a thread, or from a settings file.
Turning it off needs no authentication and ends a session that is running.

## Set up a Mac from another device

Only a person at the Mac can turn sharing on and grant macOS permissions. Another device can see
what is missing and ask that person, nothing more.

- **On another device**, each Mac's card in Settings > Machines has a "Screen sharing:" line
  before any view starts: "Ready to view and control", or what is missing, such as "Viewing ready ·
  control needs Device Control and Data Access on Mac Studio". Below it are the steps in the order
  they are done, each starting "On Mac Studio: ...". The line reads again every 30 seconds while the
  page is visible and when the window comes back to the front. A Mac whose app is older than this
  reads "Update Persi on Mac Studio to see what screen sharing needs there".
- **Ask Mac Studio to set up** puts one quiet notification on that Mac: "Work laptop wants to view
  or control this Mac". Clicking it opens Settings > Machines > Screen sharing there. The ask turns
  nothing on, grants nothing and starts no session. One device can ask a Mac at most once every 10
  minutes.
- **At the Mac**, Settings > Machines > Screen sharing has one row per need: the switch, "Show this
  screen" (Screen Recording) and "Control from your devices". Each blocked row says Not allowed in
  macOS and has **Open System Settings**, which shows macOS's own prompt the first time and then
  opens the pane. For Screen Recording the app cannot read whether macOS has asked yet, so it asks
  once (its own first capture attempt, which calls `CGRequestScreenCaptureAccess`), remembers that in a `screen-recording-asked` file in its
  user data folder, and opens the pane on every later press; Reset clears the file. A Mac whose list
  already held Persi before this change gets no prompt on the first press: press again for
  the pane. Screen Recording also has **Quit and reopen**, because macOS applies a new grant
  only after the app restarts. The rows read again every 5 seconds and at once when you come back to
  the window.
- **A switch that reads as on but does not work.** First turn Persi off and on again in the
  list. For control, if it is still refused, use **Reset and ask again** or remove Persi with
  the minus button and add it again. Do not remove Persi from Screen & System Audio Recording:
  macOS may not ask again until the Mac restarts. Turn it off and on, then quit and reopen.
- **After an update**, if control worked on the earlier version and macOS refuses it now, the Mac
  shows one notification for that version ("Screen control needs you again"), only while sharing is
  on. The app keeps the last version it saw control allowed on in `screen-control-allowed.json` in
  its state folder, which is the only hint it has: macOS's own list cannot be read by apps.

What a Mac reports: whether sharing is on, whether Screen Recording and control are allowed, the
name its macOS gives the control list, and whether control worked on an earlier version. Nothing
else: no names, paths, devices or history. Only a person's approved device can read it (below).

## View a machine

On another of your devices that is signed in to Persi and on that machine's approved
list, open Settings > Machines and press "View screen" on the machine's card.

In the desktop app the screen opens in a window of its own, titled "Screen of <machine>". Each
machine gets one window, which remembers its size and place, so you can watch several machines side
by side. Pressing "View screen" again brings that machine's window forward. The arrow beside the
button offers "View in this window", which shows the screen over the app's window instead. A machine
already shown somewhere is brought forward rather than opened twice, because a machine shows its
screen to one viewer at a time. In a browser tab the screen shows over the page.

What happens at the machine being viewed:

- A prompt appears: "Work laptop (ID 7F3A) wants to view this Mac's screen", with Deny, Allow once
  and Always allow this device. The name is the one you approved that device under, not what the
  device calls itself now. Each Allow asks for Touch ID or your password, and the system's dialog
  says which of the two you are allowing and for which device. Read it. No answer in 60 seconds is
  Deny.
- The first time a device views this machine, the prompt also shows a 6-digit code. Type it on the
  viewing device. This tells the person at the viewing device that the machine on the other end is
  really this one. Nothing is shown until the code matches. Three wrong codes end the attempt.
- While the screen is being viewed, a banner stays on every display with the device's name, the
  time it has been viewing and a Stop button. If the banner cannot be shown, nothing is shown to
  anyone.

A device that is denied, left unanswered, gives up or sends a wrong code three times in 10 minutes,
after a person here was asked, is not asked about again for 10 minutes.

"Always allow this device" lets that device in later without a prompt. Such a grant ends 30 days
after its last use, and you can remove it on the machine's card at any time. Removing it also makes
the next view a first time again, code included.

A session ends after 2 hours, when you press Stop or End, when the viewing device goes quiet for
2 minutes, when the device is removed from the approved list, when its sign-in ends, when sharing
is turned off, or when the app quits. One device views at a time.

## Unlock your Mac from another Mac

Use the installed Persi desktop app on a device linked to one of your machines.
Browser tabs and phones cannot unlock a Mac. Both Macs need a version that supports
remote unlock. Other viewers continue to see “This Mac is locked” without a picture.

### Before you leave the Mac

1. In System Settings > Privacy & Security, allow Persi in **Screen & System Audio Recording**
   for viewing and **Accessibility** for control. These permissions apply to this Mac.
2. Allow the device to view and control the Mac. Choose **Always allow** for viewing if you
   want to start a session while nobody is there to approve it.
3. Check **Can unlock this Mac** in the control prompt. It starts checked. For an existing
   control grant, open Settings > Machines > Screen sharing on the Mac being viewed and
   turn on **Can unlock** for that device. Confirm with Touch ID or the Mac's password.
   Existing grants keep their earlier limits until you turn this on.

Grant access only to a device you trust. The login password can also open the keychain and
FileVault. **Can unlock adds no protection beyond that password.** Someone already controlling
your desktop who knows the password can type it in the system prompt that enables this option.
Turning the option off needs no password. Removing control or the device also removes this
permission. It expires after 30 days without use.

### When the screen is locked

Open the view and select **Request control**. Your saved control permission works while the
screen is locked. In the **Locked** panel, enter the Mac's login password and select **Unlock**.
Persi clears the field on submission. The installed app sends a padded, sealed record to the Mac,
where macOS checks the password. The limit is 200 UTF-8 bytes. Persi never saves the password
or puts it on the clipboard. If the active session or password screen changes during entry,
the helper stops.

You can also choose **Send keys directly**. Keys can wake the display or dismiss a screen saver
even if the picture is unavailable. Clicks require a visible lock-screen picture. Actions and
**Type text** stay off. Return counts as a failed attempt if the Mac is still locked after
5 seconds. Unlock accepts one submission every 10 seconds. After 3 consecutive failures,
Persi pauses both methods for this device for 15 minutes. macOS can impose its own limits.

This works only for your current signed-in session. It cannot wake a sleeping Mac, unlock
FileVault before startup, sign you in for the first time or access another user's session.

### When control ends

After an unlock, the banner on the Mac names the device that unlocked it. If the banner
cannot appear within 2 seconds, Persi ends the session and tries to lock the Mac immediately.
A successful Unlock or the Mac becoming unlocked while remote lock-screen input was enabled
counts as an unlock for this session, even if someone at the Mac entered the password.

**End**, **Stop control**, a disconnection, silence or the session time limit starts a 45-second
reconnect window. The Mac locks again unless the same approved device reconnects. Choose
**End and leave unlocked** to keep it open. **Stop** on the Mac also leaves it unlocked.
Revoking access, turning sharing off, losing the banner or quitting the app triggers an
immediate lock. The helper also locks on unexpected exit after an unlock. Persi checks
the result after 2 seconds. Check the session list for a failed re-lock and lock the Mac
yourself if needed.

The session list records grant changes, attempts and outcomes. Viewer receipts omit key
counts and input timings for lock-screen input.

## What the viewer gets

A picture of one display at a time, only when the screen changed, with the pointer drawn on it. No
sound, no clipboard and no files. A view-only session sends no typing and no clicks; for those, see
[Control the machine](#control-the-machine).

When both ends run a release newer than 1.0.460, the picture is sized to the viewer's window and its pixel ratio
(at least 640 and at most 2,880 pixels on the long edge, never more than the display has), and the
machine looks again every 100 ms while the screen changes, every 330 ms once it is still. One
picture is on its way at a time, so a slow link gets fewer pictures, never a backlog. "Low bandwidth"
in the viewer's header caps the picture at 1,280 pixels and encodes it rougher, for a phone hotspot
or a hotel network. The pulse button shows the frame rate, the size of the last picture and the
time from the start of its capture to the viewer's confirmation, measured on the machine's own
clock.

From 1.1, the machine looks again as soon as the viewer has received a picture that is still
changing, instead of waiting for its next look, and 16 ms after it reads input from a device that
controls it. While controlled, the quick looks come every 50 ms. The pulse button also shows the
time spent preparing the picture before its encode, input to picture (the middle and the slow end,
from the press or click itself, so the wait to send counts, to the first picture drawn that the machine looked at after reading
it, on this device's clock) and the way the view travels: `relay` (the hosted Connect relay),
`lan`, `tailnet` or `loopback`.

When a view ends, the desktop app on the viewing machine writes one line to
`logs/screen-share-sessions.ndjson` in its data folder: the route, frame rate, frame sizes, the
capture, prepare, encode, confirm, draw and input-to-picture times (middle and slow end), how many
keys were pressed, and how many while the machine said typing was off, by why. Numbers and states
only: no picture, no typed text, no names. The app keeps a line for each view from the moment it accepts it, and the viewer hands it its
numbers so far every 2 seconds, so a window that closes or crashes before its last word arrives
still leaves its line, at most 2 seconds short. The file is capped at 512 KB; the older one is kept as `.1`.

An older viewer or an older machine gets what 1.0.443 gave: up to 1920 pixels, at most one picture
every 330 ms. The machine says what it supports inside the sealed session, and neither end sends
the other anything it does not know.

The card of the machine being viewed keeps a list of recent sessions: which device, when, for how
long, and how it was allowed or why it was refused. Pictures are never kept.

## Control the machine

When the Mac offers control, a live view shows **Request control**. The Mac then shows "Work
laptop (ID 7F3A) wants to control this Mac" with **Deny** and **Always allow control**. Always
allow asks for Touch ID or the account password at the Mac. After that the device can control the
Mac with nobody there, until 30 days after it last did. Allowing a device to view never lets it
control, and a control grant never lets a device view without the view rules above. Removing a
device in Settings removes both.

While a device controls the Mac:

- The banner reads "Work laptop (ID 7F3A) is controlling this screen", and **Stop** ends control
  and the view.
- Pointer and scroll over the picture go to the Mac. Keys go to it only while the picture area has
  focus; the area then has an amber edge and the viewer says so. Control+Option+Escape gives the
  keyboard back to this window, so Tab reaches the buttons again. **Stop control** goes back to
  viewing, and a grant that crosses it on the way does not bring control back.
- Computer use on the Mac pauses, so an agent and a person never move the same pointer.
- Every key and click reaches the Mac: browsers, password fields on web pages and in apps, macOS
  secure input and system prompts included (the owner's decision of November 30, 2026, which
  replaced 1490 D-04). The [lock-screen rules](#unlock-your-mac-from-another-mac) apply separately
  under D-19. A Mac on an app from before D-17 still stops typing
  in browsers, password fields and system prompts, and the viewer says to update it.
- Every key and button held is let go when control ends, the view ends, the viewer leaves or goes
  quiet for 5 seconds, the picture moves to another display, or the window loses focus.
- Scrolling behaves like a trackpad on the Mac. The page sees no trackpad phases, so the viewer
  reads them from the wheel events: a trackpad scroll, with the momentum this device adds after
  it, is posted on the Mac as one gesture that begins, changes and ends (after 120 ms with no
  wheel event), so pages there can rubber-band, and browsers that turn a phased horizontal scroll
  into back and forward can do so (checked by reading the events back, not yet in real apps).
  Fractions of a pixel are kept, not rounded away. A notched wheel sends whole steps. A pinch
  (Chromium's wheel event with ctrlKey but no Control key held) is posted as the system's magnify
  gesture; macOS has no public way to make one, so an app that ignores it does not zoom. A gesture
  the viewer stops telling about is ended on the Mac after half a second, and with every let-go.
  A Mac older than this sends and reads pixels only.

Control needs Persi turned on in the Mac's list of apps that may control it
(System Settings > Privacy & Security > Device Control and Data Access on macOS 27; Accessibility on
older macOS) and the input helper in the app. The Mac says which name its macOS uses, so the viewer
names the list as that Mac shows it; a Mac older than this gets both names. While a view is live
the Mac checks every 3 seconds whether control could work, and tells the viewer why not:
**Request control** shows disabled with "On Mac Studio: turn on Persi in System Settings >
Privacy & Security > Device Control and Data Access", or asks to update the app there, and turns on
by itself once it can (within about 15 seconds: a grant this app does not see yet is checked in a
new process at most every 10 seconds). Asking while it is blocked answers at once; nobody at the
Mac is asked.

macOS ties the switch to the build of the app that first asked. A switch made for another build (a
local development build, an older copy signed another way) can read as on while this app is still
refused, so the viewer and Settings both say so and give the fix: turn it off and on again, then, if
control is still refused, remove Persi from the list with the minus button and add it again
with the plus button. Settings > Machines > Screen sharing
on the Mac has **Open System Settings** and **Reset and ask again**, which clears the app's own
entry and asks macOS again. Keys are sent as physical keys
and typed with the Mac's own keyboard layout.

A key or a mouse button goes to the Mac at once, in the order it was pressed: it never waits for the
next send and is never folded into another key. Pointer moves are sent about 30 times a second and
folded between sends, and the moves waiting when a key or button comes go first, in the same record,
so a click lands where the pointer was. The viewer sends at most 96 records a second, below the 120
the Mac reads; past that a key waits for the next send, still in order, instead of being dropped at
the Mac. While the picture area holds the keys, the viewing Mac's own input method (Japanese,
Chinese, Korean, dead keys) has nothing to compose into: the area is not editable, the page's text
selection is dropped when it takes focus (a text field focused earlier would otherwise keep it), and
composition and text events stop there. The physical key goes, and the controlled Mac's input
method composes. The headless fixture checks this with Chromium's own composition and text calls.

### Typing as characters, and Type text…

A Mac on the app from November 30, 2026 also announces `text`. Against such a Mac the **Keys** menu
has a choice, kept per viewer: **As keys, with {machine}'s layout** (the default) or **As
characters, with this device's layout**. As characters, a key that types one character on the
viewing device's layout (one character as a person sees it, even when the browser composed it from
several code points, such as U+1E0D U+0307), with no Command or Control held, goes as that text,
and the Mac posts it
with `CGEventKeyboardSetUnicodeString` as one key-down and key-up pair with no key code and no
modifier flags, whatever its own layout. Everything else still goes as a key: shortcuts with
Command or Control, Space, Return, Tab, Delete, Escape, arrows, F keys, and Option chords that type
no character. While an Option+Tab chord holds Command on the Mac, keys go as keys under it, so Q
quits the app picked in the switcher. If the Option release was missed (the window lost focus),
the next key's own modifier flags end the chord first, so that key goes as its character. Shift and Option themselves go as keys, so Shift+arrow still
selects. Characters come
from the browser's `key` value, so the viewing device's dead keys work as the browser composes them
(Option+E then E gives é where the browser reports é). The viewing device's own input method
(Japanese, Chinese, Korean) cannot compose there: the picture area is not editable, so composed text
is never available. For those, type as keys and let the Mac's input method compose.

As characters, the desktop app's Mac shortcut capture stays off, and its switch says so: the
capture tap sees physical keys only, so it would send this device's keys by position and type the
Mac's layout instead. Command+Tab and Command+Space then act on the viewing Mac; send them with the
**Keys** menu or Option+Tab, or switch back to keys.

**Type text…** in the same menu opens a box. Text written or pasted there is typed on the Mac as
characters when **Type** is clicked, as Jump Desktop's "Paste as keystrokes" does. It is not
clipboard sharing: the clipboard is never read, and only what is in the box is sent. While the box
is open the window's own shortcuts come back, so Command+V pastes into it, and no key goes to the
Mac. Line breaks go as Return and tabs as Tab; other control characters are dropped. The text goes
in records of at most 4 events, each text event at most 20 UTF-16 code units and never splitting a
character. One record is out at a time: each carries its run and place (`typing`), the Mac answers
each with `typed` once its helper typed it whole or refused it, and the next goes only after a
typed answer, at least 50 ms after the last and never while other input waits in the viewer's
queue. Progress counts only what the Mac confirmed, and the run is done only once it confirmed the
last record. The Mac types a record whole or stops at its first refused event, so the text never
has a hole: a record past its 120 records a second, out of order, after a lock seen during the run,
or one its helper dropped for waiting over a second is refused out loud, never in silence. A
refusal, a record the viewer could not send, or no answer within 5 seconds stops the run and says
so. **Stop**, closing the box, the end of control or a lock stops the rest for good, including a
record still waiting in the viewer's queue (behind a picture being drawn): it is not typed after
an unlock. A record still being encrypted when Stop is clicked is taken back too: an empty input
record goes in its place under the same record number, so the records after it still open in
order, and the text never leaves the viewer. On the Mac, the helper drops every numbered record
it holds once it reads the Mac locked, or once the app tells it the run stopped for a lock, so a
record queued before a lock is never typed after the unlock. A record that waited through a lock
is never answered as typed. A refusal says how many of the record's events were posted
(`posted`), so the viewer reports the characters the Mac confirmed; when it does not say, the
viewer says that part of the last few may have been typed. At most 10,000 code units are typed at once.

The Mac checks every event and drops text that waited over a second. **Type text** always
stops on lock. Individual characters sent as direct keys follow the lock-screen rules. A `text` event holds 1 to 20 UTF-16 code
units (`SCREEN_SHARE_TEXT_MAX`; macOS takes at most 20 in one key event), well formed, with no
control character. Anything else ends the session, as any malformed record does. A viewer sends
text only to a Mac that announced `text` and whose controlling state says `text`, which the Mac
sets only while the helper running there said in its ready line that it posts text. It drops text
from a record for any other: an older Mac ends the session on an event it does not know, and a
helper built before `text` (a mixed development build) would lose it. Against an older Mac both menu items are disabled
and the menu says to update Persi there. An older viewer never sends text and ignores the
newer fields.

The Mac's helper tells its input source when control starts and whenever it changes: the name its
macOS shows (`TISCopyCurrentKeyboardInputSource`, in the Mac's own language) and what its keyboard
layout types on 16 sampled keys with no modifier (`UCKeyTranslate`). Each controlling state carries
both. The viewer reads its own layout for the same keys with `navigator.keyboard.getLayoutMap()`
where the browser has it. While typing as keys, when the same keys type other characters on the two
sides, a line under the Keys bar says so, for example "Mac Studio types with ABC: these keys type
qwerty there and йцукен here.", with **Switch to characters**. Names are never compared: ABC and
U.S. type the same and say nothing. When the viewing device's layout cannot be read, the line names
only the Mac's input source.

A Mac on the app from November 30, 2026 also takes the keys older ones lacked (Help, the numeric
pad's Clear, F20, the Japanese and Korean input keys, the context menu key), keeps Caps Lock as it is
on the viewing device (one tap there per lock change, also from a Windows or Linux viewer), marks a held key's repeats as repeats, and sets left and right modifier bits
the way a real keyboard does. Letting go of the last Command lets go of the keys pressed while it
was held (macOS gives no key-up for the C of Cmd+C); a key held from before Command stays held, on
the viewer and in the Mac's helper alike. A browser cannot tell Cmd+C let go in that order from
Command let go first with C still held, so in the second case C goes up with Command (a known
limit). Only the viewing device can tell a held key from a key-up
it missed, so it decides: with anything held and nothing else to send, it sends an empty record
every 2 seconds and the Mac keeps holding it (a letter with key repeat off, a long drag); each such
record also keeps the Mac's helper from ending for want of commands. The
viewer lets go of what it holds when the window or page loses focus, when the picture loses the
pointer, and of any modifier or button the browser reports as up on a key, pointer or wheel event,
before that event's own input. A browser says nothing about whether a letter is still down, so a
letter whose key-up the browser lost (focus staying on the picture) stays down on the Mac until
that key is pressed again, the picture loses focus, or the keys are let go (a known limit; the Mac
does not repeat it).

With the Mac shortcut capture on (the desktop app on a Mac, Accessibility granted, keys not as
characters), the capture also reads the viewing Mac's own keyboard (`CGEventSourceKeyState`, the
hardware state) for the keys it sent down. Every 250 ms while anything is held it looks, and a key
two looks in a row find up goes up on the Mac: its key-up was missed (a quick tap included, since
the press itself is the evidence). A key held stays held however long, and a sampled key-up never
overtakes a key event the capture had already queued. While the capture is on, a Command the
browser reports up on a pointer or wheel event goes up on the Mac at once, but the keys pressed
under it wait for the capture's own Command key-up, which says which are still down. Shift,
Control, Option and buttons the browser reports up go up before that event, as without capture.
Pointer events and the capture's key events reach the viewer separately, so a click made in the
few milliseconds before the capture's own events arrive is ordered by its flags, as before this
change: Cmd+V followed at once by a click can send V without Command, and Cmd+Shift+Z can lose its
Shift (a known limit; a common event order with the capture is a follow-up). At
the last Command's key-up the capture says which other keys are still down: those stay held on the
Mac (Command let go before C), and the rest pressed under Command go up as before. A Mac from
December 1, 2026 names `held_keys` and reads `keepPressed` on that Command key-up, so its helper lets go of
nothing more; an older Mac still lets go of every key pressed under Command, and the viewer does
too. When the capture starts, Command, Shift, Control and Option still held on the viewing Mac go
down on the Mac too, so a shortcut started before the picture had focus still has its modifier.
Losing focus still lets go of everything: past that the viewer hears no key-up. Without the
capture (characters, the switch off, no Accessibility, a browser), the browser rules above stay.
If the viewer goes quiet for 5 seconds, the Mac lets go of everything. From
asking for control until control ends, the viewer window's own menu shortcuts (Cmd+Q, Cmd+W,
Cmd+H, Cmd+M) stand aside; control shows as started, and input is sent, only once the app confirmed
it, so they reach the Mac instead of closing or quitting anything on the viewing device. If the app
could not set them aside, input is sent anyway and the viewer says Cmd+Q and Cmd+W still act on
it. The window gets them back when control ends, when the page reloads or goes to another page, or
when its renderer crashes. A
viewer sends the newer keys and fields only to a Mac that announces them (`keys2`).

A Mac on the app from December 1, 2026 also takes the Fn (Globe) key (`fn`): it is held like a
modifier, and keys pressed while it is held carry macOS's Fn flag. Whether a browser reports Fn at
all depends on the browser and keyboard; with "Mac shortcuts here" captured, the Mac's own key tap
reports it. When the Mac reads a modifier from its own keyboard, a keyboard that sets only the
shared Shift (or Control, Option, Command) flag with no left or right bit counts as the left key.

The viewer reads what the Mac sends in the order it came. When it falls behind (a picture still
being drawn), a picture that a newer one already replaced is confirmed and not drawn; nothing
else is skipped. If more than 64 MB waits to be read, the view ends instead of growing. A refused
Apps list ask (it waited too long on the Mac) is asked again after 2, 4 and 8 seconds while control
lasts.

Command+Tab and Command+Space typed on a viewing Mac act on that Mac: macOS handles them before any
window sees them. To reach the controlled Mac's switcher, hold Option and press Tab there (Option+Tab
is sent as Command+Tab, Shift+Tab goes back, letting go of Option sends the Command-up that picks the
app, and a Command still held then goes down there again), or use the Keys bar.

Command+` ("Move focus to next window", which switches between the windows of the front app, for
example Chrome profile windows) is a macOS shortcut too. Typed on a viewing Mac it reaches the
controlled Mac only while the desktop app's Mac shortcut capture is armed: the viewing Mac has
allowed Persi in Accessibility, the switch is on and the picture has focus. The chip under the
header says which of these is missing. Without the capture it moves between the viewing Mac's own
windows; there is no Option chord for it, since Option+` is the grave dead key. Use **Next window**
on the Keys bar then.
While controlling a Mac that announces `actions`, the bar under the header has Dock, Mission Control,
Apps, Spotlight and Desktop, a **Keys** menu (switch app, Force Quit, Screenshot, the menu bar,
Control+Option+Escape, Lock screen, let go of all keys), and the Mac's open apps as icons, the front
one marked. A Mac that also announces `window_keys` (the app from December 19, 2026) adds **Next
window** to the bar and **Next window (Command+`)**, **Previous window (Command+Shift+`)** and **App
windows (Control+Down Arrow)** to the menu: the Mac presses its default shortcut for each, on virtual
key 50 for the grave key whatever its layout, so a Mac whose shortcut was changed or turned off in
System Settings does nothing. Both Macs need that version; against an older Mac the three are not
shown and never sent. A click on the bar or a pick in the menu leaves the keyboard on the picture,
so the capture stays armed and the next typed shortcut still goes to the Mac. Each sends one named action, refused on a locked Mac (each press reads the lock): the Mac presses its own shortcut (Control+F3 for the Dock,
Control+F2 for the menu bar) or opens Mission Control or Apps; nothing changes a setting there. A
click on an app brings it forward, and the bar says so when it did not come forward.

To reveal an auto-hidden Dock at the bottom of the Mac's display, move the pointer to the bottom
edge of the picture. This also works when the picture fills the window. Move up to point at an icon.

When a display is added or removed on the Mac, the viewer's display list follows within a second.

## How it is protected

- **The app at the machine decides.** The switch, the list of devices always allowed, the
  machine's screen-sharing key and the session list live in the desktop app's main process, in a
  file sealed with AES-256-GCM under a key that macOS keeps. The server on that machine only checks
  who is calling and passes bytes on. There is no RPC method, no MCP tool and no other HTTP route
  for any of it, except the readiness and setup-ask routes, which answer only a person's approved
  device, read states, and put a notification up at the Mac. `apps/server/src/screenShare/noAgentPath.test.ts` checks the MCP tools, the RPC
  methods and the routes for screen sharing's names and paths; a path added under another name
  would pass it, so adding one is a review matter too.
- **Only a person's approved device may view.** The viewing socket is refused for agent threads,
  worker grants, outside MCP clients, management keys, pairing codes, the startup link and the
  local command line (`apps/server/src/auth/personDevice.ts`). The device signs each session with
  the key that was approved, and before that it has to answer a number from the server with that
  key. A copy of the device's sign-in ticket without the key opens nothing, uses up none of the
  device's tries and is never told to the app.
- **Only the machine's own app may host.** Its socket must come from the machine itself and prove
  itself on every connection, with a proof the app's own window never holds, renewed every few
  minutes and checked again when a viewer opens and every minute while one is viewing.
- **The picture is sealed end to end.** Each session has its own keys (X25519, HKDF-SHA256,
  AES-256-GCM). The relay in between, Cloudflare's edge and the server on the machine carry only
  sealed bytes. The machine signs the handshake with its screen-sharing key; a viewer that has
  saved that key refuses any other and says the key changed. For a viewer open in a browser tab
  this holds as long as the page's own code arrived unchanged (see below).
- **The server keeps its own limits** whatever the app does: a deadline for the handshake, a
  longest session, a limit on how often one device may ask, and a small size for anything a viewer
  sends. One WebSocket message is still read whole before its size is known, up to the server's
  general limit of 100 MB; a message over screen sharing's own limits then ends the session.
- **Control is a second permission.** It is asked for inside a live, sealed view, only from a
  machine that offers it, with its own prompt and its own grant. The banner says "is controlling"
  and the session list records it before the first desktop event. A locked start defers the
  banner until unlock. The helper in `native/screen-control/main.swift` accepts commands only
  over the pipe from the app. It checks the console session before each press, move and gesture.
  An unreadable session, a different console user or an incomplete login blocks all presses.
  Gate 2 blocks at every lock. Gate 3 requires explicit permission from the host to accept
  lock-screen input, and a separate signal that the viewer has drawn the picture before clicks.
  The helper releases held buttons when that signal goes away. Stale presses are dropped after
  a second. Releases still go through. The queue holds up to 256 lines.
  During reconnect grace the helper stays alive with input disabled. After an unlock it tries to
  lock on a closed pipe, termination signal or 2 minutes without a command, unless disarmed.
- **Computer use on the viewing machine pauses** while the app shows another machine's screen, so
  that screen does not end up in a thread's screenshots. Every view is counted on its own, and a
  screen's own window counts from the moment it opens until it closes, so closing one of two views
  does not resume computer use while the other is still on screen.

## What it does not protect against

- **A program already running as you on the machine being viewed.** It can already take
  screenshots with the permissions the app holds, and it could run code as the app. The prompt,
  the banner and the session list tell you what remote devices and people did, not what local
  programs do.
- **A person who authenticates without reading.** A synthetic click can press Allow so that the
  system's dialog appears. The dialog names the device and the choice; approving it with Touch ID
  is the decision.
- **Passwords typed from the viewing device.** Keys typed under control reach any field on the
  Mac, password fields included. They travel inside the sealed session like every other input
  record, but the viewing device itself (its keyboard, its other apps) sees them as it would any
  typing there.
- **An older copy of the app's file put back by a local program.** A grant you removed could
  return that way. Sealing stops the file being edited by something that cannot run code as the
  app; it does not stop an earlier copy being put back.
- **What happens on the viewing device.** A viewer open in a browser tab cannot stop something
  else on that device from taking a screenshot of it.
- **A browser-tab viewer whose code was changed on the way.** In a browser the viewer's code
  comes through the same network edge as the picture. An edge that rewrote that code could make
  the tab accept another machine's key or skip the code check. The installed app carries its own
  code and has no such limit.
- **Someone on the network path making it fail.** The relay and the edge can drop or delay a
  session, as they can any connection. They cannot see or change one. Copies of a sign-in ticket
  without the device's key leave nothing behind. A session they break while a person is being
  asked does count as that device giving up, since the person was asked; three of those in 10
  minutes rest the device for 10.

## Not verified yet

- Text typed as characters on a real Mac: `CGEventKeyboardSetUnicodeString` into native apps,
  browsers, terminals, password fields and system prompts. Measured only through the helper's
  build, its gate tests and the headless fixture. An app that reads the key code instead of the
  characters would see key code 0.
- Dead keys and the viewing Mac's own input method in characters mode, and Command+V into the
  Type text box in the desktop app (the fixture runs in a browser).
- The input source read from the helper, which runs with no window, after the Mac switches
  layouts during control. A start read from a helper with no window returned the name and all 16
  keys.
- Capture on an installed, signed release. The capture path was measured with a development
  build; the first real check is turning the switch on at a Mac with a released build.
- The keyboard reading on a real viewing Mac: that `CGEventSourceKeyState` answers truthfully for
  the capture under an Accessibility grant alone, for letters and for each side's modifiers, that
  the capture's tap gets C's key-up after Command's (Command let go first), and a missed key-up
  ending within about 250 to 500 ms. A key posted by software rather than typed (a text expander)
  reads up on the keyboard, so if it is held longer than that it goes up early on the Mac. Measured with the gate tests (a fake keyboard), the viewer's tests and
  the session tests only.
- The banner's Stop on an installed build. It depends on a small file packaged beside the app's
  main code; the app checks the file is there and shows nothing without it, but that the packaged
  one loads is first seen on a released build.
- A Mac with no Touch ID sensor in reach (Mac mini, Mac Studio, a laptop with its lid closed).
  macOS should fall back to the account password there. If it does not, screen sharing cannot be
  turned on at that Mac until a password path is added.

## For developers

| Part                                      | Where                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Messages, limits and end reasons          | `packages/contracts/src/screenShare.ts`                                                               |
| The sealed session and the first-use code | `packages/shared/src/screenShareChannel.ts`                                                           |
| Who may open the two sockets              | `apps/server/src/auth/personDevice.ts`, `apps/server/src/screenShare/ScreenShareHttp.ts`              |
| The relay between them                    | `apps/server/src/screenShare/ScreenShareRelay.ts`                                                     |
| The session's rules at the machine        | `apps/desktop/src/screenShare/screenShareSession.logic.ts`                                            |
| The sealed file                           | `apps/desktop/src/screenShare/ScreenShareStore.ts`, `apps/desktop/src/screenShare/screenShareSeal.ts` |
| Capture, prompt and banner                | `apps/desktop/src/screenShare/ScreenCapture.ts`, `apps/desktop/src/screenShare/ScreenShareWindows.ts` |
| Control rules and the input helper        | `apps/desktop/src/screenShare/screenControl.logic.ts`, `native/screen-control/main.swift`             |
| The viewer and the settings               | `apps/web/src/components/screenShare/`                                                                |

Focused tests:
`node node_modules/vite-plus/bin/vp test run packages/shared/src/screenShareChannel.test.ts packages/shared/src/desktopBootstrapToken.test.ts apps/server/src/auth/personDevice.test.ts apps/server/src/screenShare/ apps/desktop/src/screenShare/`,
and from `apps/web`: `node ../../node_modules/vite-plus/bin/vp test run src/components/screenShare/`.
The headless fixture is listed in `docs/operations/checks.md`.

Rules to keep when changing it:

- Nothing turns sharing on or adds a grant without the system's authentication at the machine.
- The server opens, counts and tells the app nothing for a viewer socket until it has shown the
  device's key. A limit keyed on the device that a copied ticket could use up is a way to lock
  that device out.
- Agents get no path to it. A new RPC method, MCP tool or HTTP route for screen sharing is a
  product decision, not a refactor.
- The server stays unable to open a record: it is never given a key.
- No frame leaves before the banner is up.
- No input is posted before the banner says "is controlling" and the session list has it. Every end
  of control lets go of every key and button.
