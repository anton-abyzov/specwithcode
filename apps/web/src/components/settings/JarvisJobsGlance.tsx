import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { JARVIS_JOBS_NOTE, JARVIS_MARK_TEXT, type JarvisMark } from "./jarvisModelRoles";

export interface JarvisGlanceRow {
  readonly id: string;
  readonly label: string;
  readonly role: string;
  readonly value: string;
  readonly mark?: JarvisMark;
  readonly why?: string;
  readonly alert?: string;
  /** Shown as Change. A row without it has its control right below, so it adds no stop to Tab. */
  readonly onChange?: () => void;
  /** The Change button's name for screen readers; the row label when absent. */
  readonly changeLabel?: string;
}

/**
 * Who does what in Persi Jarvis, at the top of its settings: each job, what does it now, and a
 * mark read inside that job. The safety check follows the three jobs.
 */
export function JarvisJobsGlance(props: {
  readonly busy: boolean;
  readonly rows: readonly JarvisGlanceRow[];
}) {
  const tx = useTx();
  return (
    <section
      id="live-agent-glance"
      data-live-agent-glance
      aria-labelledby="live-agent-glance-title"
      className="grid gap-3 border-b border-border/60 px-4 py-3"
    >
      <div className="grid gap-1">
        <h3 id="live-agent-glance-title" className="text-sm font-medium">
          {tx("Who does what")}
        </h3>
        <p className="max-w-xl text-xs text-muted-foreground" data-jarvis-jobs-note>
          {tx(JARVIS_JOBS_NOTE)}
        </p>
      </div>
      <dl className="grid gap-3">
        {props.rows.map((row) => (
          <div
            key={row.id}
            data-glance={row.id}
            className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1"
          >
            <div className="grid min-w-0 flex-1 gap-0.5">
              <dt className="text-xs text-muted-foreground">{`${row.label} · ${row.role}`}</dt>
              <dd className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
                <span className="min-w-0">{row.value}</span>
                {row.mark ? (
                  <span
                    data-mark={row.mark}
                    className={
                      row.mark === "recommended"
                        ? "rounded-full bg-gold-fill px-2 py-0.5 text-2xs font-medium text-gold-fill-foreground"
                        : "rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground"
                    }
                  >
                    {tx(JARVIS_MARK_TEXT[row.mark])}
                  </span>
                ) : null}
              </dd>
              {row.why ? <dd className="text-xs text-muted-foreground">{row.why}</dd> : null}
              {row.alert ? (
                <dd role="alert" className="text-xs text-warning-foreground">
                  {row.alert}
                </dd>
              ) : null}
            </div>
            {row.onChange ? (
              <Button
                size="sm"
                variant="outline"
                disabled={props.busy}
                aria-label={row.changeLabel ?? tx("Change {topic}", { topic: row.label })}
                onClick={row.onChange}
              >
                {tx("Change")}
              </Button>
            ) : null}
          </div>
        ))}
      </dl>
    </section>
  );
}
