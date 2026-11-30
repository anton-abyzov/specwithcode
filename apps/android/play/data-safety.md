# Google Play data safety answers

Answers for Play Console > App content > Data safety, derived from this app's code (version 1.0.0). The iPhone answers in `apps/ios/docs/app-store.md` (App Privacy, with Connect) were only a cross-check; where they differ, the code here wins. Re-check this sheet when the app gains a network call, an SDK or a permission.

## What the app talks to

| Destination | When | What goes there | Code |
| --- | --- | --- | --- |
| The user's own machines (SpecWithCode desktop) | Always, after pairing or Connect sign-in | Messages, pictures, dictated text, approvals, thread actions, pairing token | `transport/.../MachineHttp.kt`, `RpcSocket.kt` |
| SpecWithCode Connect relay (`relay.spec-weave.com`) | Only when signed in to Connect | Phone registration (below), account deletion; when a machine is reached through Connect, the traffic to that machine passes through the relay | `transport/.../RelayClient.kt`, `sync/.../LivePush.kt` |
| The Connect sign-in service (Clerk frontend API, in a Custom Tab) | Only when signing in to Connect | OAuth sign-in (Google by default); the app keeps the session id and the account's primary email | `app/.../connect/ClerkConnectAccount.kt` |
| Firebase Cloud Messaging | In a build with the owner's Firebase config, whenever notifications are allowed (also before Connect sign-in) | The Firebase installation id and the FCM token; the token reaches the relay only after sign-in | `app/.../push/FirebasePush.kt` |
| ML Kit barcode scanning (Google) | When the QR scanner is open | The model runs on the device, but the SDK may send Google diagnostics and usage data (device and app identifiers, performance) | `app/.../ui/pairing/QrScanner.kt`, [ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure) |
| The phone's speech service | When dictating | Audio goes to the phone's speech recognizer, a separate system service; the app asks for the on-device one first, and where that is missing Android may use a network recognizer (for example Google's). The app itself receives only the text | `app/.../app/AndroidSpeechEngine.kt` |

There are no ads, analytics, crash reporting or tracking SDKs of the app's own. CameraX frames never leave the phone.

The phone registration (`ConnectDeviceRegistration`) sends: a random device id made by the app, the device label and model (`Build.MODEL`, `Build.MANUFACTURER`), the Android API level, the app version, the package name, the FCM token when there is one, and the notification preferences.

## Answers

**Does your app collect or share any of the required user data types?** Yes.

**Is all of the user data collected by your app encrypted in transit?** **No** (recommended). The relay, the sign-in service, Firebase and ML Kit use HTTPS. But a directly paired machine on a local or private network can be reached over plain HTTP (`network_security_config.xml` allows cleartext for local and private addresses), and messages and pictures go there as typed. That traffic goes only to the user's own machine, never to the developer, so the owner may argue it is not collection; Play's definition counts any transfer off the device, so "No" is the safe answer until direct pairing requires HTTPS.

**Do you provide a way for users to request that their data is deleted?** Yes: Settings > Account > Delete account in the app (`DELETE /v1/client/account`), plus the web URL in the release checklist.

### Data types

| Category | Type | Collected | Shared | Optional | Processed ephemerally | Purpose |
| --- | --- | --- | --- | --- | --- | --- |
| Personal info | Email address | Yes | No | Yes (only with a Connect account) | No | Account management, App functionality |
| Personal info | Name | Yes | No | Yes | No | Account management (the sign-in service keeps the Google or GitHub profile name) |
| Personal info | User IDs | Yes | No | Yes | No | Account management, App functionality |
| Device or other IDs | Device or other IDs | Yes | No | No (Firebase and ML Kit identifiers) | No | App functionality, Analytics (ML Kit diagnostics) |
| App activity | Other user-generated content (messages, approvals) | Yes | No | No | Yes | App functionality |
| Photos and videos | Photos | Yes | No | Yes | Yes | App functionality |
| App info and performance | Diagnostics | Yes | No | No | No | Analytics (ML Kit's SDK diagnostics, collected by Google) |

Messages and photos are declared because they leave the phone, through the relay when a machine is reached with Connect (the relay forwards and does not store them) or directly to the user's machine. They are processed ephemerally by the developer's relay and kept only on the user's own machine.

Not collected: location, financial info, health, contacts, calendar, SMS or call logs, files and docs, web history, installed apps. Audio: the app does not receive or send audio; dictation hands it to the phone's speech service, which is outside the app. If Play review disagrees, declare Audio > Voice or sound recordings, collected, ephemeral, App functionality.

Shared: none. Service providers acting for the developer (the sign-in service, Firebase Cloud Messaging, the relay's host) do not count as sharing under Play's definitions. ML Kit's diagnostics go to Google under its own terms; Google's disclosure page says to declare them as collected, which the table does.

### Owner decision: content through the relay

The table declares messages and photos as collected and ephemeral. If the Connect tunnel is end-to-end encrypted to the machine (the relay cannot read it) and direct pairing moves to HTTPS only, those rows and the "No" on encryption can change. Until then the table above is the honest answer.

Direct pairing never involves the developer: everything goes to the user's own machine.

## Cross-check with the iPhone

The iPhone with Connect declares Contact Info (name, email address) and Identifiers (user ID, device ID), linked to the user, for App Functionality, not for tracking. The Android answers match for those. The rows for messages, photos and ML Kit diagnostics are Android additions; the iPhone uses no ML Kit, but the owner should mirror the messages and photos rows there if this reading is kept.
