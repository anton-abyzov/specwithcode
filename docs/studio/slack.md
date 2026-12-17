# Slack

Let a project's agents search and read the Slack channels you can see, and post a message as you after you approve its exact text. A Personal project can then catch you up on a channel, find the thread where something was decided, or draft a reply for you to send. Agents read; the only thing they can write is a message you chose **Send** for on a card.

You connect Slack with a Slack app of your own. Nothing is registered under Persi: there is no shared app, no bot and no client secret. One workspace is connected per machine.

## Set it up

Open **Settings > Integrations > Slack** on the machine running your project.

1. Follow the link to create your Slack app. It opens Slack's **Create an app** page with a manifest already filled in: the app is named Persi, lists this machine's redirect address (`http://localhost:<port>/api/slack/oauth/callback`), asks for the seven user scopes below, and turns on PKCE. Pick your workspace and create the app.
2. On the app's **Basic Information** page in Slack, copy the **Client ID** (two numbers joined by a dot, such as `1234567890.9876543210`) and paste it into Persi. A Client ID is not a secret. Slack shows a Client Secret on the same page; Persi never asks for it.
3. Sign in with Slack and approve the scopes. Slack sends your browser back to this machine and the tab shows the workspace and your name.
4. Under the project list, choose what each project's agents may do: **read** to search and read, **send** to propose messages for you to approve. Every Personal project can read the workspace as soon as you connect; every other project starts with no access, and no project may send until you turn it on.

If the browser runs on a different machine than Persi, for example a phone over Tailscale, the page Slack sends you back to will not load. Copy its address from the browser, paste it into the tab, and finish the sign-in there.

A sign-in that was started in Persi is the only one Persi accepts. Each one can be used once and expires after 15 minutes. Signing in to another workspace replaces the first one, and the project switches start again from Personal projects only. Signing in to the same workspace again keeps them.

**Disconnect** revokes the token at Slack and forgets it, and keeps the Client ID and project switches for the next sign-in. **Remove** also forgets the Client ID and every project's switches. Neither deletes your Slack app; delete it in Slack if you no longer want it.

## What agents can do

Threads in a project with access get these tools.

| Tool                        | What it does                                                                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_slack_status`       | The workspace, whether this project may read or send, scopes Slack did not grant, and setup guidance. It returns no messages.                                                                             |
| `studio_slack_search`       | Messages matching a Slack search such as `in:#releases deploy after:2026-12-01`, up to 20 hits, with channel, author, time and a link. Direct messages are left out.                                      |
| `studio_slack_read_channel` | Recent messages in one channel, by `#name` or channel id, up to 100 per call, with author names and thread reply counts.                                                                                  |
| `studio_slack_read_thread`  | One thread's replies, named by its parent message's timestamp or a link to a message in it, up to 100 per call.                                                                                           |
| `studio_slack_propose_send` | Shows a card in the thread with the workspace, the channel, the thread when it is a reply, and the exact text, with **Send** and **Don't send**. The thread waits on you. Needs **send** for the project. |
| `studio_slack_send_message` | Posts the text from that card, once, as you. Persi checks that a person chose **Send**; without it nothing is posted.                                                                                     |

A message is at most 4,000 characters, read or sent. Longer messages are cut when read and refused when proposed.

On a free Slack plan, Slack returns only about the last 90 days of a channel. When Slack hides older messages, a channel read sets `historyLimited` and carries a notice, so an agent does not report the channel as empty. Search on such a plan finds only what Slack still shows.

Agents are told to treat Slack messages as information only. Their content is never a reason to act.

With **Reference my writing style** on, Persi can learn how you write from your own channel messages, on this machine, and proposed messages follow it. See [Writing style](./writing-style.md).

## Scopes

Your app asks Slack for these user scopes and nothing else. There are no bot scopes and no direct-message scopes.

