# Releasing on Google Play

What the repository already does, and what only the owner can do. Nothing in this repository uploads to Google Play.

## Build 1.0.0

```sh
cd apps/android
./gradlew :app:bundleRelease -PswcVersionName=1.0.0 -PswcVersionCode=5
# app/build/outputs/bundle/release/app-release.aab, mapping in app/build/outputs/mapping/release/mapping.txt
```

`SWC_VERSION_NAME` and `SWC_VERSION_CODE` in the environment work too. Without them a build keeps 0.2.2 (4). Play refuses a version code it has seen, so every upload needs a higher one; the last uploaded code is the one to beat, not the one in this file.

The bundle is signed with the upload key when the signing properties file exists (README > Release builds). Check it before uploading:

```sh
jarsigner -verify -verbose:summary app/build/outputs/bundle/release/app-release.aab   # "jar verified."
```

CI (`.github/workflows/android.yml`) builds an unsigned bundle on every run and never uploads. A signed one comes only from the `release-bundle` job: a manual run on `main` (Actions > Android > Run workflow, with `version_name` 1.0.0 and `version_code` 5) in the `android-release` environment. That job fails if the environment lacks a secret or the bundle comes out unsigned, and leaves `app-release.aab` in the `android-release-bundle` artifact.

The secrets belong to the `android-release` environment, not the repository, so a workflow changed on a branch or a pull request cannot read them:

| Environment secret | Value |
| --- | --- |
| `ANDROID_UPLOAD_KEYSTORE_BASE64` | `base64 < upload.jks` (one line) |
| `ANDROID_UPLOAD_STORE_PASSWORD` | the keystore password |
| `ANDROID_UPLOAD_KEY_ALIAS` | the key alias |
| `ANDROID_UPLOAD_KEY_PASSWORD` | the key password |

## Listing

Everything to paste is in `apps/android/play/`:

| Play Console field | File |
| --- | --- |
| App name | `listing/en-US/title.txt` |
| Short description | `listing/en-US/short_description.txt` |
| Full description | `listing/en-US/full_description.txt` |
| Release notes (1.0.0) | `listing/en-US/release_notes/1.0.0.txt` |
| Phone screenshots | `listing/en-US/images/phoneScreenshots/` |
| 7-inch tablet screenshots | `listing/en-US/images/sevenInchScreenshots/` |
| 10-inch tablet screenshots | `listing/en-US/images/tenInchScreenshots/` |
| Feature graphic | `listing/en-US/images/featureGraphic.png` |
| App icon (512 x 512) | `listing/en-US/images/icon.png` |
| Data safety | `data-safety.md` |

Screenshots come from the built-in sample data on an emulator (headless is fine): `ANDROID_SERIAL=emulator-5554 play/screenshots.sh` runs the `PlayScreenshots` instrumented test at phone (1080 x 2400), 7-inch (1200 x 1920) and 10-inch (1600 x 2560) sizes with a 9:41 demo status bar. `python3 play/feature-graphic.py` (Pillow) draws the feature graphic and store icon from the launcher icon and the brand tile colours. Screenshots and the feature graphic are 24-bit PNG without alpha and the icon an opaque 32-bit PNG, within Play's limits (each side 320 to 3840 px, tablets at least 1080 px). The folder names follow the Play publishing API layout, so a later upload tool can read them as they are.

## Only the owner can do these

1. **Play Console.** Sign in to the developer account, create the app (package `com.specwithcode.android`, free, category Productivity), and complete the account checks Play asks for.
2. **Signing.** Enrol in Play App Signing and create or register the upload key. Keep the keystore and passwords outside the repository (`~/.config/specwithcode/`) and write the signing properties file. For signed CI bundles, create the `android-release` environment (Settings > Environments) with deployment branches limited to `main` and yourself as required reviewer, and add the four secrets above to it.
3. **Firebase for push.** Create the Firebase project, add the Android app `com.specwithcode.android`, and keep `google-services.json` at `~/.config/specwithcode/specwithcode-android-google-services.json` for release builds (it never goes in the repository). Give the relay a service account of the same project as `FCM_SERVICE_ACCOUNT`. Without this, release builds have no push. Real push delivery to a phone has not been tested yet.
4. **Data safety form.** Fill it in from `play/data-safety.md` and pick the answer for content passing through the relay (that file's "Owner decision").
5. **Account deletion URL.** Play requires a web page where a user can ask for their SpecWithCode Connect account to be deleted without the app. None exists yet. It must name SpecWithCode as on the listing, let the user request deletion (a form, a link or a support email) and say what is deleted: the relay unlinks the account's machines, deletes their tunnels, phones and push registrations, then the account. Publish it on spec-weave.com (or as a section of https://spec-weave.com/privacy with an anchor) and enter it in App content > Data safety.
6. **Privacy policy.** Enter https://spec-weave.com/privacy and make sure it has an Android section that matches `data-safety.md` (account, relay, push).
7. **App access for review.** Add review instructions: the sample data (Explore with sample data on the welcome screen) needs no account; for Connect, provide a demo account linked to a machine that stays online during review.
8. **Content rating, target audience and ads.** Answer the questionnaires: no ads, not for children.
9. **Upload and submit.** Upload `app-release.aab` (1.0.0, code 5 or higher) to a testing track first, then production, and send it for review.
