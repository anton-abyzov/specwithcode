/**
 * A short form for a reusable routine, started from a template: what it does,
 * what it works from, where the result goes, and when it runs. It runs only
 * when asked unless the person picks the template's cadence (a monthly day, a
 * daily time, or a fixed interval); nothing is saved until they press Save.
 */
import { teamRulesClampRoutineMode } from "@specweave-studio/shared/teamRules";
import { useTeamRules } from "../../teamRules/useTeamRules";
import { useId, useRef, useState } from "react";
import {
  CommandId,
  ROUTINE_BRIEF_MAX_INPUTS,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ScheduledTaskUpsertSchedule,
} from "@specweave-studio/contracts";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import type { RoutineTemplate } from "@specweave-studio/shared/routineTemplates";
import { useRoutineModel } from "./useRoutineModel";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";

const DAYS = Array.from({ length: 28 }, (_, index) => index + 1);

/** "Every 2 hours", "Every hour", "Every 30 minutes". */
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** "Every day", or the days a weekly template runs on. */
export function fixedTimeLabel(weekdays: ReadonlyArray<number> | null): string {
  if (weekdays === null || weekdays.length === 0 || weekdays.length === 7) return "Every day";
  return `Every ${weekdays.map((day) => WEEKDAY_NAMES[day] ?? "day").join(", ")}`;
}

export function everyLabel(everyMs: number): string {
  const minutes = Math.round(everyMs / 60_000);
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? "Every hour" : `Every ${hours} hours`;
  }
  return minutes === 1 ? "Every minute" : `Every ${minutes} minutes`;
}

