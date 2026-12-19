import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_VISION_MODELS,
  STEP_TIME_PHRASE,
  stepSeconds,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  LIVE_AGENT_PLAN_COVERAGE,
  LIVE_AGENT_PLAN_DEFAULT_MODEL,
  LIVE_AGENT_PLAN_DISCLOSURE,
  LIVE_AGENT_PLAN_TIER_TEXT,
  LIVE_AGENT_PLAN_TIERS,
  LIVE_AGENT_PLAN_WARM_SENTENCE,
  parsePlanStatus,
  planCodexOlderThanTested,
  planCodexTestedPhrase,
  planFastestModel,
  planModelStepMs,
  planRecommendedTier,
  planTierRuns,
  planTierUsage,
  type LiveAgentPlanChoice,
  type LiveAgentPlanModel,
  type LiveAgentPlanState,
  type LiveAgentPlanStatus,
  type LiveAgentPlanTier,
} from "@specweave-studio/shared/liveAgent/planStatus";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTx } from "../../i18n";
import { renderRich } from "../../i18n/rich";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { InfoTip } from "./AskPersiInfoTip";
import { liveAgentErrorText, type HandsBridge } from "./liveAgentBridge";

type Tx = ReturnType<typeof useTx>;

/** One reading of the ChatGPT plan check, as the setup page and Settings show it. */
export type PlanCheck =
  | { readonly kind: "idle" }
  | { readonly kind: "checking"; readonly last: LiveAgentPlanStatus | null }
  | { readonly kind: "read"; readonly status: LiveAgentPlanStatus }
  | { readonly kind: "failed"; readonly error: string };

/**
 * The plan can be saved as the model: it answered, and a reached limit only means waiting. Steps
 * are refused until it resets, and the setup says so on the last page.
 */
export function planUsable(check: PlanCheck): boolean {
  return (
    check.kind === "read" &&
    (check.status.state === "ready" || check.status.state === "limit_reached")
  );
}

/**
 * The plan's model list can be shown: the plan is usable, or the saved model is gone and the plan
 * offers others. Choosing one of those is the way out of `no_model`, with no API key.
 */
export function planChoosable(check: PlanCheck): boolean {
  return (
    planUsable(check) ||
    (check.kind === "read" && check.status.state === "no_model" && check.status.models.length > 0)
  );
}

/**
 * Reads the plan check once `wanted` turns on, and again on `recheck`. Only the latest answer is
 * shown: a slow check that returns after a newer one, or after the page closed, is dropped.
 */
export function usePlanStatus(bridge: HandsBridge, wanted: boolean) {
  const [check, setCheck] = useState<PlanCheck>({ kind: "idle" });
  const ticket = useRef(0);
  const supported = typeof bridge.planStatus === "function";
  const quietBusy = useRef(false);
  /**
   * `quiet` is a check the page runs by itself: the last reading stays on screen while it runs,
   * and a failed one changes nothing, so the status does not blink or speak every few seconds.
   */
  const run = useCallback(
    async (recheck: boolean, quiet = false) => {
      if (!bridge.planStatus) return;
      const mine = ++ticket.current;
      if (!quiet)
        setCheck((previous) => ({
          kind: "checking",
          last:
            previous.kind === "read"
              ? previous.status
              : previous.kind === "checking"
                ? previous.last
                : null,
        }));
      try {
        const result = await bridge.planStatus(recheck);
        if (ticket.current !== mine) return;
        const status = result.ok ? parsePlanStatus(result.value) : null;
        // A check that could not finish (Codex slow to answer) is a failed one too.
        if (status && !(quiet && status.state === "check_failed"))
          return setCheck({ kind: "read", status });
        if (!quiet) setCheck({ kind: "failed", error: result.ok ? "unavailable" : result.error });
      } catch {
        if (ticket.current === mine && !quiet) setCheck({ kind: "failed", error: "unavailable" });
      }
    },
    [bridge],
  );
  const started = useRef(false);
  useEffect(() => {
    if (!wanted || started.current) return;
    started.current = true;
    void run(false);
  }, [wanted, run]);
  useEffect(
    () => () => {
      ticket.current++;
    },
    [],
  );
  const recheck = useCallback(() => run(true), [run]);
  /** A check the page runs by itself; one at a time, and never over a check that shows. */
  const quietRecheck = useCallback(async () => {
    if (quietBusy.current) return;
    quietBusy.current = true;
    try {
      await run(true, true);
    } finally {
      quietBusy.current = false;
    }
  }, [run]);
  /** Shows a status another call answered, such as a saved choice. Drops a check in flight. */
  const accept = useCallback((value: unknown) => {
    const status = parsePlanStatus(value);
    if (!status) return false;
    ticket.current++;
    setCheck({ kind: "read", status });
    return true;
  }, []);
  return { check, recheck, quietRecheck, accept, supported };
}

