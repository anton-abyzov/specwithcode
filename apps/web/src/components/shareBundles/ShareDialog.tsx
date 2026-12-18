import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  AuthFilesystemReadScope,
  shareEntryTypeOf,
  type EnvironmentId,
  type ProjectId,
  type ShareBundleId,
  type SharePreview,
  type SharePreviewInput,
  type ShareSelectionItem,
  type SharePreviewExcluded,
  type ScopedThreadRef,
} from "@specweave-studio/contracts";
import { WHITEBOARD_LIMITS } from "@specweave-studio/shared/officeWhiteboard";
import { useEffect, useState, useMemo } from "react";
import { useTx } from "../../i18n";
import { ensureLocalApi } from "../../localApi";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useThreadShell } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { shareBundles } from "../../studio/shareBundles";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { MenuItem } from "../ui/menu";
import { emptySelection, selectedItems, toggleSelection, type PickRow } from "./selectionModel";
import { initialChoices, restoreFile, removeFile, confirmedPreview } from "./sharePreviewModel";
import { whiteboardExports } from "./whiteboardExports";

type Target = { environmentId: EnvironmentId; projectId: ProjectId; workspaceRoot: string };
type Request = Target & { items: readonly ShareSelectionItem[]; name: string; onClose: () => void };
type Receipt = { input: SharePreviewInput & { title: string }; preview: SharePreview };
function unwrap<A, E>(result: AtomCommandResult<A, E>) {
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  return result.value;
}

export function useShareSelection(
  target: Omit<Target, "projectId"> & { projectId: ProjectId | undefined },
  rows: PickRow[],
) {
  const tx = useTx();
  const [selection, setSelection] = useState(emptySelection);
  const [request, setRequest] = useState<Request | null>(null);
  const key = JSON.stringify([target.environmentId, target.projectId, target.workspaceRoot]);
  const [scope, setScope] = useState(key);
  if (scope !== key) {
    setScope(key);
    setSelection(emptySelection);
    setRequest(null);
  }
  const lookup = new Map(rows.map((row) => [row.id, row]));
  const items = selectedItems(selection, rows);
  function open(pick: readonly ShareSelectionItem[], name = "Persi") {
    if (target.projectId)
      setRequest({
        ...target,
        projectId: target.projectId,
        items: pick,
        name,
        onClose: () => setRequest(null),
      });
  }
  return {
    header: (
      <>
        {!!items.length && (
          <Button size="sm" onClick={() => open(items)}>
            {tx("Share…")} ({items.length})
          </Button>
        )}
        {request && <ShareDialog {...request} />}
      </>
    ),
    checkbox(id: string) {
      const row = lookup.get(id);
      return row && target.projectId ? (
        <Checkbox
          onMouseDown={(event) => {
            if (event.shiftKey) event.preventDefault();
          }}
          aria-label={row.name}
          checked={selection.ids.has(id)}
          onCheckedChange={(_, details) =>
            setSelection((s) =>
              toggleSelection(
                s,
                rows,
                id,
                "shiftKey" in details.event && details.event.shiftKey === true,
              ),
            )
          }
        />
      ) : null;
    },
    menu(id: string) {
      const row = lookup.get(id);
      return row && target.projectId ? (
        <MenuItem onClick={() => open([row.item], row.name)}>{tx("Share…")}</MenuItem>
      ) : null;
    },
  };
}