export function RoutineQuickForm({
  environmentId,
  projectId,
  modelSelection,
  template,
  onDone,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  modelSelection: ModelSelection | null;
  template: RoutineTemplate;
  onDone: (saved: boolean) => void;
}) {
  const teamRules = useTeamRules(environmentId);
  const id = useId();
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask);
  // An everyday template runs on the coordinator's provider at its everyday model.
  const routineModel = useRoutineModel(environmentId, template, modelSelection);
  const modelsLoading = routineModel.kind === "loading";
  const [title, setTitle] = useState(template.title);
  const [prompt, setPrompt] = useState(template.prompt);
  const [inputs, setInputs] = useState(() =>
    template.inputs.slice(0, ROUTINE_BRIEF_MAX_INPUTS).map((entry) => ({ ...entry, location: "" })),
  );
  const [output, setOutput] = useState(template.output ?? "");
  const suggested = template.suggestedCadence;
  const daily = suggested?.type === "fixed_time";
  // A template for one day of the week keeps its days; without them it would run every day.
  const weekdays =
    suggested?.type === "fixed_time" && suggested.weekdays && suggested.weekdays.length > 0
      ? suggested.weekdays
      : null;
  const everyMs = suggested?.type === "interval" ? suggested.everyMs : null;
  const [scheduled, setScheduled] = useState(template.cadenceOnByDefault === true);
  const [dayOfMonth, setDayOfMonth] = useState(
    suggested?.type === "monthly" ? suggested.dayOfMonth : 1,
  );
  const [timeOfDay, setTimeOfDay] = useState(
    suggested !== null && "timeOfDay" in suggested ? suggested.timeOfDay : "09:00",
  );
  const [prepareOnly, setPrepareOnly] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // One id per form, so a retried save after a lost reply creates one routine.
  const commandId = useRef(CommandId.make(`routine-template:${template.id}:${randomUUID()}`));

  async function save() {
    if (saving) return;
    if (routineModel.kind === "loading") return;
    if (routineModel.kind === "none") {
      setError("Pick a coordinator model in this project's settings first.");
      return;
    }
    if (!title.trim() || !prompt.trim()) {
      setError("A routine needs a name and what to do.");
      return;
    }
    const schedule: ScheduledTaskUpsertSchedule = !scheduled
      ? { type: "manual" }
      : everyMs !== null
        ? { type: "interval", everyMs }
        : daily
          ? { type: "fixed_time", timeOfDay, ...(weekdays ? { weekdays: [...weekdays] } : {}) }
          : { type: "monthly", dayOfMonth, timeOfDay };
    setSaving(true);
    setError(null);
    try {
      const result = await upsert({
        environmentId,
        input: {
          commandId: commandId.current,
          title: title.trim(),
          prompt: prompt.trim(),
          enabled: true,
          schedule,
          projectId,
          threadId: null,
          workspaceStrategy: { type: "root" },
          modelSelection: routineModel.selection,
          runtimeMode: teamRulesClampRoutineMode(teamRules.state, "full-access"),
          interactionMode: "default",
          ownThread: true,
          brief: {
            inputs: inputs
              .filter((entry) => entry.location.trim())
              .map((entry) => ({ label: entry.label.trim(), location: entry.location.trim() })),
            output: output.trim() || null,
            prepareOnly,
          },
        },
      });
      if (result._tag === "Failure") {
        const failure = squashAtomCommandFailure(result);
        setError(failure instanceof Error ? failure.message : "The routine was not saved.");
        return;
      }
      onDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Not confirmed. Save again to retry.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="sws-routine-form"
      aria-label={`New routine: ${template.title}`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label>
        Name
        <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        What it does
        <textarea rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      {inputs.length > 0 ? (
        <fieldset>
          <legend>Works from</legend>
          <p className="project-muted">
            Only what you list here. Each run checks it is there and current first.
          </p>
          {inputs.map((entry, index) => (
            <label key={entry.label}>
              {entry.label}
              <input
                value={entry.location}
                placeholder={entry.hint}
                onChange={(e) =>
                  setInputs((current) =>
                    current.map((item, at) =>
                      at === index ? { ...item, location: e.target.value } : item,
                    ),
                  )
                }
              />
            </label>
          ))}
        </fieldset>
      ) : null}
      <label>
        Result goes to
        <input
          value={output}
          placeholder="Answer in the thread"
          onChange={(e) => setOutput(e.target.value)}
        />
        <span className="project-muted">
          {"{period} is the previous month and {date} the run date. A rerun updates the file."}
        </span>
      </label>
      <fieldset>
        <legend>When it runs</legend>
        <label className="project-checkbox">
          <input
            type="radio"
            name={`${id}-when`}
            checked={!scheduled}
            onChange={() => setScheduled(false)}
          />
          When you ask (Run now)
        </label>
        <label className="project-checkbox">
          <input
            type="radio"
            name={`${id}-when`}
            checked={scheduled}
            onChange={() => setScheduled(true)}
          />
          {everyMs !== null
            ? everyLabel(everyMs)
            : daily
              ? fixedTimeLabel(weekdays)
              : "Every month"}
        </label>
        {scheduled && everyMs === null ? (
          <div className="sws-routine-when">
            {daily ? null : (
              <label>
                Day
                <select value={dayOfMonth} onChange={(e) => setDayOfMonth(Number(e.target.value))}>
                  {DAYS.map((day) => (
                    <option key={day} value={day}>
                      {day}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Time
              <input type="time" value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value)} />
            </label>
          </div>
        ) : null}
      </fieldset>
      <label className="project-checkbox">
        <input
          type="checkbox"
          checked={prepareOnly}
          onChange={(e) => setPrepareOnly(e.target.checked)}
        />
        Prepare and draft only: you file, pay and send
      </label>
      <p className="project-muted">
        Runs in a thread of its own, named after the routine; each run continues it.
        {routineModel.kind === "ready" && routineModel.note !== null ? ` ${routineModel.note}` : ""}
        {scheduled && routineModel.kind === "ready"
          ? routineModel.perToken
            ? " Each scheduled run is billed per token."
            : routineModel.planBilled
              ? " Each scheduled run uses your plan's limits."
              : ""
          : ""}
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <div className="project-actions">
        <Button type="submit" variant="outline" size="sm" disabled={saving || modelsLoading}>
          {saving ? "Saving…" : modelsLoading ? "Loading models…" : "Save routine"}
        </Button>
        <Button variant="outline" size="sm" disabled={saving} onClick={() => onDone(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
