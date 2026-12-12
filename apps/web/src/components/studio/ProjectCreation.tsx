import { getNewProjectGitHubRepository } from "@specweave-studio/client-runtime/operations/projects";
import {
  DEFAULT_PERSONAL_ASSISTANT_NAME,
  PERSONAL_ASSISTANT_LABEL,
} from "@specweave-studio/contracts";
import { CheckIcon, FolderGit2Icon, ListChecksIcon } from "lucide-react";
import { PersiGlyph } from "../PersiGlyph";
import { AssistantIconGlyph, type AssistantLucideIcon } from "./AssistantIconChoice";
import { useId, type ReactNode } from "react";
import type { CommandPaletteView } from "../CommandPalette.logic";
import { cn } from "../../lib/utils";
import { GitHubIcon } from "../Icons";
import { Checkbox } from "../ui/checkbox";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { newProjectNameNotice, type NewProjectKind } from "../../studio/projectCreation";

/** What "Use SpecWeave" adds, said wherever the person can turn it on. */
export const SPECWEAVE_SETUP_DESCRIPTION =
  "Runs specweave init: adds .specweave/, agent skills, .claude/settings.json, .gitignore and .gitattributes rules and a README if there is none, and adds SpecWeave sections to AGENTS.md and CLAUDE.md, for specs, tasks and handoffs";

/** The Git step "Use SpecWeave" adds for an existing folder that has no repository yet. */
export const SPECWEAVE_GIT_NOTE =
  "An existing folder that is not a Git repository yet gets git init and an empty first commit first; none of your files are added or committed.";

/** What "Use SpecWeave" gives, in the Board's sentence (1396 AC-11); the files sit behind a disclosure. */
export const SPECWEAVE_SETUP_SUMMARY =
  "Plans each piece of work as a short spec with tasks in your repository, and gives the project a board.";

/** The row where the server cannot set SpecWeave up: shown off, never hidden (1396 AC-16). */
export const SPECWEAVE_TOO_OLD = "This machine's Persi is too old to set it up.";

/** What a project without SpecWeave goes without, checked against the features gated on it. */
export const SPECWEAVE_OFF_DESCRIPTION =
  "Without it, threads keep Persi's own plan and memory, but there are no increments to link threads to, no spec and acceptance-criteria plan card, no SpecWeave pickup and no saved reports. You can turn it on later in Project settings > General.";

export function SpecweaveSetupDetails() {
  return (
    <details className="mx-4 mb-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none py-1">What Use SpecWeave adds</summary>
      <p className="mt-1 break-words">{SPECWEAVE_SETUP_DESCRIPTION}.</p>
      <p className="mt-1 break-words">{SPECWEAVE_GIT_NOTE}</p>
      <p className="mt-1 break-words">{SPECWEAVE_OFF_DESCRIPTION}</p>
    </details>
  );
}

/** For code that already exists: a way out of New project, below the form's own steps. */
export function AddExistingProjectLink({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <p className="mx-4 mb-3 text-xs text-muted-foreground">
      Already have the code?{" "}
      <button
        type="button"
        disabled={busy}
        onClick={onClick}
        className="font-medium text-foreground underline underline-offset-2 disabled:opacity-50"
      >
        Add existing project
      </button>{" "}
      opens a folder or clones a repository.
    </p>
  );
}

export interface ProjectMachineOption {
  readonly environmentId: string;
  readonly label: string;
  readonly isPrimary: boolean;
  readonly isConnected: boolean;
  /** Why it cannot be chosen (offline, read-only, too old); shown on hover and to assistive tech. */
  readonly unavailableReason?: string | null;
  readonly icon: ReactNode;
}

/**
 * The machine the new project lives on, at the top of the form so every later
 * step (location, browse, create) reads against it. Another machine is one tap away.
 */
