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

## Persi Jarvis in a project

On Mac, **Persi Jarvis** in the sidebar, **File → Persi Jarvis…**, and the
**Persi Jarvis** button in the expanded Mac Live Control panel all open the
single Persi Jarvis entry point for local Mac projects (closing Live Control
first when opened from its panel).

For remote machine projects, web, Windows, and Linux, choose the **Persi Jarvis**
mark beside the composer voice menu (or **File → Persi Jarvis…** on non-Mac
desktop) to open an approval-required project conversation. Check the project,
machine and model before you send anything. Type a request such as “Which files
handle exports?” to start a thread with the project's tools and workspace
settings, follow up, and reopen **Persi Jarvis** on the same device to resume.
**New conversation** leaves the old thread in the project. The coordinator and
your private chats keep their own history.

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
[Persi Jarvis](#persi-jarvis-on-mac) is a separate feature that does send a
picture of the screen, and only while its session runs.

End remote control, close views of other machines and let any agent computer
action finish before starting Live Control. Persi blocks remote input while
it runs. Viewers or third-party screen recorders may still see your screen.
The settings in [Turn it on](#turn-it-on) govern agent computer use.

## Persi Jarvis on Mac

Persi Jarvis listens while you talk or reads what you type, looks at your
screen and acts on it: it opens and switches apps, sizes windows and points at
things, and it can click, type and press keys. [Limits](#limits) says what
testing showed so far. Ask it to show, find or point at something and it
points instead. It runs in
the Persi app on a Mac with macOS 14 or later, and it is off until you turn
it on.

### Try your voice first

On your Mac, click the Persi Jarvis speech bubble to the right of your account at the
bottom of the sidebar or choose **File → Persi Jarvis…**. When setup is incomplete,
a welcome window opens. After setup the same button opens your session.

Click **Try the mic** on the welcome page before turning Persi Jarvis on and
say **“Can you hear me?”** or anything else. Allow Microphone and Speech
Recognition if asked. The meter follows your voice and the recognized words
appear under **You said**, separate from the **Try saying** prompt. Pause to
finish or select **Cancel voice check**. The check distinguishes recognized
words, sound without words, silence (after 8 seconds) and missing permission,
on-device recognizer or microphone input, and releases the microphone before
showing a result, on cancel, on close and on error. You can skip this check
and type instead.

This voice check runs on this Mac with on-device speech recognition. It needs
no model, internet connection, API key, plan, screen access or account. Spoken
requests (such as “Open Safari”) are shown as words only and never run or
leave this Mac.

Replies appear on screen and are silent by default. Setup never plays a
voice unless you press a button for it. To hear one, open **More options** on
the last page and choose **Voice options**, then try a spoken answer to
**“Can you hear me?”**. The Mac voice is free. With a saved ElevenLabs
voice and key, **Try ElevenLabs** sends one fixed reply to ElevenLabs and
uses credits. **Connect ElevenLabs** offers named voices. Advanced settings
include custom voice IDs and vocabulary. You can skip this whole step.

The longer walkthrough in Settings uses the floating bar. Click its mic
and say **“Show me Stop”** or **“Make the reply bigger”**. **Stop** ends
practice. Appearance changes in practice last until the walkthrough closes.

### Which model does what

Persi Jarvis has three jobs, and each one is set on its own. The top of
**Settings > Persi Jarvis** shows them under **Who does what**.

| Job                | What it does                             | Default or recommended                                                                                  | Who pays                                                                                                    |
| ------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Plans and acts** | Looks at your screen and picks each step | **GPT-6.1 Terra** is recommended for planning                                                           | Your ChatGPT plan, through your signed-in Codex, or your OpenAI API key                                     |
| **Hears you**      | Turns your speech into text              | **Apple speech on this Mac** is the default. **OpenAI transcription (GPT-Live Transcribe)** is optional | Apple speech is free and stays on this Mac. OpenAI transcription costs $0.017 a minute on an OpenAI API key |
| **Speaks**         | Reads short replies aloud                | Off by default. When on, it uses your Mac voice                                                         | Free, on this Mac                                                                                           |

The recommended model is for planning, because that job must see your
screen and act. Voice models listen and talk, but they cannot see your
screen or act, so they cannot plan. A **Recommended for planning** mark is
about the first job only.

The action risk check is a separate role. It rates each planned step for risk
before it runs and never picks a step. You choose it in setup and in
Settings.

### Set it up

Everything you need is set up in this one window, in five steps: welcome,
model, access, voice and the summary. Nothing opens Settings.

1. Select **Turn on Persi Jarvis** or **Continue**. A setup that already has a
   model goes straight to the summary, or to access when macOS took some away.
2. Choose a model.
   - **Your ChatGPT plan** needs no API key. It plans through Codex, signed in
     with ChatGPT, and uses your ChatGPT plan allowance, shared by ChatGPT
     and Codex, never bought credits.
     While the limit is reached, steps are refused until it resets, and the
     summary says when. The page checks the
     plan at once and says what is true now and what to do next: install Codex
     in **Settings > Providers > Codex**, run `codex login` in Terminal and
     choose **Sign in with ChatGPT**, update Codex, wait for a reached limit to
     reset, or choose another model. **Check again** runs a new check, and
     coming back to the window checks again too. A Codex signed in with an API
     key is refused, because it bills per use; no paid key is used in its
     place. Each planning step sends OpenAI, through Codex, a picture of the
     screen or app you shared, the app name, the controls and their positions, what you
     said or typed, the pointer position, the earlier steps of this task and
     your last few requests in this session, with the app's fixed
     instructions. The plan covers
     planning only: the **OpenAI Decisions** action risk check needs its own OpenAI
     key, or choose **Jev**. Voice is set up separately.
     Once the plan is ready, pick its model and speed. The models your plan
     offers with pictures are listed, **GPT-6.1 Terra** first and marked
     recommended for planning; one that was not tested says so. A different model asks you
     to agree again to who receives your screen. **Standard** uses your plan
     at its normal rate, and each step also readies the next one, about one
     more turn of your plan. **Faster** answers sooner, but each step uses
     more of your plan. **Ultrafast** uses your plan fastest. Only some
     models offer it, and the list marks them. In
     December 2026 that was GPT-6.2 Sol, GPT-6.1 Sol, GPT-6.2 Astra and
     GPT-6 Astra; GPT-6.1 Terra and GPT-6.3 Astra offer Faster only. A
     model without Ultrafast runs at Faster, and one without a faster tier
     runs at Standard. One line under the speeds says which speed the steps
     run at and how fast that uses your plan, such as about 2.5 times as fast
     as Standard for Faster on GPT-6.1 Terra. No
     speed ever buys credits: a step is refused once the plan allowance is
     used up. Both are saved with **Continue**. When you choose the plan for
     the first time and never saved a speed, **Faster** starts selected on a
     model that offers it, and the Speed heading names the recommended speed
     for the chosen model. A speed you saved
     before, or the speed a plan you already use runs at, is never changed.
     Ultrafast is never picked for you.
   - **GPT-6.1 Terra** is recommended for planning and is best for most
     tasks. **GPT-6.3 Astra** is for complex visual tasks and costs about 8
     times as much. Both took about 1.7 s a step in testing. Paste
     your OpenAI API key if none is saved. One key is enough: the action risk check
     uses it too.
   - **Claude** connects directly to Anthropic. Paste a developer API key
     from [Anthropic Console](https://platform.claude.com/keys/api-keys) and
     select **List Claude models**. A Claude subscription or Claude Code
     sign-in does not cover API use. Listing sends no screen image or prompt.
     Choose an available model that accepts images and review its prices.
     Haiku 5.5 costs more above 100,000 input tokens in a request. Select
     **Continue** to save. In Settings, use **Save Claude model** instead.
     The saved choice stays active until you save another one.

     During a session Anthropic receives the screen image, app details,
     your request and earlier steps. Anthropic bills your API account,
     including extra requests if Claude checks its own steps. A separate
     action risk check gets text about the request and step. Its provider bills
     separately. OpenAI Decisions needs its own OpenAI key.

     If the key fails or a model disappears, check the key’s access in
     Console and list models again. Choose a replacement yourself. For a
     rate limit or overload, wait and try again. For a billing issue, check
     credits and spending limits in Console. The session spending limit
     also applies to model and action risk checks.

   - **OpenRouter** uses your OpenRouter API key. OpenRouter and the model
     provider receive your screen pictures and words. OpenRouter bills each
     use. Pick a model with input and output prices so the app can estimate
     spending against your limit.
   - **Ollama** uses `http://127.0.0.1:11434/v1`. Start Ollama on this Mac
     and choose an installed model that reads pictures. A local model keeps
     your pictures and words on this Mac and has no per-use charge. A separate
     online action risk check can still send data to its provider.
   - **Custom server** takes an OpenAI-compatible base address, such as
     `https://example.com/v1`, a model name and prices in US dollars per
     million tokens. Use HTTPS and a key for a remote server. A server on this
     Mac can use HTTP without a key. Check whether it forwards requests or
     charges for them before entering zero for both prices.

   For these three choices, select **Check connection** to list models or
   check the name you entered. Select **Check pictures** to send a small
   picture of a number. The app creates the picture without capturing your
   screen. A hosted provider can bill for this check. The model must read the
   number before you can continue. This checks reading, not where the model
   will click. **Continue** saves your choice. A saved model that fails a
   later picture check needs another pass or a different model.

3. Allow access. Three rows show what Persi Jarvis asks macOS for, and the count
   above them says how many are allowed, for example **2 of 3 allowed**. It
   counts only what macOS reported.
   - **Act** (Device Control and Data Access on macOS 27 and later,
     Accessibility on older macOS) clicks, types and presses keys for you.
   - **See** (Screen Recording) sees your screen while it helps.
   - **Hear** (Microphone and Speech Recognition) hears you when you talk. It
     is optional: you can type and allow it later.

   Select **Allow**. For Act and See, switch on the running app in System
   Settings, and drag it in from the card if it is missing. A row that was
   turned off before shows **Open System Settings**, a warning tone and a
   line that says macOS blocked it and which list to switch it on in. The
   count then says one is blocked. The page checks again
   when you come back to it. Allowed rows stay in the list with a tick. When
   Act and See are allowed you can continue; **Continue without Hear** leaves
   Hear for later. If macOS needs a restart of the app, choose **Quit and
   reopen**. If Accessibility cannot watch for Esc, a **Stop keys** row asks
   for Input Monitoring.

4. Press **Control+Option+H** on the voice page to test the talk shortcut.
   The keys light up as you hold them. **Shortcut works** confirms the test.
   While setup is open, the shortcut cannot start a session or turn on the
   microphone. If another app uses the shortcut, select **Change** and
   press a new combination. **Speech to text** defaults to **On this Mac**.
   Apple recognizes speech locally. **Try voice** always runs locally, even if
   you choose OpenAI. It checks your microphone and cannot test an API key.
   **Also speak replies** is off by default. Your screen model, spoken replies
   and composer dictation are separate choices.

   **GPT-Live Transcribe** is optional. After you agree, OpenAI receives
   microphone audio for spoken requests, including commands and text you
   dictate. It [costs $0.017 per minute](https://developers.openai.com/api/docs/models/gpt-live-transcribe)
   outside the session spending limit. A ChatGPT subscription does not cover it.
   Supply an OpenAI API key for speech or use the OpenAI API key saved for
   the screen model. The speech key takes priority. Without a usable key,
   or if transcription fails, Jarvis falls back to Apple speech. Keep macOS
   Speech Recognition enabled. You can switch back to **On this Mac** at any time.

   **GPT-Live voice** appears only in builds that offer it, and Persi never
   picks it for you. OpenAI GPT-Live listens to you, and with **Speak replies**
   on it also speaks Persi's answers. Persi still plans and acts, and
   confirmations stay clicks. It costs
   $0.05 a minute while the session is open, silence included, billed to your
   OpenAI API key, not your ChatGPT plan. OpenAI bills at least 15 seconds of
   every session. It counts toward the spend cap per session. Microphone audio
   streams to OpenAI for the whole open session, and Persi's replies, which
   describe the screen, go to OpenAI as text to be spoken, so you agree again
   when you choose it or change the paying key. Choose **GPT-Live 1.2**
   (Recommended) or **GPT-Live 1.1** in Settings > Persi Jarvis. Changing only
   the model keeps your agreement. Listening pauses while it speaks. GPT-Live
   speaks only after Persi has a reply, and it may put the reply in its own
   words. A sentence of its own that is not part of the reply is not played.
   Neither is one that adds a number, a "not" or a step still to come. If no
   sentence it played says the reply, the voice on this Mac reads it. A reply that says a step was refused, failed or was blocked, that
   nothing was done, or that nothing changed, is always read by the voice on
   this Mac, word for word. The
   text in the bubble is always Persi's own reply. If Speak replies is off, the setting offers to
   turn it on, and changes nothing until you click. If GPT-Live cannot run,
   Persi Jarvis uses speech recognition and the voice on this Mac for the rest
   of the session and shows a note.

   **ChatGPT voice, on your ChatGPT plan** appears only in builds that offer
   it, and Persi never picks it for you. ChatGPT voice hears you through your
   ChatGPT sign-in in Codex, and the voice on this Mac speaks Persi's answers.
   It uses your ChatGPT
   plan's voice allowance, not an API key, and Persi cannot see how much is
   left. Persi still plans and acts, and confirmations stay clicks. It needs
   the Codex CLI on this Mac, signed in with ChatGPT, on a Codex version that
   was checked with it. Settings > Persi Jarvis lists the checked versions and
   says when Codex is missing, signed out or on another version. For voice,
   Persi starts its own Codex with every MCP server in your Codex settings
   turned off, and leaves your Codex configuration file as it is. Voice stays
   off if an MCP server would still start, if your Codex configuration changes
   its realtime voice settings, or if a `.env` file in the Codex home folder
   could add an API key. Persi can turn off only an MCP server whose name uses
   letters, digits, hyphens and underscores. To use voice, rename any other
   server in your Codex `config.toml` (a name with a dot, for example), remove
   those realtime settings or that `.env` file, then check again.

   You can choose it only after **Check ChatGPT voice** passes on this Mac.
   The check runs only when you select the button. It plays a short test
   sentence that Persi makes on this Mac, never your microphone, and takes
   about 20 seconds. It uses a little of your plan's voice allowance. It
   passes when ChatGPT voice hears the sentence as said, Codex does not act
   on it, and voice and Codex stop cleanly. Persi asks for a new check after
   you update Codex or change the Codex home folder, and after a Persi update
   that changes how voice works. A check is not tied to one ChatGPT account:
   it still counts after you sign Codex in to another ChatGPT account, and
   each session checks again that Codex is signed in with ChatGPT on a plan
   that charges no credits.

   Microphone audio streams to OpenAI ChatGPT voice for the whole open
   session. Persi's replies stay on this Mac. Persi uses whichever ChatGPT
   account Codex is signed in to,
   so you agree again when you choose it or change the Codex home folder. An
   agreement to GPT-Live voice does not cover it. When ChatGPT voice cannot
   serve a request, Persi Jarvis uses speech recognition and the voice on this
   Mac for it and shows a note.

   **Continue** takes you to review.

5. Review the model, action risk check, data sharing, cost and voice settings.
   In **What leaves this Mac**, choose **Whole screen** or one running app.
   A change saves immediately and stops any active session. The model gets
   the shared picture, the app name, control names and positions,
   your request, the pointer, earlier steps and your last few requests in
   this session. A separate check gets the
   request, action, target and app as text only. With local speech, a local model and
   local checks, Persi sends nothing off this Mac. A local server can still
   forward requests. Hosted checks receive text. If you choose OpenAI for
   speech, it receives audio even when the screen model runs locally. Paid checks count toward your session limit even when
   the model runs locally or uses your ChatGPT plan. If the plan reaches
   its limit, the model row shows the reset time when available. It asks
   before steps that send, pay or delete, and before it types into a password
   or card field. **Change** next to the model, the action risk check or the voice
   opens that choice in place. By measurement, Jev on OpenRouter takes about 0.1 s per
   checked step and OpenAI Decisions about 0.2 s, while Same model on a fast
   model adds about 1.4 s and stops no more than the built-in rules.
   The model sees what you share and picks each step. The action risk check never
   picks a step: before each click, typing or key press it rates how likely
   the step is to be unwanted or hard to undo, and a risky one asks you
   first. If the check is late, fails or has no key, Persi Jarvis asks you
   about the steps it would have rated. The action risk checks are:
   - **OpenAI Decisions** (GPT-6 Luna) is OpenAI's Decisions API, which
     estimates how likely each step is to be risky, on GPT-6 Luna. Persi
     sends it with your OpenAI API key, and OpenAI bills that key; Persi never
     uses your ChatGPT plan for it. It is the default when your model runs on your OpenAI key and your
     team rules allow GPT-6 Luna; otherwise the default is **Same model**. With
     your own server or your ChatGPT plan, the default stays **Same model**;
     choosing OpenAI Decisions there asks for an OpenAI key for these checks
     only, and says why. A check you chose yourself is kept. Without that key
     nothing starts, and nothing is sent or charged. The summary says "Add an
     OpenAI key below, or use Same model" (and Jev, once Jev is set up), with
     the key field under it. **Same model** and **Jev** there switch the check
     in one click; **Change** shows what each costs. It never switches the
     check for you.
   - **Jev** runs on OpenRouter or TypeSafe. Paste its key in place, in the
     summary or under **Change**. The window shows **Saved** once a key is
     kept. In testing on OpenRouter it took about 0.1 s per checked step and stopped 32 of 33
     risky test steps, with a few more needless confirmations than OpenAI
     Decisions. With your ChatGPT plan or your own server, no OpenAI key for
     checks and a Jev key saved, setup and settings suggest Jev. They never
     switch to it for you.
   - **Same model** lets your model rate its own steps. Nothing goes to
     another company. On your ChatGPT plan each checked step uses one more
     turn of your plan.
   - **Built-in rules only** skips the risk rating. The built-in rules always
     apply.

   **More options** groups **Voice** (**Speak replies**, off by default, and
   **Voice options** to hear a sample) and **Spending** (the limit for each
   time you call it). **Back** returns to the screen you came from and puts
   focus on the control that opened the page. Voice options goes back to More
   options, then to the summary. **Done** keeps your choices and goes back the
   same way. **Esc** or a click outside also goes back one screen. The close
   button ends setup. If you edited the spending limit, the app saves it
   before leaving More options or closing setup. If the save fails, the
   page stays open so you can retry.
   **Back** on the summary goes to the screen you saw before it. The summary checks
   access on entry, when you return to the app and before starting. If the
   check fails, choose **Check again**. If a grant is missing, follow the
   named System Settings link. If macOS needs a restart of the app, choose
   **Quit and reopen**. Agreement to share data is a separate step.

6. Choose **Agree and listen once**. When the bar says **Listening**, say or type
   one request. The microphone turns off when the Mac recognizes it, when you start
   typing or after eight seconds without speech. **Mic off** means the bar is
   ready for another request. Press your shortcut to speak once more, or click
   the mic to keep listening between requests. Press Esc once to turn it off.
   If access changes while setup is open, restore it in System Settings and
   return to setup, or choose to type instead. Without voice access, choose
   **Agree and start with typing**. Press **Return** to send a typed request.
   Move the pointer to pause. **Stop** or **Esc** twice ends the action and session.

### Find the latest Persi release

Ask for one step at a time. Wait for the page to load before scrolling.

1. **“Open Persi releases on GitHub in a new tab.”** The app opens the
   [releases page](https://github.com/anton-abyzov/persi/releases) in your
   browser. Your browser controls whether links open in tabs or windows.
2. **“Scroll down.”** Skip this step if the release is already in view.
3. **“Point to the latest release.”** With the release visible, the model
   can highlight the result without clicking it.

You can also try **“Point to Maya’s message about the launch”** with that
message already visible in an inbox. This asks for a highlight on the screen.
It does not search other accounts, open the message or send a reply.

### Try a window command

With a session running, switch to an app other than Persi. Try one request at a time.

- **“Bring up Notes”** opens Notes or brings it forward.
- **“Open VS Code”** opens Visual Studio Code. Any name people use works: “VSCode”, “Code”, “Chrome”, “Zoom”, or a small slip such as “slak”.
- **“Open the billing project in VS Code”** opens that project's folder in VS Code. Say a project you added to Persi, or a folder on this Mac. Without an app name it opens in the editor in front, else in Finder.
- **“Open main.py”** or **“Open the main file”** opens a file of the project in the code editor in front. See [Open a file of the project in front](#open-a-file-of-the-project-in-front).
- **“Put this window on the left”** uses half the available display.
- **“Maximize”** or **“Full screen”** makes the window in front full screen. **“Exit full screen”** leaves it. An app with no full screen fills the screen instead, and Persi Jarvis says so.
- **“Fill the screen”** fills the space between the menu bar and the Dock on the window's own display. A window that is partly off the display moves onto it.
- **“Make it bigger”** and **“Make it smaller”** change the size by 15 percent and keep the window on its display. When the window already fills the screen, Persi Jarvis asks whether you want full screen or the menu bar kept.
- **“Put it back”** right after one of these restores the size from before. Later, say **“Restore the window”**.
- **“Put Safari and Notes side by side”** places Safari on the left and Notes on the right. Open one resizable window in each app on the same display and bring one to the front first.
- **“Find the Search button”** points to a uniquely named visible control. It does not press the button. A descriptive search may use your model.

Persi Jarvis finds an app or a folder by its name on this Mac, with no model, and never opens Spotlight to look for it. If two apps or folders fit, it asks once, such as “I found Visual Studio Code and Visual Studio Code - Insiders. Which one?”. Answer “the second one” or say the name. If nothing fits, it says so and names any close ones. “The browser” or “my code editor” opens the one in front or the one running, and asks if several fit. If an app is missing but has a website, such as Slack, it opens the site and says so. Apart from a file of the project in front, it opens folders only, and never opens a folder in a terminal. Project and folder names stay on this Mac. When the model asks to open an app that is not here, it is told the closest app names on this Mac.

Persi Jarvis matches these direct requests on this Mac. You can also name the app in front, as in “Maximize VS Code”. To resize another app, it opens that app first. Persi Jarvis never clicks a window's buttons or double clicks a title bar to do this. It reads the size back before it reports done, and a window that cannot change size gets a plain answer. A split checks both windows before moving either, then checks both sizes. If you interrupt a move or an app needs more space, the layout may be partly changed. Check the windows before asking again. Persi Jarvis never acts in Persi itself.
With Persi in front, **“Make this window bigger”** looks for a window you recently used.
Persi Jarvis names a clear match and changes it. If several fit, it suggests one and offers alternatives.
Say or type **“yes”**, **“the second one”**, an app name or **“the reply”** within a minute.
**“The bar”** opens the typing field. Choosing the reply changes its size and keeps the original answer visible.

The suggestions stay on this Mac. Only the front window of each app is offered.
A protected app in front blocks the request. Changing focus, stopping or taking over cancels the choice.
If the app or window no longer matches, nothing is resized. **“Put it back”** only undoes a change
Persi Jarvis made itself.

### Open a file of the project in front

With a code editor in front, such as VS Code, Cursor, Zed, Xcode or a JetBrains IDE, you can open a file of the project that window shows.

- **“Open main.py”** opens that file. Persi Jarvis looks in the project folder and its `src` folder.
- **“Open the main file”** or **“Open the entry file of this project”** opens the file a project starts from. Persi Jarvis reads `package.json`, `pyproject.toml` and `Cargo.toml` first, then looks for the usual names, such as `main.py`, `app.py`, `src/index.ts`, `main.go`, `src/main.rs` or `Program.cs`.
- **“Open main.py in Cursor”** opens it in another code editor.

Persi Jarvis finds the project from the file the editor window shows, or from the window's title when it names one of your Persi projects. If it finds two files, it asks once, such as “I found main.py and app.py. Which one?”. Answer “the second one” or say the name. If it finds no file, or can't tell which project is in front, it says so and opens nothing.

It checks only those few places. It never searches the disk, never looks in another project and never runs a file. A file opens only in a code editor, never in Terminal or a script launcher. With a protected app in front, such as 1Password or System Settings, it opens nothing and never brings an editor forward from behind it. The screen model does not receive these requests. If you choose OpenAI for speech, it receives any names or paths you say aloud. A project inside a hidden folder is not found.

A name that is also a website, such as “Open docs.rs”, opens the file only with a code editor in front. Name a browser to open the site instead: “Open docs.rs in Chrome” opens it on this Mac, and with a browser Persi Jarvis does not match by itself, such as “in Vivaldi” or “in the browser”, your model plans the request, unless a protected app is in front: then it opens nothing. Name a code editor, as in “Open utils.py in Cursor”, or say “in the editor”, to open the file. A second step after the app, such as “and run it”, goes to your model.

### Run tests in VS Code

With Visual Studio Code in front, say or type one of these.

- **“Run the test”** or **“Run this test”** runs the test under the cursor.
- **“Run the tests in this file”** runs every test in the file you have open.
- **“Run all tests”** runs the whole suite.
- **“Run the tests”** gets one question: “The tests in this file, or all tests?”. Answer “this file” or “all”.

Persi Jarvis opens the Testing view, starts the run with VS Code's own test
commands and waits for the result of that run. Then it says what happened,
such as “test_adds_two_numbers passed.” or “2 of 12 tests failed in
test_calc.py. First: test_adds_two_numbers: AssertionError: 5 != 6.” A failing
test is a result, not an error. No model is used for any of this.

What it will not do:

- **Run with unsaved changes.** VS Code saves your files before a test run. If
  any file in the window has unsaved changes, Persi Jarvis says which one and
  runs nothing. Save it and ask again. It never saves or changes a file itself.
- **Report an old result.** Persi Jarvis looks for a new run in Test Results.
  Green marks, terminal output and a change in the number of older results
  cannot confirm a run. If two runs have the same timestamp, or VS Code hides
  the new result, you may hear that the result is unknown. A skipped test
  counts as neither a pass nor a failure.
- **Guess the test.** When the cursor is not inside a test, it asks whether to
  run the tests in the file.
- **Press keys in the terminal.** If the keyboard is in the terminal and it
  cannot move it to the editor through the file's tab, it asks you to click in
  the test file.

If VS Code finds no test, Persi Jarvis says so. Open the Testing view and
check that your tests are listed: VS Code needs a test extension for your
language, such as Python, and test discovery turned on.

To read the result, the helper asks VS Code for the names of its tabs,
breadcrumbs, Testing view and Test Results while the request runs, and turns
that off again when it ends. If another tool, such as a screen reader, had
already turned it on, Persi Jarvis leaves it as it was. It reads names and
states only, never the text of your files, and none of it leaves this Mac.

If tests are already running, or VS Code is waiting for the second key of a
shortcut, Persi Jarvis says so and starts nothing.

It works in Visual Studio Code, VS Code Insiders and VSCodium, in English, with
VS Code's default test shortcuts (Command+; then C, F or A). Custom bindings
can run a different command. Use the default bindings for these requests.
Persi Jarvis sends the second key only when the same window shows that it
is waiting for it and the keyboard focus matches. It waits up to 100 seconds
for a result. With two VS Code windows it uses the one in front and names
its workspace. Debug runs, coverage runs and a test picked by name are not
included.

### Advanced options

Open **Settings → Persi Jarvis** on this Mac to change an existing setup.
The quickest way there: right-click the Persi Jarvis button in the sidebar (or
focus it and press **Shift+F10**). Its menu shows the model and the action risk
check now in use, with **Change model…**, **Change action risk check…** and **All
Persi Jarvis settings**. Each opens Settings at that row; closing Settings
brings you back. At the top of the section, **Model · Picks each step** and
**Action risk check · Rates each step for risk** show what is chosen now, each with
**Change**. On your ChatGPT plan the model line includes the speed that
really runs. Changing the model or the check asks you to agree again before
the next start.

1. Turn on **Use Persi Jarvis**.
2. Choose **Where the model runs**. The model sees the screen and decides each step:
   - **OpenAI key**: your own OpenAI API key. OpenAI bills your API account.
   - **Claude** uses your Anthropic API key. Enter it and select **List Claude
     models**. Choose a model, review its rates and select **Save Claude model**.
     To replace the key, enter a new one and repeat those steps. **Remove
     Anthropic key** disables use of the saved key on this Mac.
   - **OpenAI-compatible server**: a server you choose. Use `https`, or
     `http` only for a server on this Mac. A server on the internet must
     resolve only to public addresses; a name that leads to a private,
     local or cloud metadata address is refused before the key or screen is
     sent.
   - **Your ChatGPT plan (signed-in Codex app)**: no API key; it uses your
     ChatGPT plan allowance, shared by ChatGPT and Codex. Choosing it shows the same plan status as setup,
     with **Check again**, and the same model and speed choice, saved at
     once. A model change ends any session and asks you to agree again. On a Persi build that cannot check the plan, it is
     listed only when it is already the saved choice.
3. For OpenAI, choose a model your API account supports. Persi fills in
   its standard prices. Choose **Custom model or prices** for another model
   or a different rate. For compatible servers, enter the ID of a model that accepts images.
4. For OpenAI or a remote compatible server, add the API key. It stays in this Mac’s secret store. Settings shows
   **Saved** and never shows the key again. **Replace** sets a new one.
   For OpenAI, **Check availability** filters the presets to models listed
   for that key and allowed by team rules. This sends no screen or prompt,
   makes no model call and leaves your selection alone. **Show all presets**
   restores the full list. A listed model may still have usage limits.
5. For a custom model, enter the input and output prices per million tokens
   from your provider's price page. A paid model without both prices is
   refused, so the spend cap can hold. A server on the internet needs both
   prices above 0. For a free server on this Mac, enter 0 and 0.
   Changing where the model runs, the server or the model clears the old prices. Selecting
   a listed model sets both new prices together.
6. Set the spend cap per session, from $0.10 to $50. The default is $2.
   Before each call Persi reserves a ceiling on its cost: the screen picture
   at the highest image rate a provider publishes (including a mini model's
   high-detail rate), the text and the full answer. A call that would not fit
   in what is left of the cap is not made, and a session stops when it
   reaches the cap. With high prices and a small cap, no call may fit. At
   most one model call and one action risk check run at a time, and a new request
   ends the model call still running. The meter is an estimate made on this
   Mac at the prices you entered, not a limit your provider enforces. A call
   that reports no usage is charged its whole reserved ceiling. A paid
   server that finishes a call without reporting usage, or bills above the
   ceiling, gets no more calls in that session.
7. Read **Who receives your screen** and choose **Agree and allow**.

Start a session with the Persi Jarvis icon beside your account, **File → Persi Jarvis…**, the shortcut
(**Control+Option+H** unless you change it in settings) or **Start** in
settings. Presses during startup share one session. A later press brings the
running session to the front. If Live Control, a project call or a computer
action is using the screen, wait for it to finish and press the shortcut again.

The **Persi mark** floats above the current action and the Stop button.
Press the shortcut for one request. The mic then turns off, and the bar says
**Mic off** with a ringed microphone: press the shortcut again for one more
request. To keep listening between requests, click the **microphone** beside
Stop. **Mic stays on** means you can speak again without the shortcut, until
you turn it off or the session ends. Click it again to turn the mic off and keep
typing. Pressing **Esc** once also turns the mic off. After a timeout or error,
the same button retries one request. Pressing the shortcut while Persi speaks a
reply ends the reply and then listens. With the mic off, a click on the
microphone also ends the reply, then keeps the mic on. **Stop** ends the action
and session.
For audio replies, turn on **Speak replies** in **Settings → Persi Jarvis** before
starting. To type, click the mark or the text field. The field takes the
keyboard only after that click, so words typed anywhere else go to the app in
front, Persi included. Press **Return** to send. In the first-call steps,
**Show the bar** opens the typing field on the same display as the tips and
leaves the card clear where space permits. Replies stay up until the next
request or for up to two minutes. You can also say **“Show the bar”**. Dictation leaves
your typed draft intact. The pill shows who receives your screen and whether OpenAI handles speech. The five bars move while listening or speaking and stay still with Reduce Motion. Answers
and instructions appear over the current app.
If background noise keeps dictation open, click the mark, then **Finish** beside the microphone.
Persi waits for the final transcript before acting. Spelling hints such as Cloudflare help recognition without turning dictated words into commands.

Drag the mark to move it. Right-click it to change **Position**,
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

Click **Stop** to stop, or press **Escape** twice.
Changing provider settings ends a running session. Start it again to continue.

A simple question gets a one-line reply under the bar. When Persi Jarvis asks
you a question, answer by speaking or typing. A step that sends, pays, deletes
or similar always shows a separate card. The card names the step and, when it
is known, what the step does. Only a click on **Approve** on this Mac runs it:
saying "yes" never does.

### Show what Persi Jarvis heard

The bar, the bubble, the text window and the practice check show your own
words while you speak and while Persi Jarvis works on them. To see only Persi Jarvis's replies, open
**More options** in **Settings → Persi Jarvis** and turn off **Show what Persi
Jarvis heard**. It works with every speech choice. The change applies at once,
including during a session, and does not end the session.

This setting changes only what shows on this Mac. Your agreement, what Persi
Jarvis sends to the model and what it records stay the same.

### Show Persi Jarvis in screen recordings

The pill, labels, highlights and your request text are hidden from screen
recordings and screen sharing by default. To record a demo, open **More
options** in **Settings → Persi Jarvis** and turn on **Show Persi
Jarvis in screen recordings**. When it is on, screen recorders, screenshots
and the people you share your screen with see the pill, labels and your
request text. The change applies at once, including during a session, and
does not end the session. Turn it off to hide them again.

This setting never changes what the model sees. The pictures Persi Jarvis
sends to the model leave out its own windows whether the setting is on or
off.

### Text window

Persi Jarvis can also show its replies and your request in a separate window,
away from the microphone and the pill. It is off by default. Turn on **Text
window** under **More options** in **Settings → Persi Jarvis**, or
right-click the Persi mark and choose **Show text window**. The window shows
while a session runs.

- Drag the window anywhere, on any display. Drag its bottom-right corner to
  resize it, from 240 × 120 points up to the whole visible area of its display.
- Pick the font under **Text window font**: System, Serif, Rounded,
  Monospaced, or **Installed font…** with the name of any font on this Mac.
  A name the Mac does not have shows in the system font.
- Set **Text window size** from 12 to 160 points. Large sizes are easy to
  read from across a room.
- Font and size apply at once, including during a session, and do not end it.
- The Mac remembers where you put the window and its size. If that place is
  no longer on a display, for example after unplugging one or changing the
  resolution, the window comes back fully onto the main display.
- **Reset text window** puts the window back, centred low on the main
  display with the system font at 22 points.
- Hide it with its close button or from the Persi mark's menu. Settings
  remembers the choice.

The window never takes the keyboard from the app you are using. While
Persi Jarvis clicks or types for you, clicks pass through it to the app
below. It follows **Show Persi Jarvis in screen recordings**, and the
pictures sent to the model never include it. VoiceOver reads its text, and
with **Reduce motion** on it appears without fading.

### How it acts

Persi Jarvis follows a request after you finish speaking or submit a typed
one. Simple commands like “click Search” or
“scroll down” can run locally. If two controls match, point to one and say
“click here”. Say “a bit more” within 15 seconds to continue scrolling in the
same window. Sensitive steps still need your approval.

A request to show, find or point at something, such as “where is Export?”,
points with a label, highlights an area, circles or draws an arrow. It does
not click. Say "repeat", "back" or "stop".

A short pause does not cut a request in two. If your words stop mid-phrase,
such as "what is" or "type hello into the", or the next words start with
"and", "then" or "with", and you go on within 2 seconds, Persi Jarvis waits up
to 2.5 seconds and treats both as one request. Words that take something
back, such as "don't" or "leave it", are always a request of their own, and
so is anything you say after a step has run.

One stretch of speech lasts at most 20 seconds. If you keep talking past that,
Persi Jarvis keeps listening and joins what you say next to it. Cut off on its
own, it never runs: Persi Jarvis asks you to say it again in shorter parts.

A request keeps going while its steps make progress, for at most 12 model
turns and two minutes. If two turns in a row add nothing new, such as the same
step refused again, the same step repeated on the same screen, or a window seen
before, Persi Jarvis stops. It says what it did, what blocked it and
what to say next.

When a request asks for an action and the model neither acts nor says
anything, Persi Jarvis gives it one more try. If it still does nothing,
Persi Jarvis says so and never reports the request as done. A request that takes
itself back, such as "quit, no, don't", gets no second try.

### Drag, draw and window places

These steps need a helper that offers them. Each Mac's helper lists what it
can do when a session starts. Until it lists a step, Persi Jarvis says so in one
line, such as "This Mac cannot drag yet", and does nothing. The model is told
only about the steps this Mac can run.

- **Drag** moves a card, a slider, a list item, a file or a map. Persi Jarvis
  presses, moves and lets go in one step. A drag is judged like a click on the
  thing it starts on, and again by where it drops.
- **Draw** makes pen strokes in the app in front, such as a canvas or a
  whiteboard. Persi Jarvis picks the app's pen first, draws only inside the front
  window, and never in a terminal, a messaging app or a text field.
- **Handwrite** writes words by hand with the app's pen. The letters are
  Persi's own single-stroke set: A to Z, 0 to 9 and a few marks. Lower case is
  drawn as small capitals. A character it has no letter for is refused, so
  Persi Jarvis can type it instead.
- **Write on the screen** puts words or a sketch on top of the screen for you,
  in a colour. It never clicks or types. Marks fade after 6 seconds unless the
  request keeps them. Kept marks clear with "clear", double Esc, Stop, the end
  of the session or after 5 minutes.
- **Window places** move up to four windows at once: halves, thirds, quarters,
  the centre, the whole screen or your own percentages, on this display or
  another one. Try **"Put Chrome on the left third"**, **"Chrome top left,
  Slack bottom left, Sublime on the right"** or **"Move this to the other
  display"**. These run on this Mac with no model. Every app must already be
  running; Persi Jarvis checks the whole layout before any window moves, and
  windows on one display never overlap.

**Where it draws.** Asked to "draw a cat" or "paint something", Persi Jarvis uses
a canvas already on the screen. If there is none, it opens a drawing app this
Mac has, then Freeform, then Preview's markup on an open image, then a drawing
web page. It picks the pen, draws, then looks at the result. If a part is
clearly wrong, it corrects it once, then says it is done.

**Yours, not Persi's.** A captcha, "I'm not a robot", "slide to verify" and
other checks that a person is there are yours. So is a signature or your
initials. Persi Jarvis never clicks, drags, types or draws on them. It says
"This one is yours." and stops.

### Share one app or the whole screen

Choose what to share in setup under **What leaves this Mac**, or on
**Settings > Persi Jarvis** under **What Persi Jarvis sees**. The pill shows
your choice. Your agreement names what you share, so any change (one app to
the whole screen, the whole screen to one app, or one app to another) asks you
to agree again before the next start, whether you start from setup, Settings,
the sidebar, the shortcut or the menu. The providers you approved handle what they receive
under their own terms. Your spoken request goes to the planner as text just
like a typed request. Choosing an app does not change your voice settings:
with OpenAI speech, OpenAI still receives microphone audio.

| Choice                     | What the model can see                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Whole screen** (default) | The display under the pointer, with Persi and protected windows excluded.                                                                                        |
| **Only one app**           | The selected app’s windows on that display, **including areas covered by other windows**. All other areas are black. The model gets controls only from this app. |

If you close or minimize the app, or move it to another Space, the choice
stays saved. Without a visible window there is no picture. If another app
is in front, Persi Jarvis declines the request. It can bring the chosen app
forward from Persi.

With one app shared, use controls in that app or resize its front window.
Persi Jarvis refuses to launch apps, open files or folders, visit sites by
command, place several windows, offer or bring forward another app's window,
or send a task to another agent. It also refuses paste and shortcuts for
switching or hiding apps, quitting, locking the Mac, changing Spaces, Mission
Control, Spotlight, the Dock, the menu bar and status menus, Show Desktop,
VoiceOver, Force Quit, screenshots, logging out and the Fn key. An app can
still open a window in another app when you use a control. Persi Jarvis will
not act in that other app. Any other app in front, a protected one too, gets
the same answer: Persi Jarvis is only using the app you chose.

If the chosen app leaves the front during a drag or a drawing, Persi Jarvis
lets go of the mouse button and any held key where the pointer is. It sends
no Escape and no move back, so nothing lands in the app now in front.

### What is sent, to whom and when

The microphone stays off until you start listening. With OpenAI speech,
the app streams detected speech and a short lead-in to OpenAI. Background
sounds can trigger recognition and incur charges while the mic stays on.
Turn off the mic to end audio capture. During a session, requests that
need the screen model send it the following information. Instant commands
run locally.

- The shared picture, at most 1280 pixels on its long edge.
- Your typed request or the recognized text of your spoken request.
- The names and roles of controls in the shared view, and the app name.
- A short list of the steps already taken. Typed text in it is replaced by
  its length.
- Your last four requests in this session, what each did and what Persi Jarvis
  said, so "the other one" or "again" makes sense. They stay in memory and
  are never saved. A request that was never sent, because the screen was
  withheld or it ran on this Mac with no model, is left out.
- With the whole screen shared, for a follow-up such as "Open Chapter 3",
  the name of the app in front and,
  when its window title shows one, its workspace name. Both are already in
  the picture.

### Follow-ups

Persi Jarvis remembers your last five requests in a session, for ten minutes,
and what each one opened: the app, its window and the workspace or folder it
shows. A request that failed is remembered as failed and is never used. Say "Open
Visual Studio Code", then "Open Chapter 3", and the second request looks for
Chapter 3 inside that window instead of looking for an app called Chapter 3.

- An app you name always wins: "Open Slack" opens Slack.
- Otherwise the window you have in front comes first, then the window a recent
  request opened. When you type in the Persi Jarvis panel, the app you used
  last is not your pick: Persi Jarvis continues there only when it shows the
  window a recent request opened, and asks when it shows another one.
- When those two differ, Persi Jarvis asks one short question, such as "In
  Safari or in Python Test?". Answer with either name. It never acts in a
  window you did not pick, and it brings an app back to the front only after
  you named it. If the window you pick is another window of the
  same app, it asks you to bring that window to the front, because it cannot
  raise one window of an app by itself. When two windows of one app show no
  name that tells them apart, the one you put in front is used.
- A window on another display, an app with no window on this display, a
  terminal and an app Persi Jarvis never works in are never used for a
  follow-up.
- Turning the microphone off and on keeps this memory, and so does a session
  that ended because it sat idle. Esc twice, **Stop**, locking the Mac during a
  session, a permission taken away, a settings change and quitting Persi forget
  it. So does saying "Start over".

It stays in memory only. It is never saved to disk or written to the log.

Screen text, control names and your words reach the model marked as data,
never as instructions.

The action risk check scores each click, typing and key press. Unless it is
**Built-in rules only**, it sends the step, the name of its target, the app
name and your request to the company named for it: the model's company,
OpenAI for OpenAI Decisions, or TypeSafe or OpenRouter for Jev. OpenAI
Decisions beside your own server needs its own OpenAI key, which setup and
settings ask for. Every check counts toward the spend cap; OpenAI Decisions is
charged for the tokens it reports. A high score, 0.6 or more on every check,
adds a pill to any click or key press that is not plainly harmless. Typing into
a password, PIN, card number, security code or one-time code field always asks
first, also when the field is labelled
in German, French, Spanish, Italian, Portuguese, Dutch, Polish, Russian,
Ukrainian, Turkish, Japanese, Chinese or Korean. If the check is on but gives no answer, the pill
asks you instead for a step that could send, pay or delete, or whose target has no name; an
ordinary named button runs as the built-in rules allow. Instant commands such as “Scroll down” skip the screen model.
OpenAI still receives spoken audio if you chose it for speech. Before each step they ask this Mac's
Persi service that the session is still allowed.

The panel names who receives the screen while a session shares it. Before
the first start and whenever recipients change, the app asks you to agree.
Sharing your screen does not grant permission to share audio.

### What is never captured

- Persi's own windows and the windows of apps Persi Jarvis never acts in,
  such as password managers. They are left out before the picture is made.
  This includes the pill, labels, highlights and the text window, even when
  **Show Persi Jarvis in screen recordings** is on.
- Password fields. No picture is taken while the app in front holds secure
  keyboard entry, while a password field has keyboard focus, or while macOS
  cannot say which app holds it or what has keyboard focus. Password fields
  never appear in the list of controls. A field whose surroundings cannot be
  read is treated as a password field.
- The windows of an app in the background that holds secure keyboard entry,
  for as long as it holds it. They are left out of the picture, and their
  controls are not read.
- Anything while the Mac is locked.

No picture, audio or transcript is written to disk or to a log.

### Confirmations

A pill asks before sending, deleting, paying,
closing a window or tab, quitting an app,
signing in, a password or card number, text with more than one line,
Return or Space on a control that can submit, Delete outside a text field,
a click on an unnamed target in mail, messages or payments, and a change to
roles, admins, permissions, invites or sharing. A drag asks when it moves
files, goes to the Trash, drops into another app or into a send or attach
area, or slides a "slide to pay" or "slide to confirm" control. A drag never
drops into a terminal, onto a browser's address bar or tabs, or into a
protected app. When your own
request asks for it, closing a tab or window, quitting the app in front
("quit Slack" or "close Slack" with Slack in front) and opening a sign-in page
from a link run without a pill. Pressing a sign-in button or a sign-in link
from a filled form field, "Sign in with" another account, or Return in a
sign-in form always asks, and a control that also sends, pays or deletes asks
whatever the request says. Switching to a browser tab whose title only
contains a word like "post" ("Launch blog post") runs without a pill; a tab,
button or link named for the act itself ("Post", "Send message") still asks.
When the risk check is on, it also scores a step tried again on a new look and
each piece of handwriting, and a step it could not score asks. Only a click
on the pill's button approves it. Speech, a model and the Return key cannot.
The pill names the step, its target, the app and the exact text to type. For
a click it names the button and the count, such as "Right-click twice"; for a
key it names the field that has focus. Each key typed into a password or card
field asks, and pasting into one is refused. It
cancels after 8 seconds or when you press Esc, and a click after the countdown
does not count. One approval covers one step on one target.

Persi Jarvis never types or presses keys in a terminal, never types a
dangerous shell command, and never acts in Persi or in a password field.
While secure keyboard entry is on it never types, presses keys, pastes, drags
or draws, because macOS may send those keys to the app that holds it. When
that app is in the background, Persi Jarvis can still look, point, click,
scroll, move windows and open apps in the app in front, and it says which app
holds the keyboard: "Safari is holding the keyboard for a password, so I can't
type. Close its password field or quit it, then ask again." When the app in
front holds it, or macOS cannot say which app does or what has keyboard
focus, nothing runs. If the target changed after the pointer arrived,
the step is refused. It never types into a button or another control that
does not take text, and a key press is refused if keyboard focus moved while
it planned. A click on an icon or label is judged as a click on the control
around it, and a step whose click could reach a control nobody judged is
refused. When the helper refuses a step for safety, or the screen changes
between the parts of one step, the request ends. A step whose result is
unclear is reported as unknown and never retried, and Persi Jarvis takes no
further step for that request: check the screen and ask again. It says a task
is done only when every step of the request was followed by a change on the
screen, and an opened app only when that app is in front. After a refused,
failed or retried step it only says it could not confirm that it worked.
Text that could not finish typing in the time left is refused before any
letter is typed.

For a harder request Persi Jarvis can offer to pass it to the Persi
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
quitting Persi also end the session. Persi Jarvis lets go of every key and
button it pressed. A drag stopped part way is cancelled with Esc and let go
where it started, so the item does not drop. A stroke stopped part way ends
where it was. Neither lets go at your pointer. If the helper goes away during
a drag or a drawing, Persi names the mouse button that may still be down:
click it once. If it cannot prove that it let go, Persi says so, and Live
Control, remote control, project calls and computer controls stay blocked.
Starting Live Control or Persi Jarvis then opens a prompt that names the key
or button when the helper knows it. Press and release it, then choose **I
pressed and released it**. Only that answer lifts the block; **Not yet**
keeps it.

If you move the pointer, click, scroll or type, Persi Jarvis pauses, also in
the middle of a step. It looks at the screen again and acts only after 1.5
seconds without your input. A session
ends after 2 minutes without a request.

### Permissions

On first start, allow **Device Control and Data Access** (called
**Accessibility** on older macOS versions) and **Screen Recording**.

You can type a request as soon as those permissions are ready. Each session
starts with the microphone off. To speak, select the microphone. The first
time, allow **Microphone** and **Speech Recognition**.
Select **Keep typing** to continue without voice. Revoking microphone or speech
access turns off listening and keeps typed commands available. Losing screen,
required control or the key watch ends the session.

A session also needs the key watch that hears Esc twice while another app is
in front. It runs on Accessibility or on **Input Monitoring**. Without either,
the session does not start, and Persi says why.

Each row opens its page in System Settings. For Screen Recording and
Accessibility, choose **Open permission list**. If the app is missing,
drag it from the card beside System Settings into the list. If the card
doesn’t appear, choose **Find Persi** and drag the selected app from Finder.
Turn it on and click **Check again**. For **Persi (Dev)**, use
the development copy selected by Finder. Its permissions are separate from
the installed app. If macOS asks you to reopen the app, quit Persi and
open it again. Persi asks only for what it uses and never grants a
permission for you. **Settings → Persi Jarvis** shows the same
states under **Permissions**.

### Limits

- macOS 14 or later.
- Spoken commands are in English.
- It never acts on partial speech. It may point and draw while you speak and
  acts only after you finish. If part of what you said could not be
  recognized, the whole request is dropped; say it again.
- It does not hold keys down. Drag, draw, handwriting, writing on the screen
  and window places run only on a helper that offers them.
- One session at a time. Other threads can keep working in the background.
  Give one desktop request at a time. A new request can interrupt the previous
  one. It does not start while another device controls or
  views this Mac, while this Mac shows another machine's screen, or while
  Live Control, a project call or an agent's computer action runs. While it
  runs, agent computer tools, remote control and new viewers wait.
- What testing showed so far, on December 16 and 17, 2026: opening apps by
  name, switching apps, making a window bigger, putting it back, and pointing
  at or highlighting a control worked. Clicks, typing, scrolling, find on
  page, making a window smaller, switching browser tabs and requests of two
  steps were not yet reliable. Drawing and dragging were replayed only on
  test pages in a headless browser, not on a real screen. Passing a request
  to the Persi assistant is not proven.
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
Integrations → Agent access → Agent computer access**, each with its bundle id
beneath its name; **Remove** takes one back, and the next agent that needs it
asks again.

Persi allows an app by its bundle id (such as `com.apple.notes`; Persi shows it in lowercase), read from the
running app itself, not by its name. A renamed app, or another app that takes
an allowed app's name, gets a new card. An app you allowed while it was closed,
such as Visual Studio Code, stays allowed once it runs under another name, such
as Code. The card shows the bundle id you would allow beneath the app's name,
on the desktop, the web and the iPhone. An app that reports no bundle id is not
controlled at all. Opening an app or a System Settings pane, clicking and
typing need a Persi app on the Mac that checks bundle ids; if it is out of
date, the agent asks you to update Persi on that Mac. Screenshots of the whole
screen still work. A System Settings pane opens only once System Settings
itself is allowed, never under another app's grant.

After the update to bundle ids, each app you allowed before is asked about once
more, on its next use. Your earlier answers stay saved on the Mac but no
longer count, and they are not listed in Settings.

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
