# SpecWithCode for Android

Native Android app, written in Kotlin with Jetpack Compose (Material 3). It replaces the Expo app in `apps/mobile` on Android: package `com.specwithcode.android`, versionCode 4 and versionName 0.2.2 by default (`-PswcVersionCode`, `-PswcVersionName`), minSdk 26, target and compile SDK 36.

The protocol is described in [docs/PROTOCOL.md](docs/PROTOCOL.md). The module layout follows the iOS app in `apps/ios/SWCKit`.

## Requirements

- JDK 17 or newer. JDK 23 works.
- Android SDK with platform 36 and the matching build tools. Point `ANDROID_HOME` at it, or set `sdk.dir` in `local.properties`, which is not committed.
- The Gradle wrapper in this folder (Gradle 9.4.1). Nothing needs to be installed globally.

## Build and test

```sh
cd apps/android
export ANDROID_HOME=/path/to/android-sdk

./gradlew test :app:assembleDebug                   # the full check
./gradlew :wire:test                                 # protocol types only
./gradlew :sync:test                                 # reducers, transcript mapping, live and sample engines
./gradlew :app:testDebugUnitTest                     # view models, secure storage, Connect sign-in, pairing input
./gradlew :app:assembleDebug                         # app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:installDebug                          # onto a connected device or emulator
ANDROID_SERIAL=emulator-5554 ./gradlew :app:connectedDebugAndroidTest   # sample-data smoke UI test
```

Test reports are written to `<module>/build/reports/tests/test/index.html` (`app/build/reports/tests/testDebugUnitTest` for the app).

Start the app on sample data, for screenshots and UI tests, without changing the saved choice:

```sh
adb shell am start -n com.specwithcode.android/.MainActivity --es fixture default   # or empty, running, long, artifacts
```

People can also turn sample data on from the welcome screen or Settings. Without the extra, and without sample data chosen, the app runs the live engine against the person's own computers.

Connect settings come from build properties and default to the hosted service (`ConnectConfig.hosted`):

```sh
./gradlew :app:assembleDebug -PconnectPublishableKey=pk_test_... -PconnectRelayUrl=https://relay.staging.example
```

### Checking against a local server

Nothing in the build starts or stops a server. To try the live engine end to end by hand:

1. Start a development server from the repository root in its own terminal: `npm run dev:server` (or open the desktop app you already use). Leave any running desktop app alone; a second server needs its own port.
2. In the desktop or web app, open the phone pairing screen and copy the pairing link (`studio://...` or `studio-dev://...`), or show its QR code.
3. Install the app (`./gradlew :app:installDebug`) on an emulator or a phone on the same network. On the emulator the computer is `10.0.2.2`; a typed host and code also works.
4. Pair from the welcome screen. Projects and threads arrive from `GET /api/orchestration/shell`, then `orchestration.subscribeShell` resumes from that snapshot's sequence; an open chat does the same with `GET /api/orchestration/threads/{id}/bounded` (the whole thread from `/threads/{id}` on a machine without that route) and `orchestration.subscribeThread`. "Show earlier messages" reveals rows the phone holds, then pages older history with `/threads/{id}/history?cursor=`.

`sync/src/test/.../LiveEngineTest.kt` runs the same flow against a fake machine (MockWebServer and a scripted WebSocket) on every `./gradlew test`.

### Release builds

```sh
./gradlew :app:bundleRelease                         # app/build/outputs/bundle/release/app-release.aab
./gradlew :app:bundleRelease -PswcVersionName=1.0.0 -PswcVersionCode=5   # release version (defaults 0.2.2 and 4)
```

Release builds are minified with R8 and shrink resources; the keep rules are in `app/proguard-rules.pro` and the mapping file lands in `app/build/outputs/mapping/release/mapping.txt`.