/**
 * Saves a plan choice through the bridge and answers the new status, or an error code. A model
 * change is a config change on the server: it ends any session and clears consent.
 */
export async function savePlanChoice(
  bridge: HandsBridge,
  choice: LiveAgentPlanChoice,
): Promise<
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string }
> {
  if (!bridge.planChoose) return { ok: false, error: "unavailable" };
  try {
    const result = await bridge.planChoose(choice);
    return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

/** The models in the order shown: the recommended one first, then as the plan listed them. */
export function orderedPlanModels(models: readonly LiveAgentPlanModel[]): LiveAgentPlanModel[] {
  return [...models].sort(
    (a, b) => Number(b.result === "recommended") - Number(a.result === "recommended"),
  );
}

function PlanRadio({
  checked,
  disabled,
  onSelect,
  title,
  badge,
  tag,
  note,
}: {
  checked: boolean;
  disabled?: boolean | undefined;
  onSelect: () => void;
  title: string;
  badge?: string;
  /** A plain mark beside the title, such as a speed the model offers. */
  tag?: string;
  note: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left outline-hidden motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
        checked ? "border-primary bg-primary/8" : "border-border bg-background hover:bg-accent/60",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
          checked ? "border-primary bg-primary" : "border-muted-foreground/50",
        )}
      >
        {checked && <span className="size-1.5 rounded-full bg-primary-foreground" />}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {title}
          {badge && (
            <span className="rounded-full bg-success/12 px-2 py-0.5 text-2xs font-medium text-success-foreground">
              {badge}
            </span>
          )}
          {tag && (
            <span
              data-plan-tag
              className="rounded-full border px-2 py-0.5 text-2xs font-medium text-muted-foreground"
            >
              {tag}
            </span>
          )}
        </span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </span>
    </button>
  );
}

/**
 * The plan's model and speed. `model` and `tier` are what is chosen now: saved in Settings, a
 * draft during setup. A model the list does not hold (the saved one vanished) selects nothing.
 */
