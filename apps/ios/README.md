# Persi for iPhone

A native SwiftUI app for controlling Persi on your own machines from your phone. You can talk to Persi, follow project coordinators and threads, answer approvals and change a few settings. It talks to the server each machine already runs (orchestration protocol 2). It reaches that server in one of two ways: through Persi Connect, where you sign in with the same account as on the Mac and it works from anywhere, or through a direct pairing with a link or QR code.

The design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). In short, `App/` contains only the `@main` entry point, its scene-phase and device-name glue, assets, the privacy manifest and the shell's unit tests (`App/Tests`). Everything else lives in the local Swift package `SWCKit`:

| Module         | Contents                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `SWCWire`      | Codable wire types                                                                                  |
| `SWCTransport` | HTTP, pairing, Connect (relay client, DPoP), Keychain, the RPC socket and the connection supervisor |
| `SWCSync`      | The UI model, `LiveEngine`, reducers and `FixtureEngine`                                            |
| `Weave`        | Design tokens and components                                                                        |
| `SWCFeatures`  | Screens                                                                                             |

## Choose a coordinator machine and model

In the project coordinator chat, tap the button that shows the machine and model beside the message field.

- Under **View coordinator**, tap a machine to see its conversation. Drafts stay with their original chats. On a wide screen the thread beside the coordinator stays open.
- **Default on this phone** sets which machine opens when you select this project. Choose **Automatic** to follow the project's coordinator again. Returning to the last open chat still takes you to that conversation.
- Under **Model**, choose a provider and model, adjust the options it offers, then tap **Save**. For models with several settings, expand **More model options** to see the rest. The next message on this machine uses the new settings. A read-only or offline connection still lets you see the other machines.
- If the same repository folder belongs to a separate linked project, **Linked project in this repository** opens that project. The two histories stay separate. On the web, use **Linked projects in this repository** in the machine menu. The web app remembers the last machine you viewed for each project.

### Persi's machine

When Persi is linked across machines, the same button in Persi's chat lists them under **Persi on**.

- Tap a machine to open Persi's chat there. This does not change where new chats start.
- **New chats start on** sets the machine Persi opens on from this phone: its row, a restored chat and a new chat. Voice keeps choosing a machine that has live voice ready. If that machine is offline, Persi answers from another one and returns to your choice when it is back.
- **Automatic** keeps the machine Persi last used while it is reachable and accepts messages. It moves only when that machine goes offline or turns read-only, so a machine that connects a few seconds later never takes Persi over.
- A chat that is open stays on its machine. An assistant that is not linked to other machines has no machine list.

Persi's bell and sparkles icons draw as the Persi mark. `node scripts/brand/persi-glyph.mjs` writes its geometry to `SWCKit/Sources/Weave/Components/PersiMarkGeometry.swift`; `--check` fails when that file is out of step.

## Requirements

