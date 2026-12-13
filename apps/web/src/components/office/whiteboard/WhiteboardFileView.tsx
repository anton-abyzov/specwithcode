import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import { AuthFilesystemWriteScope, type EnvironmentId } from "@specweave-studio/contracts";
import { WHITEBOARD_LIMITS, isWhiteboardPath } from "@specweave-studio/shared/officeWhiteboard";
import { Cause } from "effect";
import { type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useTheme } from "~/hooks/useTheme";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { useTx } from "../../../i18n";
import { LooseFileGrantContext, looseFileFailure } from "../../../lib/openHostFile";
import { fileSaveErrorMessage } from "../../files/filePreviewMode";
import {
  clearProjectFileQueryData,
  confirmProjectFileQueryData,
  setProjectFileQueryData,
  useProjectFileQuery,
} from "../../files/projectFilesQueryState";
import { sheetRelativePath } from "../SheetFileView";
import { type WhiteboardSaveOutcome, WhiteboardView } from "./WhiteboardView";

function whiteboardName(path: string): string {
  const base = path.replace(/\\/g, "/").split("/").pop() ?? "whiteboard";
  return base.replace(/\.excalidraw$/i, "") || "whiteboard";
}

/** A `.excalidraw` file from a project or thread folder, in the whiteboard editor. */
export function WhiteboardFileView(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  /** Shown without saving, as a board no project owns is without a grant (1728). */
  readonly readOnly?: boolean | undefined;
}): ReactNode {
  // A loose board opened from Finder with a one-file grant reads and saves by the grant.
  const loose = useContext(LooseFileGrantContext);
  if (loose !== null && loose.path === props.path && props.readOnly !== true)
    return (
      <LooseWhiteboardFileView
        environmentId={props.environmentId}
        path={props.path}
        grantId={loose.grantId}
      />
    );
  return <ProjectWhiteboardFileView {...props} />;
}

function ProjectWhiteboardFileView(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly readOnly?: boolean | undefined;
}): ReactNode {
  const tx = useTx();
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  const file = useProjectFileQuery(props.environmentId, props.cwd, props.path);
  const canWrite = useEnvironmentScope(props.environmentId, AuthFilesystemWriteScope);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const relativePath = sheetRelativePath(props.cwd, props.path);
  const { environmentId, cwd, path } = props;
  // Once the board is read, the machine says when something else writes the file (an agent,
  // another editor), and the board is read again at once instead of at the next timed refresh.
  // The editor then does what it does for any newer copy: shows it, or keeps unsaved edits and
  // says the file changed. An older server has no such call; the timed refresh still runs.
  const watched = useEnvironmentQuery(
    file.data === null
      ? null
      : projectEnvironment.watchFile({
          environmentId: props.environmentId,
          input: { cwd: props.cwd, relativePath: props.path },
        }),
  );
  const change = watched.data?.sequence ?? 0;
  const refreshFile = file.refresh;
  useEffect(() => {
    if (change > 0) refreshFile();
  }, [change, refreshFile]);
  const reload = useCallback(async (): Promise<void> => {
    clearProjectFileQueryData(environmentId, cwd, path);
    file.refresh();
  }, [cwd, environmentId, file, path]);
  const save = useCallback(
    async (contents: string, expectedRevision: string): Promise<WhiteboardSaveOutcome> => {
      // Only the whiteboard that is open, and never more than a whiteboard may hold.
      if (relativePath === null || !isWhiteboardPath(relativePath)) return false;
      if (new TextEncoder().encode(contents).byteLength > WHITEBOARD_LIMITS.bytes) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not save whiteboard",
            description: `A whiteboard holds at most ${WHITEBOARD_LIMITS.bytes / (1024 * 1024)} MB. Remove an image or two.`,
          }),
        );
        return false;
      }
      const result = await writeFile({
        environmentId,
        input: { cwd, relativePath, contents, expectedRevision },
      });
      if (result._tag !== "Success") {
        const message = fileSaveErrorMessage(squashAtomCommandFailure(result));
        if (message !== null) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not save file",
              description: message,
            }),
          );
          return false;
        }
        if (Cause.pretty(result.cause).includes("Conflict:")) {
          clearProjectFileQueryData(environmentId, cwd, path);
          file.refresh();
          return "conflict";
        }
        return false;
      }
      setProjectFileQueryData(environmentId, cwd, path, contents);
      confirmProjectFileQueryData(environmentId, cwd, path, contents);
      return true;
    },
    [cwd, environmentId, file, path, relativePath, writeFile],
  );
  if (!file.data) {
    return (
      <p
        className="m-auto p-6 text-center text-muted-foreground text-sm"
        role={file.error ? "alert" : "status"}
      >
        {file.error ?? tx("Loading…")}
      </p>
    );
  }
  if (file.data.truncated) {
    return (
      <p className="m-auto p-6 text-center text-muted-foreground text-sm" role="alert">
        {tx("This whiteboard is too large to open here.")}
      </p>
    );
  }
  return (
    <WhiteboardView
      // A different file is a different drawing: a fresh editor.
      key={`${environmentId}\0${cwd}\0${path}`}
      draftKey={`${environmentId}\0${cwd}\0${path}`}
      text={file.data.contents}
      name={whiteboardName(path)}
      mode={mode}
      onReload={reload}
      onSave={canWrite && relativePath !== null && props.readOnly !== true ? save : undefined}
    />
  );
}

