import { RegistryContext } from "@effect/atom-react";
import { shareBundles } from "../../studio/shareBundles";
/**
 * Opens what the operating system handed to the desktop app (1728): a board
 * double-clicked in Finder, or a `studio://app/artifact` link.
 *
 * A file goes to the project whose folder holds it, in that project's viewer.
 * A file no project owns opens as a loose file with "Add to project…", which
 * copies it into a project and opens the copy there. Opened from Finder, it
 * comes with a one-file grant from the desktop app's own process and is
 * editable in place; the grant id stays in this component's memory only.
 * Without one (an older desktop app, the server said no) it is shown, not saved. A link
 * names a project and a path inside it and never a full path; one that names
 * something this machine does not have says so and opens nothing.
 */
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import type { DesktopOpenRequest, EnvironmentId } from "@specweave-studio/contracts";
import { incomingShare } from "../shareBundles/sharingModel";
import { parseArtifactLink } from "@specweave-studio/shared/artifactLink";
import { NEW_FILE_REVISION } from "@specweave-studio/shared/officeSheet";
import { WHITEBOARD_LIMITS, parseWhiteboard } from "@specweave-studio/shared/officeWhiteboard";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import {
  LooseFileGrantContext,
  copyDestination,
  hostFileName,
  planHostFileOpen,
  rememberHostFileOpen,
} from "../../lib/openHostFile";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "../../logicalProject";
import { readProjects, useProjects } from "../../state/entities";
import { usePrimaryEnvironment } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { environmentShell } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { coordinatorMachineKey } from "../../studio/projectCoordinatorMachine";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { safeWhiteboardPath } from "../../studio/projectPaneThreads";
import { fileSaveErrorMessage } from "../files/filePreviewMode";
import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { FeatureSlot, lazyFeature } from "../LazyFeature";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";

const ReceiveLinkDialog = lazyFeature(() =>
  import("../shareBundles/ReceiveLinkDialog").then((module) => module.ReceiveLinkDialog),
);

const LibraryFileViewer = lazyFeature(() =>
  import("../studio/shell/LibraryFileViewer").then((module) => module.LibraryFileViewer),
);

/** How many names "Add to project…" tries before it gives up. */
const MAX_COPY_NAMES = 20;

const refused = (title: string, description: string) =>
  toastManager.add({ type: "error", title, description });

