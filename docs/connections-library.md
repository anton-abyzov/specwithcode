# Connections library

In Settings, search for **MCP connections** and select the machine at the top of the page. Under **Your servers**, each row names the tools that have that server. **Refresh configurations** reads their files again. **Built into Persi** lists tools that come with the app.

## Check sign-in

For a server with a web address, select **Check sign-in** on its row. If you're in **Popular servers**, choose **Manage** to find that row. Each supported tool starts at **Not checked**. Adding a server saves its configuration. Each tool signs in separately.

Persi asks Claude Code and Codex about that server only. Choose **Sign in** beside the tool that needs it. Persi brings its sign-in card into view. When **Approval link ready** appears, check the highlighted address and choose **Open link** to approve access in your browser. If you scroll away, **Show link** beside the tool takes you back to the same card. Follow the card’s instructions if the browser cannot return to the machine.

Open **Sign in once** on a web server’s row to see the same steps as after a guided add. Use **Copy** for the command with the name you gave the server. Run it on the machine named in the step.

| Tool        | How to sign in                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code | Run `claude mcp login <name> --no-browser` in a terminal.                                                                                        |
| Codex       | Run `codex mcp login <name>` in a terminal.                                                                                                      |
| Gemini CLI  | Type `/mcp auth <name>` in Gemini CLI.                                                                                                           |
| Copilot CLI | Follow the prompt the first time a thread uses the server. If an earlier attempt failed, see the reason beside Copilot and select **Try again**. |
| OpenCode    | Run `opencode mcp auth <name>` in a terminal.                                                                                                    |

Turn on a disabled entry before checking it. Programs that run on the machine have no web sign-in step.

**Turn off**, **Turn on** and **Remove** in the list apply to all eligible tools with one review and an Undo per tool. To manage one tool, open **Compare by AI tool** and select its status. You can also check sign-in across servers there. **Back to server list** keeps your search and filters.

## Finding a server

- **Search** matches server names, plugin names and folder names.
- **Show tools**: picking a tool narrows the table to that tool; picking more compares them; **All** shows every tool. Rows with no declaration in the shown tools drop out.
- **Show tools** chips show how many servers each tool has enabled (the green dot). **Show servers**: Enabled, Disabled, Partly set up (declared in one shown tool and absent from another) and, when present, Invalid. Every chip explains itself on hover. **Clear filters** resets all three.
- Rows are sorted enabled-first within each group (your connections, from plugins, only in one folder). Group headers collapse.
- **Compact** (default) shows one status mark per cell; hovering or focusing it says what the state means, where it is declared and any note. A legend above the table names each mark. **Detailed** prints the status, scope, transport, notes and quick actions in each cell.

Select a status for that tool's source, transport, other declarations, access owner and actions; select a server name for the row's details, including the computer-use permission note. **Copy location** copies the file and key (for example `~/.codex/config.toml [mcp_servers.posthog]`), never the command, URL or secrets, which the machine does not send to the browser.

Open a project's **Environment** to include its registered checkout's configuration. User declarations are shared across projects; project and private-project declarations can override them. Existing **Persi-managed connections** retain their own per-project tool grants.

## What the states mean

- **Enabled**: a supported command or URL is declared and turned on. This does not establish sign-in, project trust, native policy, or session access.
- **Disabled**: an explicit disable was found in the inspected configuration.
- **Invalid declaration**: the entry has no supported transport or has an invalid structure.
- **Not set up**: no matching declaration was found in the inspected sources (a dash). **Can add** (a dashed +) means another tool's portable, enabled entry can be copied here; selecting it starts the reviewed copy. **Unknown** replaces Not set up when a source could not be read or the inventory was truncated.

Offline, denied, loading and failed scans are shown separately from an empty inventory. Partial scans retain an incomplete-results notice. Matching names across clients are a comparison aid; they do not prove identical servers or accounts.

## Sources and boundaries

The execution host reads Codex's `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`) and Claude's user `.claude.json` (respecting `CLAUDE_CONFIG_DIR`). It also reads the MCP servers of enabled plugins: Codex plugins listed under `[plugins]` (the newest cached version under `$CODEX_HOME/plugins/cache`, its `.mcp.json` and `.app.json` connectors), and Claude Code plugins enabled in `settings.json` and installed under `~/.claude/plugins`. Outside project context every Claude Code local-scope entry (`projects.<folder>.mcpServers` in `.claude.json`) is listed with the folder's base name only; Claude Code loads such an entry only when it runs in that folder. In project context it reads the registered root's `.codex/config.toml`, `.mcp.json`, the exact folder entry in Claude's user file, and Claude user/project/local settings for explicit disables.

