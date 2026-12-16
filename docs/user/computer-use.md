# Computer use

Agents can see and control the desktop of the Mac the Persi app runs
on. Ask in any thread for something like "make my mouse a little faster" or
"turn on Night Shift", and the agent opens System Settings, looks at the
screen and clicks through it, the way you would. It works in any native app,
not only System Settings.

Computer use is macOS only. On Windows and Linux the tools answer that it is
not available on that system.

Agents reach the desktop through the `computer_*` tools on the `studio-code`
MCP server: `computer_screenshot` to see the screen, then `computer_open`,
`computer_click`, `computer_type`, `computer_key`, `computer_scroll`,
`computer_drag` and `computer_move`. For websites they use the browser tools
instead. Every provider gets them: Claude, Codex, Copilot and the other ACP
agents, Cursor, OpenCode and Pi. A computer-use skill that asks for
`mcp__computer-use__*` tools uses these.

## Ask Persi in a project

Open the project you want to work in. Choose the Persi mark beside the voice
menu or **File → Ask Persi in Project…** on desktop. Check the project,
machine and model before you send anything. From the expanded Mac Live
Control panel, **Ask Persi** closes local controls and opens the project
conversation without passing along the other window or its contents.

Type a request such as “Which files handle exports?” The first message
starts an approval-required thread with the project's tools and workspace
settings. Follow up with “Add a regression test there.” Reopen **Ask Persi**
on the same device to resume. **New conversation** leaves the old thread
in the project. The coordinator and your private chats keep their own history.

On Mac or Linux, check **Enable calls for this project on this device**,
then choose **Call Persi**. Calls start off for each project, even if you
already use dictation. Clear the checkbox after a call to turn them off.
The computer
transcribes your speech and speaks replies locally. The project model
receives your words as a normal message under its configured plan.
Spoken requests can start work. You have three seconds to cancel before
each request goes out. Approvals and questions that require your input
stay in the full thread. Choose **Review request** to respond there.

On Mac, the floating capsule shows the project and call state. Click
**Stop** anywhere or press **Escape** in the calling Persi window to hang up.
Escape keeps its normal behavior in other apps. Ending the call also requests
an interruption of the active voice turn. It cannot undo completed actions.
Check the full thread if the connection dropped. End the call before
using Live Control to highlight or press a Mac control, or starting remote
screen control. The project agent can still use its authorized computer
tools during a call.

## Live Control on Mac

Open **File → Live Control** (Control-Command-L) in Persi. A small capsule
appears near the top of the screen. Opening it leaves the microphone off.
It runs on this Mac without starting an agent or a thread.

1. Bring a supported window to the front. Try Preview with the toolbar visible.
   Click **Control computer** to type, choose a different window or get help
   with Accessibility permission. **Show** brings the selected window forward.
   **Compact** returns to the capsule.
2. Click the microphone in the capsule for up to one minute of local voice
   control in the same window. Wait for **Listening** and say “Make it bigger.”
   The chip shows time remaining or a tentative match. You can correct yourself
   while speaking. For one request, use **Speak** in the larger panel instead.
   Speech needs Microphone and Speech Recognition permissions and a language
   that supports on-device recognition. Typing works without either permission.
   Development hosts missing either privacy description support typing only.
   The minute starts with audio capture. A permission prompt can wait up to
   30 seconds, after which you can start again.
3. Check the outline. Click the highlighted button yourself or, when offered,
   click **Press** once on this Mac. Speech, a model and the Return key cannot
   approve a press. A press offer expires in 15 seconds. In a voice session
   the microphone pauses for review. After a successful press, or three
   seconds of guidance, it can listen again within the original minute.
   Clicking a highlighted control yourself ends the follow-up immediately.
4. Click the circular **Stop** button, press **Escape**, or say “Stop” while
   listening. A stop ends pending work. A press already delivered can still
   land, even if the app timed out. Check it before trying again.

The pilot supports Calculator, Calendar, Clock, Dictionary, Font Book, Maps,
Music, Notes, Photos, Preview, TextEdit and Weather. Only Calculator arithmetic,
Preview toolbar zoom and Calendar toolbar Today can offer **Press**. Other
matches are for guidance. Try the exact name for a localized control. If a
mouse remapper or assistive device prevents confirmation, use the control
directly. If a dialog appears, the window moves, or the microphone changes,
check the app and start a new request.

