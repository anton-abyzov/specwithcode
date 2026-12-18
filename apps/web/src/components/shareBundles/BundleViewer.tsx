import { resolveAssetUrl } from "@specweave-studio/client-runtime/state/assets";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ShareBundleId,
} from "@specweave-studio/contracts";
import { useEnvironment } from "../../state/environments";
import { useCallback, useState, useEffect, useLayoutEffect, useRef } from "react";
import { useTx } from "../../i18n";
import { useEnvironmentQuery } from "../../state/query";
import {
  usePreparedConnection,
  useEnvironmentScope,
  useEnvironmentScopeAccess,
  readPreparedConnection,
  readEnvironmentScopeAccess,
} from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { shareBundles } from "../../studio/shareBundles";
import { Button } from "../ui/button";
import { AddToProjectDialog } from "./AddToProjectDialog";
import { SenderNotice } from "./ImportBundleDialog";
import { unwrap, accessMessage } from "./sharingModel";

type Props = { environmentId: EnvironmentId; id: ShareBundleId };
export function BundleViewer({ environmentId, id }: Props) {
  const tx = useTx();
  const connection = useEnvironment(environmentId)?.connection;
  const access = useEnvironmentScopeAccess(environmentId, AuthFilesystemReadScope, connection);
  const problem = accessMessage(access, connection?.phase, tx);
  const prepared = usePreparedConnection(environmentId);
  const session = prepared._tag === "Some" ? prepared.value : null;
  // Remount even for a reconnect to the same origin. Do not put connection
  // credentials in a DOM attribute or React key.
  const [previous, setPrevious] = useState({ session, revision: 0 });
  if (previous.session !== session) setPrevious({ session, revision: previous.revision + 1 });
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
      {problem || !session ? (
        <p>{problem ?? tx("Loading…")}</p>
      ) : (
        <Viewing
          key={JSON.stringify([environmentId, id, previous.revision])}
          environmentId={environmentId}
          id={id}
          session={session}
        />
      )}
    </div>
  );
}
type Session = NonNullable<ReturnType<typeof readPreparedConnection>>;
function Viewing({ environmentId, id, session }: Props & { session: Session }) {
  const base = session.httpBaseUrl;
  const active = useRef(false);
  const downloadLock = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const tx = useTx();
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const query = useEnvironmentQuery(shareBundles.get({ environmentId, input: { id } }));
  const detail = query.data;
  const open = useAtomCommand(shareBundles.open, { reportFailure: false });
  const [add, setAdd] = useState(false);
  const [attempt, setAttempt] = useState({ scripts: false });
  const { scripts } = attempt;
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const origin = detail?.local.origin;
  const hash = detail?.manifest.rootHash;
  const current = () =>
    active.current &&
    readPreparedConnection(environmentId) === session &&
    readEnvironmentScopeAccess(environmentId, AuthFilesystemReadScope) === "granted";
  const mint = useCallback(
    async (runScripts: boolean) => {
      if (!origin || !hash) throw new Error();
      const view = unwrap(await open({ environmentId, input: { id, runScripts } }));
      const expected = origin === "own" || runScripts;
      const match =
        /^\/api\/share-bundles\/view\/([a-f0-9]{32})\.([a-f0-9]{64})\.(own|received)\.([01])\.(\d{13})\.[a-f0-9]{64}\/$/.exec(
          view.relativeUrl,
        );
      const src = resolveAssetUrl(base, view.relativeUrl);
      if (
        !match ||
        match[1] !== id ||
        match[2] !== hash ||
        match[3] !== origin ||
        match[4] !== String(Number(expected)) ||
        view.scripts !== expected ||
        Number(match[5]) !== view.expiresAt ||
        view.expiresAt <= Date.now() ||
        !src ||
        new URL(src).origin !== new URL(base).origin
      )
        throw new Error();
      return src;
    },
    [base, environmentId, id, hash, open, origin],
  );
  useEffect(() => {
    if (!origin) return;
    let stale = false;
    void mint(attempt.scripts).then(
      (src) => {
        if (!stale) setUrl(src);
      },
      () => {
        if (!stale) setFailed(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [mint, origin, attempt]);
  async function download() {
    if (!url || downloadLock.current || !current()) return;
    setDownloadFailed(false);

    if (window.desktopBridge || location.protocol === "studio:") {
      downloadLock.current = true;
      setDownloading(true);
      try {
        // A timed-out handshake retires its signed URL. Request a separate
        // scripts-off download without replacing the visible document.
        const src = await mint(false);
        if (!current()) return;
        const result = await window.desktopBridge?.downloadShareZip?.(src + "zip");
        setDownloadFailed(result !== "completed" && result !== "cancelled");
      } catch {
        setDownloadFailed(true);
      } finally {
        downloadLock.current = false;
        setDownloading(false);
      }
    } else {
      const link = document.createElement("a");
      link.href = url + "zip";
      link.download = detail?.manifest.title + ".zip";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.click();
    }
  }
  if (query.isFailure || failed)
    return (
      <div>
        <p role="alert">{tx("Could not open this bundle.")}</p>
        <Button
          variant="outline"
          onClick={() => {
            query.refresh();
            setFailed(false);
            setUrl("");
            setAttempt({ scripts: false });
          }}
        >
          {tx("Retry")}
        </Button>
      </div>
    );
  if (!detail) return <p>{tx("Loading…")}</p>;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="min-w-32 flex-1 text-lg font-semibold break-words">
          <bdi>{detail.manifest.title}</bdi>
        </h1>
        {origin === "received" && !scripts && (
          <Button
            variant="outline"
            disabled={!url}
            onClick={() => {
              setUrl("");
              setAttempt({ scripts: true });
            }}
          >
            {tx("Run scripts")}
          </Button>
        )}
        <Button variant="outline" disabled={!url || downloading} onClick={() => void download()}>
          {tx("Download zip")}
        </Button>
        {write && <Button onClick={() => setAdd(true)}>{tx("Add to project")}</Button>}
      </div>
      {downloadFailed && <p role="alert">{tx("Could not download the zip.")}</p>}
      <SenderNotice detail={detail} />
      {url ? (
        // The script-free wrapper and its entries enforce separate response CSPs.
        // A sandbox on this outer frame also disables Chromium’s PDF viewer.
        // oxlint-disable-next-line react/iframe-missing-sandbox
        <iframe
          className="min-h-72 w-full flex-1 rounded-lg border bg-white"
          title={detail.manifest.title}
          referrerPolicy="no-referrer"
          src={url}
        />
      ) : (
        <p>{tx("Loading…")}</p>
      )}
      {write && add && (
        <AddToProjectDialog
          environmentId={environmentId}
          detail={detail}
          onClose={() => setAdd(false)}
        />
      )}
    </>
  );
}