export function PlanChoicePanel({
  status,
  model,
  tier,
  savedModel,
  showRecommended = true,
  onModel,
  onTier,
  disabled,
  className,
}: {
  status: LiveAgentPlanStatus;
  model: string;
  tier: LiveAgentPlanTier;
  /** The model consent was given for, when there is one; a different choice asks again. */
  savedModel?: string;
  /** Marks the speed recommended for the chosen model (Faster where it is offered). */
  showRecommended?: boolean;
  onModel: (id: string) => void;
  onTier: (tier: LiveAgentPlanTier) => void;
  disabled?: boolean;
  className?: string;
}) {
  const tx = useTx();
  const models = orderedPlanModels(status.models);
  const chosen = models.find((entry) => entry.id === model);
  // What the chosen speed runs at on the chosen model, when the model lacks it.
  const runs = chosen === undefined ? tier : planTierRuns(tier, chosen);
  const fastest = planFastestModel(models.map((entry) => entry.id));
  const recommended = chosen === undefined ? undefined : planRecommendedTier(chosen);
  return (
    <div data-plan-choice className={cn("grid gap-3", className)}>
      {models.length > 0 && (
        <div className="grid gap-1.5">
          <p className="flex items-center gap-1 text-sm font-medium">
            <span id="plan-model-label">{tx("Model")}</span>
            <InfoTip label={tx("About {topic}", { topic: tx("Model") })}>
              {tx(
                "The model sees each screen picture and picks the next step. The recommended one did best on test screens.",
              )}
            </InfoTip>
          </p>
          <div role="radiogroup" aria-labelledby="plan-model-label" className="grid gap-1.5">
            {models.map((entry) => (
              <PlanRadio
                key={entry.id}
                checked={entry.id === model}
                disabled={disabled}
                onSelect={() => onModel(entry.id)}
                title={entry.label}
                {...(entry.ultrafast ? { tag: tx("Ultrafast") } : {})}
                {...(entry.id === fastest && entry.result === "recommended"
                  ? { badge: tx("Recommended for planning, fastest") }
                  : entry.id === fastest
                    ? { badge: tx("Fastest for planning") }
                    : entry.result === "recommended"
                      ? { badge: tx("Recommended for planning") }
                      : {})}
                note={
                  planModelStepMs(entry.id) === null
                    ? tx(entry.note)
                    : `${tx(entry.note)} ${tx(STEP_TIME_PHRASE, { seconds: stepSeconds(planModelStepMs(entry.id)!) })}`
                }
              />
            ))}
          </div>
          <p className="text-xs text-muted-foreground" role="note">
            {savedModel !== undefined && model !== savedModel
              ? tx(
                  "A different model is a new choice of who reads your screen, so you are asked to agree again before the next start.",
                )
              : tx("Changing the model asks you to agree again before the next start.")}
          </p>
        </div>
      )}
      <div className="grid gap-1.5">
        <p className="flex items-center gap-1 text-sm font-medium">
          <span id="plan-tier-label">{tx("Speed")}</span>
          <InfoTip label={tx("About {topic}", { topic: tx("Speed") })}>
            {tx(
              "Standard is the normal rate. Faster answers sooner but uses up your plan’s allowance sooner. Ultrafast uses it fastest, on models that offer it. A model without Ultrafast runs at Faster, or Standard. None of them buys credits.",
            )}
          </InfoTip>
          {/* Said on the heading's own line, so the cards stay their usual height. */}
          {showRecommended && recommended && chosen && (
            <span
              className="ml-auto text-xs font-normal text-muted-foreground"
              data-plan-recommended-tier
            >
              {tx("Recommended speed for {model}: {tier}", {
                model: chosen.label,
                tier: tx(LIVE_AGENT_PLAN_TIER_TEXT[recommended].label),
              })}
            </span>
          )}
        </p>
        <div
          role="radiogroup"
          aria-labelledby="plan-tier-label"
          className="grid gap-1.5 sm:grid-cols-3"
        >
          {LIVE_AGENT_PLAN_TIERS.map((value) => (
            <PlanRadio
              key={value}
              checked={value === tier}
              disabled={disabled}
              onSelect={() => onTier(value)}
              title={tx(LIVE_AGENT_PLAN_TIER_TEXT[value].label)}
              note={tx(LIVE_AGENT_PLAN_TIER_TEXT[value].sentence)}
            />
          ))}
        </div>
        <p className="text-xs text-muted-foreground" role="note">
          {/* The speed that really runs and what it uses: when it differs from the pick, why. */}
          {chosen !== undefined && (
            <span className="text-foreground" data-plan-usage>
              {`${
                runs === tier
                  ? planUsageLine(chosen, runs, tx)
                  : [
                      tier === "faster"
                        ? tx(
                            "{model} has no faster tier on your plan, so its steps run at Standard.",
                            {
                              model: chosen.label,
                            },
                          )
                        : runs === "faster"
                          ? tx(
                              "{model} has no Ultrafast tier on your plan, so its steps run at Faster.",
                              { model: chosen.label },
                            )
                          : tx(
                              "{model} has no Ultrafast tier on your plan, so its steps run at Standard.",
                              { model: chosen.label },
                            ),
                      planRunsUsage(chosen, runs, tx),
                    ]
                      .filter(Boolean)
                      .join(" ")
              } `}
            </span>
          )}
          {tx(LIVE_AGENT_PLAN_WARM_SENTENCE)}
        </p>
      </div>
    </div>
  );
}

