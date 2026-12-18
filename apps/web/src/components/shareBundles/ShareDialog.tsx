import { codeOf } from "./sharingModel";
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
  type ShareBundleErrorCode,
  type ShareBundleId,
  type SharePreview,
  type SharePreviewInput,
  type ShareSelectionItem,
  type SharePreviewExcluded,
  type ScopedThreadRef,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { WHITEBOARD_LIMITS } from "@specweave-studio/shared/officeWhiteboard";
import { useLayoutEffect, useRef, type ReactNode, useEffect, useState, useMemo } from "react";
import { useLocale, useTx } from "../../i18n";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { ensureLocalApi } from "../../localApi";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { resolveAssetUrl } from "@specweave-studio/client-runtime/state/assets";
import { formatLibrarySize } from "../../studio/projectPaneModel";
import {
  usePreparedConnection,
  readPreparedConnection,
  useEnvironmentScope,
} from "../../state/session";
import { useProject, useThreadShell } from "../../state/entities";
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
import {
  scans,
  findings,
  reasons,
  fileScans,
  errors,
  noticeLabels,
  channels,
  tokenKinds,
  isPagePath,
  initialChoices,
  restoreFile,
  removeFile,
  confirmedPreview,
} from "./sharePreviewModel";
import { LinkReceipts, LinkActions, useReceiptOpen } from "./LinkGrantDialog";
import { type DrawingCache, whiteboardExports } from "./whiteboardExports";

type Target = { environmentId: EnvironmentId; projectId: ProjectId; workspaceRoot: string };
type Request = Target & {
  pageTitles?: ReadonlyMap<string, string>;
  items: readonly ShareSelectionItem[];
  name: string;
  onClose: () => void;
};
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
  const project = useProject(
    target.projectId ? { environmentId: target.environmentId, projectId: target.projectId } : null,
  );
  const enabled = !!target.projectId && !!project && !isPersonalAssistantProject(project);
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
  const items = enabled ? selectedItems(selection, rows) : [];
  function open(pick: readonly ShareSelectionItem[], name = "Persi") {
    if (target.projectId)
      setRequest({
        ...target,
        projectId: target.projectId,
        pageTitles: new Map(
          rows.flatMap((r) =>
            r.item.kind === "html-render" ? [[r.item.attachmentId, r.name] as const] : [],
          ),
        ),
        items: pick,
        name,
        onClose: () => setRequest(null),
      });
  }
  return {
    enabled,
    header: (
      <>
        {!!items.length && (
          <Button size="sm" onClick={() => open(items)}>
            {tx("Share…")} ({items.length})
          </Button>
        )}
        {enabled && request && <ShareDialog {...request} />}
      </>
    ),
    checkbox(id: string) {
      const row = lookup.get(id);
      return row && enabled ? (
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
      return row && enabled ? (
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
  const project = useProject(
    thread?.projectId
      ? { environmentId: threadRef.environmentId, projectId: thread.projectId }
      : null,
  );
  if (!thread?.projectId || !project || isPersonalAssistantProject(project)) return null;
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
  busy,
}: {
  row: SharePreviewExcluded;
  busy: boolean;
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
        data-choice=""
        disabled={busy || (required && (!typed || typed !== row.path.split("/").at(-1)))}
        onClick={() => onRestore(typed)}
      >
        {tx("Include")}
      </Button>
    </div>
  );
}

const limit = 200;
function ListWindow<T>({
  rows,
  text,
  render,
}: {
  rows: readonly T[];
  text: (row: T) => string;
  render: (row: T) => ReactNode;
}) {
  const tx = useTx();
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const needle = rows.length > limit ? filter.trim().toLowerCase() : "";
  const matches = needle ? rows.filter((row) => text(row).toLowerCase().includes(needle)) : rows;
  const start = offset < matches.length ? offset : 0;
  return (
    <>
      {rows.length > limit && (
        <input
          type="search"
          className="my-2 w-full rounded-md border px-2 py-1"
          aria-label={tx("Filter paths")}
          placeholder={tx("Filter paths")}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setOffset(0);
          }}
        />
      )}
      {matches.slice(start, start + limit).map(render)}
      {start > 0 && (
        <Button size="sm" variant="outline" onClick={() => setOffset(start - limit)}>
          {tx("Previous page")}
        </Button>
      )}
      {start + limit < matches.length && (
        <Button size="sm" variant="outline" onClick={() => setOffset(start + limit)}>
          {tx("Show more")}
        </Button>
      )}
    </>
  );
}