Signing reads a properties file outside the repo with the keys `storeFile`, `storePassword`, `keyAlias` and `keyPassword`. Its path comes from `-PSWC_ANDROID_SIGNING_PROPERTIES=...`, else the `SWC_ANDROID_SIGNING_PROPERTIES` environment variable, else `~/.config/specwithcode/specwithcode-android-upload.properties`. A relative `storeFile` is read from the properties file's folder. When the file or the keystore is missing, release builds are unsigned, which is what CI builds. Keystores, passwords and Play service-account files never go in the repo; `.gitignore` blocks the usual names.

Push (Firebase Cloud Messaging) reads the owner's `google-services.json` from outside the repo: `-PSWC_ANDROID_FIREBASE_CONFIG=...`, else the `SWC_ANDROID_FIREBASE_CONFIG` environment variable, else `~/.config/specwithcode/specwithcode-android-google-services.json`. The build takes the Android client for `com.specwithcode.android` and turns its app id, API key, project id and sender id into `BuildConfig` fields; the google-services plugin is not used. Without the file the build still works and push is off: Firebase never starts and the phone registers with the relay without a token, so it still shows in "Your phones". The relay sends with `FCM_SERVICE_ACCOUNT`, a service account of the same Firebase project.

Instrumented tests run through the AndroidX Test Orchestrator with `clearPackageData`, so each test starts from a fresh install. With a phone plugged in as well as an emulator, set `ANDROID_SERIAL` so the tests install only on the emulator. A headless local emulator: `emulator -avd <name> -no-window -no-audio -read-only -no-snapshot`.

### CI and Play listing

`.github/workflows/android.yml` runs `test`, `:app:lintDebug`, `:app:assembleDebug` and `:app:bundleRelease` on Ubuntu with JDK 21, then the smoke UI test on API 34 and 35 x86_64 emulators. That bundle is unsigned; a signed one comes only from a manual run on `main` in the protected `android-release` environment, and nothing is uploaded. The Play listing (text, screenshots, feature graphic), the data safety answers and the release steps only the owner can take are in `play/` and `docs/RELEASE.md`.

## Layout

| Module       | iOS counterpart           | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `:wire`      | `SWCWire`                 | Plain Kotlin (JVM). The serializable protocol types: RPC frames, shell and thread streams, domain events, turn items, commands, project links and settings. Unknown enum values and unknown union cases decode to an `Unknown` case and encode back unchanged.                                                                                                                                                                                                                                                |
| `:transport` | `SWCTransport`            | Plain Kotlin (JVM). OkHttp HTTP and WebSocket clients: Effect RPC (`RpcSocket`), `MachineConnection` (route probing, tickets, reconnect ladder), pairing, the machine registry, the `CredentialStore` seam, DPoP, and the Connect relay client and authorizer.                                                                                                                                                                                                                                                |
| `:sync`      | `SWCSync`                 | Plain Kotlin (JVM). The UI contract: `AppModel` (a `StateFlow<AppState>`), `ChatSession` (a `StateFlow<ChatState>`), the `AppEngine` interface. `LiveEngine` (with `LiveSessions.kt` and `LiveConnect.kt`) talks to real machines through `:transport`; `ShellReducer`, `ThreadReducer`, `StreamSync`, `TranscriptMapper`, `ShellSummaries` and `ThreadAttention` are its pure parts. `FixtureEngine` fills the model with sample data and never touches the network.                                         |
| `:app`       | `Weave` and `SWCFeatures` | The Android app. `ui/theme` holds the Weave tokens (`WeavePalette`, `WeaveTheme`), `ui/components` the shared pieces and the Markdown renderer, and `ui/<screen>` each screen with its view model. `app/` holds the session holder (sample or live engine), settings, deep links, pairing input and the network watcher; `app/secure` the Keystore-backed credential store and DPoP key; `app/connect` the Connect sign-in. `AppGraph` in `MainActivity.kt` wires them; `AppNavHost` is the navigation graph. |

Tests:

- `wire/src/test` decodes the shared JSON fixtures in `wire/src/test/resources/fixtures` and checks that commands encode correctly and that unknown or malformed input is tolerated.
- `sync/src/test` ports the iOS reducer and transcript tests (`ShellReducerTest`, `ThreadReducerTest`, `TranscriptMapperTest`) over the recorded fixtures, runs `LiveEngine` against a fake machine (snapshot then resume by sequence, thread stream, send with a stable command id, reconnect with a fresh snapshot), runs `FixtureEngine` under `kotlinx-coroutines-test`, ports the iOS model picker and options tests (`ModelPickerTest`), checks the composer's model draft (`ModelDraftTest`), and drives handoff (one attempt, journaled before it goes out), increment reads and withheld output against the fake machine. On the fake machine `LiveEngineTest` also covers project settings, Persi setup (`percyIsSetUp...`), the cached shell for offline start, the fleet roster, server paging of older history (`aBoundedThreadPagesItsOlderHistoryFromTheMachine`), archived thread links and the coordinator model; `ThreadHistoryTest` ports the merge rules of `threadHistoryMerge.ts`.
- `app/src/test` runs the view models against `FixtureEngine` on the JVM (chat send, stop and queue, photos and dictation in the composer, approvals, offline sending, pairing, new thread, overview counts, sample-data switching, sign-in), the sealed credential store, the Connect sign-in against a fake account service, the DPoP key's raw signatures, plus pairing input and deep links, the Markdown parser and the Weave contrast checks, and the thread controls (`ThreadControlsTest`: model and options sent with the next message, access, the increment pill, withheld output, the saved handoff journal and every provider mark).
- `DeviceViewerTest` (JVM) checks the stream document's escaping and configuration, the bridge message parser and the viewer's retry rules; `DeviceViewerSmokeTest` opens the viewer from a thread and from a machine on sample data and checks its controls.
- `app/src/androidTest/.../HomeLayoutSmokeTest.kt` covers drawer search, row actions, a project's Threads screen, a rotation and the phone settings; `WideLayoutTest` lays Home out at 900 and 759 dp on any emulator.
- `app/src/androidTest` is a smoke UI test on sample data: it opens a thread and sends a message, picks another model and an option, opens the increment, handoff and thread info sheets, loads a withheld output, reaches the manual pairing fields, and on the `artifacts` sample draws Mermaid diagrams offline, opens one full screen, shows a table and pictures and pages earlier history. `HostFileViewerSmokeTest` opens every host file kind the `artifacts` sample links (page, sheet, SVG, whiteboard, PDF, Markdown, picture), a file linked from inside a report and a thread link from it; pass `-e screenshots true` to `am instrument` to save a screenshot of each to the app's external files folder.

## App notes