export function DesktopOpenFileCoordinator() {
  const registry = useContext(RegistryContext);
  const primaryEnvironment = usePrimaryEnvironment();
  const navigate = useNavigate();
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const resolvePath = useAtomCommand(projectEnvironment.resolvePath, {
    reportFailure: false,
    reportDefect: false,
  });
  const [loose, setLoose] = useState<{
    environmentId: EnvironmentId;
    path: string;
    /** Only for a file the desktop app's own process got a grant for; never stored anywhere. */
    grantId: string | null;
  } | null>(null);
  // A later OS event must not replace the host awaiting confirmation.
  const [incoming, setIncoming] = useState<
    readonly { machine: EnvironmentId; link: string; id: number }[]
  >([]);
  const nextId = useRef(0);
  const queueRef = useRef(Promise.resolve());
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const take = bridge?.takeOpenRequests;
  const subscribe = bridge?.onOpenRequest;
  const shell = useEnvironmentQuery(
    primaryEnvironment === null
      ? null
      : environmentShell.stateAtom(primaryEnvironment.environmentId),
  );
  // Taking a request empties the desktop's queue, so nothing is taken before this window
  // knows its projects: a board would open as a loose file, a link as "no such project".
  const environmentId =
    primaryEnvironment?.connection.phase === "connected" &&
    primaryEnvironment.serverConfig !== null &&
    shell.data?.snapshot._tag === "Some"
      ? primaryEnvironment.environmentId
      : null;

  const openInProject = (
    target: { readonly environmentId: EnvironmentId; readonly projectId: string },
    relativePath: string,
    from: { readonly root: string | null; readonly origin: string },
  ): boolean => {
    const project = readProjects().find(
      (item) => item.id === target.projectId && item.environmentId === target.environmentId,
    );
    const open = safeWhiteboardPath(relativePath);
    if (project === undefined || open === null) return false;
    rememberHostFileOpen(project.id, open, from);
    void navigate({
      to: "/projects/$projectKey",
      params: { projectKey: deriveLogicalProjectKeyFromSettings(project, grouping) },
      // Nothing of the page being left comes along: its thread belongs to another project.
      // The checkout is named, so a project linked across machines opens the copy that
      // has the file, not the one last viewed.
      search: { open, checkout: coordinatorMachineKey(project) },
    } as never);
    return true;
  };

  const openFile = async (machine: EnvironmentId, path: string, grantId: string | null) => {
    const name = hostFileName(path);
    // Another type sent through "Open With" is named and refused before anything is asked.
    const unsupported = planHostFileOpen(path, []);
    if (unsupported.kind === "unsupported")
      return refused(`Could not open ${name}`, unsupported.reason);
    const result = await resolvePath({ environmentId: machine, input: { path } });
    if (result._tag !== "Success") {
      refused(`Could not open ${name}`, "This machine could not be asked which project holds it.");
      return;
    }
    const plan = planHostFileOpen(path, result.value.matches);
    if (plan.kind === "unsupported") return refused(`Could not open ${name}`, plan.reason);
    if (plan.kind === "loose") return setLoose({ environmentId: machine, path, grantId });
    const opened = openInProject(
      { environmentId: machine, projectId: plan.projectId },
      plan.relativePath,
      { root: plan.root, origin: "Finder" },
    );
    // The project is known to the machine and not to this window yet, or the path is one a link cannot carry.
    // No grant here: the server makes none for a file a project owns.
    if (!opened) setLoose({ environmentId: machine, path, grantId: null });
  };

  const openLink = (machine: EnvironmentId, url: string) => {
    const linkToReceive = incomingShare(url);
    if (linkToReceive) {
      const item = { machine, link: linkToReceive, id: ++nextId.current };
      setIncoming((queue) => (queue.length < 32 ? [...queue, item] : queue));
      return;
    }
    const parsed = parseArtifactLink(url);
    if (!parsed.ok) return refused("Could not open the link", parsed.reason);
    const { link } = parsed;
    if (link.threadId !== undefined)
      return refused(
        "Could not open the link",
        "It names a file in a thread's own copy of the project. Open that thread and use its Artifacts tab.",
      );
    const target = {
      environmentId: (link.environmentId ?? machine) as EnvironmentId,
      projectId: link.projectId,
    };
    if (!openInProject(target, link.relativePath, { root: null, origin: "Link" }))
      refused(
        "Could not open the link",
        link.environmentId !== undefined && link.environmentId !== machine
          ? "The machine this link names is not connected, or does not have that project."
          : "This machine has no project the link names, or the file is not a whiteboard.",
      );
  };

  const handle = useEffectEvent(async (request: DesktopOpenRequest) => {
    if (environmentId === null) return;
    if (request.kind === "file")
      await openFile(environmentId, request.path, request.grantId ?? null);
    else openLink(environmentId, request.url);
  });

  useEffect(() => {
    if (environmentId === null || take === undefined) return;
    let live = true;
    const drain = () => {
      queueRef.current = queueRef.current
        .then(async () => {
          // Asked only while this window can act on them: what is taken is gone from the queue.
          if (!live) return;
          for (const request of await take()) await handle(request);
        })
        .catch(() => undefined);
    };
    const unsubscribe = subscribe?.(drain);
    // What started the app, or arrived before this window was ready.
    drain();
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [environmentId, subscribe, take]);

  const next = incoming.find((item) => item.machine === primaryEnvironment?.environmentId);
  return (
    <>
      {loose && (
        <LooseFile
          key={loose.path}
          environmentId={loose.environmentId}
          path={loose.path}
          grantId={loose.grantId}
          onClose={() => setLoose(null)}
          onAdded={(projectId, relativePath) => {
            setLoose(null);
            openInProject({ environmentId: loose.environmentId, projectId }, relativePath, {
              root: null,
              // The copy is a project file now, wherever its original came from.
              origin: "Artifacts",
            });
          }}
        />
      )}
      {next && (
        <FeatureSlot
          feature={ReceiveLinkDialog}
          placement="overlay"
          onDismiss={() => setIncoming((queue) => queue.filter((item) => item.id !== next.id))}
        >
          <ReceiveLinkDialog
            key={next.id}
            environmentId={next.machine}
            initialLink={next.link}
            onClose={() => setIncoming((queue) => queue.filter((item) => item.id !== next.id))}
            refreshList={() =>
              registry.refresh(shareBundles.list({ environmentId: next.machine, input: {} }))
            }
            onView={(bundle) =>
              void navigate({ to: "/shared", search: { machine: next.machine, bundle } })
            }
          />
        </FeatureSlot>
      )}
    </>
  );
}

/**
 * A board no project owns, with the one way to keep it in a project. With a
 * grant it is edited in place; without one it is shown as it is on disk.
 */
function LooseFile(props: {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  readonly grantId: string | null;
  readonly onClose: () => void;
  readonly onAdded: (projectId: string, relativePath: string) => void;
}) {
  const name = hostFileName(props.path);
  // The folder is only where the read starts from; the file is named by its full path.
  const folder = props.path.slice(0, props.path.length - name.length) || "/";
  const projects = useProjects().filter((project) => project.environmentId === props.environmentId);
  const [target, setTarget] = useState<string | null>(null);
  const editable = props.grantId !== null;
  const grant = editable ? { path: props.path, grantId: props.grantId } : null;
  return (
    <LooseFileGrantContext.Provider value={grant}>
      <FeatureSlot feature={LibraryFileViewer} placement="overlay" onDismiss={props.onClose}>
        <LibraryFileViewer
          environmentId={props.environmentId}
          workspaceRoot={folder}
          files={[{ path: props.path, name }]}
          path={props.path}
          onPath={() => undefined}
          onClose={props.onClose}
          origin="Loose files"
          readOnly={!editable}
          extraActions={
            <>
              <span
                className="px-1 text-muted-foreground text-xs"
                data-loose-file-note={editable ? "editable" : "view-only"}
              >
                {editable
                  ? "In no project. Edits save to this file."
                  : "View only. Add it to a project to edit."}
              </span>
              <Menu>
                <MenuTrigger
                  render={
                    <Button type="button" size="xs" variant="outline" data-loose-file-add="" />
                  }
                >
                  Add to project…
                </MenuTrigger>
                <MenuPopup align="end">
                  {projects.length === 0 ? (
                    <MenuItem disabled>No projects on this machine</MenuItem>
                  ) : (
                    projects.map((project) => (
                      <MenuItem key={project.id} onClick={() => setTarget(project.id)}>
                        {project.title}
                      </MenuItem>
                    ))
                  )}
                </MenuPopup>
              </Menu>
            </>
          }
        />
        {target === null ? null : (
          <AddLooseFile
            key={target}
            environmentId={props.environmentId}
            projectId={target}
            folder={folder}
            path={props.path}
            name={name}
            onDone={(relativePath) => {
              setTarget(null);
              if (relativePath !== null) props.onAdded(target, relativePath);
            }}
          />
        )}
      </FeatureSlot>
    </LooseFileGrantContext.Provider>
  );
}

/** Copies the loose file into the chosen project's artifacts folder, once, and leaves the original. */
function AddLooseFile(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
  readonly folder: string;
  readonly path: string;
  readonly name: string;
  readonly onDone: (relativePath: string | null) => void;
}) {
  const library = useEnvironmentQuery(
    projectWorkspace.library({
      environmentId: props.environmentId,
      input: { projectId: props.projectId as never },
    }),
  );
  const file = useProjectFileQuery(props.environmentId, props.folder, props.path);
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const started = useRef(false);
  const root = library.data?.workspaceRoot ?? null;
  const outputs = library.data?.outputs;
  const contents = file.data === null || file.data.truncated ? null : file.data.contents;
  const failed = library.error !== null || file.error !== null || file.data?.truncated === true;
  const copy = useEffectEvent(async (cwd: string, text: string) => {
    const parsed = parseWhiteboard(text);
    if (!parsed.ok) {
      refused(
        `Could not add ${props.name}`,
        `It is not a whiteboard the app can open: ${parsed.error}`,
      );
      return props.onDone(null);
    }
    // The copy is written as a new file only, so it never replaces a board that is already
    // there: one the list did not show (a partial or older list) takes the next name.
    const taken = (outputs ?? []).map((output) => output.path);
    let message: string | null = null;
    for (let attempt = 0; attempt < MAX_COPY_NAMES; attempt += 1) {
      const relativePath = copyDestination(props.name, taken);
      const result = await writeFile({
        environmentId: props.environmentId,
        input: { cwd, relativePath, contents: text, expectedRevision: NEW_FILE_REVISION },
      });
      if (result._tag === "Success") return props.onDone(relativePath);
      message = fileSaveErrorMessage(squashAtomCommandFailure(result));
      // A file of that name is already there: the next name is tried.
      if (!Cause.pretty(result.cause).includes("Conflict:")) break;
      taken.push(relativePath);
    }
    refused(`Could not add ${props.name}`, message ?? "The copy could not be written.");
    props.onDone(null);
  });
  useEffect(() => {
    if (started.current) return;
    if (failed || (library.data !== null && library.data !== undefined && root === null)) {
      started.current = true;
      refused(
        `Could not add ${props.name}`,
        root === null && !failed
          ? "That project has no folder on this machine yet."
          : file.data?.truncated === true
            ? `The file is larger than ${Math.round(WHITEBOARD_LIMITS.bytes / (1024 * 1024))} MB, the most a whiteboard may be.`
            : "The file or the project could not be read.",
      );
      props.onDone(null);
      return;
    }
    if (root === null || contents === null) return;
    started.current = true;
    void copy(root, contents);
  }, [contents, failed, library.data, props, root]);
  return null;
}