const folderOf = (path: string) => {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut <= 0 ? path.slice(0, cut + 1) || "/" : path.slice(0, cut);
};

/**
 * A board no project owns, opened from Finder with a one-file grant (1728 D-03):
 * read and saved only by the grant, never by its path. The grant id stays in
 * this component's memory and goes nowhere else: not in a key, a toast or a
 * failure report.
 */
function LooseWhiteboardFileView(props: {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  readonly grantId: string;
}): ReactNode {
  const tx = useTx();
  const { resolvedTheme } = useTheme();
  const mode = resolvedTheme === "dark" ? "dark" : "light";
  const { environmentId, grantId, path } = props;
  const readFile = useAtomCommand(projectEnvironment.readLooseFile, {
    reportFailure: false,
    reportDefect: false,
  });
  const writeFile = useAtomCommand(projectEnvironment.writeLooseFile, {
    reportFailure: false,
    reportDefect: false,
  });
  const [file, setFile] = useState<
    | { readonly kind: "loaded"; readonly text: string; readonly realPath: string }
    | { readonly kind: "error"; readonly message: string }
    | null
  >(null);
  // True once the board has been shown.
  const openRef = useRef(false);
  const load = useCallback(async (): Promise<void> => {
    const result = await readFile({ environmentId, input: { grantId } });
    if (result._tag === "Success") {
      openRef.current = true;
      setFile({ kind: "loaded", text: result.value.contents, realPath: result.value.path });
    } else {
      const message = looseFileFailure(squashAtomCommandFailure(result)).message;
      // A board that is already open stays open, with its unsaved work, when a later read fails
      // (an editor mid-save, the file moved): the next save says what is wrong.
      if (!openRef.current) setFile({ kind: "error", message });
      else
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not reload file",
            description: message,
          }),
        );
    }
  }, [environmentId, grantId, readFile]);
  useEffect(() => {
    void load();
  }, [load]);
  // The read let this connection follow the file: a change on disk is read again at once.
  const realPath = file?.kind === "loaded" ? file.realPath : null;
  const watched = useEnvironmentQuery(
    realPath === null
      ? null
      : projectEnvironment.watchFile({
          environmentId,
          input: { cwd: folderOf(realPath), relativePath: realPath },
        }),
  );
  const change = watched.data?.sequence ?? 0;
  useEffect(() => {
    if (change > 0) void load();
  }, [change, load]);
  const save = useCallback(
    async (contents: string, expectedRevision: string): Promise<WhiteboardSaveOutcome> => {
      if (new TextEncoder().encode(contents).byteLength > WHITEBOARD_LIMITS.bytes) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not save whiteboard",
            description: `A whiteboard holds at most ${WHITEBOARD_LIMITS.bytes / (1024 * 1024)} MB. Remove an image or two.`,
          }),
        );
        return false;
      }
      const result = await writeFile({
        environmentId,
        input: { grantId, contents, expectedRevision },
      });
      if (result._tag === "Success") {
        setFile((current) =>
          current?.kind === "loaded" ? { ...current, text: contents } : current,
        );
        return true;
      }
      const failed = looseFileFailure(squashAtomCommandFailure(result));
      // The board asks for the reload itself on a conflict.
      if (failed.failure === "conflict") return "conflict";
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not save file",
          description: failed.message,
        }),
      );
      return false;
    },
    [environmentId, grantId, writeFile],
  );
  if (file === null || file.kind === "error") {
    return (
      <p
        className="m-auto p-6 text-center text-muted-foreground text-sm"
        role={file === null ? "status" : "alert"}
      >
        {file === null ? tx("Loading…") : file.message}
      </p>
    );
  }
  return (
    <WhiteboardView
      key={`${environmentId}\0loose\0${path}`}
      draftKey={`${environmentId}\0loose\0${path}`}
      text={file.text}
      name={whiteboardName(path)}
      mode={mode}
      onReload={load}
      onSave={save}
    />
  );
}