export function ProjectMachineChoice({
  machines,
  selectedId,
  reason = null,
  onOpenLoadBalancing,
  busy,
  onSelect,
}: {
  machines: readonly ProjectMachineOption[];
  selectedId: string;
  /** Why this machine is the one selected. */
  reason?: string | null;
  /** Given when load balancing made the choice: opens that setting. */
  onOpenLoadBalancing?: (() => void) | undefined;
  busy: boolean;
  onSelect: (environmentId: string) => void;
}) {
  const reasonId = useId();
  const only = machines.length === 1 ? machines[0] : undefined;
  // One machine to choose from is no choice: one line says where it goes (1642).
  if (
    only !== undefined &&
    only.environmentId === selectedId &&
    only.isConnected &&
    !only.unavailableReason
  ) {
    return (
      <section aria-label="Machine" className="mx-4 mt-2" data-slot="project-machine-single">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>On</span>
          {only.icon}
          <span className="font-medium text-foreground">{only.label}</span>
          {only.isPrimary ? <span>(this device)</span> : null}
        </p>
      </section>
    );
  }
  return (
    <section aria-label="Machine" className="mx-4 mt-2">
      <p className="text-sm font-medium">Machine</p>
      <p className="text-xs text-muted-foreground">
        Where the project&apos;s files live and its threads run
      </p>
      <div role="radiogroup" aria-label="Machine" className="mt-1.5 flex flex-wrap gap-1.5">
        {machines.map((machine, index) => {
          const selected = machine.environmentId === selectedId;
          const unavailable =
            machine.unavailableReason ?? (machine.isConnected ? null : "Not connected.");
          const choice = (
            <button
              key={machine.environmentId}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={busy || unavailable !== null}
              aria-describedby={unavailable === null ? undefined : `${reasonId}-${index}`}
              data-unavailable={unavailable === null ? undefined : "true"}
              onClick={() => onSelect(machine.environmentId)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                selected
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {machine.icon}
              <span>{machine.label}</span>
              {machine.isPrimary ? (
                <span className="text-xs text-muted-foreground">· This device</span>
              ) : null}
              {selected ? <CheckIcon className="size-3.5" aria-hidden /> : null}
              {unavailable === null ? null : (
                <span id={`${reasonId}-${index}`} className="sr-only">
                  {unavailable}
                </span>
              )}
            </button>
          );
          // A disabled button gets no pointer events, so the hover reason sits on a wrapper.
          return unavailable === null ? (
            choice
          ) : (
            <Tooltip key={machine.environmentId}>
              <TooltipTrigger render={<span className="inline-flex" />}>{choice}</TooltipTrigger>
              <TooltipPopup>{unavailable}</TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
      {reason ? (
        <p
          role="note"
          data-slot="project-machine-reason"
          className="mt-1 text-xs text-muted-foreground"
        >
          {reason}
          {onOpenLoadBalancing ? (
            <>
              {" "}
              <button
                type="button"
                className="rounded underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={onOpenLoadBalancing}
              >
                Load balancing settings
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

export function ProjectCreationPreview({
  kind,
  name,
  path,
  root,
  machine,
  icon,
  withoutFolder = false,
}: {
  kind: NewProjectKind;
  name: string;
  path: string | null;
  root: string | null;
  machine: string | null;
  /** The project starts with no folder (1646), so no location is asked for. */
  withoutFolder?: boolean;
  /** The icon a new assistant will get, chosen below the preview. */
  icon?: AssistantLucideIcon | null;
}) {
  return (
    <div className="p-2 pb-0">
      <div className="flex min-h-8 items-center gap-2 rounded-sm px-2 py-1.5">
        {kind === "personal" ? (
          icon ? (
            <AssistantIconGlyph icon={icon} />
          ) : (
            <PersiGlyph tone="gold" className="size-4 shrink-0" />
          )
        ) : (
          <FolderGit2Icon className="size-4 shrink-0" />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm text-foreground">
            {name || (kind === "personal" ? DEFAULT_PERSONAL_ASSISTANT_NAME : "New project")}
          </span>
          <span className="break-words text-xs text-muted-foreground">
            {kind === "personal"
              ? name
                ? "Private, app-managed storage · No repository created"
                : "Press Enter to keep this name, or type your own"
              : !name
                ? "Type a project name in the field above"
                : withoutFolder
                  ? "New project, no folder needed"
                  : root === null
                    ? "Choose where it goes below"
                    : "New code project"}
            {machine === null ? "" : ` on ${machine}`}
          </span>
          {kind === "code" && newProjectNameNotice(name) ? (
            <span role="note" className="break-words text-xs text-warning-foreground">
              {newProjectNameNotice(name)}
            </span>
          ) : null}
        </span>
      </div>
    </div>
  );
}

/**
 * The GitHub row's input: shown off with `unavailable` when the machine cannot
 * publish, so the option never just disappears. Null until there is a folder
 * to name the repository after, when publishing could be offered.
 */
export function newProjectGitHubRow(input: {
  readonly target: { readonly account: string | null } | null;
  readonly pathPreview: string | null;
  readonly name: string;
  readonly unavailable: string | null;
  readonly checked: boolean;
  readonly toggle: () => void;
}): Parameters<typeof projectCreationGroups>[0]["github"] {
  if (input.target === null) {
    return input.unavailable === null
      ? null
      : { description: "", checked: false, toggle: input.toggle, unavailable: input.unavailable };
  }
  if (input.pathPreview === null) return null;
  return {
    description: input.name
      ? getNewProjectGitHubRepository(input.target, input.pathPreview)
      : (input.target.account ?? "Your GitHub account"),
    checked: input.checked,
    toggle: input.toggle,
    unavailable: input.unavailable,
  };
}

export function projectCreationGroups(input: {
  kind: NewProjectKind;
  busy: boolean;
  github: {
    description: string;
    checked: boolean;
    toggle: () => void;
    /** Why it cannot be offered, with the fix: the row is shown off, never hidden. */
    unavailable?: string | null;
  } | null;
  /**
   * "Use SpecWeave": on by default; the person can untick it to add nothing to
   * the repository. `unavailable` when the server cannot set it up: the row
   * shows off and says why. It has a group of its own, outside Options.
   */
  specweave: { checked: boolean; toggle: () => void; unavailable?: boolean } | null;
}): CommandPaletteView["groups"] {
  const github = input.kind === "code" ? input.github : null;
  const specweave = input.kind === "code" ? input.specweave : null;
  const tooOld = specweave?.unavailable === true;
  return [
    ...(specweave
      ? [
          {
            value: "new-project-specweave",
            // No heading: the row stands on its own, outside Options.
            label: "",
            items: [
              {
                kind: "action" as const,
                value: "new-project:specweave",
                searchTerms: [],
                title: "Use SpecWeave",
                description: tooOld ? SPECWEAVE_TOO_OLD : SPECWEAVE_SETUP_SUMMARY,
                icon: <ListChecksIcon className="size-4" />,
                disabled: input.busy || tooOld,
                titleTrailingContent: (
                  <span className="pointer-events-none ms-auto flex">
                    <Checkbox
                      checked={specweave.checked && !tooOld}
                      disabled={tooOld}
                      tabIndex={-1}
                      aria-hidden
                    />
                  </span>
                ),
                keepOpen: true,
                run: async () => {
                  if (!tooOld) specweave.toggle();
                },
              },
            ],
          },
        ]
      : []),
    ...(github
      ? [
          {
            value: "new-project-options",
            label: "Options",
            items: [
              {
                kind: "action" as const,
                value: "new-project:github",
                searchTerms: [],
                title: "Create private repository on GitHub",
                description: github.unavailable ?? github.description,
                icon: <GitHubIcon className="size-4" />,
                disabled: input.busy || Boolean(github.unavailable),
                titleTrailingContent: (
                  <span className="pointer-events-none ms-auto flex">
                    <Checkbox
                      checked={github.checked && !github.unavailable}
                      disabled={Boolean(github.unavailable)}
                      tabIndex={-1}
                      aria-hidden
                    />
                  </span>
                ),
                keepOpen: true,
                run: async () => {
                  if (!github.unavailable) github.toggle();
                },
              },
            ],
          },
        ]
      : []),
  ];
}

export function projectMachineGroup(
  machines: readonly {
    item: import("../CommandPalette.logic").CommandPaletteActionItem;
    selected: boolean;
  }[],
  busy = false,
): CommandPaletteView["groups"][number] {
  return {
    value: "new-project-machines",
    label: "Execution machine",
    items: machines.map(({ item, selected }) => ({
      ...item,
      disabled: busy || item.disabled === true,
      ...(selected
        ? { titleTrailingContent: <CheckIcon className="ms-auto size-4 text-muted-foreground" /> }
        : {}),
    })),
  };
}