/** After a sentence naming the speed that runs: how fast it uses the plan, or nothing at Standard. */
function planRunsUsage(
  model: Pick<LiveAgentPlanModel, "id">,
  runs: LiveAgentPlanTier,
  tx: Tx,
): string {
  if (runs === "standard") return "";
  const usage = planTierUsage(model.id, runs);
  return usage === null
    ? tx("That uses your plan faster than Standard.")
    : tx("That is about {times} times the Standard rate.", { times: String(usage) });
}

/**
 * What the speed that runs costs in plan allowance, in one line: Standard is the normal rate, a
 * faster speed says how many times as fast it uses the plan where that rate is published.
 */
export function planUsageLine(
  model: Pick<LiveAgentPlanModel, "id" | "label">,
  runs: LiveAgentPlanTier,
  tx: Tx,
): string {
  if (runs === "standard")
    return tx("{model} runs at Standard, your plan’s normal rate.", { model: model.label });
  const usage = planTierUsage(model.id, runs);
  const tier = tx(LIVE_AGENT_PLAN_TIER_TEXT[runs].label);
  return usage === null
    ? tx("{model} runs at {tier}, which uses your plan faster than Standard.", {
        model: model.label,
        tier,
      })
    : tx("{model} runs at {tier}, which uses your plan about {times} times as fast as Standard.", {
        model: model.label,
        tier,
        times: String(usage),
      });
}

/**
 * The chosen model and speed in a few words. A speed the model lacks says what its steps run at,
 * such as "GPT-6.1 Terra, Ultrafast (runs at Faster)".
 */
export function planSummary(
  entry: LiveAgentPlanModel | undefined,
  model: string,
  tier: LiveAgentPlanTier,
  tx: Tx,
): string {
  const runs = entry === undefined ? tier : planTierRuns(tier, entry);
  const chosen = tx(LIVE_AGENT_PLAN_TIER_TEXT[tier].label);
  return tx("{model}, {tier}", {
    model: entry?.label ?? model,
    tier:
      runs === tier
        ? chosen
        : tx("{tier} (runs at {runs})", {
            tier: chosen,
            runs: tx(LIVE_AGENT_PLAN_TIER_TEXT[runs].label),
          }),
  });
}

/** The model a setup starts from: the saved plan model when listed, else the recommended one. */
export function initialPlanModel(status: LiveAgentPlanStatus, saved: string): string {
  if (status.models.some((entry) => entry.id === saved)) return saved;
  return (
    status.models.find((entry) => entry.result === "recommended")?.id ??
    status.models.find((entry) => entry.id === LIVE_AGENT_PLAN_DEFAULT_MODEL)?.id ??
    status.models[0]?.id ??
    saved
  );
}

