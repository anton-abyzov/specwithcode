# SpecWithCode's Google OAuth client

Settings > Google account connects Gmail, Calendar and Drive with one click when the SpecWithCode build carries a Google OAuth client. This page is for whoever cuts releases.

## Two scope sets

The shared client that ships in the app asks only for scopes Google reviews without a CASA security audit. A person's own client (Settings > Google account > **Use your own OAuth client**) gets the full set. `googleAccountLogic.ts` holds both maps.

| Service (`GoogleService`) | Shared client                                               | Own client                    |
| ------------------------- | ----------------------------------------------------------- | ----------------------------- |
| `calendar`                | `calendar.readonly` (sensitive)                             | `calendar.readonly`           |
| `drive`                   | `drive.file` (non-sensitive): files picked in Google Picker | `drive.readonly` (restricted) |
| `gmailDrafts`             | `gmail.send` (sensitive): drafts kept in the app            | `gmail.compose` (restricted)  |
| `gmail`                   | not offered                                                 | `gmail.readonly` (restricted) |

Each saved account records the set it signed in with (`scopeSet`): an own client always signs in with the full set, the built-in client with the shared set. On the shared set, `gmailDrafts` stands alone: agents write a message with `studio_google_gmail_compose`, SpecWithCode keeps it in memory for two days, and `messages.send` runs only for the immutable copy the person chose **Send** for on the reply card. Nothing is saved in the mailbox. The own-client path is unchanged: drafts live in Gmail and Gmail read is required.

Accounts that connected through the built-in client before this change are narrowed when the service starts: they keep Calendar and sending approved mail, and Gmail read and Drive search show a note pointing to the own-client setup.

## How the flow works

1. The person picks services and clicks **Connect Google**.
2. The SpecWithCode service builds a Google authorization URL with PKCE (S256), a single-use state that expires after 15 minutes, `access_type=offline`, `openid`, `email` and the scopes of the client's set above.
3. Google's consent screen opens in the browser. Google sends the browser back to `http://127.0.0.1:<service port>/api/google/oauth/callback`. When the browser runs on another machine, the person pastes the address it landed on.
4. The service exchanges the code, keeps the refresh token in its secret store and never returns it or the client secret to any client.
5. No project can read anything until the person turns a service on for it.

Tokens never leave the machine running the SpecWithCode service.

## Google Picker (shared client Drive access)

`drive.file` only covers files the person hands to the app. **Choose Drive files** calls `googleAccount.drivePicker`, which returns a single-use path `/api/google/drive/picker?nonce=…` valid for ten minutes. That page holds a short-lived access token, the Picker browser key and the Cloud project number (the digits before the dash in the client ID) as the Picker app ID. Files picked there become readable through the normal Drive tools; nothing is posted back to the server. The path is kept out of request traces.

The Picker needs a browser API key from the same Cloud project, restricted to the **Google Picker API**. It is public by design, but it is still injected at build time instead of committed: set `STUDIO_GOOGLE_PICKER_API_KEY` in the repo `.env`, `release.env`, or the `STUDIO_GOOGLE_PICKER_API_KEY` repository variable for the release workflows. Without it the app builds and runs normally and **Choose Drive files** is hidden.

## Creating the client (once)

1. In Google Cloud Console, create or pick a project for SpecWithCode (production: `specweave-studio`).
2. Enable the Gmail API, Google Calendar API, Google Drive API and Google Picker API.
3. Google Auth Platform > Branding: app name `SpecWithCode`, support email, home page `https://spec-weave.com/studio/`, privacy policy `https://spec-weave.com/privacy/`, terms `https://spec-weave.com/terms/`.
4. Audience: External. Publish the app to **In production**. In Testing status Google expires refresh tokens after 7 days.
5. Data access: `calendar.readonly`, `drive.file`, `gmail.send`. Do not add `gmail.readonly`, `drive.readonly` or `gmail.compose`; they would need a CASA audit.
6. Clients > Create client > **Desktop app**, with **Use this client for an AI-powered agent** ticked. Copy the client ID and secret.
7. APIs & Services > Credentials > Create credentials > API key, restricted to the Google Picker API. This is `STUDIO_GOOGLE_PICKER_API_KEY`.

## Shipping it

Put the values in the repo `.env` of the machine that builds releases (or the build environment):

```
STUDIO_GOOGLE_OAUTH_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
STUDIO_GOOGLE_OAUTH_CLIENT_SECRET=GOCSPX-...
STUDIO_GOOGLE_PICKER_API_KEY=AIza...
```

For builds in GitHub Actions (`release-macos.yml`, `release-stage.yml` and `release-windows-linux.yml`), the OAuth pair are repository secrets and the Picker key is a repository variable, with the same names. The server build bakes them in (`apps/server/vite.config.ts`). The same variables set on a running service override the baked values, which is how to test a client without a rebuild. A build without the OAuth pair shows the "use your own OAuth client" form instead of the Connect button.

Google documents that an installed app's client secret cannot be kept secret, so shipping it in the app is expected; PKCE and the loopback redirect protect the authorization code. Do not commit the values to git anyway, since secret scanners flag them.

## Verification

`calendar.readonly` and `gmail.send` are sensitive, so the shared client needs Google's sensitive-scope verification (about ten business days by Google's estimate) and no CASA assessment. Until Google approves:

- People see "Google hasn't verified this app" and continue through **Advanced > Go to SpecWithCode**.
- At most 100 Google accounts can ever connect.

The submission needs the justifications per scope and an unlisted English demo video showing the consent screen with the app name, the client ID in the address bar, and each scope in use (Calendar read, a file picked in Google Picker, a reply sent after the Send click).

## Your own client

A person who wants agents to read mail or search all of Drive sets up their own client. The guided steps in Settings point to Google Cloud's Personal mode (`https://console.cloud.google.com/auth/overview/personal`): such a client works only for its owner's account and needs no verification, so no warning shows. They enable the three APIs, create a Desktop app client with the AI-agent box ticked, and upload its JSON file; the page reads `installed.client_id` and `installed.client_secret` and saves them through `googleAccount.configureClient`. Web application client files are refused.
