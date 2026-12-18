import type { ScheduledTaskModelTrack } from "@specweave-studio/contracts";
import { useId } from "react";
import { useTx } from "../../i18n";

const titles = {
  project: "Project default",
  daily: "Daily",
  lightweight: "Lightweight",
  complex: "Complex",
} satisfies Record<ScheduledTaskModelTrack, string>;

export const routineTrackTitle = (track?: ScheduledTaskModelTrack) => titles[track ?? "project"];

export function RoutineTrackPicker({
  value,
  onChange,
  disabled = false,
  projectDefault,
}: {
  value: ScheduledTaskModelTrack;
  onChange: (track: ScheduledTaskModelTrack) => void;
  disabled?: boolean;
  projectDefault?: "daily" | "model" | "thread";
}) {
  const id = useId();
  const tx = useTx();
  const help = {
    project:
      projectDefault === "thread"
        ? tx("This reminder follows the conversation’s next model.")
        : projectDefault === "model"
          ? tx("This project uses One model. Choose a track to override it for this routine.")
          : projectDefault === "daily"
            ? tx("This project uses Daily. The routine follows changes to the project default.")
            : tx("Projects on Tracks use Daily. Projects on One model keep their selection."),
    daily: tx("Checks the Daily track for an available model on every run."),
    lightweight: tx(
      "Tries Haiku, then Sonnet on a subscription. If switching is allowed, Daily is next.",
    ),
    complex: tx("Checks the Complex track for an available model on every run."),
  };
  return (
    <div className="grid min-w-0 gap-2">
      <label className="text-sm font-medium" htmlFor={id}>
        {tx("Routine track")}
      </label>
      <select
        data-routine-track=""
        className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-xs focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.currentTarget.value as ScheduledTaskModelTrack)}
      >
        {Object.entries(titles).map(([key, title]) => (
          <option key={key} value={key}>
            {tx(title)}
          </option>
        ))}
      </select>
      <p id={`${id}-help`} className="text-sm text-muted-foreground">
        {help[value]}
      </p>
    </div>
  );
}