/** The reset time on the reader's own clock: the time today, with the day when it is later. */
export function resetLabel(ms: number | null): string | undefined {
  if (ms === null) return undefined;
  const at = new Date(ms);
  const sameDay = at.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(undefined, {
    ...(sameDay ? {} : { weekday: "long" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

type PlanText = {
  readonly tone: "ready" | "wait" | "problem";
  readonly label: string;
  readonly sentence: string;
  readonly next: string;
  /** A command to run in Terminal, offered with a copy button. */
  readonly command?: string;
};

/** What each state means for the reader, and what to do next. */
export function planText(status: LiveAgentPlanStatus, tx: Tx): PlanText {
  const name = LIVE_AGENT_NAME;
  const state: LiveAgentPlanState = status.state;
  const signIn = tx("Run {command} in Terminal and choose Sign in with ChatGPT. Then check again.");
  switch (state) {
    case "ready":
      return {
        tone: "ready",
        label: tx("Ready"),
        sentence: tx("Codex is signed in with ChatGPT."),
        next: tx(
          "Uses the allowance ChatGPT and Codex share, never bought credits. No API key is needed.",
        ),
      };
    case "codex_missing":
      return {
        tone: "problem",
        label: tx("Codex is not installed"),
        sentence: tx("Codex is not installed on this Mac."),
        next: tx("Install Codex in Settings > Providers > Codex, then check again."),
      };
    case "signed_out":
      return {
        tone: "problem",
        label: tx("Not signed in"),
        sentence: tx("Codex is installed on this Mac but not signed in."),
        next: signIn,
        command: "codex login",
      };
    case "api_key":
      return {
        tone: "problem",
        label: tx("Signed in with an API key"),
        sentence: tx(
          "Codex is signed in with an API key, which bills per use, so {name} will not use it.",
          { name },
        ),
        next: signIn,
        command: "codex login",
      };
    case "untested_version":
      return {
        tone: "problem",
        label: tx("Untested Codex version"),
        sentence: status.version
          ? tx("Codex {version} has not been tested with {name}. It was tested with {tested}.", {
              version: status.version,
              name,
              tested: planCodexTestedPhrase(),
            })
          : tx("This Codex version has not been tested with {name}. It was tested with {tested}.", {
              name,
              tested: planCodexTestedPhrase(),
            }),
        // Persi's own Codex is not installed while another Codex is on this Mac, so the way out
        // is Codex itself (when it is older) or another model.
        next:
          status.version && planCodexOlderThanTested(status.version)
            ? tx("Update Codex, or choose another model. Then check again.")
            : tx("Choose another model, or check again after a Persi update."),
      };
    case "no_model":
      return {
        tone: "problem",
        label: tx("Model not offered"),
        sentence: tx("Your plan does not offer {model} with pictures.", {
          model:
            LIVE_AGENT_VISION_MODELS.find((m) => m.value === status.model)?.label ?? status.model,
        }),
        next:
          status.models.length > 0
            ? tx("Choose another model your plan offers below, or check again later.")
            : tx("Choose a model with an OpenAI key instead, or check again later."),
      };
    case "limit_reached": {
      const at = resetLabel(status.resetsAtMs);
      return {
        tone: "wait",
        label: tx("Limit reached"),
        sentence: tx(
          "Your ChatGPT plan allowance, shared by ChatGPT and Codex, is reached for now.",
        ),
        // t103: the plan cannot run now, so the next step names the routes that can.
        next: at
          ? tx(
              "Steps are refused until it resets at {time}. Use an OpenAI key or your own server until then.",
              { time: at },
            )
          : tx(
              "Steps are refused until it resets, so no bought credits are used. Use an OpenAI key or your own server until then.",
            ),
      };
    }
    case "check_failed":
      return {
        tone: "problem",
        label: tx("Couldn’t check"),
        sentence: tx("Persi could not check your ChatGPT plan."),
        next: tx(
          "Check again. If it keeps failing, make sure Codex is on in Settings > Providers > Codex.",
        ),
      };
  }
}

/** The short label beside the plan's name, once a check has answered. */
export function planBadge(check: PlanCheck, tx: Tx): PlanText | null {
  if (check.kind === "read") return planText(check.status, tx);
  return null;
}

export function CopyCommand({ command }: { command: string }) {
  const tx = useTx();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <span className="inline-flex items-center gap-0.5 rounded-sm border bg-background ps-1.5 align-baseline font-mono text-compact">
      {command}
      <Button
        size="xs"
        variant="ghost"
        className="h-5 px-1"
        aria-label={copied ? tx("Copied") : tx("Copy {command}", { command })}
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(
            () => setCopied(true),
            () => undefined,
          );
        }}
      >
        {copied ? (
          <CheckIcon aria-hidden className="size-3.5 text-success-foreground" />
        ) : (
          <CopyIcon aria-hidden className="size-3.5" />
        )}
      </Button>
    </span>
  );
}

/**
 * The plan's live status: what is true now, the next step, and Check again. Below it, what goes to
 * OpenAI and what the plan does not cover. Shared by the setup window and Settings.
 */
export function PlanStatusPanel({
  check,
  onRecheck,
  disabled,
  className,
  choice,
  hideNext = false,
  children,
}: {
  check: PlanCheck;
  onRecheck: () => void;
  disabled?: boolean;
  className?: string;
  /** The walk-through below gives the next step, so the status line leaves it out. */
  hideNext?: boolean;
  /** Shown under the status line, above what is sent: the walk-through, when there is one. */
  children?: ReactNode;
  /** The plan's model and speed as chosen now, with a way to change them. */
  choice?: { readonly label: string; readonly summary: string; readonly onOpen: () => void };
}) {
  const tx = useTx();
  const checking = check.kind === "checking" || check.kind === "idle";
  const shown =
    check.kind === "read" ? check.status : check.kind === "checking" ? check.last : null;
  const text = shown ? planText(shown, tx) : null;
  const failed = check.kind === "failed";
  const tone = checking ? "checking" : failed ? "problem" : (text?.tone ?? "problem");
  const Icon =
    tone === "checking" ? LoaderCircleIcon : tone === "ready" ? CheckCircle2Icon : AlertCircleIcon;
  return (
    <div
      data-plan-state={failed ? "bridge_failed" : checking ? "checking" : shown?.state}
      className={cn("grid gap-2.5 rounded-lg border bg-muted/40 px-4 py-3 text-left", className)}
    >
      <div className="flex items-start gap-3 max-sm:flex-wrap">
        <Icon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0",
            tone === "checking" && "text-muted-foreground motion-safe:animate-spin",
            tone === "ready" && "text-success-foreground",
            (tone === "problem" || tone === "wait") && "text-warning-foreground",
          )}
        />
        <div
          className="grid min-w-0 flex-1 gap-0.5 max-sm:basis-[calc(100%-1.75rem)]"
          role="status"
          aria-live="polite"
        >
          {checking ? (
            <p className="text-sm font-medium">{tx("Checking your ChatGPT plan…")}</p>
          ) : failed ? (
            <>
              <p className="text-sm font-medium">
                {tx("Persi could not check your ChatGPT plan.")}
              </p>
              <p role="alert" className="text-sm text-muted-foreground">
                {liveAgentErrorText(check.error, tx)}
              </p>
            </>
          ) : (
            text && (
              <>
                {/* An untested version names itself in the sentence; no other state needs it. */}
                <p className="text-sm font-medium">{text.sentence}</p>
                {!hideNext && (
                  <p
                    role={tone === "ready" ? undefined : "alert"}
                    className="text-sm text-muted-foreground"
                  >
                    {text.command
                      ? renderRich(text.next, { command: <CopyCommand command={text.command} /> })
                      : text.next}
                  </p>
                )}
                {choice && (
                  <button
                    type="button"
                    data-plan-choice-open
                    data-return="plan-options"
                    disabled={disabled}
                    onClick={choice.onOpen}
                    className="w-fit text-start text-sm font-medium text-primary underline-offset-2 outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  >
                    {choice.label}: {choice.summary}
                  </button>
                )}
              </>
            )
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0 max-sm:ms-7"
          disabled={disabled || checking}
          onClick={onRecheck}
        >
          {checking ? tx("Checking…") : tx("Check again")}
        </Button>
      </div>
      {children}
      <p className="border-t border-border/70 pt-2 text-xs text-muted-foreground">
        {tx(LIVE_AGENT_PLAN_DISCLOSURE)} {tx(LIVE_AGENT_PLAN_COVERAGE)}
      </p>
    </div>
  );
}