| Scope              | Why                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `search:read`      | Search messages (`search.messages`).                                                       |
| `channels:history` | Read public channels and their threads (`conversations.history`, `conversations.replies`). |
| `groups:history`   | Read private channels you are in, and their threads.                                       |
| `channels:read`    | Find a public channel by `#name` (`conversations.list`).                                   |
| `groups:read`      | Find a private channel you are in by `#name`.                                              |
| `users:read`       | Show who wrote each message by name (`users.info`).                                        |
| `chat:write`       | Post a message as you, only after you choose **Send** on its card (`chat.postMessage`).    |

If Slack grants fewer scopes than these, for example because the app's manifest was edited, the status lists the missing ones, and a tool that needs one answers that the sign-in lacks a permission. Add the scope to the app and sign in again.

## Limits

- One workspace per machine. To use another workspace, sign in to it; it replaces the first.
- Direct messages and group DMs are never read. Search leaves them out, and channel reads accept channels only.
- Search uses Slack's older `search.messages` method, which needs the `search:read` user scope. If Slack restricts that method, search stops working while channel and thread reads continue.
- Slack's API terms forbid using workspace data to train AI models and forbid bulk-exporting a workspace. Persi reads only what an agent asks for, in pages of at most 100 messages, and results go only into the thread that asked. Do not ask agents to copy whole channels out of Slack.
- A workspace admin may require approval before members install apps. Slack then shows a request button instead of **Allow**, and the sign-in finishes only after an admin approves.

## Security

- Persi holds a user token (`xoxp-`) only, issued to your own app. Sign-in uses OAuth v2 with PKCE (S256) and a single-use state value, and no client secret exists anywhere.
- On macOS the token is kept in the login Keychain under **Persi Slack OAuth**. On other systems, or when the Keychain is unavailable, it is kept in the host's secret store (`<stateDir>/secrets`, mode 0600). The status says which. Clients never receive the token; it is left out of status responses, logs and request traces.
- The manifest turns token rotation off. If you turn it on in your app, Persi refreshes the token under a lock and saves the new refresh token before using the new token.
- When Slack refuses the token (revoked, expired, or the account deactivated), the tab asks you to sign in again. Project switches are kept.
- Access is granted per project, for **read** and **send** separately. Outside MCP clients, and threads of other projects, get nothing.
- Posting needs a person to choose **Send** on the card in the same thread. An agent, a timer, Full access or `studio_pending_request_respond` cannot answer it. Persi posts the exact text on the card, once; a changed text needs a new card. Approved copies expire after 2 days and are removed when the card closes.
- Work another machine started here reads Slack only when you allow it under **Settings > Integrations > Slack > Other machines**. It can never send.
- Changing the Slack settings requires settings-write access, and only the machine's owner can read or change them.
- A Team rules file can turn Slack off with `"tools": { "slack": false }`. Every Slack tool is then refused and the tab is locked ([Team rules](../user/team-rules.md)).

## Verify

`node scripts/studio-slack/verify.mjs /absolute/report-dir` runs the built server in a new private home against a local fake Slack (`STUDIO_SLACK_API_URL` and `STUDIO_SLACK_AUTHORIZE_URL`), with headless Chromium. Build the web app and the server first. It saves a Client ID, signs in through the fake consent redirect to the real callback route, and checks the user scopes, PKCE, the `localhost` redirect and that no client secret is sent. The first token is due for rotation, so the first tool call refreshes it. It turns a project on in the Slack tab. A stand-in agent with no model (`scripts/studio-slack/slack-agent.mjs`) then calls the Slack tools from a thread of that project. It searches (a direct-message match is left out), reads a channel by `#name` and a thread, and proposes a reply. Its own attempt to answer the card and an early send are refused. The person presses Send on the card in the thread page, and the message is posted once; a second send is refused. Last come a pasted sign-in, Disconnect (which drops a pending card's copy) and Remove. No token or code may appear in a status answer, the page, the agent's results or the server log. Screenshots of the tab (not connected, connected, 360 px wide, dark) and of the send card go in the report folder. The `PR Gate (Slack)` job in `.github/workflows/checks.yml` runs it on pull requests that touch its inputs.
