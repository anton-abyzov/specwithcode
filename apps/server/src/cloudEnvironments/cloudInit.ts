import { CLOUD_ENVIRONMENT_BROKER_PATH } from "../cloud/linkBroker.ts";

/**
 * The first-boot script of an app-created cloud VM (1648). It carries only the
 * creating machine's Connect address and a single-use enrolment code that
 * expires in 30 minutes. Never a provider token, a model API key or a
 * private key. The VM opens no inbound port: it installs the release (the
 * installer checks the archive against the release's SHA256SUMS), prepares
 * the worker tools, then links and joins the fleet with outbound calls only.
 * On wake the same script skips the install and only relinks.
 */
export interface CloudInitInput {
  readonly environmentKey: string;
  readonly brokerAddress: string;
  readonly enrolmentCode: string;
  readonly coordinatorEnvironmentId: string;
  readonly label: string;
  readonly wake: boolean;
  /** The release to install: the creating machine's own version. */
  readonly version: string;
  readonly releaseBaseUrl?: string;
  /**
   * `ssh` (1647): run over the owner's SSH session by Connect via SSH. The output
   * goes back over the session as well as to its log, the body is read whole before
   * it runs (so no command can eat the rest of the script from standard input), a
   * host without apt-get is refused before anything changes, and the fleet line is
   * sent again on every run, so a second run repairs a host instead of skipping it.
   */
  readonly origin?: "cloud" | "ssh";
}

const RELEASES = "https://github.com/anton-abyzov/specwithcode/releases/download";

/** Single-quotes a value for POSIX sh. */
export const shellQuote = (value: string): string => `'${value.replaceAll("'", `'"'"'`)}'`;

const SAFE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SAFE_KEY = /^[a-z0-9-]{1,63}$/;

/** The label goes into a `su -c` string; only plain characters survive it, and it never reads as an option. */
const safeLabel = (label: string): string =>
  label
    .replace(/[^A-Za-z0-9 ._-]/g, "-")
    .replace(/^[-\s]+/, "")
    .slice(0, 80) || "cloud environment";

/** Ids and enrolment codes are base64url-like; nothing else is ever put in the script. */
const SAFE_TOKEN = /^[A-Za-z0-9_-]{1,256}$/;

/** An https origin with plain host characters only: it is written into `bash -lc` strings. */
const safeHttpsBase = (value: string, what: string): string => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Unexpected ${what}.`);
  }
  const text = url.toString().replace(/\/$/, "");
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    !/^https:\/\/[A-Za-z0-9.:/_-]+$/.test(text)
  )
    throw new Error(`Unexpected ${what}.`);
  return text;
};

/** The end of the SSH form: a marker the app reads, then the body runs with stdin closed. */
const SSH_TAIL = "echo SPECWITHCODE_READY\n}\nmain </dev/null\n";

/** How long the VM keeps trying to link: its enrolment code expires after 30 minutes. */
const LINK_WINDOW_SECONDS = 32 * 60;

export function buildCloudInit(input: CloudInitInput): string {
  if (!SAFE_VERSION.test(input.version)) throw new Error("Unexpected version string.");
  if (!SAFE_KEY.test(input.environmentKey)) throw new Error("Unexpected environment key.");
  if (!SAFE_TOKEN.test(input.coordinatorEnvironmentId))
    throw new Error("Unexpected coordinator id.");
  if (!SAFE_TOKEN.test(input.enrolmentCode)) throw new Error("Unexpected enrolment code.");
  const brokerAddress = safeHttpsBase(input.brokerAddress, "broker address");
  const base = safeHttpsBase(input.releaseBaseUrl ?? RELEASES, "release address");
  const installer = `${base}/v${input.version}/install.sh`;
  const brokerUrl = new URL(CLOUD_ENVIRONMENT_BROKER_PATH, brokerAddress).toString();
  const ssh = input.origin === "ssh";
  const head = ssh
    ? `#!/bin/bash