// Match Library's decimal scale and rounding. Intl supplies localized unit names.
function sizeFormatter(locale: string) {
  const units: Record<string, string> = {
    bytes: "byte",
    KB: "kilobyte",
    MB: "megabyte",
    GB: "gigabyte",
    TB: "terabyte",
  };
  const formats = new Map<string, Intl.NumberFormat>();
  return (bytes: number) => {
    const [amount, unit] = formatLibrarySize(bytes).split(" ");
    let format = formats.get(unit!);
    if (!format) {
      format = new Intl.NumberFormat(locale, {
        style: "unit",
        unit: units[unit!]!,
        unitDisplay: unit === "bytes" ? "long" : "short",
        maximumFractionDigits: 1,
      });
      formats.set(unit!, format);
    }
    return format.format(Number(amount));
  };
}

export function PreviewDetails({
  preview: p,
  drawing = false,
  busy = false,
  selectedItems,
  remove,
  restore,
  leavePage,
  includeFlagged,
  revoke,
  pageTitles,
  name,
}: {
  preview: SharePreview;
  drawing?: boolean;
  busy?: boolean;
  selectedItems?: readonly ShareSelectionItem[];
  remove: (path: string) => void;
  restore: (row: SharePreviewExcluded, name: string) => void;
  includeFlagged?: readonly string[];
  revoke?: (path: string) => void;
  leavePage?: (attachment: string) => void;
  pageTitles?: ReadonlyMap<string, string> | undefined;
  name?: string;
}) {
  const tx = useTx();
  const locale = useLocale();
  const size = useMemo(() => sizeFormatter(locale), [locale]);
  const rowClass = "flex flex-wrap items-center justify-between gap-2 border-b py-2 text-xs";
  const pathClass = "min-w-32 flex-1 [overflow-wrap:anywhere] whitespace-pre-wrap";
  const counts = [
    p.scan.checked,
    p.scan.partlyChecked,
    p.scan.notCheckedBinary,
    p.scan.notCheckedBudget,
  ];
  const included = useMemo(() => {
    type Entry = {
      path: string;
      size: number;
      type: string;
      source?: string;
      attachment?: string;
      title?: string;
    };
    const rows: Entry[] = p.files.map((f) => ({ ...f, source: f.sourcePath }));
    let index = 0;
    // The service emits numbered views in the same order as the included pages.
    for (const file of p.generated ?? []) {
      if (file.role === "view" && /^page-\d+\.html$/.test(file.path) && index < p.pages.length) {
        const page = p.pages[index++]!;
        rows.push({
          path: file.path,
          size: page.size,
          type: "page",
          attachment: page.attachmentId,
          title: pageTitles?.get(page.attachmentId) ?? name ?? page.attachmentId,
        });
      } else rows.push({ ...file, type: shareEntryTypeOf(file.path) });
    }
    for (const page of p.pages.slice(index))
      rows.push({
        path: pageTitles?.get(page.attachmentId) ?? name ?? page.attachmentId,
        size: page.size,
        type: "page",
        attachment: page.attachmentId,
      });
    return rows;
  }, [p, pageTitles, name]);
  const pageNames = useMemo(() => {
    // Withheld views are absent from pages, but consume a number in selection order.
    const paths = new Set<string>();
    for (const file of p.generated ?? [])
      if (file.role === "view" && isPagePath(file.path)) paths.add(file.path);
    for (const row of p.excluded)
      if (row.override === "type-name" && isPagePath(row.path)) paths.add(row.path);
    const ordered = [...paths].sort((a, b) => parseInt(a.slice(5), 10) - parseInt(b.slice(5), 10));
    const names = new Map<string, string>();
    const seen = new Set<string>();
    for (const item of selectedItems ?? []) {
      if (item.kind !== "html-render") continue;
      const key = JSON.stringify([item.threadId, item.attachmentId]);
      if (seen.has(key)) continue;
      const path = ordered[seen.size];
      seen.add(key);
      if (path) names.set(path, pageTitles?.get(item.attachmentId) ?? name ?? item.attachmentId);
    }
    return names;
  }, [p, selectedItems, pageTitles, name]);
  const displayPath = (path: string) =>
    pageNames.has(path) ? pageNames.get(path) + " · " + path : path;
  const notices = useMemo(() => {
    const pending = new Set(
      drawing
        ? p.files
            .filter((f) => f.type === "whiteboard")
            .slice(0, 20)
            .map((f) => f.path)
        : [],
    );
    return [
      ...[...pending].map((path) => ({ path, label: noticeLabels.drawing })),
      ...(p.noImage ?? [])
        .filter((path) => !pending.has(path))
        .map((path) => ({ path, label: noticeLabels.noImage })),
      ...(p.noView ?? []).map((path) => ({ path, label: noticeLabels.noView })),
      ...(p.skippedGenerated ?? []).map((path) => ({ path, label: noticeLabels.conflict })),
    ];
  }, [p, drawing]);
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
          <ListWindow
            rows={p.findings}
            text={(f) => displayPath(f.path)}
            render={(f) => (
              <div className={rowClass} key={JSON.stringify([f.path, f.finding, f.detail])}>
                <bdi className={pathClass}>{displayPath(f.path)}</bdi>
                <span>
                  {tx(findings[f.finding])}
                  {f.finding === "token" && f.detail && tokenKinds.includes(f.detail) && (
                    <> · {tx(f.detail)}</>
                  )}{" "}
                  · {tx(fileScans[f.scan])} ·{" "}
                  {tx(f.included ? "In this bundle" : "Outside this bundle")}
                </span>
              </div>
            )}
          />
        </section>
      )}
      <ListWindow
        rows={notices}
        text={(r) => r.path}
        render={({ path, label }) => (
          <p key={label + path} className="break-all">
            {path} · {tx(label)}
          </p>
        )}
      />
      <details open={p.excluded.length > 0 && p.excluded.length <= 6}>
        <summary className="cursor-pointer font-medium">
          {tx("Excluded")} ({p.excluded.length})
        </summary>
        <ListWindow
          rows={p.excluded}
          text={(r) => displayPath(r.path)}
          render={(row) => (
            <div key={row.path} className={rowClass}>
              <bdi className={pathClass}>{displayPath(row.path)}</bdi>
              {tx(reasons[row.reason])}
              <Restore busy={busy} row={row} onRestore={(typed) => restore(row, typed)} />
            </div>
          )}
        />
      </details>
      <section>
        <strong>
          {tx("Included")} ({p.count}) · {size(p.totalBytes)}
        </strong>
        <ListWindow
          rows={included}
          text={(f) => f.path + " " + (f.title ?? "")}
          render={(file) => (
            <div key={file.attachment ?? file.path} className={rowClass}>
              <bdi className={pathClass}>
                {file.title && <>{file.title} · </>}
                {file.path}
              </bdi>
              <span className="text-muted-foreground">
                {file.type === "file" ? tx("Bundle file") : tx(file.type)} · {size(file.size)}
              </span>
              {file.source || file.attachment || includeFlagged?.includes(file.path) ? (
                <Button
                  size="sm"
                  variant="destructive-outline"
                  disabled={busy}
                  data-choice=""
                  onClick={() =>
                    file.attachment
                      ? leavePage?.(file.attachment)
                      : file.source
                        ? remove(file.source)
                        : revoke?.(file.path)
                  }
                >
                  {tx("Leave out")}
                </Button>
              ) : (
                <span className="text-muted-foreground">{tx("Follows the selection")}</span>
              )}
            </div>
          )}
        />
      </section>
    </div>
  );
}