- The launcher icon is adaptive. The foreground and monochrome layers (`res/drawable-xxxhdpi/ic_launcher_foreground.png` and `ic_launcher_monochrome.png`) and the gradient background (`res/drawable/ic_launcher_background.xml`, `#6E7DFF` to `#4A58E8`) are written by `vp run brand:rollout` from `assets/brand`.
- `res/xml/network_security_config.xml` allows plain `http`, because manual pairing reaches machines on the local network by IP address. Connect links use `https`.
- Credentials and the Connect session are sealed with an AES-GCM key that lives in the Android Keystore and kept in `files/datastore/credentials.preferences_pb`. The DPoP key for Connect is an EC P-256 Keystore key; its DER signatures are converted to raw `r || s`. `res/xml/backup_rules.xml` (Android 11 and older) and `res/xml/data_extraction_rules.xml` (Android 12 and newer) keep that file, `machines.json` and the install's Connect device id out of cloud backup and device transfer.
- Connect sign-in uses the account service's frontend API: OAuth (Google by default) opens in a Custom Tab and returns to `clerk://com.specwithcode.android.callback`, the redirect the Expo app used. The vendor's Android SDK is not used because its current release needs Kotlin 2.4 and OkHttp 5. Sign-in against the hosted service has not been tried from this build; it needs a person at the sign-in page.
- Photos: Attach opens the system photo picker (up to 6 at once, no storage permission) or, on a phone with a camera, the camera app through a `FileProvider` cache file (`res/xml/attachment_paths.xml`), deleted once encoded; CAMERA is asked the first time. `app/attachments/PhotoEncoder.kt` re-encodes every photo on the phone as a JPEG drawn upright on white with no metadata, stepping down 2048/0.82, 2048/0.6, 1600/0.6, 1024/0.5 until it is at most 10 MB; a send over 22 MB in total is refused. The engine stages each with `attachments.createUploadUrl`, posts the bytes to the signed URL, then sends the returned ids. A message's picture shows its local preview, else the machine's copy from `assets.createUrl`.
- Dictation: the mic uses `SpeechRecognizer`, on the phone where it offers on-device recognition (Android 12 and newer), else the system recognizer with offline preferred. RECORD_AUDIO is asked the first time the mic is tapped; a refusal shows why with Open settings. `ui/chat/Dictation.kt` ports the iPhone's `DictationText` and `SpeechDictation` rules: words land at the cursor, a pause never erases earlier words, typing while listening wins, and the mic stops after 60 s without new words.
- The engine reconnects when the app comes to the foreground and when the network changes (`ConnectivityWatcher`, `ACCESS_NETWORK_STATE`).
- Screens: welcome (Connect sign-in, pairing, sample data), pairing (QR scan with CameraX and ML Kit, pasted link, typed host and code, `studio://`, `studio-dev://` and `specwithcode://` deep links), home with a drawer of projects and threads and their pending-approval badges, machines, chat (Markdown with code blocks, reasoning, plans, commands and file changes, approval, question and access cards, photos on user messages that open full screen, composer with Attach, the mic, send and stop), new thread (project, model, runtime mode) and settings (appearance, wallpaper colors, sample data, computers, version, privacy policy, open-source licenses, sign out).
- Provider logos are 96 px PNG copies of the iPhone's `ProviderMarks.xcassets` in `res/drawable-nodpi/provider_<brand>.png`, drawn by `ui/components/ProviderMark.kt`. Brands map to drawables in an explicit `when`, because release builds shrink resources looked up by name; one-colour marks are tinted with the ink colour. A new brand needs its PNG, a line in that `when` and, if it is one-colour, the template list.
- Colors follow Weave with an iris accent around `#5B6CFF`. Light and dark are designed; wallpaper (dynamic) color is off unless turned on in Settings, and then only Material roles follow it.
- Key elements carry stable test tags, for example `pairing.manual.host`, `pairing.manual.code`, `thread.list`, `thread.row.<id>`, `chat.transcript`, `composer.input`, `composer.send`, `composer.stop`, `composer.attach`, `composer.mic`, `composer.attachments`, `message.attachment`, `approval.approve`, `newThread.start` and `settings.signOut`.
- Connect account: Settings shows the signed-in account with Delete account (Google Play requires it), "Your phones" with Remove, and each machine's "Allow a device" card. A machine that has not approved this phone yet shows "Waiting for approval", and Home lists its code under "Allow this phone".
- The same push carries the ongoing agent activity card (`activity_*` keys): `push/AgentActivityRules.kt` ports the Expo module's rules (rows in the relay's order, phase, chip, late updates ignored, absolute expiry, dismissal until a new run) and `push/AgentActivity.kt` posts one low-importance ongoing notification with Open and Dismiss, which Android 16 may promote to a live update. Settings > Notifications > Ongoing agent activity (on by default) sets `liveActivitiesEnabled` in the phone's registration.
- Agent alerts arrive as data-only FCM messages. `push/AgentAlertRules.kt` accepts one only when it names this install's device id and the signed-in account's `user_hash` (SHA-256 of `userId:deviceId`), is within 10 minutes, carries a title and was not shown before (the last 64 ids are kept). Alerts for the thread on screen are skipped; a tap opens `specwithcode://thread/<env>/<id>`. Android 13's notification permission is asked once, after Connect sign-in on live data.
- Home and drawer follow the iPhone: drawer search over projects and threads, thread rows with swipe right to pin, swipe left to resolve and press and hold for Pin, Mark unread, Resolve and Copy ID (also as accessibility actions), a project's press-and-hold menu (Open coordinator, Threads, Rename or change icon), the shared-project mark for projects linked across machines (`SharedProjectBadge` in `:sync`), and a project's Threads screen grouped Needs you, Working, Offline, Idle and Resolved, with search and a machine filter.
- Wide screens: `ui/home/AdaptiveLayout.kt` ports the iPhone's `WeaveLayoutClass` (compact under 375 dp, regular to 429, large to 759, wide from 760). From 760 dp of window width the project list is a sidebar beside the screen in use and Home drops its drawer button; below it stays a drawer. The navigation host keeps one place in the tree and the drawer's open projects and search are saved, so folds, unfolds and rotations keep the open screen.
- Settings also keeps this phone's name on computers (the client label, read when the app starts) and the dictation language (the iPhone's 16 languages; the on-device recognizer falls back to the system one when it lacks the language).
- Device viewer: a machine's detail screen lists the simulators and emulators its threads have open, and a thread's top bar has a device button. The viewer (`ui/devices/`) ports the iPhone's: a WebView runs the shared stream transport (`apps/mobile/src/features/devices/device-stream.browser.ts`) from a `https://localhost/` document (WebCodecs needs a secure page) that may reach the machine over plain HTTP, the page's only way back is the `SWCDeviceStream.postMessage` bridge, and every navigation is blocked. A refused ticket is renewed up to three times, a crashed page reloads once, the stream stops in the background and reconnects on return, and the controls hide after 4 s of streaming.
- The stream script is generated, not committed: `node scripts/generate-device-stream.mjs` (from `apps/android`, after `pnpm install` at the repo root; `SWC_REPO_ROOT` points at another checkout) writes `app/generated/device-stream/`. Without it the viewer says the build is missing it, and release builds print a warning.
- `PendingLiveEngine` and `ConnectSignInUnavailable` remain for tests and builds without the live engine.

