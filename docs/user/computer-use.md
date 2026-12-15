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
Live Control uses Accessibility. It sends no screen recording, raw audio,
partial speech, document content or field values to a decision provider.
The question itself may contain sensitive information. Check before sharing.

End remote control, close views of other machines and let any agent computer
action finish before starting Live Control. Persi blocks remote input while
it runs. Viewers or third-party screen recorders may still see your screen.
The settings below govern agent computer use.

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
