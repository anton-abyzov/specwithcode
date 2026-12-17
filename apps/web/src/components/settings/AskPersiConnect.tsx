import { CheckIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { useTx } from "../../i18n";
import { renderRich } from "../../i18n/rich";
import { cn } from "../../lib/utils";
import { CopyCommand, type PlanCheck } from "./AskPersiPlan";
import { planWalk } from "./liveAgentGuide";

/** How often the plan is checked again while the person installs Codex or signs in. */
export const PLAN_WATCH_MS = 8_000;
/** About five minutes of checks; after that, coming back to the window or Check again runs one. */
export const PLAN_WATCH_TRIES = 40;

/**
 * Checks the plan again by itself while its next step is the person's: installing Codex or
 * signing in. A check only asks Codex who is signed in and what the plan offers; it sends no
 * screen and uses none of the plan's limits.
 */
export function usePlanWatch(
  plan: { readonly check: PlanCheck; readonly quietRecheck: () => Promise<void> },
  on: boolean,
) {
  const shown =
    plan.check.kind === "read"
      ? plan.check.status
      : plan.check.kind === "checking"
        ? plan.check.last
        : null;
  const waiting = on && !!planWalk(shown)?.waiting;
  const recheck = useRef(plan.quietRecheck);
  recheck.current = plan.quietRecheck;
  const checking = useRef(false);
  checking.current = plan.check.kind === "checking";
  useEffect(() => {
    if (!waiting) return;
    let tries = 0;
    const timer = setInterval(() => {
      if (checking.current) return;
      if (++tries > PLAN_WATCH_TRIES) return clearInterval(timer);
      void recheck.current();
    }, PLAN_WATCH_MS);
    return () => clearInterval(timer);
  }, [waiting]);
}

type Step = { readonly title: string; readonly detail: ReactNode; readonly done?: boolean };

/**
 * Numbered steps, one short line each: the step in medium weight, then how. A finished step shows
 * a tick in place of its number. Unboxed, so the page keeps its way on in view.
 */
function Steps({
  label,
  steps,
  note,
  current,
  announce = false,
}: {
  label: string;
  steps: readonly Step[];
  note?: string;
  /** The step to do next, marked for screen readers. */
  current?: number | undefined;
  /** The current step is the reason the way on is still closed, so it is read out as one. */
  announce?: boolean;
}) {
  const tx = useTx();
  return (
    <div data-connect-steps className="grid gap-1">
      <ol aria-label={label} className="grid gap-0.5">
        {steps.map((step, index) => (
          <li
            key={step.title}
            data-done={step.done || undefined}
            aria-current={current === index ? "step" : undefined}
            className="flex items-start gap-2 text-sm"
          >
            <span
              aria-hidden
              className={cn(
                "mt-px grid size-4.5 shrink-0 place-items-center rounded-full border text-2xs font-medium tabular-nums",
                step.done
                  ? "border-success/40 bg-success/12 text-success-foreground"
                  : current === index
                    ? "border-primary text-primary"
                    : "border-border text-muted-foreground",
              )}
            >
              {step.done ? <CheckIcon className="size-3" /> : index + 1}
            </span>
            <span
              role={announce && current === index ? "alert" : undefined}
              className={cn("min-w-0", step.done ? "text-muted-foreground" : "text-foreground")}
            >
              <span className="font-medium">{step.title}</span>{" "}
              <span className="text-muted-foreground">{step.detail}</span>
              {step.done && <span className="sr-only"> ({tx("Done")})</span>}
            </span>
          </li>
        ))}
      </ol>
      {note && <p className="ps-6.5 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/**
 * The ChatGPT plan's steps: install Codex, sign in, come back. Each step ticks as the plan check
 * sees it done, so the list moves on by itself.
 */
export function PlanConnectSteps({ check }: { check: PlanCheck }) {
  const tx = useTx();
  const shown =
    check.kind === "read" ? check.status : check.kind === "checking" ? check.last : null;
  const done = planWalk(shown)?.done ?? 0;
  // Once the plan answers, the steps give way to one line: the way on is open.
  if (done === 3)
    return (
      <p
        role="status"
        data-connect-steps="done"
        className="flex items-center gap-2 ps-7 text-sm font-medium text-success-foreground max-sm:ps-0"
      >
        <CheckIcon aria-hidden className="size-4" />
        {tx("Connected. Press Continue.")}
      </p>
    );
  return (
    <div className="ps-7 max-sm:ps-0">
      <Steps
        announce
        label={tx("Connect your ChatGPT plan")}
        current={done}
        steps={[
          {
            title: tx("Install Codex"),
            detail: tx("from Settings > Providers > Codex in Persi."),
            done: done > 0,
          },
          {
            title: tx("Sign in"),
            detail: renderRich(tx("with ChatGPT: run {command} in Terminal."), {
              command: <CopyCommand command="codex login" />,
            }),
            done: done > 1,
          },
        ]}
        note={tx("This page checks again by itself. Tried on sample screens; no per-use bill.")}
      />
    </div>
  );
}

/** The OpenAI key's steps, with how it is billed and the spending limit. */
export function KeyConnectSteps({ cap, keysLink }: { cap: string; keysLink: ReactNode }) {
  const tx = useTx();
  return (
    <Steps
      label={tx("Connect an OpenAI API key")}
      current={0}
      steps={[
        {
          title: tx("Create a key"),
          detail: renderRich(tx("at {a}."), { a: keysLink }),
        },
        {
          title: tx("Paste it below."),
          detail: tx("OpenAI bills each use; each call stops at {cap}.", {
            cap,
          }),
        },
      ]}
      note={tx("Tested on a real screen. Kept in this Mac’s secret store.")}
    />
  );
}

/**
 * Your own server's steps, including one on this Mac. Its card says it is not tested; the
 * address field shows a server on this Mac as its example.
 */
export function ServerConnectSteps() {
  const tx = useTx();
  return (
    <Steps
      label={tx("Connect your own server")}
      current={0}
      steps={[
        {
          title: tx("Start a server"),
          detail: tx("that is OpenAI-compatible and reads pictures."),
        },
        {
          title: tx("Enter it below."),
          detail: tx("Its owner bills you; one on this Mac is free."),
        },
      ]}
    />
  );
}
