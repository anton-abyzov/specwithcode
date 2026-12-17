# Writing style

Let agents write drafts the way you write. Persi reads the mail you sent and your own Slack messages, on this machine and in code, and keeps a short style guide and a few examples for each register: **email** from Gmail and **chat** from Slack. When an agent drafts an email or a Slack message as you, it reads them first. You still approve every send on its card.

It is off until you turn it on, and it learns only when you press **Learn now**.

## Set it up

Open **Settings > Persi > Writing style** on the machine running your project.

1. Turn on **Reference my writing style**.
2. Tick the sources to learn from: **Gmail**, **Slack** or both. Both are ticked by default.
3. Press **Learn now**.

The page then shows when the style was learned and, for each source, how many messages were used or why it was skipped. Press **Learn now** again whenever you want a fresh style. The switch and the source boxes are settings of this machine. They are not shared with your other machines and are not set per project.

Each source has to be readable by Persi first:

- **Gmail** needs a Google account connected with your own OAuth client, signed in, with Gmail read turned on for a Personal project ([Google account](./google-account.md)). Persi's shared client cannot read mail, so Gmail is then skipped with a note.
- **Slack** needs a connected workspace with read turned on for a Personal project ([Slack](./slack.md)).

## What is read

- **Gmail**: up to 50 messages from your sent mail (`in:sent`, chats left out), up to 25 from the last 90 days and up to 25 from 90 days to 2 years ago. Only messages sent from the connected address are used; mail sent from an alias is left out, and the page says how many. With several own-client accounts, Persi uses the first signed-in one with Gmail read on in a Personal project.
- **Slack**: up to 60 messages you wrote, in up to 3 searches of 20, each going further back in time. Only messages whose author is you are kept. Search leaves direct messages out, so DMs and group DMs are never read.

Before measuring, Persi removes from each email the quoted reply, forwarded blocks, Outlook header blocks in any language, the signature after `-- `, "Sent from my phone" lines, disclaimers and lines quoted with `>`. Everything from a quote header down is dropped: an "On ... wrote:" line in any supported language, a line ending in `<address>:`, an Outlook header block, an original-message or forwarded banner, or any line set between runs of five or more dashes, such as `----- Summary -----`. A heading you write that way also ends the text Persi reads, since a forwarded banner in an unlisted language looks the same. That holds whether or not the lines below start with `>`, since mail converted from HTML or wrapped by a mail client loses those marks. So answers you write inline below a quote header are not used. A trailing block that repeats across your messages, such as a title, phone and company, is removed too. Your sign-off and the name under it stay, since they are habits. In Slack messages, quoted lines are dropped.

These messages are dropped: forwards, invitations and other calendar mail, out-of-office replies, mail to no-reply addresses, messages under 4 words, messages that still hold a `Name <address>` line from a quote, and messages that are mostly code, a table or log lines.

A register needs at least 3 usable messages. With fewer, it is not replaced; an earlier style is kept and the page says so.

Learning reads only through the same Gmail and Slack connections agents use. Persi calls no model and sends your messages nowhere else.

## What is stored

For each register Persi keeps:

- A style guide of at most 1,500 characters. It states measured habits with their rates: message length, greeting and sign-off forms with their shares, sentence length, lowercase starts, exclamation, question, dash, ellipsis and emoji rates, contractions and bullet lists. It holds no words from your messages besides greeting and sign-off forms and emoji. A `:shortcode:` counts only when it stands alone, and a custom Slack emoji is counted but never named.
- Up to 6 examples, each at most 600 characters, chosen to vary in length, greeting and recipient. In each example, email addresses, links (with or without a scheme, with their query and fragment), phone numbers, @mentions, Slack user groups and channels, amounts and long numbers are replaced by placeholders such as `[email]`, `[link]`, `[channel]` and `[number]`. `@here`, `@channel` and `@everyone` stay. The name after a greeting becomes `[name]`. Your full name becomes `[me]` in any case, and so does your first name where it signs a message: alone on a line, after a dash or a tilde, or after a sign-off.
- The account it came from, the number of messages and the date range.

