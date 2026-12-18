import { resolveAssetUrl } from "@specweave-studio/client-runtime/state/assets";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ShareBundleId,
} from "@specweave-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useTx } from "../../i18n";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { shareBundles } from "../../studio/shareBundles";
import { Button } from "../ui/button";
import { AddToProjectDialog } from "./AddToProjectDialog";
import { SenderNotice } from "./ImportBundleDialog";
import { unwrap } from "./sharingModel";

type Props = { environmentId: EnvironmentId; id: ShareBundleId };
export function BundleViewer({ environmentId, id }: Props) {
  const connection = usePreparedConnection(environmentId);
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const tx = useTx(),
    navigate = useNavigate();
  const base = connection._tag === "Some" && read ? connection.value.httpBaseUrl : null;
  return (
    <main className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-4">
      <div>
        <Button
          variant="outline"
          onClick={() =>
            void navigate({
              to: "/settings/integrations/sharing",
              search: { machine: environmentId },
            })
          }
        >
          {tx("Sharing")}
        </Button>
      </div>
      {base ? (
        <Viewing
          key={JSON.stringify([environmentId, id, base])}
          environmentId={environmentId}
          id={id}
          base={base}
        />
      ) : (
        <p>{tx("File access is required.")}</p>
      )}
    </main>
  );
}
function Viewing({ environmentId, id, base }: Props & { base: string }) {
  const tx = useTx();
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const query = useEnvironmentQuery(shareBundles.get({ environmentId, input: { id } }));
  const detail = query.data;
  const open = useAtomCommand(shareBundles.open, { reportFailure: false });
  const [add, setAdd] = useState(false);
  const [scripts, setScripts] = useState(false);
  const [retry, setRetry] = useState(0);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const origin = detail?.local.origin;
  useEffect(() => {
    if (!origin) return;
    let stale = false;
    setFailed(false);
    setUrl("");
    async function load() {
      try {
        const view = unwrap(await open({ environmentId, input: { id, runScripts: scripts } }));
        const src = resolveAssetUrl(base, view.relativeUrl);
        if (
          !src ||
          new URL(src).origin !== new URL(base).origin ||
          view.scripts !== (origin === "own" || scripts)
        )
          throw new Error();
        if (!stale) setUrl(src);
      } catch {
        if (!stale) setFailed(true);
      }
    }
    void load();
    return () => {
      stale = true;
    };
  }, [base, environmentId, id, open, origin, scripts, retry]);
  if (query.isFailure || failed)
    return (
      <div>
        <p role="alert">{tx("Could not open this bundle.")}</p>
        <Button
          variant="outline"
          onClick={() => {
            query.refresh();
            setRetry((r) => r + 1);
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
          <Button variant="outline" disabled={!url} onClick={() => setScripts(true)}>
            {tx("Run scripts")}
          </Button>
        )}
        {write && <Button onClick={() => setAdd(true)}>{tx("Add to project")}</Button>}
      </div>
      <SenderNotice detail={detail} />
      {url ? (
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