function startBrowserDownload(url: string, title: string) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener";
  link.download = title + ".zip";
  link.referrerPolicy = "no-referrer";
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

export function ShareDialog(props: Request) {
  return (
    <LinkReceipts key={props.environmentId}>
      <ShareSession
        key={JSON.stringify([props.environmentId, props.projectId, props.workspaceRoot])}
        {...props}
      />
    </LinkReceipts>
  );
}

function ShareSession({
  environmentId,
  projectId,
  items: originalItems,
  name,
  workspaceRoot,
  onClose,
  pageTitles,
}: Request) {
  const tx = useTx();
  const [items, setItems] = useState(originalItems);
  const [title, setTitle] = useState(name.slice(0, 200));
  const [choices, setChoices] = useState(initialChoices);
  const mounted = useRef(false);
  const savePending = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [changed, setChanged] = useState(false);
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const primary = usePrimaryEnvironmentId();
  const preview = useAtomCommand(shareBundles.preview, { reportFailure: false });
  const readBoard = useAtomCommand(shareBundles.readBoard, { reportFailure: false });
  const freeze = useAtomCommand(shareBundles.freeze, { reportFailure: false });
  const exportZip = useAtomCommand(shareBundles.exportZip, { reportFailure: false });
  const open = useAtomCommand(shareBundles.open, { reportFailure: false });
  const selection = useMemo(
    () => ({ environmentId, projectId, items, choices, workspaceRoot, retry }),
    [environmentId, projectId, items, choices, workspaceRoot, retry],
  );
  const input = useMemo(() => ({ selection, title: title.trim() }), [selection, title]);
  const [result, setResult] = useState<{
    input: typeof input;
    receipt: Receipt;
    drawing?: boolean;
  } | null>(null);
  const [previewError, setPreviewError] = useState<{
    input: typeof input;
    code: ShareBundleErrorCode;
  } | null>(null);
  const [saveError, setSaveError] = useState<{
    input: typeof input;
    code: ShareBundleErrorCode;
  } | null>(null);
  const receiptOpen = useReceiptOpen();
  const frozen = useRef<{ receipt: Receipt; id: ShareBundleId; rootHash: string } | null>(null);
  const [readyDownload, setReadyDownload] = useState<{
    receipt: Receipt;
    url: string;
    expiresAt: number;
  } | null>(null);
  const current = read && result?.input === input && !result.drawing ? result.receipt : null;
  const drawings = useRef<{ selection: typeof selection; cache: DrawingCache } | null>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const prepared = usePreparedConnection(environmentId);
  const connected = prepared._tag === "Some";
  const desktop = !!window.desktopBridge || window.location.protocol === "studio:";
  const native =
    desktop &&
    primary === environmentId &&
    !!window.desktopBridge?.pickSaveFile &&
    !isLocalEnvironmentDisabled();
  const unavailable = !write
    ? tx("Write access is required to save a zip.")
    : !connected
      ? tx("Connect to the environment to save a zip.")
      : desktop && !native && !window.desktopBridge?.downloadShareZip
        ? tx("Open this project in a browser to download the zip.")
        : null;
  useEffect(() => {
    if (!read || !input.title || !items.length) return;
    let stale = false;
    const controller = new AbortController();
    async function load() {
      const request = { projectId, items, title: input.title, choices };
      const first = unwrap(await preview({ environmentId, input: request }));
      if (stale) return;
      if (first.files.some((file) => file.type === "whiteboard"))
        setResult({ input, receipt: { input: request, preview: first }, drawing: true });
      if (drawings.current?.selection !== selection)
        drawings.current = { selection, cache: new Map() };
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
        controller.signal,
        drawings.current.cache,
      );
      let final = first;
      // Retry only if the server named a drawing we can actually drop.
      while (whiteboards.length) {
        if (stale) return;
        const response = await preview({ environmentId, input: { ...request, whiteboards } });
        if (response._tag === "Success") {
          final = response.value;
          break;
        }
        const failure = squashAtomCommandFailure(response);
        if (
          codeOf(failure) !== "invalid" ||
          !failure ||
          typeof failure !== "object" ||
          !("path" in failure)
        )
          throw failure;
        const remaining = whiteboards.filter((pair) => pair.path !== failure.path);
        if (remaining.length === whiteboards.length) throw failure;
        whiteboards = remaining;
      }
      if (!stale)
        setResult({
          input,
          receipt: {
            input: whiteboards.length ? { ...request, whiteboards } : request,
            preview: final,
          },
        });
    }
    const timer = setTimeout(
      () =>
        void load().catch((error) => {
          if (!stale) setPreviewError({ input, code: codeOf(error) });
        }),
      250,
    );
    return () => {
      stale = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    input,
    selection,
    read,
    items,
    projectId,
    choices,
    environmentId,
    preview,
    readBoard,
    workspaceRoot,
  ]);
  const browserDownload = !desktop && readyDownload?.receipt === current ? readyDownload : null;
  async function freezeCurrent(receipt: Receipt) {
    if (frozen.current?.receipt === receipt) return frozen.current;
    const { manifest } = unwrap(
      await freeze({ environmentId, input: confirmedPreview(receipt.input, receipt.preview) }),
    );
    return (frozen.current = { receipt, id: manifest.id, rootHash: manifest.rootHash });
  }
  async function prepareLink() {
    if (
      !current ||
      !write ||
      !readPreparedConnection(environmentId) ||
      savePending.current ||
      !current.preview.count ||
      current.preview.conflict
    )
      throw new Error();
    const { id, rootHash } = await freezeCurrent(current);
    return { bundleId: id, rootHash };
  }
  function invalidateLinkTarget(code: "not_found" | "preview_mismatch") {
    if (frozen.current?.receipt === current) frozen.current = null;
    if (code === "preview_mismatch") {
      setChanged(true);
      setRetry((r) => r + 1);
    }
  }
  async function save() {
    if (
      !current ||
      unavailable ||
      !readPreparedConnection(environmentId) ||
      savePending.current ||
      !current.preview.count ||
      current.preview.conflict
    )
      return;
    savePending.current = true;
    setSaving(true);
    setSaveError(null);
    setChanged(false);
    try {
      if (
        browserDownload &&
        browserDownload.expiresAt > Date.now() &&
        new URL(browserDownload.url).origin ===
          new URL(readPreparedConnection(environmentId)!.httpBaseUrl).origin
      ) {
        startBrowserDownload(browserDownload.url, current.input.title);
        return;
      }
      setReadyDownload(null);
      const path = native
        ? await ensureLocalApi().dialogs.pickSaveFile?.(current.input.title)
        : null;
      if (!mounted.current || (native && !path)) return;
      if ((path && !path.endsWith(".zip")) || !readPreparedConnection(environmentId)) {
        setSaveError({ input, code: "invalid" });
        return;
      }
      const { id } = await freezeCurrent(current);
      if (!mounted.current) return;
      if (path) unwrap(await exportZip({ environmentId, input: { id, path } }));
      else {
        const view = unwrap(await open({ environmentId, input: { id } }));
        if (!mounted.current) return;
        const connection = readPreparedConnection(environmentId);
        const url = connection && resolveAssetUrl(connection.httpBaseUrl, view.relativeUrl + "zip");
        if (!url || !connection || new URL(url).origin !== new URL(connection.httpBaseUrl).origin)
          throw new Error();
        if (desktop) {
          const outcome = await ensureLocalApi().dialogs.downloadShareZip?.(url);
          if (outcome === "cancelled") return;
          if (outcome !== "completed") throw new Error();
        } else if (!navigator.userActivation?.isActive) {
          // Freezing a large selection can outlast the activating click. Let the
          // user start the download synchronously without navigating this tab.
          setReadyDownload({ receipt: current, url, expiresAt: view.expiresAt });
          return;
        } else {
          startBrowserDownload(url, current.input.title);
        }
      }
      if (mounted.current) onClose();
    } catch (error) {
      if (!mounted.current) return;
      const code = codeOf(error);
      if (code === "preview_mismatch") {
        setChanged(true);
        setRetry((r) => r + 1);
      } else {
        if (code === "not_found" && frozen.current?.receipt === current) frozen.current = null;
        setSaveError({ input, code });
      }
    } finally {
      savePending.current = false;
      if (mounted.current) setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (!open && receiptOpen) return details.cancel();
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
                ref={titleField}
                value={title}
                maxLength={200}
                aria-invalid={!input.title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setSaveError(null);
                  setPreviewError(null);
                  if (!e.target.value.trim()) setChanged(false);
                }}
              />
            </label>
            {!input.title && <p role="alert">{tx("A title is required")}</p>}
            {changed && <p role="alert">{tx(errors.preview_mismatch)}</p>}
            {!read ? (
              <p role="alert">{tx("Read access required")}</p>
            ) : !items.length ? (
              <p role="status">{tx("No files selected")}</p>
            ) : previewError?.input === input ? (
              <p role="alert">
                {tx(errors[previewError.code])}{" "}
                <Button size="sm" onClick={() => setRetry((r) => r + 1)}>
                  {tx("Retry")}
                </Button>
              </p>
            ) : !current && input.title ? (
              <p role="status">{tx("Preparing preview…")}</p>
            ) : null}
            {read && items.length > 0 && result && (
              <div
                aria-busy={!current}
                className={!current && !result.drawing ? "opacity-50" : undefined}
                onClickCapture={(event) => {
                  if (
                    !(event.target instanceof Element) ||
                    !event.target.closest("button[data-choice]")
                  )
                    return;

                  titleField.current?.focus({ preventScroll: true });
                }}
              >
                <PreviewDetails
                  preview={result.receipt.preview}
                  busy={!current}
                  selectedItems={result.receipt.input.items}
                  drawing={
                    !!result.drawing && result.input === input && previewError?.input !== input
                  }
                  pageTitles={pageTitles}
                  name={name}
                  includeFlagged={choices.includeFlagged}
                  revoke={(path) =>
                    setChoices((previous) => ({
                      ...previous,
                      includeFlagged: previous.includeFlagged.filter((p) => p !== path),
                    }))
                  }
                  leavePage={(attachment) => {
                    setItems((previous) =>
                      previous.filter(
                        (i) => i.kind !== "html-render" || i.attachmentId !== attachment,
                      ),
                    );
                    // Removing a page may renumber the other generated paths.
                    setChoices((previous) => ({ ...previous, includeFlagged: [] }));
                  }}
                  remove={(path) => setChoices((previous) => removeFile(previous, path))}
                  restore={(row, typed) =>
                    setChoices((previous) => restoreFile(previous, row, typed))
                  }
                />
              </div>
            )}
          </fieldset>
        </DialogPanel>
        {unavailable && (
          <p className="px-6 text-sm" role="alert">
            {unavailable}
          </p>
        )}
        {saveError?.input === input && (
          <p className="px-6 text-sm" role="alert">
            {tx(errors[saveError.code])}{" "}
            <Button
              size="sm"
              disabled={!!unavailable || !current || saving}
              onClick={() => void save()}
            >
              {tx("Retry")}
            </Button>
          </p>
        )}

        <DialogFooter className="flex-wrap sm:justify-start">
          <Button
            disabled={
              !!unavailable || saving || !current?.preview.count || !!current.preview.conflict
            }
            onClick={() => void save()}
          >
            {browserDownload ? tx("Download zip") : tx("Save as zip")}
          </Button>
          {prepared._tag === "Some" && prepared.value && current ? (
            <LinkActions
              environmentId={environmentId}
              title={current.input.title}
              prepare={prepareLink}
              onStale={invalidateLinkTarget}
              disabled={saving || !write || !current.preview.count || !!current.preview.conflict}
              onCreated={() => setChanged(false)}
            />
          ) : (
            channels.slice(0, 2).map((label) => (
              <Button key={label} variant="outline" size="sm" disabled>
                {tx(label)}
              </Button>
            ))
          )}
          {channels.slice(2).map((label) => (
            <Button size="sm" variant="outline" key={label} disabled>
              {tx(label)}
            </Button>
          ))}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
