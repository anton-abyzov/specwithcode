import type {
  ThreadActivity,
  ThreadActivityModel,
  ThreadActivitySource,
} from "@specweave-studio/contracts";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { modelLabel } from "../../studio/shellModel";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ModelBadgeMark } from "../studio/shell/ModelBadge";

const headings = {
  implementation: "Implementation",
  review: "Adversarial review",
  advisor: "Advisor",
} as const;

/** A single model may work in the thread and in several workers, or through two providers. */
function groupModels(sources: readonly ThreadActivitySource[]) {
  const rows = new Map<string, ThreadActivityModel>();
  for (const source of sources) {
    for (const model of source.models) {
      const key = JSON.stringify([model.provider, model.model]);
      const previous = rows.get(key);
      rows.set(
        key,
        previous
          ? {
              ...model,
              runs: previous.runs + model.runs,
              nativeTasks: previous.nativeTasks + model.nativeTasks,
              fallbackRuns: previous.fallbackRuns + model.fallbackRuns,
            }
          : model,
      );
    }
  }
  return rows;
}

function counts(model: ThreadActivityModel) {
  const parts: string[] = [];
  if (model.runs) parts.push(model.runs === 1 ? "1 run" : `${model.runs} runs`);
  if (model.nativeTasks)
    parts.push(model.nativeTasks === 1 ? "1 task" : `${model.nativeTasks} tasks`);
  return parts.join(" · ");
}

function emptyLabel(role: ThreadActivitySource["role"], missing: boolean, linked: boolean) {
  if (role !== "review") return missing ? "Model history not recorded" : "No runs yet";
  if (missing) return "Review history not recorded";
  return linked ? "No review runs yet" : "No linked review";
}

export function ThreadActivityModels({
  activity,
  providers,
}: {
  readonly activity: ThreadActivity | undefined;
  readonly providers: ReadonlyMap<string, ProviderInstanceEntry> | undefined;
}) {
  if (!activity?.sources.length) {
    return <p className="px-3 py-2 text-muted-foreground text-xs">Model history unavailable</p>;
  }
  const incomplete = !activity.complete || activity.sources.some((s) => s.history !== "complete");
  return (
    <div className="divide-y divide-border">
      {(["implementation", "review", "advisor"] as const).map((role) => {
        const sources = activity.sources.filter((source) => source.role === role);
        if (
          !sources.length &&
          !(role === "review" && activity.sources[0]?.role === "implementation")
        )
          return null;
        const models = groupModels(sources);
        const missing =
          !activity.complete || sources.some((source) => source.history !== "complete");
        const empty = emptyLabel(
          role,
          missing || (!sources.length && incomplete),
          sources.length > 0,
        );
        return (
          <section key={role} aria-label={headings[role]} className="space-y-1.5 px-3 py-2.5">
            <h3 className="font-semibold text-foreground text-sm">{headings[role]}</h3>
            {models.size === 0 ? (
              <p className="text-muted-foreground text-xs">{empty}</p>
            ) : (
              <ul className="space-y-2">
                {[...models].map(([key, model]) => {
                  const entry = providers?.get(model.provider) ?? null;
                  const label = modelLabel(entry, model.provider, model.model);
                  return (
                    <li key={key} className="flex items-center gap-2">
                      <ModelBadgeMark
                        entry={entry}
                        instanceId={model.provider}
                        provider={label.provider}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <span className="truncate font-medium text-compact text-foreground" />
                              }
                            >
                              {label.model}
                            </TooltipTrigger>
                            <TooltipPopup side="top">
                              {model.model} · {model.provider}
                            </TooltipPopup>
                          </Tooltip>
                          {model.fallbackRuns > 0 ? (
                            <span className="shrink-0 rounded-sm bg-muted px-1.5 text-2xs text-muted-foreground">
                              {model.runs === 1
                                ? "Fallback"
                                : `${model.fallbackRuns} fallback${model.fallbackRuns === 1 ? "" : "s"}`}
                            </span>
                          ) : null}
                        </div>
                        <p className="truncate text-muted-foreground text-xs">{label.provider}</p>
                      </div>
                      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                        {counts(model)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {missing && models.size > 0 ? (
              <p className="text-muted-foreground text-xs">Some model history is missing.</p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