## Markdown, pictures and diagrams

Replies render through reusable composables in `app/src/main/kotlin/com/specwithcode/android/ui/components/` (ported from the iPhone's `Weave/Markdown`). A viewer for reports or files can use them directly:

| Piece                                                                  | What it does                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MarkdownParser.parse` / `cachedParse`                                 | Pure block parser: headings, paragraphs, lifted pictures, nested and task lists, nested quotes, code, tables, rules, closed ` ```mermaid ` fences as `Block.Diagram`. Unit tested on the JVM.                                                                                                       |
| `MarkdownText(markdown, collapsible, streaming, mediaFallback, links)` | A whole reply. `links = MarkdownLinks(onOpenThread, onOpenFile)` routes `studio://thread/...` links and absolute host paths; without a handler they stay plain text. Web, mail and phone links open in the system; the app's own `studio://`, `studio-dev://` and `specwithcode://` links never do. |
| `MarkdownBlocks(blocks, links)`                                        | Already parsed blocks, for viewers that parse once.                                                                                                                                                                                                                                                 |
| `markdown/MarkdownTableView`                                           | Tables sized to phone width (`MarkdownTableLayout`: each column 72 to 240 dp from its visible text, scaled with the font), sideways scroll.                                                                                                                                                         |
| `markdown/MarkdownImageView`                                           | Web pictures, and host pictures through `LocalMarkdownImageLoader` (a URL the machine signs with `assets.createUrl`, `AppEngine.hostFileURL`). Tap opens an in-app zoomable view; paths never reach the system.                                                                                     |
| `markdown/MermaidDiagramView(source)`                                  | A diagram drawn offline, scaled to fit down to 0.5 (else 0.7 with sideways scroll), at most 520 dp tall, with Source, Open (full screen, pinch to zoom up to 8x) and Copy.                                                                                                                          |
| `markdown/MermaidSvgView(svg, zoomable)`                               | Shows any SVG in a web view with JavaScript off that loads nothing.                                                                                                                                                                                                                                 |

Mermaid 11.17.2 is the iPhone app's bundled file: the `copyMermaidAssets` Gradle task copies `apps/ios/SWCKit/Sources/Weave/Resources/Mermaid/mermaid.min.js` and its license into the generated assets (`assets/mermaid/`), and the build fails if it is missing. To update Mermaid, update the iPhone copy. `MermaidRenderer` lays diagrams out one at a time in one off-screen web view: JavaScript on (Mermaid needs it), network loads blocked, every request but its own inline page answered empty, file and content access off, a `default-src 'none'` page policy and no JavaScript interface, so a page cannot reach the app. The source goes in as a JSON literal and results are polled. A lost page is retried once on a fresh one; a layout gives up after 12 s. Theme colors come from `WeaveToken`.

The chat lays out the newest 150 rows (`TranscriptWindow`); "Show earlier messages" (`chat.showEarlier`) reveals 150 more and keeps the reader's place. The `artifacts` sample scenario exercises all of this.

## Host files and reports

A tap on a link to a file on the conversation's machine (`[name](/abs/path)`, a `file://` URL or a backticked absolute path) opens `ui/files/HostFileViewer`, ported from the iPhone's `HostFileViewer.swift`. The machine signs one URL per file (`assets.createUrl`, `media-file`); text is fetched with a `Range` request and no cookies or cache, at most 2 MB (whiteboards 16 MB), and a PDF is downloaded to the app cache (at most 32 MB) and deleted when it closes. Only the sample data's own folder is ever read from the phone.

| Kind                                         | Shown as                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.md`                                        | `MarkdownDocumentView`: frontmatter as a serif title and a property card (dates in words, lists as chips, `thread:`, `handoff:` and UUID IDs as one thread link), then the body; rules ported from `packages/shared/src/reportDocument.ts` in `MarkdownDocument`                                                                                                      |
| `.html`                                      | A web view that runs the page's scripts with no JavaScript interface, no file, content or DOM storage access, no new windows; the app fetches the page and hands it over under a Content-Security-Policy that keeps every load, redirect and connection on the page's own host and posts nothing; a tapped web, mail or phone link asks before it opens in the system |
| `.svg`                                       | `MermaidSvgView`, JavaScript off, nothing loaded                                                                                                                                                                                                                                                                                                                      |
| `.png`, `.jpg`, `.gif`, `.webp`              | Zoomable picture                                                                                                                                                                                                                                                                                                                                                      |
| `.csv`, `.tsv`                               | `CsvTableView`: pinned header, numeric columns right-aligned, at most 2,000 rows                                                                                                                                                                                                                                                                                      |
| `.excalidraw`                                | `ExcalidrawView`, drawn natively, pinch to zoom, colours inverted in dark mode                                                                                                                                                                                                                                                                                        |
| `.pdf`                                       | `PdfPages` with the platform `PdfRenderer`                                                                                                                                                                                                                                                                                                                            |
| `.txt`, `.json`, `.log`, `.yaml` and similar | Monospaced text, JSON pretty-printed                                                                                                                                                                                                                                                                                                                                  |

A file linked from a report opens on top and Close returns to the report; a thread link in a report closes the viewer and opens the thread. Share sends the path as text; the menu copies it.

## Not done yet

- Push delivery (alerts and the activity card) to a real phone has not been tried; it needs the owner's Firebase project. The promoted card and its status bar chip are requested through notification extras (this build uses `androidx.core` 1.16); whether Android 16 promotes it is unverified on a device.
- File viewer: PDFs show page by page without pinch zoom; a page, text, sheet, whiteboard or PDF whose signed URL redirects is refused, not followed (pictures load through the image loader, which follows redirects); a page's pictures, styles and scripts from other hosts do not load (the iPhone loads them).
- The device viewer has been checked on sample data only; a stream from a real machine's simulator or emulator has not been watched on Android yet.
