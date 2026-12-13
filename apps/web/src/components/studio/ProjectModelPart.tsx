import type { ReactNode } from "react";

import { useTx } from "../../i18n";
import { ProjectPartMode } from "../settings/projectPartMode";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  machineNameWords,
  PROJECT_MODEL_PART_LABELS,
  type ProjectModelPartState,
} from "./projectModelParts.logic";

/**
 * One part of a project's model setup on Models (1733): a line and a
 * "Global" chip while the project follows its machine, the editor and a
 * "This project" chip once the part is its own, with the reset beside it.
 */
export function ProjectModelPart(props: {
  readonly state: ProjectModelPartState;
  /** The part's value on the machine in view, in a line. */
  readonly line: string;
  /** The machine's global value in a line, shown under an owned part. */
  readonly globalLine: string;
  /** Customize is on, so a following part offers its own Customize button. */
  readonly customizing: boolean;
  /** The editor is open: the part is owned, or Customize was pressed for it. */
  readonly open: boolean;
  readonly disabled: boolean;
  /** How many connected machines hold the project. */
  readonly machineCount: number;
  readonly locale: string;
  readonly onCustomize: () => void;
  readonly onReset: () => void;
  readonly onUseEverywhere: () => void;
  readonly onOpenGlobal: () => void;
  /** A sentence under the part that always shows, such as what automatic review covers. */
  readonly note?: string;
  /** Replaces the chip, buttons and line with a control that is always shown (automatic review). */
  readonly control?: ReactNode;
  readonly children: ReactNode;
}) {
  const tx = useTx();
  const { state } = props;
  const label = tx(PROJECT_MODEL_PART_LABELS[state.id]);
  const owners = machineNameWords(
    state.owners.map((machine) => machine.label),
    props.locale,
  );
  const followers = machineNameWords(
    state.followers.map((machine) => machine.label),
    props.locale,
  );
  return (
    <section
      className="rounded-xl border border-border/60 px-3 py-2.5"
      data-project-model-part={state.id}
      data-owned={state.owned ? "true" : "false"}
      aria-label={label}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-sm font-medium text-foreground">{label}</h3>
        <Badge variant={state.owned ? "info" : "outline"} size="sm">
          {state.owned ? tx("This project") : tx("Global")}
        </Badge>
        <span className="flex-1" />
        {props.control}
        {state.owned && (props.control === undefined || state.split) ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={props.disabled}
            onClick={props.onReset}
          >
            {tx("Reset to global")}
          </Button>
        ) : props.customizing && !props.open && props.control === undefined ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={props.disabled}
            onClick={props.onCustomize}
          >
            {tx("Customize")}
          </Button>
        ) : null}
      </div>
      {props.open ? (
        <div className="pt-1">
          <ProjectPartMode label={PROJECT_MODEL_PART_LABELS[state.id]}>
            {props.children}
          </ProjectPartMode>
        </div>
      ) : (
        <p className="pt-0.5 text-xs leading-normal text-muted-foreground">{props.line}</p>
      )}
      {props.note ? (
        <p className="pt-1 text-xs leading-normal text-muted-foreground">{props.note}</p>
      ) : null}
      {state.owned ? (
        <p className="pt-1 text-xs leading-normal text-muted-foreground">
          {state.sameAsGlobal
            ? tx(
                "Same as global now ({value}), but this project's own: it does not follow changes made there.",
                { value: props.globalLine },
              )
            : tx("Global is {value}. This project does not follow changes made there.", {
                value: props.globalLine,
              })}
        </p>
      ) : props.open && props.control === undefined ? (
        <p className="pt-1 text-xs leading-normal text-muted-foreground">
          {tx("Still following global. A change here makes this part the project's own.")}
        </p>
      ) : null}
      {state.split ? (
        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs leading-normal text-muted-foreground">
          <span title={`${owners.title}; ${followers.title}`}>
            {state.followers.length > 0
              ? tx(
                  "Not the same on every machine: this project's own on {owners}; following global on {followers}.",
                  { owners: owners.text, followers: followers.text },
                )
              : tx("Not the same on every machine: {owners} hold different values.", {
                  owners: owners.text,
                })}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={props.disabled}
            onClick={props.onUseEverywhere}
          >
            {props.machineCount === 1
              ? tx("Use this on the machine")
              : tx("Use this on all {count} machines", { count: props.machineCount })}
          </Button>
        </div>
      ) : null}
      {!state.owned && state.globalDiffers ? (
        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs leading-normal text-muted-foreground">
          <span>{tx("Global differs by machine; this shows the machine in view.")}</span>
          <Button type="button" size="xs" variant="link" onClick={props.onOpenGlobal}>
            {tx("Make global the same on all machines")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