Rows are grouped as your connections, servers that come with plugins, and servers Claude Code loads only in one folder ("Only in one folder (Claude Code)", each row reading "Claude Code, only in <folder>"). Folder entries carry the folder's base name, the server name and the transport, never headers, environment values, arguments or full paths. Reading another machine's inventory needs `filesystem:read` on that machine; agents' connection tools list only Persi project connections and never these entries. Other AI tools get a column once their user file exists: Claude Desktop, Gemini CLI, Copilot CLI (`~/.copilot/mcp-config.json`), Cursor, OpenCode and Windsurf.

## When a thread can use a server

- **Antigravity** loads your servers into new chat sessions alongside Persi’s built-in tools. New entries go in `~/.gemini/config/mcp_config.json`. The older `~/.gemini/antigravity/mcp_config.json` still works for names missing from the current file. A disabled entry in the current file also takes precedence. Turn off **Load my Antigravity MCP servers** in **Settings > Providers > Antigravity** to exclude both files for that instance. Sign-in, availability checks and text generation keep their separate profile.
- **Cursor** keeps user servers from `~/.cursor/mcp.json` and project servers across turns. The Cursor SDK decides which servers it can run.
- **Gemini CLI** hides MCP servers in untrusted folders. Persi grants trust to the Gemini chat process in the project root you added, unless you explicitly denied trust. It leaves your trust file alone. Outside Persi, check the folder with Gemini CLI.
- **Copilot CLI** can disable a server in `~/.copilot/settings.json` even after you add it. Select **Enable** in the server list or after saving the new server. Review `copilot mcp enable <name>` and select **Save** to run it on the named machine. Copilot manages that change directly. Persi’s file undo does not cover the command.

## Managing servers

The library edits user files only, on the selected machine; plugin bundles, project files and private-project entries are never written.

- **Add a server**, under the list, is the guided add. Paste what the server's setup page gives you (a web address, a command such as `npx …`, a `claude mcp add …` or `codex mcp add …` line, or a JSON or TOML settings block) or pick one under **Popular servers**. The catalog ships with the app and uses no network; each entry records the vendor page it was checked against and the date in `apps/web/src/components/connections/serverCatalog.ts`. The summary shows the name, the kind (**Web address** or **Program on this machine**) and any secret value as a masked field. SSE servers, options and keys that only one tool understands, shell features and blocks with several servers are refused with the reason, naming the option or key. A server that duplicates a built-in tool shows **This overlaps with something built in** first, with **Add anyway**.
- **Which AI tools get it** lists the tools on that machine with every tool that can take that kind of server ticked: Codex, Claude Code, Gemini CLI, Copilot CLI, Cursor, OpenCode, Windsurf and Antigravity (`~/.gemini/config/mcp_config.json`) for web addresses, and Claude Desktop too for programs. Grok threads read Claude Code's list. A tool may still require sign-in or folder trust.
- **Also add on** lists your other machines, all unticked for every new add. A machine that is offline, runs a version that cannot preview, or is closed to this sign-in is listed with its reason and is never sent a preview or a write. **Review** shows each ticked machine's own files, or why that machine cannot take the server (for example a taken name); **Save** writes machine by machine, and each machine then has its own result and its own **Undo**. Nothing is queued for a machine that was offline.
- **Added** confirms that the configuration was saved. Use **Check sign-in** on the server row, or copy the command in the setup instructions to use that tool’s terminal login.
- A machine on a version without previews gets no add box: the tab says **Update Persi on <machine> to add servers from here.**
- **Enter details by hand** writes a command or URL server to each ticked tool in that tool's format (Codex TOML, `mcpServers`, OpenCode `mcp`, Gemini `httpUrl`, Windsurf and Antigravity `serverUrl`, Copilot `tools: ["*"]`). A taken name is refused. Claude Desktop takes command servers only.
- **Turn off / Turn on**: Codex gets `enabled = false`, OpenCode gets `enabled: false` and Antigravity gets `disabled: true`. Tools without an off switch have the entry moved to Persi's state folder (`<state>/connections/parked.json`, owner-only) and listed as Disabled; Turn on writes it back unchanged.
- **Remove** deletes one tool's entry (a Codex table with its sub-tables). When an Antigravity name appears in both files, review both removals. This keeps the old command from starting unexpectedly. **Add to all tools** copies a portable entry to every installed tool that lacks the name and can run it.
- **Plugins** lists installed Codex and Claude Code plugins; the toggle flips `[plugins."<key>"] enabled` or `enabledPlugins` in Claude's user `settings.json`.

