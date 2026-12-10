/**
 * The project's Artifacts tab: the one place to find what the project made.
 * Whiteboards, slides, sheets, docs, forms, installed apps, designs, pages and
 * images sit in one list with search, a Recent toggle and a chip per type, and
 * New makes any kind. Designs live here too; the Design studio still edits them.
 */
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { AppWindowIcon, ShapesIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useTx } from "../../../i18n";
import { canInstallPageAsApp, installPageAsApp } from "../../artifactApps/InstallAsAppButton";
import {
  installableProjectFilePath,
  PROJECT_FILE_PLACEHOLDER_ID,
} from "../../artifactApps/projectFileApp";
import { problemKey } from "../../design/gallery/boardOwner";
import type { ProjectDesigns } from "../../design/useProjectDesigns";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import type { ArtifactTypeFilter, ProjectArtifact } from "../../../studio/projectArtifacts";
import type { ProjectArtifacts } from "../../../studio/useProjectArtifacts";
import { MenuItem } from "../../ui/menu";
import { ArtifactNewMenu } from "./ArtifactNewMenu";
import { LibraryFileViewer, type LibraryViewerFile } from "./LibraryFileViewer";
import type { DesignEntryProject } from "./newDesignEntries";
import { useArtifactNewEntries, useArtifactOpener } from "./ProjectArtifactShelf";
import { ProjectArtifactsLibrary } from "./ProjectArtifactsLibrary";
import { ProjectPaneBar, type ProjectPaneBarProps } from "./ProjectPaneBar";
import { Tip } from "./Tip";
import { designFile, useProjectDesignActions } from "./useProjectDesignActions";

const VIEW_STORAGE_KEY = "studio:project-artifacts-view:v1";
const ViewSchema = Schema.Literals(["list", "grid"]);

/** The project header's way in, where the Designs button was. */
export function ProjectArtifactsButton(props: {
  readonly count: number;
  readonly pressed: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <Tip label="Whiteboards, slides, sheets, docs, forms, apps and designs">
      <button
        type="button"
        className="project-control sws-top-button sws-artifacts-button"
        aria-pressed={props.pressed}
        aria-label={`Artifacts, ${props.count}`}
        onClick={props.onClick}
      >
        <ShapesIcon aria-hidden />
        <span>Artifacts</span>
        {props.count > 0 ? (
          <span className="sws-count" aria-hidden>
            {props.count}
          </span>
        ) : null}
      </button>
    </Tip>
  );
}

