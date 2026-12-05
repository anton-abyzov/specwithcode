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
}

const RELEASES = "https://github.com/anton-abyzov/specwithcode/releases/download";

/** Single-quotes a value for POSIX sh. */
export const shellQuote = (value: string): string => `'${value.replaceAll("'", `'"'"'`)}'`;

const SAFE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SAFE_KEY = /^[a-z0-9-]{1,63}$/;

/** The label goes into a `su -c` string; only plain characters survive it. */
const safeLabel = (label: string): string =>
  label.replace(/[^A-Za-z0-9 ._-]/g, "-").slice(0, 80) || "cloud environment";

export function buildCloudInit(input: CloudInitInput): string {
  if (!SAFE_VERSION.test(input.version)) throw new Error("Unexpected version string.");
  if (!SAFE_KEY.test(input.environmentKey)) throw new Error("Unexpected environment key.");
  const base = input.releaseBaseUrl ?? RELEASES;
  const installer = `${base}/v${input.version}/install.sh`;
  const brokerUrl = new URL(CLOUD_ENVIRONMENT_BROKER_PATH, input.brokerAddress).toString();
  return `#!/bin/bash
# SpecWithCode cloud environment ${input.environmentKey}.
# Holds a single-use enrolment code only (it expires in 30 minutes).
set -euo pipefail
umask 077
exec >>/var/log/specwithcode-cloud.log 2>&1
echo "== $(date -u +%FT%TZ) first boot (${input.wake ? "wake" : "create"})"

BROKER=${shellQuote(input.brokerAddress)}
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
  as_user "curl -fsSL ${shellQuote(installer)} -o /tmp/specwithcode-install.sh && sh /tmp/specwithcode-install.sh --standalone --version $VERSION"
  as_user 'specwithcode provision --standalone --no-tailscale' || echo "provision reported a problem; the server still runs"
fi

if [ "$WAKE" = "1" ]; then
  as_user "specwithcode connect broker --url \\"$BROKER\\" --code-file \\"$CODE_FILE\\" --wake"
else
  as_user "specwithcode connect broker --url \\"$BROKER\\" --code-file \\"$CODE_FILE\\""
fi
as_user 'specwithcode service restart'

# The server links through the broker on start. Without an open window there, the broker
# waits; the server retries for 10 minutes, so restart it until it links (up to a day).
linked() { as_user 'specwithcode connect status --json' 2>/dev/null | grep -q '"linked": *true'; }
for attempt in $(seq 1 144); do
  linked && break
  sleep 600
  linked || as_user 'specwithcode service restart'
done
linked || { echo "not linked after a day"; exit 1; }

if [ "$WAKE" = "0" ] && [ ! -f "$MARKER" ]; then
  LINE=$(as_user "specwithcode fleet invite --coordinator \\"$COORDINATOR\\" --via connect --label \\"$LABEL\\"" \\
    | grep -oE 'swc-machine-[^[:space:]]+' | head -1)
  [ -n "$LINE" ] || { echo "no invitation line"; exit 1; }
  BODY=$(printf '{"code":"%s","step":"fleet","line":"%s"}' "$ENROLMENT" "$LINE")
  curl -fsS -X POST -H 'content-type: application/json' --data "$BODY" "$BROKER_STEP_URL"
  install -m 600 -o "$USER_NAME" /dev/null "$MARKER"
fi
echo "== $(date -u +%FT%TZ) ready"
`;
}
