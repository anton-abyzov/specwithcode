import {
  AuthEnvironmentMaintainScope,
  AuthFilesystemReadScope,
  type EnvironmentId,
  type SpeechModelStatus,
} from "@specweave-studio/contracts";
import {
  LIVE_AGENT_LOCAL_SPEECH,
  LIVE_AGENT_LOCAL_SPEECH_BACKEND,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import { DownloadIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { isElectron } from "../../env";
import { useTx } from "../../i18n";
import { useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { speechModelSize, type SpeechModel } from "./SpeechModelList";

type Tx = ReturnType<typeof useTx>;

/** The local speech model (NVIDIA Parakeet) on this Mac, and what this person may do with it. */
export interface LocalSpeechModel {
  /** Null until the host answers, or when this sign-in cannot read it. */
  readonly status: SpeechModelStatus | null;
  /** The status may be read here (`filesystem:read`). */
  readonly canRead: boolean;
  /** Download, cancel, check and remove may run here (`environment:maintain`). */
  readonly canChange: boolean;
  /** A change is on its way to the host. */
  readonly pending: boolean;
  /** Why the last read or change of the model did not work here, in one sentence; else null. */
  readonly failure: string | null;
  readonly download: () => void;
  readonly cancel: () => void;
  /** Re-checks the files already on this Mac. */
  readonly verify: () => void;
  readonly remove: () => void;
}

/**
 * Test and fixture seam. `available` overrides the build flag and the Apple silicon check; `model`
 * replaces the host reads and changes as well.
 */
export const LocalSpeechSeam = createContext<{
  readonly available?: boolean;
  readonly model?: LocalSpeechModel;
} | null>(null);

/** Whether this build may offer the local model at all; reads no host state. */
export function useLocalSpeechFlag(): boolean {
  const seam = useContext(LocalSpeechSeam);
  return seam?.model !== undefined || (seam?.available ?? LIVE_AGENT_LOCAL_SPEECH);
}

/** The saved choice is the local model. */
export function choosesLocalSpeech(config: Pick<LiveAgentConfig, "speechBackend"> | null): boolean {
  return config?.speechBackend === LIVE_AGENT_LOCAL_SPEECH_BACKEND;
}

/**
 * Gives its children the local model when it can work here: the build flag is on and the desktop
 * app runs on an Apple silicon Mac. Otherwise children get null and nothing about the model is
 * read, so the page renders as it did before the model existed.
 */
export function WithLocalSpeech(props: {
  /** The Mac whose service holds the model; the primary environment when absent. */
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly children: (model: LocalSpeechModel | null) => ReactNode;
}) {
  const seam = useContext(LocalSpeechSeam);
  if (seam?.model) return <>{props.children(seam.model)}</>;
  if (!(seam?.available ?? LIVE_AGENT_LOCAL_SPEECH)) return <>{props.children(null)}</>;
  return (
    <OnThisMac environmentId={props.environmentId ?? null} checkMac={seam?.available !== true}>
      {props.children}
    </OnThisMac>
  );
}

function OnThisMac(props: {
  readonly environmentId: EnvironmentId | null;
  readonly checkMac: boolean;
  readonly children: (model: LocalSpeechModel | null) => ReactNode;
}) {
  const primary = usePrimaryEnvironmentId();
  const configs = useServerConfigs();
  const environmentId = props.environmentId ?? primary;
  const platform =
    environmentId === null ? undefined : configs.get(environmentId)?.environment.platform;
  const fits =
    !props.checkMac || (isElectron && platform?.os === "darwin" && platform.arch === "arm64");
  if (environmentId === null || !fits) return <>{props.children(null)}</>;
  return (
    <HostModel key={environmentId} environmentId={environmentId}>
      {props.children}
    </HostModel>
  );
}

function HostModel(props: {
  readonly environmentId: EnvironmentId;
  readonly children: (model: LocalSpeechModel) => ReactNode;
}) {
  return <>{props.children(useHostSpeechModel(props.environmentId))}</>;
}

const POLL_MS = 500;

/**
 * Reads the model's status from the host and runs its guarded changes. The status is read only
 * with `filesystem:read`, changes are offered only with `environment:maintain`, and the status is
 * polled only while a download or a check runs.
 */
export function useHostSpeechModel(environmentId: EnvironmentId): LocalSpeechModel {
  const tx = useTx();
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canChange = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const query = useEnvironmentQuery(
    canRead ? serverEnvironment.speechModelStatus({ environmentId, input: {} }) : null,
  );
  const options = { reportFailure: false } as const;
  const download = useAtomCommand(serverEnvironment.downloadSpeechModel, options);
  const cancel = useAtomCommand(serverEnvironment.cancelSpeechModel, options);
  const verify = useAtomCommand(serverEnvironment.verifySpeechModel, options);
  const remove = useAtomCommand(serverEnvironment.removeSpeechModel, options);
  // A change answers with the status at once; it shows until the next read replaces it.
  const [latest, setLatest] = useState<{
    /** When the read it replaces arrived; a newer read wins. */
    readonly basis: number;
    readonly status: SpeechModelStatus;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [refused, setRefused] = useState(false);
  const queried = query.data;
  const readAt = query.dataUpdatedAt;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { refresh } = query;
  const status =
    (latest !== null && latest.basis === readAt ? latest.status : null) ?? queried ?? null;
  const running = status?.state === "downloading" || status?.state === "verifying";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [running, refresh]);

  const run = useCallback(
    async (command: typeof download) => {
      if (!canChange || pending) return;
      setPending(true);
      setRefused(false);
      try {
        const result = await command({ environmentId, input: {} });
        if (!alive.current) return;
        if (result._tag === "Success") setLatest({ basis: readAt, status: result.value });
        else setRefused(true);
      } finally {
        if (alive.current) {
          setPending(false);
          refresh();
        }
      }
    },
    [canChange, environmentId, pending, readAt, refresh],
  );
  const failure = refused
    ? tx("The app could not change the local speech model on this Mac. Try again.")
    : status === null && query.error !== null
      ? tx("The app could not read the local speech model on this Mac.")
      : null;
  return {
    status,
    canRead,
    canChange,
    pending,
    failure,
    download: () => void run(download),
    cancel: () => void run(cancel),
    verify: () => void run(verify),
    remove: () => void run(remove),
  };
}

// Presentation ------------------------------------------------------------------------------

const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });

function fraction(status: SpeechModelStatus): number {
  return status.totalBytes > 0 ? Math.min(1, status.receivedBytes / status.totalBytes) : 0;
}

/** The one-line reason in place of Download when this sign-in may not change the model. */
function noChangeReason(model: LocalSpeechModel, tx: Tx): string {
  return model.canRead
    ? tx("Your access to this Mac does not include downloading the model.")
    : tx("Your access to this Mac does not include the local speech model.");
}

/** A download that stopped part way continues from where it stopped. */
function resumeNote(status: SpeechModelStatus, tx: Tx): string | undefined {
  if (status.state !== "absent" || status.receivedBytes <= 0) return undefined;
  return status.totalBytes > 0
    ? tx("Stopped at {received} of {total}. Download continues from there.", {
        received: speechModelSize(status.receivedBytes),
        total: speechModelSize(status.totalBytes),
      })
    : tx("Download continues from where it stopped.");
}

/** Files on this Mac can be checked again; a partial or missing set is downloaded again. */
function retry(model: LocalSpeechModel): void {
  const status = model.status;
  if (status && status.totalBytes > 0 && status.receivedBytes >= status.totalBytes) model.verify();
  else model.download();
}

const MODEL_NAME = "NVIDIA Parakeet";
const MODEL_DETAIL = "A local speech model. Your audio never leaves this Mac.";

/** The local model as a row of the voice step's model list. */
export function localSpeechListModel(model: LocalSpeechModel, tx: Tx): SpeechModel {
  const status = model.status;
  const state: SpeechModel["state"] =
    status === null || status.state === "absent"
      ? "available"
      : status.state === "verifying"
        ? "verifying"
        : status.state;
  const note = status ? resumeNote(status, tx) : undefined;
  // Nothing can be offered before the host answers.
  const blocked =
    !model.canChange || !model.canRead
      ? noChangeReason(model, tx)
      : status === null
        ? (model.failure ?? tx("Checking this Mac for the model."))
        : undefined;
  return {
    id: LIVE_AGENT_LOCAL_SPEECH_BACKEND,
    name: MODEL_NAME,
    detail: MODEL_DETAIL,
    kind: "download",
    state,
    ...(status && status.totalBytes > 0 ? { sizeBytes: status.totalBytes } : {}),
    ...(status ? { progress: fraction(status) } : {}),
    ...(status?.state === "failed" && status.error ? { error: status.error.message } : {}),
    ...(note ? { note } : {}),
    ...(blocked ? { blocked } : {}),
  };
}

/** Try again in the model list: check files already here, otherwise download the rest. */
export function retryLocalSpeech(model: LocalSpeechModel): void {
  if (model.status?.state === "failed") retry(model);
  else model.download();
}

/** The saved choice is the local model, but it is not on this Mac in a usable state. */
export function localSpeechMissing(
  config: Pick<LiveAgentConfig, "speechBackend"> | null,
  model: LocalSpeechModel,
): boolean {
  // An unknown status (first read pending, a read error, no `filesystem:read`) is not a missing model.
  return choosesLocalSpeech(config) && model.status !== null && model.status.state !== "ready";
}

export function LocalSpeechMissingNote() {
  const tx = useTx();
  return (
    <p data-local-speech-missing className="text-xs text-warning-foreground">
      {tx(
        "The local speech model is missing. Speech recognition on this Mac is used until it is downloaded again.",
      )}
    </p>
  );
}

/** The local model as one more option of Speech to text in Settings. */
export function localSpeechOption(
  model: LocalSpeechModel,
  config: Pick<LiveAgentConfig, "speechBackend">,
  tx: Tx,
): {
  readonly value: string;
  readonly label: string;
  readonly hint: string;
  readonly disabled: boolean;
  readonly below: ReactNode;
} {
  const status = model.status;
  const total = status && status.totalBytes > 0 ? speechModelSize(status.totalBytes) : null;
  const ready = status?.state === "ready";
  const base = tx("NVIDIA Parakeet, run by the app. Your audio never leaves this Mac.");
  return {
    value: LIVE_AGENT_LOCAL_SPEECH_BACKEND,
    label: tx("On this Mac (local model)"),
    hint: ready
      ? total
        ? `${base} ${tx("Uses {size}.", { size: total })}`
        : base
      : total
        ? `${base} ${tx("Needs a one-time {size} download.", { size: total })}`
        : `${base} ${tx("Needs a one-time download.")}`,
    // Not selectable until ready. A saved choice stays shown while the status is unknown, so an
    // unanswered read does not move the choice to Apple's recognizer.
    disabled: !ready && !(status === null && choosesLocalSpeech(config)),
    below: <LocalSpeechModelPanel model={model} inUse={choosesLocalSpeech(config)} />,
  };
}

/** Under the Settings option: download, progress, cancel, the last error, and remove. */
export function LocalSpeechModelPanel(props: {
  readonly model: LocalSpeechModel;
  /** The saved choice is the local model. */
  readonly inUse: boolean;
}) {
  const tx = useTx();
  const { model } = props;
  const status = model.status;
  const state = status?.state ?? null;
  const missing = props.inUse && state !== null && state !== "ready";
  const busy = model.pending;
  const action = (label: string, onClick: () => void, icon = false) => (
    <Button size="sm" variant="outline" disabled={busy} onClick={onClick}>
      {icon && <DownloadIcon aria-hidden className="size-3.5" />}
      {label}
    </Button>
  );
  let body: ReactNode = null;
  if (status === null) {
    body = (
      <p className="text-muted-foreground">
        {!model.canRead
          ? noChangeReason(model, tx)
          : model.failure === null
            ? tx("Checking this Mac for the model.")
            : null}
      </p>
    );
  } else if (state === "downloading") {
    const done = fraction(status);
    body = (
      <div className="flex flex-wrap items-center gap-3">
        <span
          role="progressbar"
          aria-label={tx("Downloading {name}", { name: MODEL_NAME })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(done * 100)}
          className="h-1 min-w-32 flex-1 overflow-hidden rounded-full bg-muted"
        >
          <span
            className="block h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-300"
            style={{ width: `${done * 100}%` }}
          />
        </span>
        <span className="text-muted-foreground tabular-nums">
          {status.totalBytes > 0
            ? tx("{percent} of {size}", {
                percent: percent.format(done),
                size: speechModelSize(status.totalBytes),
              })
            : percent.format(done)}
        </span>
        {model.canChange && action(tx("Cancel"), model.cancel)}
      </div>
    );
  } else if (state === "verifying") {
    body = <p className="text-muted-foreground">{tx("Checking the download")}</p>;
  } else if (state === "failed") {
    body = (
      <div className="grid gap-2">
        <p className="text-error-foreground">{status.error?.message}</p>
        {model.canChange ? (
          <div className="flex flex-wrap gap-2">
            {action(tx("Try again"), () => retry(model))}
            {status.receivedBytes > 0 && action(tx("Remove"), () => void confirmRemove(model, tx))}
          </div>
        ) : (
          <p className="text-muted-foreground">{noChangeReason(model, tx)}</p>
        )}
      </div>
    );
  } else if (state === "absent") {
    const note = resumeNote(status, tx);
    body = (
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted-foreground">
          {note ??
            (status.totalBytes > 0
              ? tx("{size} download.", { size: speechModelSize(status.totalBytes) })
              : tx("Not downloaded yet."))}
        </span>
        {model.canChange ? (
          action(tx("Download"), model.download, true)
        ) : (
          <span className="text-muted-foreground">{noChangeReason(model, tx)}</span>
        )}
      </div>
    );
  } else if (state === "ready" && !props.inUse && model.canChange) {
    body = (
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted-foreground">{tx("Downloaded to this Mac.")}</span>
        {action(tx("Remove"), () => void confirmRemove(model, tx))}
      </div>
    );
  }
  if (!missing && body === null && model.failure === null) return null;
  return (
    <div data-local-speech={state ?? "unknown"} className="grid gap-2 text-xs">
      {missing && <LocalSpeechMissingNote />}
      {model.failure !== null && <p className="text-error-foreground">{model.failure}</p>}
      {body}
    </div>
  );
}

/** Removing frees the space; the model then needs the full download again. */
async function confirmRemove(model: LocalSpeechModel, tx: Tx): Promise<void> {
  const message = tx(
    "Remove the local speech model from this Mac? Using it again needs the full download.",
  );
  const confirmed =
    (await requestConfirmDialog(message, {
      variant: "destructive",
      confirmLabel: tx("Remove"),
    })) ?? window.confirm(message);
  if (confirmed) model.remove();
}