export function ArtifactsPane(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
  readonly artifacts: ProjectArtifacts;
  readonly bar: ProjectPaneBarProps;
  /** The project, when its Design studio works on this machine: New offers Design and Slides. */
  readonly designProject?: DesignEntryProject | undefined;
  readonly onOpenThread?: ((threadId: ThreadId, environmentId: EnvironmentId) => void) | undefined;
  /** The design list's own read, for its errors and the owners it could not read. */
  readonly designs?: Pick<ProjectDesigns, "problems" | "error" | "count"> | undefined;
}): ReactNode {
  const workspaceRoot = props.artifacts.library?.workspaceRoot ?? props.workspaceRoot;
  const opener = useArtifactOpener(
    props.environmentId,
    workspaceRoot,
    "Artifacts",
    props.projectId,
    props.onOpenThread,
  );
  const [query, setQuery] = useState("");
  const [type, setType] = useState<ArtifactTypeFilter>("all");
  const [recent, setRecent] = useState(false);
  const [view, setView] = useLocalStorage<"list" | "grid", "list" | "grid">(
    VIEW_STORAGE_KEY,
    "list",
    ViewSchema,
  );
  const findRef = useRef<HTMLInputElement>(null);
  const newEntries = useArtifactNewEntries({
    environmentId: props.environmentId,
    workspaceRoot,
    artifacts: props.artifacts.artifacts,
    designProject: props.designProject,
  });
  // A design's own actions, kept from the retired Designs tab.
  const designActions = useProjectDesignActions(props.environmentId, props.projectId);
  const tx = useTx();
  const canWrite = useEnvironmentScope(props.environmentId, AuthFilesystemWriteScope);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [designShown, setDesignShown] = useState<LibraryViewerFile | null>(null);
  const extraItems = (artifact: ProjectArtifact): ReactNode => {
    const filePath = installableProjectFilePath(artifact);
    if (filePath !== null && canInstallPageAsApp()) {
      return (
        <MenuItem
          onClick={() =>
            void installPageAsApp(
              {
                environmentId: props.environmentId,
                threadId: PROJECT_FILE_PLACEHOLDER_ID,
                attachmentId: PROJECT_FILE_PLACEHOLDER_ID,
                title: artifact.title,
                source: { kind: "project-file", projectId: props.projectId, path: filePath },
              },
              tx,
            )
          }
        >
          <AppWindowIcon aria-hidden className="size-4" /> {tx("Install as app")}
        </MenuItem>
      );
    }
    return designItems(artifact);
  };

  const designItems = (artifact: ProjectArtifact): ReactNode => {
    const summary = artifact.design;
    if (!summary) return null;
    return (
      <>
        {/* A copy lands in this machine's Playground, which only its own window opens. */}
        <MenuItem
          disabled={!canWrite || props.environmentId !== primaryEnvironmentId}
          onClick={() => void designActions.copyToPlayground(summary)}
        >
          Copy to Playground
        </MenuItem>
        <MenuItem onClick={() => setDesignShown(designFile(summary))}>Show design file</MenuItem>
      </>
    );
  };

  return (
    <>
      <ProjectPaneBar {...props.bar} />
      <div
        className="sws-threads-body sws-library sws-artifacts"
        id="sws-pane-artifacts"
        role="tabpanel"
        aria-labelledby="sws-pane-tab-artifacts"
      >
        {props.artifacts.error ? (
          <p className="project-notice" role="alert">
            {props.artifacts.error}{" "}
            <button type="button" className="sws-link-button" onClick={props.artifacts.refresh}>
              Reload
            </button>
          </p>
        ) : null}
        {props.designs && props.designs.error !== null && props.designs.count === 0 ? (
          <p className="project-notice" role="alert">
            {props.designs.error}
          </p>
        ) : null}
        {props.designs && props.designs.problems.length > 0 ? (
          <ul className="flex flex-col gap-0.5 px-1 pb-2" role="status">
            {props.designs.problems.map((problem) => (
              <li key={problemKey(problem)} className="text-xs text-muted-foreground">
                {problem.ownerLabel}: {problem.detail}
              </li>
            ))}
          </ul>
        ) : null}
        {props.artifacts.library?.hubProblem ? (
          <p className="project-notice" role="status">
            {props.artifacts.library.hubProblem}
          </p>
        ) : null}
        {props.artifacts.library?.outputsTruncated ? (
          <p className="project-notice" role="status">
            This project has more boards, sheets and forms than the list reads at once. It shows the
            first ones found; the rest stay in their folders and still open from there.
          </p>
        ) : null}
        <ProjectArtifactsLibrary
          environmentId={props.environmentId}
          workspaceRoot={workspaceRoot}
          artifacts={props.artifacts.artifacts}
          loaded={props.artifacts.loaded}
          query={query}
          onQueryChange={setQuery}
          findRef={findRef}
          type={type}
          onTypeChange={setType}
          recent={recent}
          onRecentChange={setRecent}
          view={view}
          onViewChange={setView}
          onPin={props.artifacts.setPinned}
          open={opener.open}
          onOpenThread={props.onOpenThread}
          extraItems={extraItems}
          newMenu={
            <ArtifactNewMenu
              entries={newEntries}
              onCreated={(created) => {
                opener.openPath(created.path, created.title);
                props.artifacts.refresh();
              }}
            />
          }
        />
      </div>
      {opener.viewer}
      {designShown ? (
        <LibraryFileViewer
          environmentId={props.environmentId}
          workspaceRoot={workspaceRoot}
          files={[designShown]}
          path={designShown.path}
          onPath={(path) => setDesignShown({ path, name: path })}
          onClose={() => setDesignShown(null)}
        />
      ) : null}
    </>
  );
}
