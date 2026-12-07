# Linux worker

Add a Linux machine, such as a small VPS, to your private fleet so coordinators on
your main computer can start workers there. It runs the same SpecWithCode server as a desktop
worker; only the install differs. Cloud compute stays yours: you rent the VPS and
sign its provider CLIs in with your own accounts. This is how SpecWithCode runs
work off your own computers; it does not start sessions on a provider's VMs.

SpecWithCode does not use provider cloud sessions; a Linux VPS you rent is the
replacement.

[SpecWithCode Connect](./remote-access.md#specwithcode-connect) is enough, with
no Tailscale, both to open the host from your desktop app, a browser or your
iPhone and to let your main computer start work there. This page also sets up Tailscale,
an optional direct route your main computer falls back to when Connect does not answer. To skip it, link Connect on the
host (`specwithcode connect`) and make the line with `--via connect`.

A Linux worker signs its agents in exactly as a Mac or Windows worker does:
with each agent's own sign-in, such as `claude auth login` for Claude Code or
Connect with ChatGPT (or `codex login`) for Codex. Subscriptions work, and
SpecWithCode requires no API key. On a Linux machine you own, at home or in an
office, sign in with your subscriptions as you would on a Mac.

> **On a server you rent, we recommend API keys.** We do not recommend signing
> Claude Code (Pro or Max) or Codex (ChatGPT) subscriptions in on Hetzner, AWS
> or any other rented server or VPN. Providers can treat sign-ins from datacenter
> addresses, and one account active on several machines at once, as signs of
> reselling, and accounts have been locked for it. Use an Anthropic Console key
> or an OpenAI API key there, billed per token. This is advice: SpecWithCode
> does not check what kind of machine it runs on before a sign-in. Never
> route a subscription through a proxy to a server; Anthropic does not allow its
> subscription credentials to be held or relayed by other tools.

## Where it can run

Any Linux virtual machine you control works the same way, whoever rents it to
you: Hetzner, Hostinger, DigitalOcean, AWS EC2, Azure, Google Cloud or a box at
home. The fleet reaches the host through your tailnet or SpecWithCode Connect;
it never looks at the provider. Pick an Ubuntu 24.04 or Debian 12 image on x64 or arm64 (AWS Graviton,
Hetzner CAX and Azure Dpsv5 machines are arm64).

Tailscale connects outward, so the host needs no open inbound port: leave the
provider's firewall or security group closed to everything but SSH, or close SSH
too and use Tailscale SSH. This guide covers Linux workers. For a Windows 10 or 11
x64 worker, use the [Windows desktop installer](./install.md#windows); its background
service runs as a scheduled task for your user.

On a fresh Ubuntu or Debian VM, as a regular user with `sudo`:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --operator="$(id -un)"
```

On a host where Tailscale is already up, run
`sudo tailscale set --operator="$(id -un)"` instead. Making your user the
operator lets SpecWithCode set up Tailscale Serve without root.

Sign in with the Tailscale account your main computer uses, then in the Tailscale admin
console turn off key expiry for this machine so it does not drop out of the fleet
after a few months. HTTPS certificates must be enabled for the tailnet: in the
admin console, open **DNS** and turn on **HTTPS Certificates**. Install Node.js
22 from your distribution's NodeSource or `fnm` instructions, then follow the
steps below.

## What you need

- A Linux host on x64 or arm64 with glibc (Debian 12, Ubuntu 22.04 or later,
  Fedora 40 or later) and a systemd user session.
- Node.js 22.20 or a later 22.x release on that host. The archive holds
  JavaScript and the native builds for Linux; it needs no compiler.
- SpecWithCode Connect linked on the host, or the same Tailscale tailnet as your
  Mac with MagicDNS, or both. The fleet accepts private `*.ts.net` HTTPS
  addresses and SpecWithCode Connect addresses.
- The provider CLIs you want to run there (`claude`, `codex`), signed in with
  your subscriptions on a machine you own, or with API keys on a rented server
  (see [Give the agents API keys](#give-the-agents-api-keys) and
  [Add a machine](./add-a-machine.md#keep-your-provider-accounts-safe)).
- A `specwithcode` release that ships Linux archives:
  `studio-<version>-linux-<arch>-<commit>.tar.gz` next to `SHA256SUMS`.

## Connect via SSH

When you already reach the host over SSH, your main machine can set it up for
you. Open **Settings > Machines > Cloud environments > Connect via SSH**, give
the host (a name, an address or an alias from `~/.ssh/config`), the user and
the port, and choose **Preview plan**. The plan shows the exact `ssh` command,
each step and the whole script. Choose **Run** to start it; it runs in the
background and the card shows its output.

- No password is asked for or kept. The system `ssh` runs with `BatchMode=yes`,
  so your own key, agent or `~/.ssh/config` signs in. An unknown host key is
  refused: connect to the host once in Terminal and check its key first.
- Connect as `root`, or as a user that may run `sudo` without a password. The
  app never types a sudo password.
- The script is the same one a cloud environment runs on first boot: it installs
  the release checked against its `SHA256SUMS`, runs
  `specwithcode provision --standalone --no-tailscale`, links through your main
  machine's SpecWithCode Connect with a single-use code (30 minutes, sent over
  standard input and never shown or logged), and joins the fleet with
  `specwithcode fleet invite --coordinator <main machine>`. It needs Connect on
  the main machine and a free Connect slot.
- **Allow workers stays off.** The host joins your fleet but no work runs there
  until you turn on **Allow workers** on its card in **Settings > Machines**.
- Running it again repairs a setup that stopped before it linked: the install
  is skipped. A host that is already linked to SpecWithCode Connect keeps that
  link, since it may belong to another account; the run stops and says to run
  `specwithcode connect unlink` there first if the host is not in your fleet.
- The main machine keeps an audit log of each run, owner-only, with the code
  removed; the host logs to `/var/log/specwithcode-ssh.log`. **Remove** takes the
  host out of the fleet and frees its Connect slot; the host itself stays.

Once the host has joined, its card shows the next step: API keys, with the
warning above. After you allow workers there, ask an agent on your main machine
to send the key file with `studio_file_transfer`. It is a secret, so it asks you
to approve it, travels encrypted and lands readable only by the worker user at
`/home/swc/.config/specwithcode/anthropic.key` (the setup makes that folder with
`umask 077`). Or type the key at a hidden prompt over SSH, as in
[Give the agents API keys](#give-the-agents-api-keys).

## Install the server

> On a fresh Ubuntu 22.04-26.04 or Debian 12 machine,
> [Provision a machine](./provision-a-machine.md) does the steps below and
> installs the agent CLIs at pinned versions in one command. The manual steps
> stay here for other distributions.

On the Linux host, download the archive and its checksums from the release and
verify them. Use 1.0.45 or later: in 1.0.43 and 1.0.44,
`service install` cannot fetch its own Linux archive.

```bash
VERSION=$(curl -fsSL https://api.github.com/repos/anton-abyzov/specwithcode/releases/latest \
  | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p')
ARCH=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')
BASE=https://github.com/anton-abyzov/specwithcode/releases/download/v$VERSION
curl -fsSLO "$BASE/SHA256SUMS"
ARCHIVE=$(grep -o "studio-$VERSION-linux-$ARCH-[0-9a-f]*\.tar\.gz" SHA256SUMS | head -n1)
curl -fsSLO "$BASE/$ARCHIVE"
grep "$ARCHIVE" SHA256SUMS | sha256sum -c -
```

Unpack it into a temporary folder and run its `bin.mjs` once to bootstrap the
background service:

```bash
mkdir -p /tmp/swc && tar -xzf "$ARCHIVE" -C /tmp/swc
sudo loginctl enable-linger "$(id -un)"
node /tmp/swc/bin.mjs service install
```

`service install` pins this version under
`~/.specwithcode/runtime/versions/$VERSION`, downloading it from the release,
and writes the systemd user unit; lingering keeps it running after you log out
and starts it at boot. Then put the command on your `PATH` and remove the
temporary copy:

```bash
mkdir -p ~/.local/bin
ln -sf ~/.specwithcode/runtime/versions/$VERSION/specweave-studio ~/.local/bin/specwithcode
rm -rf /tmp/swc
specwithcode service status
specwithcode --version
```

The service takes the `PATH` of your login shell when it starts. Install
`claude` and `codex` so they run in a new SSH session, then run
`specwithcode service restart`.

To update, run `STUDIO_ENABLE_SELF_UPDATE=true specwithcode update --yes` on the
host, or update it from the main computer. It installs the next release the same way,
under `~/.specwithcode/runtime/versions/<version>`, switches the `specwithcode`
command to it and restarts the service; `--yes` allows the restart from a
script; with `--if-idle` as well, the service restarts only when nothing runs in
it, and otherwise keeps running its version while the command fails. A release
run from the main Mac does this for each Linux worker in its fleet inventory
once the Macs have the release, and skips a worker whose service still runs
work. A worker on 1.0.105 or earlier is skipped while its service runs, because
that version cannot hold itself for the restart: update it by hand once, with
the command above, when it is idle.

[Running in the background](./background-service.md) covers the systemd
details and troubleshooting.

## Give the agents API keys

Follow these steps on a rented server. On a machine you own, you can skip them
and sign in with `claude auth login` and `codex login` instead.

Create a key in the [Claude Console](https://platform.claude.com/settings/keys)
(set a spend limit on its workspace) and save it in a file only you can read.
From your main computer, run this, then paste the key at the prompt; it is not shown:

```bash
ssh -t you@your-vps 'umask 077; mkdir -p ~/.config/specwithcode; printf "Paste the API key, then Enter: "; read -rs K; printf "%s\n" "$K" > ~/.config/specwithcode/anthropic.key; echo; echo saved'
```

Copy the key only after this command is waiting, so copying the command does
not replace the key on your clipboard. Never paste a key into a chat.

Then let Claude Code read it on the VPS, so nothing is ever signed in:

```bash
curl -fsSL https://claude.ai/install.sh | bash
mkdir -p ~/.claude
cat > ~/.claude/settings.json <<'EOF'
{ "apiKeyHelper": "tr -d '[:space:]' < ~/.config/specwithcode/anthropic.key" }
EOF
claude -p "Reply with OK"
```

Create the key inside a workspace (Default is fine). A personal key that
belongs to no workspace fails with "This API key is not scoped to a
workspace"; if you keep one, add its workspace ID (`wrkspc_…`, from **Settings >
Workspaces**) to the same file:

```json
{
  "apiKeyHelper": "tr -d '[:space:]' < ~/.config/specwithcode/anthropic.key",
  "env": { "ANTHROPIC_CUSTOM_HEADERS": "anthropic-workspace-id: wrkspc_…" }
}
```

For Codex, install it with `sudo npm install -g @openai/codex`, then run
`printenv OPENAI_API_KEY | codex login --with-api-key` with the
key in that variable. Do not run `claude login` or `codex login` with a
subscription on a VPS.

## Pair it with your main computer

Replace `<main-machine-environment-id>` below with the environment ID shown under **Settings → Machines** on your main machine; it approves that machine to manage this one.

On the Linux host, run:

```bash
specwithcode fleet invite --coordinator '<main-machine-environment-id>'
```

It publishes the server on `https://<host>.<tailnet>.ts.net` through Tailscale
Serve: the address persists across restarts and is reachable only on your
tailnet. When Connect is linked, the line also carries the host's Connect
address and a one-time code the Mac redeems within an hour. It prints one line starting with `swc-machine-`. Treat it like a password. On
the Mac, run `specwithcode fleet add <that line>`, or paste it into
**Settings > Machines > Add a machine**. The Mac
checks that the worker answers at its address before saving it; no
restart is needed. [Add a machine](./add-a-machine.md) covers the details.

The worker then appears under **Your private machines**: choose **Connect
machine** to pair this browser with it (with **Connect automatically** on, this
happens by itself; it needs the host's Tailscale address), and under **Workers**
choose the most a worker there may do and **Allow workers**. From then on a coordinator can start work there with
`studio_thread_launch {machine: "Hetzner VPS"}`, and `studio_machine_list` shows
it as ready.

## What the worker needs for a project

The project must exist on the worker as its own checkout: clone it there and
register it in SpecWithCode on the worker, with the same remote as on the Mac:

```bash
git clone <same remote as on the Mac> ~/code/<repo>
specwithcode project add ~/code/<repo>
```

A project that is not shared is matched by that remote. A shared project is
matched only by its linked copies, so link the worker's copy to it from
**Settings > Project > Machines** ([Shared projects](./shared-projects.md)).

Install the project's toolchain on the
worker as you would on any machine. Nothing is synchronized between machines:
not files, not provider sign-ins, not browser logins.

## Mac builds from a Linux machine

A coordinator or agent on Linux cannot run Xcode, so it starts the build as a
thread on one of your Macs. Each Mac reports whether a full Xcode is selected
there. A Mac with full Xcode is used first. A Mac that has only the Command Line
Tools is used last, and the launch note says an Xcode build will fail there.

The agent pushes its branch first, so the Mac builds the same source. When the
Mac does not have the project yet, the agent adds it there. Files that are not
in Git, such as a `.env` file or signing secrets, go through the file transfer
tool, which asks you first. The build thread reports back with the result and
where the built app or log is.

## When agents run out of memory

On a worker installed as a background service, SpecWithCode keeps the server
and its tunnel apart from the work agents start. Agent commands (typechecks,
builds, tests, terminals) share one memory limit with no swap of their own; it
follows what the machine has spare and never drops below the larger of 4 GB
and a quarter of the machine's memory. When agent work passes it, the system
ends the largest agent process within seconds, and the thread that started it
gets a message saying what was ended and why. The server, the tunnel and apps
you opened from the app are not limited, so the worker keeps answering.

A service installed by an earlier version picks this up on its next update:
the server adds `Delegate=yes` to its systemd unit and reloads the user
manager, which restarts nothing. Without cgroup v2 or delegation the worker
runs as before and says so once in its service log. To turn the limit off, set
`STUDIO_AGENT_MEMORY_LIMIT=off` in the service's environment.

If a thread reports that its command was ended, run fewer heavy checks at the
same time on that worker.

## Costs

A worker idles at well under one CPU and a few hundred MB of memory; the
agents it runs decide the rest. A 2 vCPU, 4 GB VPS is enough for one or two
agents at a time. You pay the host directly; SpecWithCode adds nothing.