# Persi Connect via SSH ${input.environmentKey}.
# Holds a single-use enrolment code only (it expires in 30 minutes).
main() {
set -euo pipefail
umask 077
exec > >(tee -a /var/log/specwithcode-ssh.log) 2>&1
echo "== $(date -u +%FT%TZ) Connect via SSH"
command -v apt-get >/dev/null 2>&1 || { echo "SPECWITHCODE_UNSUPPORTED: this host has no apt-get. Connect via SSH sets up Ubuntu and Debian; follow docs/user/linux-worker.md on others."; exit 3; }
command -v loginctl >/dev/null 2>&1 || { echo "SPECWITHCODE_UNSUPPORTED: this host has no systemd login manager (loginctl)."; exit 3; }
`
    : `#!/bin/bash
# Persi cloud environment ${input.environmentKey}.
# Holds a single-use enrolment code only (it expires in 30 minutes).
set -euo pipefail
umask 077
exec >>/var/log/specwithcode-cloud.log 2>&1
echo "== $(date -u +%FT%TZ) first boot (${input.wake ? "wake" : "create"})"
`;
  // Over SSH the line is sent on every run: a second run repairs the host's place in the fleet.
  // A cloud VM sends it until it has joined once, so one woken before it ever joined still
  // joins (its snapshot carries no marker); one that joined keeps its place after a wake.
  const fleetGuard = ssh ? `[ "$WAKE" = "0" ]` : `[ ! -f "$MARKER" ]`;
  return `${head}
BROKER=${shellQuote(brokerAddress)}
BROKER_STEP_URL=${shellQuote(brokerUrl)}
COORDINATOR=${shellQuote(input.coordinatorEnvironmentId)}
LABEL=${shellQuote(safeLabel(input.label))}
VERSION=${shellQuote(input.version)}
WAKE=${input.wake ? "1" : "0"}
ENROLMENT=${shellQuote(input.enrolmentCode)}
USER_NAME=swc
CODE_FILE=/home/$USER_NAME/.specwithcode-enrolment
MARKER=/home/$USER_NAME/.specwithcode-fleet-paired

id -u "$USER_NAME" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$USER_NAME"
loginctl enable-linger "$USER_NAME"
UID_NUM=$(id -u "$USER_NAME")
for _ in $(seq 1 60); do [ -d "/run/user/$UID_NUM" ] && break; sleep 1; done
as_user() {
  runuser -u "$USER_NAME" -- env HOME="/home/$USER_NAME" XDG_RUNTIME_DIR="/run/user/$UID_NUM" \\
    PATH="/home/$USER_NAME/.local/bin:/usr/local/bin:/usr/bin:/bin" bash -lc "$1"
}

install -m 600 -o "$USER_NAME" /dev/null "$CODE_FILE"
printf '%s' "$ENROLMENT" > "$CODE_FILE"

if ! as_user 'command -v specwithcode >/dev/null'; then
  apt-get update -y && apt-get install -y curl ca-certificates git
  # A private folder for the installer: nobody else on the host can swap it.
  as_user "umask 077; T=\\$(mktemp -d) && curl -fsSL ${shellQuote(installer)} -o \\"\\$T/install.sh\\" && sh \\"\\$T/install.sh\\" --standalone --version $VERSION; S=\\$?; rm -rf \\"\\$T\\"; exit \\$S"
  as_user 'specwithcode provision --standalone --no-tailscale' || echo "provision reported a problem; the server still runs"
fi
# API keys for the agents land here, readable only by $USER_NAME (docs/user/linux-worker.md).
as_user 'umask 077; mkdir -p ~/.config/specwithcode && chmod 700 ~/.config/specwithcode'

${
  ssh
    ? `# A host already linked to Connect keeps that link: it may be another account's, and the
# code cannot prove otherwise. Say what to do rather than replace it.
if as_user 'specwithcode connect status --json' 2>/dev/null | grep -q '"linked": *true'; then
  echo "SPECWITHCODE_UNSUPPORTED: this host is already linked to Persi Connect. If it is not in your fleet, run 'specwithcode connect unlink' on it as $USER_NAME, then Connect via SSH again."
  exit 3
fi
`
    : ""
}if [ "$WAKE" = "1" ]; then
  as_user "specwithcode connect broker --url \\"$BROKER\\" --code-file \\"$CODE_FILE\\" --wake"
else
  as_user "specwithcode connect broker --url \\"$BROKER\\" --code-file \\"$CODE_FILE\\""
fi
as_user 'specwithcode service restart'

# The server links through the broker on start. Without an open window there, the broker
# waits; check every 15 seconds and restart the server every 10 minutes, until the
# enrolment code expires. Past that the creating machine removes or resets this VM.
linked() { as_user 'specwithcode connect status --json' 2>/dev/null | grep -q '"linked": *true'; }
START=$SECONDS
LAST_RESTART=$SECONDS
until linked; do
  if [ $((SECONDS - START)) -ge ${LINK_WINDOW_SECONDS} ]; then
    echo "not linked before the enrolment code expired"; exit 1
  fi
  if [ $((SECONDS - LAST_RESTART)) -ge 600 ]; then
    as_user 'specwithcode service restart' || true
    LAST_RESTART=$SECONDS
  fi
  sleep 15
done

if ${fleetGuard}; then
  # Just after linking, the Connect address may not answer yet: retry for five minutes.
  LINE=""
  for _ in $(seq 1 20); do
    LINE=$(as_user "specwithcode fleet invite --coordinator \\"$COORDINATOR\\" --via connect --label \\"$LABEL\\"" \\
      | grep -oE 'swc-machine-[A-Za-z0-9_-]+' | head -1) || true
    [ -n "$LINE" ] && break
    echo "invitation not ready; retrying in 15 seconds"
    sleep 15
  done
  [ -n "$LINE" ] || { echo "no invitation line"; exit 1; }
  BODY=$(printf '{"code":"%s","step":"fleet","line":"%s"}' "$ENROLMENT" "$LINE")
  # Over standard input, so the code never shows in the host's process list.
  printf '%s' "$BODY" | curl -fsS --retry 5 --retry-all-errors --retry-delay 10 -X POST -H 'content-type: application/json' --data-binary @- "$BROKER_STEP_URL"
  install -m 600 -o "$USER_NAME" /dev/null "$MARKER"
fi
echo "== $(date -u +%FT%TZ) ready"
${ssh ? SSH_TAIL : ""}`;
}
