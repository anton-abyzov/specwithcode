import type { CloudEnvironmentsSnapshot, SshHostState } from "@specweave-studio/contracts";

/**
 * Connect via SSH (1647) and the API-key step for Linux machines the app set up
 * (over SSH or in a cloud account). Pure, so the sheet and its tests read the same text.
 */

/** A server that answers the SSH methods lists `sshHosts`, even when it has none. */
export const supportsSshBootstrap = (snapshot: CloudEnvironmentsSnapshot | null): boolean =>
  snapshot?.sshHosts !== undefined;

export const sshHostStateText = (state: SshHostState): string =>
  ({
    installing: "Installing",
    linking: "Linking",
    running: "In your fleet",
    failed: "Failed",
  })[state];

export const isSshHostMoving = (state: SshHostState): boolean =>
  state === "installing" || state === "linking";

/** The user the setup script makes on the host; the server and agents run as it. */
export const LINUX_WORKER_USER = "swc";
export const LINUX_KEY_FOLDER = `/home/${LINUX_WORKER_USER}/.config/specwithcode`;
export const LINUX_KEY_PATH = `${LINUX_KEY_FOLDER}/anthropic.key`;

/** docs/user/linux-worker.md, "On a server you rent, we recommend API keys." */
export const LINUX_DATACENTER_WARNING =
  "On a server you rent, we recommend API keys. We do not recommend signing Claude Code (Pro or Max) or Codex (ChatGPT) subscriptions in on Hetzner, AWS or any other rented server. Providers can treat sign-ins from datacenter addresses, and one account active on several machines at once, as signs of reselling, and accounts have been locked for it. Use an Anthropic Console key or an OpenAI API key there, billed per token.";

/**
 * What an agent here is asked to do once Allow workers is on for the machine: the key
 * travels sealed and lands readable only by the worker user (studio_file_transfer secret mode).
 */
export const keyTransferPrompt = (machineLabel: string): string =>
  `Send my Anthropic API key file to ${machineLabel} with studio_file_transfer: direction "send", path <the key file on this machine>, destinationPath "${LINUX_KEY_PATH}". It is a secret, so ask me to approve it. Never read or print the key.`;

/**
 * The same over SSH without the app: umask 077, the key is typed at a hidden prompt and
 * written as the worker user. Copy the key only after this command is waiting.
 */
export const keyOverSshCommand = (destination: string): string => {
  // `user@host`, `user@host:port` or `user@[v6]:port`: the server writes an IPv6 address in brackets.
  const match = /^(?:([^@]+)@)?(?:\[([^\]]+)\]|([^:]+))(?::(\d+))?$/.exec(destination);
  const user = match?.[1];
  const host = match?.[2] ?? match?.[3] ?? destination;
  const port = match?.[4];
  const portFlag = port === undefined ? "" : ` -p ${port}`;
  return `ssh -t${portFlag} ${user === undefined ? "" : `${user}@`}${host} 'sudo -u ${LINUX_WORKER_USER} bash -c "umask 077; mkdir -p ~/.config/specwithcode; printf \\"Paste the API key, then Enter: \\"; read -rs K; printf \\"%s\\n\\" \\"\\$K\\" > ~/.config/specwithcode/anthropic.key; echo; echo saved"'`;
};

/** Run on the host (docs/user/linux-worker.md): Claude Code reads the key, so nothing is signed in. */
export const CLAUDE_KEY_HELPER_STEPS = [
  `sudo -iu ${LINUX_WORKER_USER}`,
  "command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash",
  "mkdir -p ~/.claude",
  "cat > ~/.claude/settings.json <<'EOF'",
  `{ "apiKeyHelper": "tr -d '[:space:]' < ~/.config/specwithcode/anthropic.key" }`,
  "EOF",
  'claude -p "Reply with OK"',
].join("\n");
