import { useEffect, useRef, useState } from "react";
import { useDebouncedValue } from "@tanstack/react-pacer";
import type { EnvironmentId } from "@specweave-studio/contracts";
import { newProjectFolderName } from "@specweave-studio/shared/path";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import { errorText, FolderBrowser, type FolderListing, type FolderPlace } from "./FolderBrowser";
import {
  displayPath,
  folderOutcome,
  outcomeFromServer,
  projectFolderNameProblem,
  sameFolder,
  withSeparator,
  type FolderOutcome,
  type KnownProject,
} from "./folderBrowser.logic";

const NO_PLACES: readonly FolderPlace[] = [];
const NO_PROJECTS: readonly KnownProject[] = [];

export { parentFolderOf } from "./folderBrowser.logic";

/**
 * Where a new project goes on the selected machine. The folder being shown is
 * the choice: the project gets its own subfolder inside it, or the folder is
 * used as it is when it already is a project. Opening a folder never creates
 * anything.
 */
export function NewProjectFolderPicker({
  environmentId,
  selectedPath,
  defaultPath = null,
  machineLabel = null,
  nativePickerLabel = null,
  projectName,
  places = NO_PLACES,
  projects = NO_PROJECTS,
  canCreateFolder = false,
  disabled,
  onSelect,
  onOutcome,
  onProblem,
  onPickNatively,
}: {
  environmentId: EnvironmentId;
  selectedPath: string | null;
  /** The machine's own folder for new projects, shown first when nothing was chosen before. */
  defaultPath?: string | null;
  /** The machine whose folders are listed; null names no machine. */
  machineLabel?: string | null;
  /** Shown when this machine is the device in front of the person, e.g. "Choose…" on macOS, "Browse…" elsewhere. */
  nativePickerLabel?: string | null;
  /** The project's name, to say exactly which folder is made. Omit when no project is being named. */
  projectName?: string;
  places?: readonly FolderPlace[];
  projects?: readonly KnownProject[];
  canCreateFolder?: boolean;
  disabled: boolean;
  /** The folder shown, or null while there is none to choose (loading, or it cannot be read). */
  onSelect: (path: string | null) => void;
  /** What creating the project in the chosen folder does, once known; null while unknown. */
  onOutcome?: (outcome: FolderOutcome | null) => void;
  /** Why the machine cannot use the folder shown, or null; the project cannot be made while set. */
  onProblem?: (problem: string | null) => void;
  onPickNatively?: (initialPath: string | null) => Promise<string | null>;
}) {
  // With no remembered or default folder the list starts at home, which is
  // only taken as the choice once the person opens a folder themselves.
  const [chosen, setChosen] = useState(selectedPath !== null || defaultPath !== null);
  const chosenByPerson = useRef(chosen);
  const markChosen = () => {
    chosenByPerson.current = true;
    setChosen(true);
  };
  const [start, setStart] = useState({ path: selectedPath ?? defaultPath ?? "~/", key: 0 });
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [picking, setPicking] = useState(false);
  const reported = useRef<string | null | undefined>(undefined);
  const onMachine = machineLabel ? ` on ${machineLabel}` : "";
  const report = (next: FolderListing | null) => {
    setListing(next);
    if (!chosenByPerson.current) return;
    const path = next?.path ?? null;
    if (reported.current === path) return;
    reported.current = path;
    onSelect(path);
  };
  const pickNatively = async () => {
    if (!onPickNatively || picking) return;
    setPicking(true);
    try {
      const picked = await onPickNatively(listing?.path ?? selectedPath ?? defaultPath);
      if (picked) {
        markChosen();
        setStart((previous) => ({ path: picked, key: previous.key + 1 }));
      }
    } finally {
      setPicking(false);
    }
  };
  const shown = listing === null ? null : displayPath(listing.path, listing.homePath);
  // The server decides "Creates" or "Uses" by the create's own rules; a folder
  // listing alone misses a .git file, a child's .specweave and unmarked rows.
  // An older server answers without one, and the listing's guess stands.
  const [debouncedName] = useDebouncedValue(projectName?.trim() ?? "", { wait: 250 });
  const asked =
    listing !== null && debouncedName.length > 0 && debouncedName === projectName?.trim()
      ? { path: listing.path, name: debouncedName }
      : null;
  const decided = useEnvironmentQuery(
    asked === null
      ? null
      : filesystemEnvironment.browse({
          environmentId,
          input: { partialPath: withSeparator(asked.path), projectName: asked.name },
        }),
  );
  const serverOutcome =
    asked !== null &&
    decided.data?.outcome !== undefined &&
    sameFolder(decided.data.parentPath, asked.path)
      ? outcomeFromServer(decided.data.outcome, newProjectFolderName(asked.name))
      : null;
  // The machine could not check the folder it just listed: its words stand,
  // and no guess from the listing says "Creates" (1642).
  // The machine's own projects folder is made on first use, so its absence is no problem.
  const previewProblem =
    asked !== null &&
    decided.error !== null &&
    decided.error !== undefined &&
    !(defaultPath !== null && sameFolder(asked.path, defaultPath))
      ? `${machineLabel ?? "This machine"} cannot use this folder: ${errorText(
          decided.error,
        ).replace("on this machine", machineLabel ? `on ${machineLabel}` : "on this machine")}`
      : asked !== null &&
          decided.data?.outcomeChecked === true &&
          decided.data.outcome === undefined &&
          sameFolder(decided.data.parentPath, asked.path)
        ? // The machine checked and would refuse: no guess may say "Creates".
          `${machineLabel ?? "This machine"} cannot make a project in this folder. Choose another folder.`
        : null;
  const expected =
    listing === null || projectName === undefined || previewProblem !== null
      ? null
      : (serverOutcome ??
        folderOutcome({ folder: listing.path, name: projectName, entries: listing.entries }));
  // A folder used as the project cannot keep a name with a space at either end.
  const problem =
    previewProblem ?? (expected?.kind === "use" ? projectFolderNameProblem(expected.path) : null);
  const outcome = problem === null ? expected : null;
  const reportedOutcome = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const value = chosen ? outcome : null;
    const key = value === null ? null : `${value.kind}\n${value.path}`;
    if (reportedOutcome.current === key) return;
    reportedOutcome.current = key;
    onOutcome?.(value);
  });
  const reportedProblem = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const value = chosen ? problem : null;
    if (reportedProblem.current === value) return;
    reportedProblem.current = value;
    onProblem?.(value);
  });
  return (
    <section aria-label="Project location" className="mx-4 my-2">
      <p className="mb-1.5 text-sm font-medium">Project location{onMachine}</p>
      <FolderBrowser
        key={start.key}
        environmentId={environmentId}
        startPath={start.path}
        machineLabel={machineLabel}
        disabled={disabled}
        places={places}
        projects={projects}
        canCreateFolder={canCreateFolder}
        missingOkPath={defaultPath}
        onListing={report}
        onNavigate={markChosen}
        tools={
          nativePickerLabel && onPickNatively ? (
            <Button
              variant="outline"
              size="xs"
              className="shrink-0"
              disabled={disabled || picking}
              onClick={() => void pickNatively()}
            >
              {picking ? "Waiting for your choice…" : nativePickerLabel}
            </Button>
          ) : null
        }
        footer={
          <p
            role="status"
            data-slot="project-location-outcome"
            className="break-words text-xs text-muted-foreground"
          >
            {problem !== null && chosen ? (
              <span role="alert" className="text-destructive-foreground">
                {problem}
              </span>
            ) : listing === null ? (
              "Open a folder to choose where the project goes."
            ) : !chosen ? (
              "Open a folder, or pick a place, to choose where the project goes."
            ) : projectName === undefined ? (
              <>
                Selected <span className="font-medium text-foreground">{shown}</span>
                {onMachine}.
              </>
            ) : outcome === null ? (
              <>
                The project gets a new folder inside{" "}
                <span className="font-medium text-foreground">{shown}</span>
                {onMachine}.
              </>
            ) : (
              <>
                {outcome.kind === "create" ? "Creates " : "Uses "}
                <span className="font-medium text-foreground">
                  {displayPath(outcome.path, listing.homePath)}
                </span>
                {outcome.kind === "use" ? " as the project" : ""}
                {onMachine}.{outcome.note ? ` ${outcome.note}` : ""}
              </>
            )}
          </p>
        }
      />
    </section>
  );
}
