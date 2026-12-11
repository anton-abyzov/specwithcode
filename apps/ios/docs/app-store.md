# App Store and TestFlight listing

Listing copy and answers for Persi for iPhone. The App Store Connect app is `6824245458` (`com.specwithcode.ios`); 0.1.10 (60) is on the App Store (December 9, 2026). Releasing is under Release below.

| Field            | Value                                                                         |
| ---------------- | ----------------------------------------------------------------------------- |
| Bundle id        | `com.specwithcode.ios` (Release); Debug builds use `com.specwithcode.ios.dev` |
| Version          | `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in `project.yml`            |
| Platform         | iPhone only, iOS 26.0 or later, portrait                                      |
| Primary language | English (U.S.)                                                                |
| Suggested SKU    | `specwithcode-ios`                                                            |
| Copyright        | 2026 Anton Abyzov                                                             |

Character counts below are Unicode characters, counted with Python `len()` on the text inside each block.

## App name

Limit 30. Count: 28.

```text
Persi: AI Agents & Assistant
```

If App Store Connect says the name is taken, use `Persi: AI Assistant & Agents` (28). Apple rejects names that contain "iPhone".

## Subtitle

Limit 30. Count: 25.

```text
One SI for all your work.
```

## Promotional text

Limit 170. Count: 166.

```text
Your personal assistant and your coding agents, on the machines you already run. Answer an approval or check a project from your phone. Try it first with sample data.
```

## Description

Limit 4000. Count: 2068.

```text
Persi is one SI (super intelligence) for all your work: the models you already use, working as one. Persi for iPhone is the companion to Persi on your computers. Persi is a personal assistant and a software factory in one: it runs the AI coding tools you already use, on your own machines, and keeps every project moving. Pair your phone once, then follow and steer the work from wherever you are.

Ask Persi
Persi is your personal assistant. Ask what needs you today, get a summary across all your machines, or ask it to remind you about something later.

Chat with each project's coordinator
Every project opens as a chat with its coordinator. Ask for status, hand over a new task or change direction without opening a laptop.

Follow threads on any machine
See which threads need you, which are working and which are idle, grouped by project. Open a thread to read its progress and see how far its plan has come.

Stay in control
Send a message, or queue one to run after the current one. Stop a run. Approve or deny a command once or for the whole session. Pin, resolve, reopen and archive threads.

Change the settings that matter
Edit a project's name, goal and instructions, pause its coordinator or archive it. Choose the machine and approval mode for new threads, name your phone, and pick a light or dark look.

Pair in seconds
On your computer, open Persi, go to Settings > Machines and choose Pair a phone. Scan the QR code or paste the pairing link. The phone then talks straight to each machine over your local network, a private VPN or an address you set up. A pairing lasts 30 days; pair again to renew it.

Private by design
The app has no ads, no analytics and no tracking. It talks only to your own machines, which pass your messages to the AI tools you set up there. Pairing tokens stay in the iOS Keychain on this phone.

Try it before you pair
Tap Explore with sample data on the welcome screen to look around with made-up machines and projects.

Requirements
Persi running on at least one computer your phone can reach.

Learn more at persi.dev.
```

## Keywords

Limit 100. Count: 93.

```text
si,coding,agents,ai,assistant,remote,coordinator,developer,approval,spec,workflow,git,factory
```

## Category

- Primary: Developer Tools
- Secondary: Productivity

## Age rating

Every answer is None or No, which gives the lowest rating (4+).

| Question                                                     | Answer                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Parental controls, age assurance                             | No                                                                                    |
| Unrestricted web access                                      | No                                                                                    |
| User-generated content                                       | No                                                                                    |
| Messaging and chat (with other people)                       | No: chat is only with the user's own assistant and coordinators on their own machines |
| Advertising                                                  | No                                                                                    |
| Cartoon, realistic or graphic violence                       | None                                                                                  |
| Sexual content or nudity                                     | None                                                                                  |
| Profanity or crude humor                                     | None                                                                                  |
| Horror or fear themes                                        | None                                                                                  |
| Alcohol, tobacco or drug use                                 | None                                                                                  |
| Mature or suggestive themes                                  | None                                                                                  |
| Medical or treatment information; health and wellness topics | None / No                                                                             |
| Simulated gambling; real gambling; contests; loot boxes      | None / No                                                                             |

Content rights ("Does your app contain, show, or access third-party content?"): No.

## URLs

| Field              | URL                       |
| ------------------ | ------------------------- |
| Support URL        | https://persi.dev/support |
| Marketing URL      | https://persi.dev         |
| Privacy policy URL | https://persi.dev/privacy |

Switch the listing to these only once each answers 200 with its own page (stage 2 of the persi.dev move). Until then keep `https://spec-weave.com/support`, `https://spec-weave.com` and `https://spec-weave.com/privacy`.

