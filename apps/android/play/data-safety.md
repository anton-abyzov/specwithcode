# Google Play data safety answers

Answers for Play Console > App content > Data safety, derived from this app's code (version 1.0.0). The iPhone answers in `apps/ios/docs/app-store.md` (App Privacy, with Connect) were only a cross-check; where they differ, the code here wins. Re-check this sheet when the app gains a network call, an SDK or a permission.

## What the app talks to

| Destination | When | What goes there | Code |
| --- | --- | --- | --- |
| The user's own machines (SpecWithCode desktop) | Always, after pairing or Connect sign-in | Messages, pictures, dictated text, approvals, thread actions, pairing token | `transport/.../MachineHttp.kt`, `RpcSocket.kt` |
| SpecWithCode Connect relay (`relay.spec-weave.com`) | Only when signed in to Connect | Phone registration (below), account deletion; when a machine is reached through Connect, the traffic to that machine passes through the relay | `transport/.../RelayClient.kt`, `sync/.../LivePush.kt` |
| The Connect sign-in service (Clerk frontend API, in a Custom Tab) | Only when signing in to Connect | OAuth sign-in (Google by default); the app keeps the session id and the account's primary email | `app/.../connect/ClerkConnectAccount.kt` |
| Firebase Cloud Messaging | Only in a build with the owner's Firebase config, and only after sign-in | Firebase installation and the FCM token | `app/.../push/FirebasePush.kt` |

There are no ads, analytics, crash reporting or tracking SDKs. ML Kit barcode scanning runs on the device (bundled model) to read pairing QR codes; CameraX frames never leave the phone. Dictation uses Android's speech recognizer and prefers the on-device one (`AndroidSpeechEngine.kt`); the app sends only the resulting text, as part of a message.

The phone registration (`ConnectDeviceRegistration`) sends: a random device id made by the app, the device label and model (`Build.MODEL`, `Build.MANUFACTURER`), the Android API level, the app version, the package name, the FCM token when there is one, and the notification preferences.

## Answers

**Does your app collect or share any of the required user data types?** Yes.

**Is all of the user data collected by your app encrypted in transit?** Yes. The relay and sign-in service are HTTPS only. Connections to the user's own machines on a private network can be plain HTTP (`network_security_config.xml` allows cleartext for local and private addresses); that traffic never reaches the developer, so it is not collection, but say "Yes" only if the owner agrees with that reading.

**Do you provide a way for users to request that their data is deleted?** Yes: Settings > Account > Delete account in the app (`DELETE /v1/client/account`), plus the web URL in the release checklist.

### Data types

| Category | Type | Collected | Shared | Optional | Processed ephemerally | Purpose |
| --- | --- | --- | --- | --- | --- | --- |
| Personal info | Email address | Yes | No | Yes (only with a Connect account) | No | Account management, App functionality |
| Personal info | Name | Yes | No | Yes | No | Account management (the sign-in service keeps the Google or GitHub profile name) |
| Personal info | User IDs | Yes | No | Yes | No | Account management, App functionality |
| Device or other IDs | Device or other IDs | Yes | No | Yes | No | App functionality (random Connect device id, FCM token) |
| App activity | Other user-generated content | Owner decision, see below | No | Yes | Yes | App functionality |
| Photos and videos | Photos | Owner decision, see below | No | Yes | Yes | App functionality |

Not collected: location, financial info, health, contacts, calendar, SMS or call logs, files and docs, audio (only transcribed text leaves the phone), web history, app info and performance (no crash or diagnostics SDK), installed apps.

Shared: none. Service providers acting for the developer (the sign-in service, Firebase Cloud Messaging, the relay's host) do not count as sharing under Play's definitions.

### Owner decision: content through the relay

When a machine is reached through Connect, messages and pictures for that machine pass through the relay on their way. The relay does not store them, but unless the tunnel is end-to-end encrypted to the machine, Play counts this as collection, processed ephemerally. Pick one:

1. The relay only forwards and keeps nothing: declare "Other user-generated content" and "Photos" as collected, processed ephemerally, not shared, optional, for App functionality. This is the safe answer and the one this sheet recommends.
2. The tunnel is end-to-end encrypted to the machine (the relay cannot read it): those two rows are not collected.

Direct pairing (no Connect) never involves the developer: everything goes to the user's own machine.

## Cross-check with the iPhone

The iPhone with Connect declares Contact Info (name, email address) and Identifiers (user ID, device ID), linked to the user, for App Functionality, not for tracking. The Android answers match for those; the relay content rows above are an Android-sheet addition the owner should mirror on iPhone if option 1 is chosen.