Every action is previewed first: the machine names each file and shows the entry with environment, header, URL-query and secret-shaped values masked, and writes nothing. Saving a file edit keeps a backup of every file under `<state>/connections/backups/` (the newest 20) and returns a change id; **Undo** restores all of a change's files only if each still reads what the change wrote. A file changed between the read and the write is never overwritten. Tools read their configuration at start, so a running tool picks a change up when it restarts. `connections.nativeApply` requires filesystem write and terminal operate permission.

Codex project tables inherit unspecified fields from same-named user entries. Claude private-project declarations override shared project declarations, which override user declarations. Plugin servers run beside same-named user entries and never shadow them. These are configuration observations; native clients remain responsible for actual admission. claude.ai and other account connectors live in the account rather than in files and are not listed. Managed settings, ancestor files and alternate client profiles are outside this inventory.

The protected `connections.nativeRead` RPC requires filesystem read permission on the destination environment. It accepts an optional registered project ID, never a browser-supplied filesystem path. Each file is limited to 2 MiB and 200 declarations, and at most 200 plugins and projects are inspected. Returned metadata excludes command text, arguments, URLs, headers, environment values and credentials. Discovery launches no server, performs no network probe and changes no native configuration; only an explicit apply writes.

Persi grants control Persi-managed calls only. This release does not import native connections into those grants or enforce native-client access through Persi toggles.

## Connectors from your claude.ai account

Claude Code also gets MCP servers from the claude.ai account it is signed in to. They are in no settings file, so the list above cannot show them. The group **From your claude.ai account (<machine>)** under the list asks Claude Code on the machine being set up (`claude mcp list`, run outside any project, 30 second limit) and shows what it reports. It asks only when you press **Check connectors**, never when the page opens or the machine changes, because the read makes Claude Code contact each of its servers:

- Each connector has its name, the scheme and host of its address (a path, query or credentials can carry a key and are dropped), and **Connected**, **Needs sign-in**, **Not responding** or **Not checked**. The machine also returns a temporary identifier for comparing endpoints. It uses the scheme, host, port and path, ignoring a trailing slash. Two paths on the same host stay distinct. The app never displays or logs raw tool output.
- The rows are folded under a count line ("Connectors: 4. Need sign-in: 1."). The source line says which machine reported it and when. An answer under a minute old is reused; **Check again** always reads again.
- A connector that needs sign-in shows **Sign in once** with `claude mcp login "claude.ai <name>" --no-browser` and **Copy**. Run it in a terminal on that machine. A name that cannot be quoted safely gets the instruction to run `/mcp` in Claude Code there instead.
- After a check, the server list flags a matching address even if the names differ. When adding a web server, you can also select **Check connectors** for each machine during **Review**. If Claude Code already has that server, go **Back** to change the selection or choose **Add anyway** to save the reviewed files. Older versions without endpoint matching show no warning.
- The group is read-only. Add or remove a connector in Settings > Connectors on claude.ai.
- The read makes Claude Code contact every server it has on that machine, so the `mcpSignIn.accountConnectors` RPC needs the same settings permission as the sign-in check, not a read permission. A sign-in without it sees "Your sign-in cannot read the tools on <machine>." and nothing is run.
- Only Claude Code threads on that machine use these connectors. Another machine can be signed in to another account and has its own group. A machine whose app is too old says so; one where Claude Code is missing or does not answer says "did not answer"; one not signed in to claude.ai says so.

## Verification

Focused tests exercise filesystem parsing, project isolation, precedence, redaction, bounds, missing and malformed sources, service routing, RPC permission rejection and matrix states.

Use Node 22.20.0. Production builds remain required for web and server.