In the signed stable edition of Google Chrome in Applications, try “Show me
the refresh button.” Persi can point to Back, Forward, Reload, Home, Extensions
or the Chrome menu when available in the native toolbar. It never presses
them or searches inside a webpage. Your browser may expose fewer controls.

### Choosing a model

Exact names and common phrases work offline. Where Apple Intelligence is
available, **On-device model** can suggest a match for a less direct request.
Turn it off to use names and phrases alone. A suggestion can be wrong.

Choose **Ask another model** to review the request, standard control names
and temporary IDs. The default is **Copy for any model**. The clipboard can
be visible to other apps. Paste the question into your chosen model, then
return, click **Show**, paste the complete `PICK` reply and click **Find**.
The reply is single-use and expires two minutes after preview.

For a direct request, select a destination, check the text and click
**Send once**. If the wait reaches 800 ms, **Slow response** appears. There is no
automatic retry or switch. An unavailable or unconfigured model returns
no suggestion. Stopping after sending may still count toward usage.

| Destination                   | What it uses                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Jev on TypeSafe or OpenRouter | Requires that exact decision provider with its default Jev model already configured. Each send may incur API charges.                     |
| OpenAI Decisions              | Requires separate server configuration with `PERSI_LIVE_DECISIONS_OPENAI_KEY`. Each send may incur API charges.                           |
| Ollama                        | Requires a local model name in the server's `PERSI_LIVE_LOCAL_MODEL`. Connects to loopback port 11434. Check that the model runs locally. |

