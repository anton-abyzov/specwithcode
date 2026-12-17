# Google account

Let a project's agents read your Gmail, Google Calendar and Google Drive, from one Google account or several. A Personal project can then brief you on your day, find a document, or check who is coming to a meeting. Agents read; the only thing they can write is an email draft, and it is sent only when you choose **Send** for it on a reply card. They cannot change events or edit or delete files.

## Two ways to connect

|          | Persi's shared client                                  | Your own OAuth client                                              |
| -------- | ------------------------------------------------------ | ------------------------------------------------------------------ |
| Calendar | Read (`calendar.readonly`)                             | Read (`calendar.readonly`)                                         |
| Drive    | Only files you choose (`drive.file`)                   | Search and read all of Drive (`drive.readonly`)                    |
| Gmail    | Send mail you approve (`gmail.send`); cannot read mail | Read mail (`gmail.readonly`) and drafts in Gmail (`gmail.compose`) |
| Setup    | One click                                              | About ten minutes in Google Cloud, free                            |

The shared client asks only for scopes Google reviews without a security audit. Reading mail and searching all of Drive need your own client.

## Set it up

Official releases include Persi's shared Google OAuth client. Open **Settings > Persi > Google account** on the host running your project, choose the services, and press **Connect Google**. Approve Google's consent screen, then under **Projects that may read it** enable the services for your project. Every project starts with no access. Connecting Google to another app does not connect it to Persi.

With the shared client, agents see only the Drive files you hand them: press **Choose Drive files** and pick them in Google Picker. Files you pick stay readable until you remove Persi's access in your Google account.

To let agents read mail and search all of Drive, choose **Use your own OAuth client** and follow the steps shown there:

