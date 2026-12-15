# Persi and project conversations

Persi keeps the personal assistant's conversation separate from project chats.
Mentioning a project does not ask Persi to post into it. Discussion stays in Persi;
requested status, feedback and reports use read tools. Requests to start, change,
stop or steer project work go through `studio_project_route`.

Routing requires `userAsked`, a quote from the user's original request or their
reply that started the current turn. The current turn must also originate from a
user message. An agent-triggered notification cannot replay an old user request.
Quote matching checks provenance, not semantic intent; Persi's instructions decide
whether the user requested action.

Generic agent text, forwarded-message and attachment sends cannot cross into or
out of a personal project. The same boundary covers thread creation, queued-message
edits, scheduled work and bulk controls. Schedule reads omit webhook URLs that
would let another project's agent trigger a personal routine. The server checks
before dispatch or attachment claiming. Persi uses explicit routing for outgoing work and reads a project's
threads when asked for a report. Code-project coordination, same-project workers
and external clients without an agent thread retain their existing permissions.
Existing conversation history is preserved.

## Continue on another machine

Only the owner can copy a personal conversation. Turn on Persi in **Settings > Persi**
on both machines and link them to the same account. Keep both online and open
them through Persi Connect on an approved device. Wait for any running or queued
turns to finish. A machine pairing alone cannot authorize the copy.

On desktop or web, open the machine control in the main conversation or a topic.
A topic also offers **Continue on…** in its menu. On iPhone, choose
**Continue on another machine…** from the conversation menu. Pick a machine
and review the message and attachment counts before confirming. Replies may
quote private information from mail, calendars or other connected accounts.

Persi opens a separate topic and waits for you to send a message. The original
conversation and scheduled routines stay where they were. Once the copy opens,
you can keep using it while the original machine is offline. Later messages
stay in the conversation where you send them.

- The copy includes your messages, Persi’s replies and supported attachments.
  Automated updates and tool activity stay behind. The transfer allows up to
  4,000 messages and 64 sent attachments within a 24 MiB encoded size limit.
  If the conversation exceeds a limit, start a topic with a shorter excerpt.
- A link or path to a file could open a different file on another machine.
  Persi stops the copy if it finds one, including in an image or code span.
  Start a new topic with the text you need and attach the files directly.
  Ordinary web links and the names of files you attached stay in the conversation.
- Your draft stays editable. Desktop and web include it in the same approved
  transfer. The draft can include up to 40 attachments totaling 25 MiB, with
  a separate 40 MiB limit for the encoded draft. On iPhone, drafts can include photos.
  Remove local file references and reattach missing files before copying.
  If the connection drops during confirmation, retry the same copy to open
  the topic without overwriting a newer draft.
- The destination uses its own model, shared memory, permissions and connected
  accounts. Local folders, memory marked local only, sign-ins, pending
  approvals and provider sessions stay on the original machine. Project handoff
  and agent tools cannot start this copy.

## Verification

Focused regression tests exercise the routing toolkit, current-turn provenance,
text and attachment rejection, same-project delivery and cross-project reads.

This fixture does not bind a coordinator through provider admission, so its main
project conversations show their empty state. Browser evidence covers scoped
transcript reads and project-view switching, not a live conversation's rendered
history. Toolkit tests prove the server refusal paths. Neither proves
natural-language intent classification or acceptance in an installed release.
