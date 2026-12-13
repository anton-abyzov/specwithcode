import type { ServerProvider } from "@specweave-studio/contracts";
import { CheckIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { providerReadinessSteps } from "./ProviderReadinessSteps.logic";

/** 1. Installed → 2. Sign in → 3. Models ready, at the top of an agent's setup. */
export function ProviderReadinessSteps({
  provider,
}: {
  readonly provider?: ServerProvider | undefined;
}) {
  const steps = providerReadinessSteps(provider);
  return (
    <ol
      aria-label="Setup steps"
      data-provider-readiness=""
      className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-3 pb-1 text-xs"
    >
      {steps.map((step, index) => (
        <li key={step.label} className="flex items-center gap-1.5" data-state={step.state}>
          {index > 0 ? (
            <span aria-hidden className="text-muted-foreground">
              →
            </span>
          ) : null}
          <span
            className={cn(
              "flex size-4 items-center justify-center rounded-full border text-3xs",
              step.state === "done" && "border-success/40 bg-success/10 text-success-foreground",
              step.state === "action" && "border-warning/50 bg-warning/10 text-warning-foreground",
              step.state === "waiting" && "border-border text-muted-foreground",
            )}
          >
            {step.state === "done" ? <CheckIcon className="size-2.5" /> : index + 1}
          </span>
          <span className="font-medium text-foreground">{step.label}</span>
          <span
            className={cn(
              step.state === "action" ? "text-warning-foreground" : "text-muted-foreground",
            )}
          >
            {step.detail}
          </span>
        </li>
      ))}
    </ol>
  );
}