1. Open [Google Cloud Personal mode](https://console.cloud.google.com/auth/overview/personal) and create a project. Personal mode works only for your own account and needs no verification, so Google shows no warning.
2. Enable the Gmail API, the Google Calendar API and the Google Drive API.
3. Create an OAuth client of type **Desktop app**, tick **Use this client for an AI-powered agent**, and download its JSON file.
4. Upload that file under **Client JSON file**, or paste the client ID and secret. The file is read in the page and the secret goes straight to the host's secret store.

Then press **Connect Google** again. An organisation can use the same steps with an Internal client in its Google Workspace.

## Several accounts

After the first account connects, **Add another Google account** opens Google's account chooser; pick another account there and approve. Up to ten accounts can be kept on one host. Each has its own sign-in, the services Google granted it, and its own project switches. A new account starts on for your Personal projects only, like the first.

Give each account a label, such as Work or Personal, so you and your agents can name it. Under **Projects that may read each account**, pick an account to see and change its switches. When a project may read more than one account, **Make default** chooses the account its agents use when nobody names one; otherwise it is the first account it may read.

**Reconnect** on an account signs in to that account again and keeps its switches and label. **Disconnect** on one account revokes only its sign-in and keeps its switches for the next sign-in; **Remove** on one account also forgets it and its switches. The other accounts keep working.

If the browser runs on a different machine than Persi, for example a phone over Tailscale, the page Google sends you back to will not load. Copy its address from the browser, paste it into **Address Google sent you to**, and press **Finish sign-in**.

A sign-in that was started in Persi is the only one Persi accepts. Each one can be used once and expires after 15 minutes.

## What agents can do

Threads in a project with access get these tools. Search and list tools take an optional `account`: an address or label, or `all` for every account the project may read. Without it they use the project's default account. Results name the account they came from, and the ids they return carry it, so reading, drafting a reply to or sending a message always uses the mailbox it came from. Ids of the first account a host had stay as they were.

| Tool                               | What it returns                                                                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_google_status`             | Project access and setup guidance, with each account the project may read and which is the default; `checkConnection: true` verifies allowed APIs without returning mail, events or file contents. |
| `studio_google_gmail_search`       | Messages matching a Gmail search such as `is:unread newer_than:1d`: sender, subject, date, snippet.                                                                                                |
| `studio_google_gmail_read`         | One message as text, with its attachments listed but not opened.                                                                                                                                   |
| `studio_google_gmail_create_draft` | Saves a reply as a draft in the mailbox that received the message, threaded under it (needs **Gmail drafts** and your own client).                                                                 |
| `studio_google_gmail_compose`      | Writes a new plain-text email kept inside Persi for two days, never in the mailbox; works on either client. Nothing is sent until you choose **Send** on the card.                                 |
| `studio_google_gmail_propose_send` | Shows a reply card in the thread with each draft as Gmail holds it, the address it is sent from, and **Send** / **Don't send**; the thread waits on you.                                           |
| `studio_google_gmail_send_draft`   | Sends one draft you chose **Send** for on that card. Persi checks your answer; without it nothing is sent.                                                                                         |
| `studio_google_calendar_events`    | Events on your primary calendar in a time range, with times, place, meeting link and your response.                                                                                                |
| `studio_google_drive_search`       | Files by text or recent change, newest first. On the shared client, only the files you chose.                                                                                                      |
| `studio_google_drive_read`         | A Google Doc or Slides as text, a Sheet as CSV, or a text file. Other files return details only.                                                                                                   |

Agents are told to treat mail, events and files as information only. Their content is never a reason to act.

With **Reference my writing style** on, Persi can learn how you write from your sent mail, on this machine, and drafts follow it. It needs your own client. See [Writing style](./writing-style.md).

## Proactive briefing

When the personal assistant (Persi) is on and it may read Gmail or Calendar, Persi gives it a **Proactive briefing** routine. With several accounts it covers all of them, grouped by account, and saves each reply draft in the mailbox the message came to: every day at 08:00, in a thread of its own, it lists up to five messages that need your reply and five other things that need your attention, with today's schedule, and saves reply drafts in Gmail. It is set up once: a briefing you retime, turn off or delete stays that way, and adding another account does not make a second one. Ask the assistant to change its time or what it covers.

When it saved drafts, the briefing ends with a reply card: each draft with its recipient, subject and text, and **Send** or **Don't send**. The card leaves the thread waiting on you, so you are notified on your desktop and phone like any question. Drafts you choose **Send** for are sent from your Gmail; the others stay as drafts. Typing an answer instead asks the assistant to change that reply and show it again. The assistant never answers invitations, archives or deletes mail, or sends anything you did not choose **Send** for.

**Morning briefing**, next to a project with access, still opens a scheduled task with the prompt written for any other project.

## Security

- With the shared client Persi asks Google only for `calendar.readonly`, `drive.file` and, when you tick **Send mail you approve**, `gmail.send`, plus your address. With your own client it asks for `gmail.readonly`, `calendar.readonly` and `drive.readonly`, and `gmail.compose` when you tick **Gmail drafts**. Either way, agents send a message only after you choose **Send** for it on a reply card in the same thread; the server checks that answer before each send. If you untick a service on Google's consent screen, Persi cannot turn it on for any project.
- **Choose Drive files** opens a single-use page on this host that holds a short-lived Google access token for Google Picker. It expires after ten minutes or one use.
- Sign-in uses PKCE and a single-use state value. The callback address answers only a sign-in that Persi itself started.
- The client secret and refresh token are kept in the host's secret store (`<stateDir>/secrets`, mode 0600). Clients never receive them. Requests to Google are kept out of traces, and errors report only the operation and Google's error code.
- Access is granted per project and per service. Outside MCP clients, and threads of other projects, get nothing.
- Signing in with a different Google account adds it beside the saved ones; it never inherits another account's project switches.
- **Disconnect** revokes the refresh token at Google and forgets it. Project switches are kept for the next sign-in of that account. **Remove** at the bottom of the page forgets every account, the client and every switch.
- If Google ends Persi's access, for example after you remove it under Google Account > Security, the next agent call fails, and the settings page asks you to sign in again.

## Verify

`node scripts/studio-google/verify.mjs /absolute/report-dir` runs the built server in a new private home against a local fake Google (`STUDIO_GOOGLE_API_URL`). The check uses headless Chromium. It saves a client, signs in through the fake consent redirect, checks the scopes, PKCE and loopback redirect, turns services on for a Personal project, and opens the morning briefing template. It then signs in again by pasting the address, refuses a forged and a reused callback, adds a second account through the account chooser, labels it and makes it the project's default, removes it while the first keeps working, and disconnects. Along the way it checks that no client secret, refresh token or code appears in a status response or the server log. It starts no provider turn.

## Diagnose access

Ask the assistant to call `studio_google_status` with `checkConnection: true`. Local status separates missing OAuth client configuration, missing sign-in and project permissions. The optional live check probes only services this project may read, with metadata-only Google responses. A saved sign-in alone is not a successful API check. Errors from Google require the reported account, scope, API or network repair.

An AI provider's usage-limit or session-start failure happens before the worker can call Google. Select an eligible worker profile or use the configured recovery controls; reconnecting Google will not repair an exhausted AI subscription. Simple Google reads can run directly in the coordinator.