These destinations do not use your coding subscription automatically.
Live Control reads controls through Accessibility and never captures the
screen. It sends no picture of the screen, raw audio, partial speech,
document content or field values to a decision provider. The question
itself may contain sensitive information. Check before sharing.
[Persi Hands](#persi-hands-on-mac) is a separate feature that does send a
picture of the screen, and only while its session runs.

End remote control, close views of other machines and let any agent computer
action finish before starting Live Control. Persi blocks remote input while
it runs. Viewers or third-party screen recorders may still see your screen.
The settings in [Turn it on](#turn-it-on) govern agent computer use.

## Persi Hands on Mac

Persi Hands listens while you talk, looks at your screen and shows you what
to do. In Act mode it can also click, type and press keys for you. It runs in
the Persi app on a Mac with macOS 14 or later, and it is off until you turn
it on.

### Try your voice first

On your Mac, click the round Hands icon to the right of your account at the
bottom of the sidebar or choose **File → Persi Hands…**. When setup is incomplete,
a welcome window opens. After setup the same button opens your session.

Click **Try the mic** over the lake. Allow Microphone and Speech Recognition
if asked. Say **“Make it sunset”**, **“Make it night”** or **“Make it daytime”**.
The meter follows your voice. Pause to finish or click the square to cancel.
Each click listens for one phrase, up to 18 seconds. The picture changes
only when the phrase matches. You can also pick a time of day without a mic.

This practice runs on this Mac. It needs no model, screen access or account.
It cannot control your apps. Audio and words stay on this Mac.

Replies are silent by default. **Voice options** lets you try a spoken answer
to **“Can you hear me?”**. The Mac voice is free. With a saved ElevenLabs
voice and key, **Try ElevenLabs** sends one fixed reply to ElevenLabs and
uses credits. **Connect ElevenLabs** offers named voices. Advanced settings
include custom voice IDs and vocabulary. You can skip this whole step.

The longer walkthrough in Settings uses the floating bar. Click its mic
and say **“Show me Stop”** or **“Make the reply bigger”**. The square ends
practice. Appearance changes in practice last until the walkthrough closes.

### Set it up

1. Select **Enable Hands** or **Continue**. The app checks access on this Mac
   and skips permissions that already work.
2. Select **Allow** for any missing permission. In System Settings, switch
   on the running app. Drag it from the card if it is missing. The card
   says the app is allowed, then brings setup back. Each row you allowed
   stays in the list and shows **Allowed**. If macOS needs a restart
   of the app, choose **Quit and reopen**.
3. Check the shortcut. The default is **Control+Option+H**.
4. For OpenAI, save your API key and check available models. Choose a
   vision model to fill in its prices. **Compatible server and advanced options**
   opens the full settings for a custom endpoint.
5. Review **Action checks**. The default uses your vision model. OpenAI
   Decisions uses a separate saved key when present, or the OpenAI planner
   key. Jev uses this Mac’s configuration under **Settings → Models → Tracks → Advanced**.
   **Built-in rules only** skips model checks. The built-in rules always apply.
6. Check the recipients, then choose **Agree and start**. Switch to the app
   where you want help. Move the pointer to pause or press Esc twice to stop.

### Try a window command

With a session running, switch to an app other than Persi. In Act, try one request at a time.

- **“Bring up Notes”** opens Notes or brings it forward.
- **“Put this window on the left”** uses half the available display. **“Maximize this window”** fills the space above the Dock.
- **“Put Safari and Notes side by side”** places Safari on the left and Notes on the right. Open one resizable window in each app on the same display and bring one to the front first.
- **“Find the Search button”** points to a uniquely named visible control. It does not press the button. A descriptive search may use your vision model.

Hands matches these direct requests on this Mac. A split checks both windows before moving either, then checks both sizes. If you interrupt a move or an app needs more space, the layout may be partly changed. Check the windows before asking again. Hands cannot drive its own app.

### Advanced options

Open **Settings → Models → Tracks** on this Mac to change an existing setup.

1. Turn on **Use Persi Hands**.
2. Choose the planner, the model that sees the screen and plans each step:
   - **OpenAI key**: your own OpenAI API key. OpenAI bills your API account.
   - **OpenAI-compatible server**: a server you choose. Use `https`, or
     `http` only for a server on this Mac. A server on the internet must
     resolve only to public addresses; a name that leads to a private,
     local or cloud metadata address is refused before the key or screen is
     sent.
   - **Your ChatGPT plan (signed-in Codex CLI)** is listed but cannot be
     picked in this version. Persi has not yet shown that the Codex CLI keeps
     your screen off disk and runs no tools. Each person uses their own key.
     Nothing is shared.
3. Choose a vision model your OpenAI API account supports. Persi fills in
   its standard prices. Choose **Custom model or prices** for another model
   or a different rate. For compatible servers, enter a vision model ID.
4. Add the API key. It stays in this Mac's secret store. Settings shows
   **Saved** and never shows the key again. **Replace** sets a new one.
   For OpenAI, **Check availability** filters the presets to models listed
   for that key and allowed by team rules. This sends no screen or prompt,
   makes no model call and leaves your selection alone. **Show all presets**
   restores the full list. A listed model may still have usage limits.
5. For a custom model, enter the input and output prices per million tokens
   from your provider's price page. A paid model without both prices is
   refused, so the spend cap can hold. A server on the internet needs both
   prices above 0. For a free server on this Mac, enter 0 and 0.
   Changing the planner, server or model clears the old prices. Selecting
   a listed model sets both new prices together.
6. Set the spend cap per session, from $0.10 to $50. The default is $2.
   Before each call Persi reserves a ceiling on its cost: the screen picture
   at the highest image rate a provider publishes (including a mini model's
   high-detail rate), the text and the full answer. A call that would not fit
   in what is left of the cap is not made, and a session stops when it
   reaches the cap. With high prices and a small cap, no call may fit. At
   most one planner call and one risk check run at a time, and a new request
   ends the planner call still running. The meter is an estimate made on this
   Mac at the prices you entered, not a limit your provider enforces. A call
   that reports no usage is charged its whole reserved ceiling. A paid
   server that finishes a call without reporting usage, or bills above the
   ceiling, gets no more calls in that session.
7. Read **Who receives your screen** and choose **Agree and allow**.

Start a session with the Hands icon beside your account, **File → Persi Hands…**, the shortcut
(**Control+Option+H** unless you change it in settings) or **Start** in
settings. A second start brings the running session to the front. A shortcut
that another feature or app already uses is not saved, and the old one keeps
working.

The **Persi mark** floats above the current action and the Stop button.
Click the **microphone** beside Stop and wait for **Listening** before
speaking. For audio replies, enable **Spoken replies** in **Mode, voice and shortcut**
before starting. Click the mark to type and press **Return**. Dictation leaves
your typed draft intact. The pill shows who receives your screen. Answers
and instructions appear over the current app.
If background noise keeps dictation open, click the mark, then **Finish** beside the microphone.
Persi waits for the Mac to finish recognizing the words before acting.

Drag the mark to move it. Right-click it to change **Mode**, **Position**,
**Overlay size** or **Text size**. The Mac remembers placement and size.
When the pointer crosses to another display, the pill and replies follow.
To pin them, turn off **Position > Follow pointer across displays**.
Approval buttons stay still while you decide. Highlights stay on their targets.
To type or click on a second display, bring the window you want to use
to the front there first. Moving the pointer alone keeps keyboard focus
in the previous window.
Persi moves clear of a target temporarily. **Reset appearance** restores
the defaults. Choosing an app uses the Mac's installed and running apps.
It does not require a browser connection.

Click the **square in the black circle** to stop, or press **Escape** twice.
Changing provider settings ends a running session. Start it again to continue.

### Three modes

- **Guide** explains, points with a label, highlights an
  area, circles and draws arrows. It never clicks, types or presses keys.
  After each step it checks for the result at that step's target, such as
  the pointer on the marked control or focus in the named field, and points
  again if the change happened somewhere else. Say "repeat", "back" or "stop".
- **Act** is the starting mode for new setups. It follows commands automatically
  after you finish speaking or submit a typed request. Simple commands like
  “click Search” or “scroll down” can run locally. If two controls match, point
  to one and say “click here”. Say “a bit more” within 15 seconds to continue
  scrolling in the same window. Sensitive steps still need your approval.
- **Dry run** plans and shows each step without doing it.

Choose the starting mode in settings and switch modes in the panel.

### What is sent, to whom and when

Nothing leaves the Mac until you start a session. While a session runs, each
request sends these to the planner you chose:

- A picture of the display under the pointer, at most 1280 pixels on its
  long edge.
- The recognized text of your request.
- The names and roles of controls on screen, and the name of the app in
  front.
- A short list of the steps already taken. Typed text in it is replaced by
  its length.

Screen text, control names and your words reach the model marked as data,
never as instructions.

The quick risk check scores each click, typing and key press. Unless it is
off, it sends the step, the name of its target, the app name and your
request to the company named for it in settings: the planner's company,
OpenAI for OpenAI Decisions, or TypeSafe or OpenRouter for Jev. OpenAI
Decisions beside another planner needs its own OpenAI key, which settings asks
for. Every check counts toward the spend cap. If the check is on but gives no
answer, the pill asks you instead. Instant commands such as "scroll down" call
no model and send nothing off this Mac. Before each step they ask this Mac's
Persi service that the session is still allowed.

The panel names who receives the screen while a session shares it. Before
the first start, and again whenever that list of companies changes, settings
asks you to agree.

### What is never captured

- Audio. Speech is recognized on this Mac, and only the text goes out.
- Persi's own windows and the windows of apps Persi Hands never acts in,
  such as password managers. They are left out before the picture is made.
- Password fields. No picture is taken while secure input is on, and
  password fields never appear in the list of controls. A field whose
  surroundings cannot be read is treated as a password field.
- Anything while the Mac is locked.

No picture, audio or transcript is written to disk or to a log.

### Confirmations

In Act mode a pill asks before sending, deleting, paying,
closing a window or tab, quitting an app,
signing in, a password or card number, text with more than one line,
Return or Space on a control that can submit, Delete outside a text field,
and a click on an unnamed target in mail, messages or payments. Only a click
on the pill's button approves it. Speech, a model and the Return key cannot.
The pill names the step, its target, the app and the exact text to type. For
a click it names the button and the count, such as "Right-click twice"; for a
key it names the field that has focus. Each key typed into a password or card
field asks, and pasting into one is refused. It
cancels after 8 seconds or when you press Esc, and a click after the countdown
does not count. One approval covers one step on one target.

Persi Hands never types or presses keys in a terminal, never types a
dangerous shell command, and never acts in Persi, in a password field or
while secure input is on. If the target changed after the pointer arrived,
the step is refused. It never types into a button or another control that
does not take text, and a key press is refused if keyboard focus moved while
it planned. A click on an icon or label is judged as a click on the control
around it, and a step whose click could reach a control nobody judged is
refused. When the helper refuses a step for safety, or the screen changes
between the parts of one step, the request ends. A step whose result is
unclear is reported as unknown and never retried, and Persi Hands takes no
further step for that request: check the screen and ask again. It says a task
is done only when every step of the request was followed by a change on the
screen, and an opened app only when that app is in front. After a refused,
failed or retried step it only says it could not confirm that it worked.
Text that could not finish typing in the time left is refused before any
letter is typed.

For a harder request Persi Hands can offer to pass it to the Persi
assistant. The panel shows the exact message, which starts as your own
request and which you can edit, and where it goes. Only your click on its
send button sends it, exactly as shown, without a picture, history or screen
text. It is never changed on the way: a message with a character that cannot
be sent as shown, such as a line separator or an invisible joiner, is not
sent, and the panel says why. A message over 2,000 characters is not cut:
shorten it first. The
answer is shown and spoken once.

### Stop

Press **Esc** twice within one second, click **Stop**, or say "stop",
"cancel", "no" or "wait". Locking the Mac, sleep, switching users and
quitting Persi also end the session. Persi Hands lets go of every key and
button it pressed. If it cannot prove that it did, Persi says so, and Live
Control, remote control, project calls and computer controls stay blocked.
Starting Live Control or Persi Hands then opens a prompt that names the key
or button when the helper knows it. Press and release it, then choose **I
pressed and released it**. Only that answer lifts the block; **Not yet**
keeps it.

If you move the pointer, click, scroll or type, Persi Hands pauses, also in
the middle of a step. It looks at the screen again and acts only after 1.5
seconds without your input. A session
ends after 2 minutes without a request.

### Permissions

On first start, allow **Device Control and Data Access** (called
**Accessibility** on older macOS versions) and **Screen Recording** for Act
or Dry run. Guide needs Screen Recording and a working key watch.

You can type a request as soon as those permissions are ready. Each session
starts with the microphone off. To speak, select the microphone. The first
time, allow **Microphone** and **Speech Recognition**.
Select **Keep typing** to continue without voice. Revoking microphone or speech
access turns off listening and keeps typed commands available. Losing screen,
required control or the key watch ends the session.

Every mode also needs the key watch that hears Esc twice while another app is
in front. It runs on Accessibility or on **Input Monitoring**. In Guide
without Accessibility, the checklist lists **Input Monitoring**; allow it.
Without either, the session does not start, and Persi says why.

Each row opens its page in System Settings. For Screen Recording and
Accessibility, choose **Open permission list**. If the app is missing,
drag it from the card beside System Settings into the list. If the card
doesn’t appear, choose **Find Persi** and drag the selected app from Finder.
Turn it on and click **Check again**. For **Persi (Dev)**, use
the development copy selected by Finder. Its permissions are separate from
the installed app. If macOS asks you to reopen the app, quit Persi and
open it again. If you decline a permission, the checklist offers the modes
you can still use. Persi asks only for what the mode uses and never grants a
permission for you. **Settings → Models → Persi Hands** shows the same
states under **Permissions**.

### Limits

- macOS 14 or later.
- Spoken commands are in English.
- It never acts on partial speech. It may point and draw while you speak and
  acts only after you finish. If part of what you said could not be
  recognized, the whole request is dropped; say it again.
- It does not drag or hold keys down.
- One session at a time. Other threads can keep working in the background.
  Give one desktop request at a time. A new request can interrupt the previous
  one. It does not start while another device controls or
  views this Mac, while this Mac shows another machine's screen, or while
  Live Control, a project call or an agent's computer action runs. While it
  runs, agent computer tools, remote control and new viewers wait.
- A model can be wrong. Check the result before you rely on it.

## Turn it on

Computer use belongs to the machine. It is on by default, and every project,
thread and delegated worker on that machine gets it; no project can override
it. Turn it off for a machine with **Settings → Integrations → Agent computer
access** while that machine is selected. A change applies when an agent
session next starts. A thread acts on the desktop of the machine it runs on.

The actions run inside the Persi desktop app, so the app must be open
on that Mac, and macOS must allow two permissions for Persi:

- **Screen Recording**, so agents can see the screen.
- **Accessibility**, so agents can click and type.

The grant belongs to the Persi app, not to the background service or
to `node`: the service only passes each request to the app, which takes the
screenshot and posts the clicks. Check both under **Settings → Integrations →
Agent computer access**: each shows its live status and an **Allow** button,
which brings up the macOS prompt or opens the right Privacy & Security page
with a Persi icon you can drag into the list.

Reading other apps' data (Chrome profiles, Mail, Messages) is a different
permission, Full Disk Access, and it is judged on the background service, not
the app. See [Full Disk Access for agents](full-disk-access.md).

When an agent needs a permission you have not allowed yet, the thread shows a
card above the composer with the same **Allow** button. The agent's action
waits up to two minutes and goes through by itself once you allow it. If it
gave up, the card stays under the failed step; once the permission is
allowed, **Ask the agent to try again** sends that for you. macOS lets only
you grant these permissions; no app can grant them to itself. If macOS asks
you to quit and reopen the app, choose **Quit & Reopen**; the card offers the
same button.

Settings → Integrations may list a `computer-use` row with Codex showing
**Disabled** and Claude Code **Not found**. Those are the providers' own
computer-use helpers, not what agents in Persi use, so nothing there
needs turning on.

## Allow an app

Computer use being on lets agents ask for apps; it does not let them use any
app they like. The first time an agent in a thread opens an app or clicks,
types, scrolls or drags in the app in front, a card appears just above the
composer: "Claude wants to use Notes", the agent's one-sentence reason, and
each app with its own icon. **Allow for this session** lets the agent use those
apps in this thread; **Always allow on this machine**, beside the buttons, lets
every thread on this Mac use them. **Deny** stops the action, and the agent is
told not to ask again in that turn. The agent's action waits for your answer
for up to five minutes. While it waits, the thread shows as waiting for you,
and the project's coordinator shows the thread with "Asking to use apps on
your computer" and a **View thread** button.

Screenshots and pointer moves change nothing, so they are never asked about.
An agent can also ask ahead with the `request_access` tool, naming the apps
and devices it will need, so you answer one card instead of several.

The same card shows in the iPhone app, so you can answer it from your phone.
Apps you allowed with **Always on this machine** are listed under **Settings →
Integrations → Agent access → Agent computer access**; **Remove** takes one back, and the next
agent that needs it asks again.

## Your iPhone

Agents can also work in apps on your iPhone through Apple's iPhone Mirroring
app on the Mac. They use the same `computer_*` tools: the iPhone Mirroring
window is the phone's screen, and a click there is a tap on the phone.

To set it up:

1. Open iPhone Mirroring and enter your iPhone's passcode once.
2. Allow **Screen Recording** and **Accessibility** for Persi, as
   above.
3. Ask an agent, and approve the access card for iPhone Mirroring the first
   time.

Tell the agent where to stop, for example "show me before you save" or "stop
before Share and ask me". That is an instruction to the agent, not a stop the
app enforces: nothing in the app keeps an agent from pressing Share or Save.

How it differs from other apps:

- A tap or scroll on the iPhone Mirroring window brings it to the front
  first. Keys and typing go to the phone only while iPhone Mirroring is
  already in front, so an agent taps the field before it types. If another
  app comes forward partway, the rest is not sent; what was sent stays.
- Text is typed key by key instead of pasted, because a paste does not reach
  the phone. Only what a US keyboard can type works: Latin letters, digits
  and US punctuation, with no accents. Other text is refused before anything
  is typed. One call types at most 1,000 characters; longer text goes in
  parts.
- One scroll notch moves a phone list only about 2.5 points, so agents pass a
  scroll amount of 20 to 40. Dragging does not scroll there.
- A window that lies over iPhone Mirroring, such as a dictation app's
  always-on-top status window, takes the clicks meant for the phone. Quit it
  or move iPhone Mirroring clear of it.

Apple's limits apply ([Apple's iPhone Mirroring
page](https://support.apple.com/en-us/120421)): one Mac and one iPhone at a
time, not available in the EU, and the iPhone's camera, microphone and Face ID
do not work while mirrored. It pauses after a while with no activity, and
ends when you unlock or start using the iPhone.

It last passed its check (20 taps, typing and scrolling on a real phone,
`scripts/computer-use/iphone-mirroring-check.mjs`) on macOS 27.2 with iOS
27.2.1.

## What agents do and do not do

- Agents type text by pasting it, then put back what you had copied. On the
  iPhone they type it key by key.
- One action runs at a time, so two threads cannot fight over the pointer.
- Agents ask before deleting data, sending messages, buying anything or
  changing security settings.
- Only macOS is supported for now.