export function SharePageButton({
  threadRef,
  attachmentId,
  title,
}: {
  threadRef: ScopedThreadRef;
  attachmentId: string;
  title: string;
}) {
  const thread = useThreadShell(threadRef);
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const items = useMemo(
    () => [{ kind: "html-render" as const, threadId: threadRef.threadId, attachmentId }],
    [attachmentId, threadRef.threadId],
  );
  if (!thread?.projectId) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {tx("Share…")}
      </Button>
      {open && (
        <ShareDialog
          environmentId={threadRef.environmentId}
          projectId={thread.projectId}
          workspaceRoot=""
          items={items}
          name={title}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Restore({
  row,
  onRestore,
}: {
  row: SharePreviewExcluded;
  onRestore: (name: string) => void;
}) {
  const tx = useTx();
  const [typed, setTyped] = useState("");
  const required = row.override === "type-name";
  if (row.override === "never") return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {required && (
        <input
          className="min-w-0 rounded-md border px-2 py-1"
          aria-label={tx("Type the file name")}
          placeholder={tx("Type the file name")}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={required && (!typed || typed !== row.path.split("/").at(-1))}
        onClick={() => onRestore(typed)}
      >
        {tx("Include")}
      </Button>
    </div>
  );
}

const scans = {
  checked: "Checked",
  "partly-checked": "Partly checked",
  "not-checked-binary": "Not checked (binary)",
  "not-checked-budget": "Not checked (limit)",
};
const findings = {
  token: "Token",
  "home-path": "Names your home folder",
  "user-name": "Names your user account",
};
const reasons = {
  link: "Symbolic link",
  "hard-link": "Hard link",
  "version-control": "Version control",
  "tool-settings": "Tool settings",
  rebuildable: "Rebuildable",
  "system-file": "System file",
  "working-notes": "Working notes",
  "secret-name": "Sensitive name",
  protected: "Protected",
  "form-responses": "Form responses",
  token: "Token",
  "unsafe-name": "Unsafe name",
  "special-file": "Special file",
  unreadable: "Unreadable",
  removed: "Removed",
};
export function PreviewDetails({
  preview: p,
  remove,
  restore,
}: {
  preview: SharePreview;
  remove: (path: string) => void;
  restore: (row: SharePreviewExcluded, name: string) => void;
}) {
  const tx = useTx();
  const rowClass = "flex flex-wrap items-center justify-between gap-2 border-b py-2 text-xs";
  const pathClass = "min-w-32 flex-1 [overflow-wrap:anywhere] whitespace-pre-wrap";
  const counts = [
    p.scan.checked,
    p.scan.partlyChecked,
    p.scan.notCheckedBinary,
    p.scan.notCheckedBudget,
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted p-3 sm:grid-cols-4">
        {Object.values(scans).map((label, i) => (
          <div key={label} className="text-xs text-muted-foreground">
            <strong className="block text-base text-foreground">{counts[i]}</strong>
            {tx(label)}
          </div>
        ))}
      </div>
      {p.conflict && (
        <p role="alert">
          {tx("Name conflict")} · {p.conflict.first} / {p.conflict.second}
        </p>
      )}
      {p.findings.length > 0 && (
        <section className="rounded-lg border border-destructive/40 p-3">
          <strong>
            {tx("Findings")} ({p.findings.length})
          </strong>
          {p.findings.map((f) => (
            <div className={rowClass} key={JSON.stringify([f.path, f.finding, f.detail])}>
              <bdi className={pathClass}>{f.path}</bdi>
              <span>
                {tx(findings[f.finding])} {f.detail} · {tx(scans[f.scan])} ·{" "}
                {tx(f.included ? "Included" : "Excluded")}
              </span>
            </div>
          ))}
        </section>
      )}
      {[
        ...(p.noImage ?? []).map((path) => [path, "No image"] as const),
        ...(p.noView ?? []).map((path) => [path, "No preview"] as const),
        ...(p.skippedGenerated ?? []).map((path) => [path, "Name conflict"] as const),
      ].map(([path, label]) => (
        <p key={label + path} className="break-all">
          {path} · {tx(label)}
        </p>
      ))}
      <details open={p.excluded.length > 0 && p.excluded.length <= 6}>
        <summary className="cursor-pointer font-medium">
          {tx("Excluded")} ({p.excluded.length})
        </summary>
        {p.excluded.map((row) => (
          <div key={row.path} className={rowClass}>
            <bdi className={pathClass}>{row.path}</bdi>
            {tx(reasons[row.reason])}
            <Restore row={row} onRestore={(name) => restore(row, name)} />
          </div>
        ))}
      </details>
      <section>
        <strong>
          {tx("Included")} ({p.count}) · {p.totalBytes.toLocaleString()} B
        </strong>
        {[...p.files, ...(p.generated ?? [])].map((file) => (
          <div key={file.path} className={rowClass}>
            <bdi className={pathClass}>{file.path}</bdi>
            <span className="text-muted-foreground">
              {tx("type" in file ? file.type : shareEntryTypeOf(file.path))} ·{" "}
              {file.size.toLocaleString()} B
            </span>
            {"sourcePath" in file && (
              <Button size="sm" variant="ghost" onClick={() => remove(file.sourcePath)}>
                {tx("Remove")}
              </Button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}

export function ShareDialog({
  environmentId,
  projectId,
  items,
  name,
  workspaceRoot,
  onClose,
}: Request) {
  const tx = useTx();
  const [title, setTitle] = useState(name.slice(0, 200));
  const [choices, setChoices] = useState(initialChoices);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [frozen, setFrozen] = useState<{
    receipt: Receipt;
    id: ShareBundleId;
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const primary = usePrimaryEnvironmentId();
  const canSave =
    primary === environmentId &&
    write &&
    typeof window !== "undefined" &&
    !!window.desktopBridge?.pickSaveFile;
  const preview = useAtomCommand(shareBundles.preview, { reportFailure: false });
  const readBoard = useAtomCommand(shareBundles.readBoard, { reportFailure: false });
  const freeze = useAtomCommand(shareBundles.freeze, { reportFailure: false });
  const exportZip = useAtomCommand(shareBundles.exportZip, { reportFailure: false });
  const input = useMemo(
    () => ({ environmentId, projectId, items, title: title.trim(), choices, workspaceRoot, retry }),
    [environmentId, projectId, items, title, choices, workspaceRoot, retry],
  );
  const [ready, setReady] = useState<typeof input | null>(null);
  const current = read && ready === input ? receipt : null;
  useEffect(() => {
    if (!read || !input.title) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setError("");
      setReceipt(null);
      const request = { projectId, items, title: input.title, choices };
      const first = unwrap(await preview({ environmentId, input: request }));
      if (signal.aborted) return;
      let whiteboards = await whiteboardExports(
        first.files,
        async (relativePath) => {
          const board = unwrap(
            await readBoard({
              environmentId,
              input: { cwd: workspaceRoot, relativePath, maxBytes: WHITEBOARD_LIMITS.bytes },
            }),
          );
          return board.truncated ? null : board.contents;
        },
        signal,
      );
      if (signal.aborted) return;
      // The server can decline a drawing the browser could export. Drop only
      // that pair and ask for a new inventory, including the no-image notice.
      let final = first;
      while (whiteboards.length && !signal.aborted) {
        const result = await preview({ environmentId, input: { ...request, whiteboards } });
        if (result._tag === "Success") {
          final = result.value;
          break;
        }
        const failure = squashAtomCommandFailure(result);
        if (
          !failure ||
          typeof failure !== "object" ||
          !("code" in failure) ||
          failure.code !== "invalid" ||
          !("path" in failure)
        )
          throw failure;
        const remaining = whiteboards.filter((pair) => pair.path !== failure.path);
        if (remaining.length === whiteboards.length) throw failure;
        whiteboards = remaining;
      }
      if (!signal.aborted) {
        setReady(input);
        setReceipt({
          input: whiteboards.length ? { ...request, whiteboards } : request,
          preview: final,
        });
      }
    }
    const timer = setTimeout(
      () =>
        void load().catch((e) => {
          if (!signal.aborted) setError(String(e));
        }),
      250,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [input, read, projectId, items, choices, environmentId, workspaceRoot, preview, readBoard]);
  async function save() {
    if (!current || !canSave || saving) return;
    setSaving(true);
    setError("");
    try {
      const path = await ensureLocalApi().dialogs.pickSaveFile?.(current.input.title);
      if (!path) return;
      const id =
        frozen?.receipt === current
          ? frozen.id
          : unwrap(
              await freeze({
                environmentId,
                input: confirmedPreview(current.input, current.preview),
              }),
            ).manifest.id;
      setFrozen({ receipt: current, id });
      unwrap(await exportZip({ environmentId, input: { id, path } }));
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl!" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{tx("Share files")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-4 text-sm">
            <label className="block">
              {tx("Title")}
              <input
                className="mt-1 block w-full rounded-md border bg-background px-3 py-2"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            {!read ? (
              <p role="alert">{tx("Read access required")}</p>
            ) : error ? (
              <div role="alert" className="break-words text-destructive">
                {error}{" "}
                <Button size="sm" onClick={() => setRetry((r) => r + 1)}>
                  {tx("Retry")}
                </Button>
              </div>
            ) : !current && input.title ? (
              <p role="status">{tx("Preparing preview…")}</p>
            ) : null}
            {current && (
              <PreviewDetails
                preview={current.preview}
                remove={(path) => setChoices(removeFile(choices, path))}
                restore={(row, typed) => setChoices(restoreFile(choices, row, typed))}
              />
            )}
          </fieldset>
        </DialogPanel>
        <DialogFooter className="flex-wrap sm:justify-start">
          {canSave && (
            <Button
              disabled={saving || !current?.preview.count || !!current.preview.conflict}
              onClick={() => void save()}
            >
              {tx("Save as zip")}
            </Button>
          )}
          {["Private link", "Public link", "Share with a person"].map((label) => (
            <Button size="sm" variant="ghost-muted" key={label} disabled>
              {tx(label)}
            </Button>
          ))}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