Both are live on spec-weave.com since 18 October 2026: the support page and the privacy policy's "Persi for iPhone" section (anton-abyzov/specweave#2094). Every claim in that section was checked against this app's code: what it connects to, what it stores where (the machine list in `machines.json`, tokens in the Keychain on this device only, two `UserDefaults` keys), that a pairing code works once, and that removing a machine on the phone does not revoke it on the computer.

## App Privacy

Answer: **Data Not Collected**.

Why: the app sends data only to the user's own machines, which the developer does not run or have access to, and it contains no analytics, crash reporting, advertising or other third-party SDKs. `App/PrivacyInfo.xcprivacy` agrees: no tracking, no tracking domains, no collected data types, one required-reason API (`UserDefaults`, reason `CA92.1`).

## Export compliance

The app uses only standard HTTP, HTTPS/TLS and WebSocket connections through Apple's networking APIs (plain HTTP and WebSocket only on the user's local network), plus the iOS Keychain. That is exempt encryption, so `ITSAppUsesNonExemptEncryption` is `NO`. It is set in `project.yml` (`INFOPLIST_KEY_ITSAppUsesNonExemptEncryption: NO`) and present in the built Release `Info.plist`, so App Store Connect will not ask the export compliance questions for each build.

## App Review notes

Limit 4000. Count: 2711.

The Widgets paragraph answers App Review's question of December 10, 2026 (Guideline 2.1, information needed: does the app include widgets, and how to view them); keep it too. The VPN paragraph answers App Review's automated VPN check, which rejected 0.1.0 (2) under 2.1.0 on 19 October 2026 because the app recognizes Tailscale addresses. Keep it in the notes for every submission.

```text
No account or sign-in is needed. Persi for iPhone is a remote control for Persi, a desktop app people run on their own computers. Real use needs Persi running on a computer the phone can reach; the phone pairs with it once using a one-time code shown as a QR code or link (on the computer: Settings > Machines > Pair a phone).

To review without a computer, use the built-in sample data:
1. Launch the app. The welcome screen opens.
2. Tap "Explore with sample data" at the bottom of the screen. A "Sample data" bar stays at the top; tap Exit there to leave.
3. Persi, the personal assistant, opens as a chat. Tap the menu button (top left) for the drawer with projects, recent threads and settings (gear, bottom left).
4. Tap SpecWeave to open its coordinator chat, then the Threads button (top right) to see threads grouped as Needs you, Working and Idle.
5. Open "Release 3.1 checklist" to see an approval card with Approve, For session and Deny. The ... menu has Pin, Resolve, Mark unread and Archive.
6. Tap the project title at the top of a project chat for project settings. Tap the gear in the drawer for global settings and the list of machines.

The sample data is made up and stays on the device; nothing is sent anywhere in that mode.

Permissions: the camera is used only to scan the pairing QR code, and local network access only to reach the user's own computers. The app has no ads, analytics, tracking or in-app purchases.

VPN: the app has no VPN functionality. It does not use the NetworkExtension framework, has no VPN or packet tunnel entitlement, and never creates, configures or routes traffic through a VPN. It only opens standard web connections (HTTP, HTTPS and WebSocket) to the Persi desktop app on the user's own computers. Some users reach those computers over a private network they already run with a separate app, such as Tailscale; Persi then connects to the address that network provides, as a browser would. The app collects no user information through a VPN or in any other way, and shares no data with third parties.

Widgets: the iPhone app has no Home Screen or Lock Screen widgets. It has one Live Activity and one Apple Watch complication.
- Live Activity (Lock Screen and Dynamic Island): shows "Persi" with the microphone state while a voice turn runs. To see it: open Persi, tap "Explore with sample data", then say "Hey Siri, talk to Persi" (or run "Talk to Persi" in the Shortcuts app) and lock the phone or go Home. It ends when the turn ends.
- Apple Watch complication "Talk": with the Persi Watch app installed, touch and hold the watch face, tap Edit, swipe to Complications, tap a slot, choose Persi, then "Talk". Tapping it opens Persi on the watch to talk.
```

## What to Test (TestFlight)

Limit 4000. Count: 1026.

```text
This is a TestFlight build of Persi for iPhone.

Please try:
- Pairing: on your computer, open Persi, go to Settings > Machines and choose Pair a phone, then scan the QR code or paste the link.
- Persi: ask what needs you and check that the answer arrives.
- A project: open it from the drawer, send its coordinator a message, then open Threads.
- A thread: send a message while it runs (it queues), stop a run, answer an approval, then pin, resolve and reopen it.
- Settings: change a project's goal or instructions, pause and resume its coordinator, and change the default machine, approval mode and appearance.
- Leave the app for a minute and come back: it should reconnect without showing your machines offline.

No machine at hand? Tap "Explore with sample data" on the welcome screen.

Not in this build: push notifications, attachments, terminal and diffs, iPad layout. A pairing lasts 30 days; pair again after that.

To send feedback, take a screenshot in the app and tap Share Beta Feedback.
```

## Screenshots

6.9-inch display (1320 x 2868), six per appearance, made from fixture data on an iPhone 17 Pro Max simulator with a 9:41 status bar. Upload one set; the light set is the default.