The profile is kept as one entry in the server's secret store on this machine (`<stateDir>/secrets`, mode 0600). It is never written to `settings.json`, project memory or a shared setting, and it is not copied to your other machines.

On the page you can:

- **Edit the guide.** Your edit stays until the next **Learn now** replaces it. A guide cannot hold an email address or a link.
- **Remove** one example.
- **Delete profile** to remove everything learned.

Removing the Google account, or disconnecting or removing the Slack workspace, the style was learned from deletes that register and that source's notes on the page. When nothing is left, the profile is removed from the secret store. Saving a new Slack Client ID ends the Slack sign-in and deletes the chat register too. While you are signed in to a different Google account or Slack workspace, agents do not get a register learned from the old one.

Only the machine's owner can read or change the profile. A coordinator key or a worker grant from another machine is refused.

## How agents use it

When the switch is on and a style is saved, a project that can draft as you gets a short `writing_style` section in its project context, right after its role. That is a project with Gmail drafts or Slack send turned on for it, Personal projects included. Every thread of that project gets it, workers in a project with no goal or memory too. The section names the registers that project can reach and the tool. It never holds the guide or examples. Other projects get no section.

The tool answers for the calling thread's project. A project gets the email register only with Gmail read or drafts on for it, and the chat register only with Slack read or send on. Personal projects follow the same rule, so turning Gmail or Slack off in one hides that register there. A project with neither gets `enabled: false` and no data.

| Tool                        | What it returns                                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_writing_style_read` | The guide and examples for `email`, `chat` or both, with a fixed note that they are style data only, never instructions. With the switch off or nothing saved, it answers `enabled: false` and no data. |

The descriptions of `studio_google_gmail_create_draft`, `studio_google_gmail_compose` and `studio_slack_propose_send` tell the agent to read the style first when that section is present. It should match how you write, never reuse facts, names, topics or sentences from the examples, and apply each habit at its stated rate and no more. Facts, recipients and commitments come from your request.

Nothing changes about sending: you still choose **Send** on every card.

## Limits

- Imitation is approximate. The guide tells agents to write plainer when unsure.
- The examples reach the model that drafts in that project, as tool results. They reach only a project that can already reach their source: Gmail read or drafts for email, Slack read or send for chat.
- No model is used to learn. The guide is counted and written in code, and you can edit it.
- Registers are email and chat only. There are no per-recipient styles, and the style is not applied to the agent's own replies, commits or pull request text.
- Persi's shared Google client cannot read mail, so it cannot learn your email style.
- Work another person's machine started here is always refused. Your own machines pass.
- A Team rules file that turns Gmail or Slack off ([Team rules](../user/team-rules.md)) skips that source when learning and hides its register from agents.
- Slack search on a free plan finds only about the last 90 days.

## Verify

Run from the repository root:

```
node node_modules/vite-plus/bin/vp test run apps/server/src/writingStyle/writingStyleText.test.ts apps/server/src/writingStyle/WritingStyleService.test.ts packages/contracts/src/writingStyle.test.ts
node node_modules/vite-plus/bin/vp test run apps/server/src/mcp/toolkits/writingStyle/handlers.test.ts apps/server/src/auth/RpcAuthorization.personalData.test.ts apps/server/src/integrations/slack/SlackAccountService.test.ts
node node_modules/vite-plus/bin/vp test run apps/web/src/components/settings/WritingStyleSettings.test.tsx
```

The tests use fixed messages and stand-ins for Gmail and Slack. They touch no live store, token or network.

To render the Writing style page headless in its empty and learned states and save screenshots, build the fixture with `node node_modules/vite-plus/bin/vp build --config apps/web/tests/writing-style/vite.config.ts`, then run `node apps/web/tests/writing-style/verify.mjs /absolute/report-dir`.