- Xcode 26.3 or later, with the iOS 26 simulator runtime
- [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`)
- macOS 15 or later, which `swift test` needs
- Node 22 and the repo's `pnpm install`: `make project` bundles the device viewer's stream script (`Tools/generate-device-stream.mjs`) into `App/Generated/`

The `.xcodeproj` is generated from `project.yml` and is not committed.

## Build

Run these from `apps/ios`:

```sh
make project                    # bundle the device stream script, then xcodegen generate
make build                      # simulator build into build/DerivedData
make test-core                  # swift test for SWCKit (wire, transport, sync, features) on macOS
make test-app SIM_UDID=<udid>   # unit tests of the app shell (App/Tests) on that simulator
make shots SIM_UDID=<udid>      # fixture screenshots on that simulator (see Screenshots)
```

`test-app` and `shots` stop with a usage error when `SIM_UDID` is not set. List simulators and their UDIDs with `xcrun simctl list devices`.

The app target depends on the Clerk iOS SDK (`clerk-ios`, pinned in `project.yml`), which Xcode fetches with Swift Package Manager. If package resolution fails with `Git command '... config --get remote.origin.url' failed`, your global Git config probably sets `safe.bareRepository=explicit`, which breaks SwiftPM's bare clones. Allow them for one build without changing your config:

```sh
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.bareRepository GIT_CONFIG_VALUE_0=all make build
```

`node Tools/verify-dpop-vectors.mjs` (from `apps/ios`, Node 22) checks the app's DPoP proofs with the relay's own TypeScript verifier (`packages/shared/src/dpop.ts`). It runs `swift test` to generate proofs, verifies each one, and confirms that tampered copies are rejected.

## Run in the simulator

1. Run `make project`, then open `SpecWithCode.xcodeproj`.
2. Choose the `SpecWithCode` scheme and an iPhone simulator, then run.

You can also run it from the command line once a simulator is booted:

```sh
xcrun simctl install booted build/DerivedData/Build/Products/Debug-iphonesimulator/SpecWithCode.app
xcrun simctl launch booted com.specwithcode.ios.dev
```

Debug builds use the bundle id `com.specwithcode.ios.dev` and appear as "Persi Dev". This means they can sit next to the release build and the Expo app.

Simulator builds need no signing. To build for a device, set `STUDIO_APPLE_TEAM_ID` to your team id before you run `make project`.

To put the current Release build on your own phone without waiting for TestFlight, run `DEVICE=<name> STUDIO_APPLE_TEAM_ID=… Tools/device.sh` (`Tools/device.sh list` shows device names). It builds, installs over any TestFlight copy and launches; the header of the script lists the optional settings.

`Tools/device.sh help` (also `--help` or `-h`) shows usage. Unsupported arguments stop before building or installing. Any launch failure, including a locked phone, returns the original nonzero exit status even when installation succeeded; the original `devicectl` diagnostic remains visible.

Run `bash Tools/test-device.sh` for the isolated shell regression checks; all build and device commands are stubbed.

## Simulator-first testing

Routine checks run on a simulator, never on a phone: nobody has to unlock an iPhone or watch a screen. `Tools/sim.sh` creates one dedicated simulator ("SWC Sim-First", iPhone 17 Pro on the newest iOS runtime), boots it with `simctl` without opening the Simulator app, and keeps every build and test on it. It also drops the `GIT_CONFIG_*` variables some agent harnesses inject, which break SwiftPM inside `xcodebuild`.

```sh
make sim-smoke                                   # boot, build for testing, run every fixture UI test
make sim-test ONLY=SpecWithCodeUITests/AideHistoryUITests
make sim-run FIXTURE=long                        # install, launch on fixture data, save a screenshot
bash Tools/sim.sh link 'specwithcode://thread/env-studio-mac/t-release'
bash Tools/sim.sh logs 10                        # the app's log from the last 10 minutes
make sim-stop
```

Each test run writes `build/sim-first/<time>/` with the result bundle, `summary.json`, the test log and every screenshot the tests attach. Set `SIM_NAME` to give a worktree its own simulator so parallel runs don't collide.

What the simulator covers: every screen on fixture data, long chats and scrolling (`long` fixture), links, deep links, background and foreground, drafts, machine outages (`m4-blip`, `minis-blip`), and pairing UI. SWCKit's wire, transport and sync logic runs in `make test-core` on macOS. Keep a physical iPhone for what a simulator can't prove: push notification delivery, Sign in with Apple and signing, the real network path from the phone (cellular, Tailscale or the Connect relay), the Secure Enclave key, and a final acceptance pass on a release build. Ask before such a run and say which of these it proves.

## Apple Watch app

The watch app (`Watch/`, complication in `WatchWidgets/`) talks to Persi or a project coordinator and answers approvals. It holds no sign-in: every command goes over WatchConnectivity to the iPhone app, where `WatchBridge` (`SWCKit/Sources/SWCSync`) runs it with the phone's own session. What both sides share is the `SWCWatchCore` module.

Every `make testflight` build embeds the watch app and its complication using `project-watch.yml`. Plain `make project` generates an iPhone-only project. Use `make project WATCH=1` for local watch development.

```sh
make watch-build       # generate with the watch app and build it for the watch simulator
make watch-shots       # every screen on sample data, into build/watch/shots
make watch-roundtrip   # a message from the watch through the iPhone app and back, in a paired simulator pair
```

`Tools/watch.sh` creates and pairs its own simulators (`WATCH_SIM_NAME`, `PHONE_SIM_NAME`) and never opens the Simulator app. The watch app takes `-SWCWatchFixture home|empty|looking|ready|listening|heard|thinking|talking|reply|approval|details|phone-only|settings|demo` for sample data and `-SWCWatchSay <words>` to send one message by itself.

A simulator cannot prove the microphone and dictation, the spoken reply, haptics, the complication on a real face, or how long iOS keeps the iPhone app running for a watch message while it is in the background. Those need a real watch.

## Fixture mode

The app can run on sample data without a machine. To use it, add launch arguments in the scheme (Edit Scheme > Run > Arguments) or after `simctl launch`:

| Argument                 | Values                                                                                      | Effect                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `-SWCFixture [scenario]` | `default`, `empty`, `running`, `fleet`, `m4-blip`, `minis-blip`, `long`, `one-percy`        | Uses sample data instead of real machines. With no scenario it uses `default`. |
| `-SWCAppearance`         | `light`, `dark`, `system`                                                                   | Forces an appearance.                                                          |
| `-SWCRoute`              | `overview`, `settings`, `projectSettings`, `machines`, `pair`, `thread`, `drawer`, `search` | Opens that screen once the data has loaded.                                    |

For example:

```sh
xcrun simctl launch booted com.specwithcode.ios.dev -SWCFixture running -SWCAppearance dark -SWCRoute thread
```

`one-percy` shows Persi linked across two machines (Studio and Laptop) beside an assistant on a third (Desktop) that never joined; `one-percy-away` is the same with Laptop offline.

Without `-SWCFixture` the app uses `LiveEngine` and connects to your paired machines.

## Screenshots

`make shots SIM_UDID=<udid>` runs `Tools/shots.sh`, which shoots every launch route in light and dark on fixture data and writes the PNGs to `build/shots`, plus a contact sheet per appearance when Pillow is installed. Boot the simulator first. The script installs the Debug build from `build/DerivedData` when there is one, relaunches the app many times and switches the simulator between light and dark, so it needs the UDID of a simulator you can spare: it refuses to run without one. It accepts `booted` only while exactly one simulator is booted. When it exits, even on failure or Ctrl-C, it puts the simulator's appearance and content size back as they were.

Environment variables: `ROUTES` (the routes to shoot), `WAIT` (seconds after each launch, default 3), `CONTENT_SIZE` (a content size category such as `accessibility-large`), `SHEET=0` (skip the contact sheets). Run `Tools/shots.sh` directly to pass a different derived data folder or output folder.

## Sign in with Persi Connect

With Connect configured, the welcome screen leads with sign-in: Sign in with Apple, plus Google and GitHub when the build offers them. After sign-in the app lists every Mac linked to that account, online or offline (with when it was last checked). Tap one to open it. There is nothing to pair, and it works on any network because each Mac is reached through its managed tunnel hostname. The relay is never in the traffic path.

How it connects (`SWCTransport/RelayClient.swift`, `ConnectAuthorizer.swift`):

1. The Clerk SDK signs the person in and keeps its session in the Keychain. The app asks it for a JWT from the relay's JWT template.
2. The app exchanges that JWT at `POST /v1/client/dpop-token` for a relay access token bound to the phone's DPoP key. The key is a P-256 key in the Secure Enclave; the simulator, which has no Secure Enclave, uses a Keychain key instead.
3. `GET /v1/environments` lists the account's Macs, and `GET /v1/environments/:id/status` says whether each is online.
4. To open a Mac, `POST /v1/environments/:id/connect` returns a one-time credential bound to the same key. The app redeems it with the Mac at `https://<tunnel>/oauth/token`, which returns a normal DPoP-bound session. All HTTP and WebSocket traffic then goes to the tunnel hostname.
5. When the session expires or the Mac rejects it, the app gets a new credential the same way. Nobody pairs again.

Settings > Account has Sign out and Delete account. Deleting calls the relay's `DELETE /v1/client/account` with the Clerk session token; the relay unlinks every Mac on the account, removes its devices and push registrations, and deletes the Clerk user (App Review 5.1.1(v)). The call is idempotent, so the app retries a `500` with reason `upstream_unavailable` up to three times before showing the error, and stays signed in until it succeeds. Signing out forgets the Macs that came from the account and keeps any you paired directly.

### Build settings

Connect is configured at build time from environment variables that `project.yml` copies into `Info.plist`. Only public values go here; there are no secrets. When `STUDIO_CLERK_PUBLISHABLE_KEY` or `STUDIO_RELAY_URL` is unset or invalid, the app uses the hosted service, so every build offers sign-in. A build signed without `STUDIO_CODE_SIGN_ENTITLEMENTS` hides Sign in with Apple, which could only fail there, and offers Google.

| Environment variable            | Info.plist key            | Value                                                                                                   |
| ------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------- |
| `STUDIO_CLERK_PUBLISHABLE_KEY`  | `SWCClerkPublishableKey`  | Clerk publishable key (`pk_live_…` or `pk_test_…`)                                                      |
| `STUDIO_RELAY_URL`              | `SWCRelayURL`             | Relay base URL, `https://…` (`http://localhost` or `127.0.0.1` for a local relay)                       |
| `STUDIO_CLERK_JWT_TEMPLATE`     | `SWCClerkJWTTemplate`     | Clerk JWT template the relay accepts; defaults to `studio-relay`                                        |
| `STUDIO_CLERK_OAUTH_PROVIDERS`  | `SWCClerkOAuthProviders`  | Extra sign-in methods beside Apple, comma-separated: `google`, `github`                                 |
| `STUDIO_CODE_SIGN_ENTITLEMENTS` | `SWCCodeSignEntitlements` | `Config/Connect.entitlements` to sign with Sign in with Apple and push; leave unset for unsigned builds |

Set them, then run `make project`:

```sh
export STUDIO_CLERK_PUBLISHABLE_KEY=pk_live_… STUDIO_RELAY_URL=https://relay.example.com STUDIO_CLERK_OAUTH_PROVIDERS=google,github
export STUDIO_CODE_SIGN_ENTITLEMENTS=Config/Connect.entitlements STUDIO_APPLE_TEAM_ID=…
make project build
```

`Config/Connect.entitlements` adds Sign in with Apple and `aps-environment` (`development` in Debug, `production` in Release). It is opt-in because automatic signing fails until the App ID and its provisioning profile have both capabilities. Without it, Sign in with Apple cannot complete on a device, and the app never asks for notification permission.

What the owner sets up in Clerk and Apple (not in this repo):

- Clerk: the Apple, Google and GitHub social connections; a native application for bundle ids `com.specwithcode.ios` and `com.specwithcode.ios.dev` with the Apple team id; and the JWT template the relay verifies (`STUDIO_CLERK_JWT_TEMPLATE`, audience as in `docs/operations/connect-setup.md`).
- Apple: Sign in with Apple and Push Notifications on the App ID; an APNs key for the relay.

### Notifications

In a build signed with `Config/Connect.entitlements`, the app asks for notification permission after sign-in and registers its APNs token with the relay at `POST /v1/mobile/devices` (scope `mobile:registration`), with `apsEnvironment` `sandbox` in Debug and `production` in Release. Signing out removes the registration (`DELETE /v1/mobile/devices/:id`) first; deleting the account leaves that to the relay. The device id is a random UUID kept in `UserDefaults` (`SWCConnectDeviceId`).

### Phone identity

Each install keeps its own device id, so the store build and the dev build on one phone are two registrations. So that the desktop can show them as one phone, each install also sends `phoneIdentity` when it registers: a SHA-256 hash of a random seed kept in the Keychain (service `com.specwithcode.ios.phone`, account `phone-seed-v1`) in the App Group `group.com.specwithcode.ios`, readable after first unlock on this device only and never synced. The seed never leaves the phone, and the relay uses the hint only to group rows in Your phones, never for push, removal or sign-in. A dev build groups with the store build only when it is signed with `STUDIO_CODE_SIGN_ENTITLEMENTS=Config/Connect.entitlements` under the same team as the store build. A build without that entitlement (the default, the simulator, `Tools/device.sh` without the variable, or `Config/CarPlay.entitlements`) cannot read the App Group, sends no hint and shows as its own phone.

## Pair with a link or QR code (advanced)

Direct pairing works without an account and without Connect. On the welcome screen it is "Pair with a link or QR code"; once you are signed in it is under Machines.

1. On your computer, open Persi, go to Settings > Machines and choose Pair a phone. It shows a QR code for the address the phone can reach: with Network access on, its address on your Wi-Fi, or, if you use Tailscale, the machine's Tailscale HTTPS name (the phone needs the Tailscale app). If no address is offered, turn on Network access or Tailscale HTTPS first. A pairing link works once and expires after 5 minutes.
2. On the phone, tap Pair a machine. Then either scan the QR code, or paste the pairing link (it looks like `https://host:port/pair#token=…`) and tap Connect.

The phone must be able to reach the machine on your local network, at a public address or over Tailscale. To reach it from anywhere without any of these, sign in with Persi Connect instead. Before it uses the pairing code, the app checks that the machine speaks orchestration protocol 2. It then exchanges the code for a 30-day token and stores the token in the Keychain. There is no refresh: when the token expires, pair again. Removing a machine in the app deletes its token from the phone but does not tell the machine; revoke the phone under Settings > Machines > Authorized clients on the computer to end its access sooner.

The computer lists each paired phone by the name the phone sends when it pairs. The app sends the name stored under the `deviceLabel` user default when one is set (for example by a field bound to `@AppStorage("deviceLabel")`; the app reads it at launch), and otherwise the system device name. iOS only gives apps the name the user gave the phone when they hold the `com.apple.developer.device-information.user-assigned-device-name` entitlement; without it the system name is just "iPhone". The app does not request that entitlement yet, because automatic signing fails while the provisioning profile lacks it. Once Apple grants it, add `App/SpecWithCode.entitlements` with that key set to `true` and set `CODE_SIGN_ENTITLEMENTS: App/SpecWithCode.entitlements` under `targets.SpecWithCode.settings.base` in `project.yml`. A new name only applies to pairings made after it; the server cannot rename an existing pairing.

A link can also start pairing: `specwithcode://pair?link=<URL-encoded pairing link>` opens the pair screen with the link already filled in. `specwithcode://thread/<environmentId>/<threadId>` opens a thread.

## App Store

`App/PrivacyInfo.xcprivacy` declares no tracking and no collected data: the app talks only to the user's own machines. It declares one required-reason API, `UserDefaults` (reason `CA92.1`, data the app itself reads and writes), used for the appearance preference and the device name. Add an entry there before using any other required-reason API, such as file timestamps, system boot time or disk space.

## Fonts

Weave uses Schibsted Grotesk. The font files are not checked in. To add them:

1. Download Schibsted Grotesk from Google Fonts.
2. Put the `.ttf` files in `SWCKit/Sources/Weave/Resources/Fonts`, along with the `OFL.txt` licence.

The fonts are registered the first time they are used. No `project.yml` change is needed. Until the files are there, the app uses the system font at the same sizes and weights.

## Recovering an unavailable machine

Open **Connection options** in a loading or unavailable chat, or **Menu > Machines > the machine**. These controls work without a response from the computer.

- **Persi Connect** is the primary path. Sign in with the same account on the phone and computer, with Connect enabled in the computer’s Settings > Machines. This control stays available during an outage.
- **Reconnect** retries Connect first when configured. Saved local/Tailscale pairings are fallback routes if Connect fails. Neither route can reach a powered-off computer.
- **Disconnect** pauses automatic connection attempts on this phone, including after relaunch or an account refresh. Pairing credentials, saved conversations and drafts remain. Use **Reconnect** in the machine details to resume.
- **Pair again** accepts a fresh link or QR code from that computer’s Settings > Machines > Pair a phone. Do this for an expired/revoked pairing or to add a direct route; an ordinary outage does not invalidate pairing. Connect-only machines can add a direct pairing here too.
- **Remove machine** is separate: it forgets the direct pairing on this phone. It does not stop the desktop app or revoke access on the server.

Start with Connect, the phone’s internet, the computer’s power state, and whether Persi is running. Only when using a fallback, check Tailscale on both devices or the same Wi-Fi for a local address. A Connect sign-in problem offers account settings; version incompatibility asks for an update.