1. `01-aide-chat`: Persi's morning summary across machines
2. `02-drawer-projects`: drawer with Persi, projects and recent threads
3. `03-thread-approval`: a thread with an approval card
4. `04-threads-overview`: a project's threads grouped as Needs you, Working and Idle
5. `05-project-settings`: project name, goal, instructions and pause
6. `06-settings-machines`: machines, defaults for new threads and appearance

The shots use neutral sample names: the main machine is "Office Mac" and the coordinator model shows "Default". The sample data the app ships with (`SWCKit/Sources/SWCSync/FixtureEngine.swift`, also shown to App Review through Explore with sample data) uses the same names.

## When the build includes Persi Connect

Every build includes Connect, so this section applies to every submission and replaces what the notes above say about needing no account. Connect lets people create an account and sign in, which changes the submission:

- Demo account (guideline 2.1): App Review needs a working sign-in. Create a dedicated Clerk user (email and password, or an email code App Review can receive) and link it to a Mac that stays online with Persi running during review, with a sample project. Put the credentials in App Store Connect > App Review Information > Sign-in required, not in the notes text. Sign in with Apple cannot be used as a demo account.
- Review notes: replace the first paragraph with one that says sign-in is required for real use, names the demo account fields, and says the demo Mac is linked to that account. Keep the sample-data steps (they still work without signing in) and the VPN paragraph, and add: "Sign in with Apple is offered alongside Google and GitHub (guideline 4.8). Settings > Account > Delete account deletes the account in the app (guideline 5.1.1(v))."
- Sign in with Apple (4.8): it is the first sign-in method in a build with `STUDIO_CODE_SIGN_ENTITLEMENTS`, and an archive without that setting fails (`ConnectSignInMethod.offered`).
- Account deletion (5.1.1(v)): Settings > Account > Delete account calls `DELETE /v1/client/account` on the relay (`RelayClient.deleteAccount`). The relay unlinks the account's Macs, deletes their tunnels and DNS, its mobile devices and push registrations, then the Clerk user; the app then signs out locally. It needs the relay deployed with that endpoint and `CLERK_SECRET_KEY` set.
- App Privacy: the answer is no longer Data Not Collected. Declare Contact Info (name, email address) and Identifiers (user ID, device ID: the random Connect device id and the APNs token), all linked to the user, used for App Functionality, not for tracking. Update `App/PrivacyInfo.xcprivacy` to match (`NSPrivacyCollectedDataTypes`) in the same release; the Clerk SDK ships its own privacy manifest. The privacy policy's iPhone section must also describe the account, the relay and push notifications.
- Capabilities: the App ID needs Sign in with Apple and Push Notifications, and the build must be signed with `Config/Connect.entitlements` (README > Sign in with Persi Connect).
- What to Test: replace the Pairing bullet with "Sign in with the same Persi Connect account as on your Mac, then open your Mac from the list", keep pairing as "Pair with a link or QR code", and drop push notifications from "Not in this build".

## Release

1. Raise `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in `project.yml`. App Store Connect refuses a build number it has seen, and a version that is already on the App Store takes no new builds for review.
2. `make testflight V=<version> B=<build> NOTES="<What to Test>"` runs `Tools/release.sh`: Xcode 27.2 archive, export with `Config/ExportOptions.plist`, `asc builds upload`, wait for processing, then the Internal TestFlight group. It needs `~/.config/skill-studio-release/release.env` and never submits for review.
3. Install the TestFlight build on a real iPhone and launch it.
4. Stage and submit: `asc release stage --app 6824245458 --version <version> --build <buildId> --copy-metadata-from <previous>`, then `ASC_LAUNCH_VERIFIED="<device, iOS, time>" asc review submit --app 6824245458 --version <version> --build <buildId> --confirm`. The local `asc` guard refuses the submit without `ASC_LAUNCH_VERIFIED`.

## Steps that need the owner's go-ahead

1. Register the explicit App ID `com.specwithcode.ios` in Certificates, Identifiers & Profiles. No capabilities are needed.
2. Create the App Store Connect app record: platform iOS, name Persi, primary language English (U.S.), bundle id `com.specwithcode.ios`, SKU `specwithcode-ios`, full access.
3. Set the team id: `project.yml` reads `DEVELOPMENT_TEAM` from an environment variable (see README > Build). Set it, then run `xcodegen generate`.
4. Archive and upload: archive the `SpecWithCode` scheme in Release with automatic signing (this creates the distribution certificate and profile), then upload to App Store Connect from Xcode Organizer or with `xcodebuild -exportArchive` (method `app-store-connect`). Choose the version first: `0.1.0` (1) as is, or raise `MARKETING_VERSION` before the first App Store release.
5. Add testers: internal testers from the team right after processing; external testers need a TestFlight group, the What to Test text, the review notes above and Beta App Review.
6. Before App Store review: fill in the review contact (name, phone, email), set price (free) and availability, declare EU trader status, and paste the listing, App Privacy and age rating answers from this file.
