/**
 * Another Mac's screen sharing readiness on its card (1519): what it still
 * needs before this device can view and control it, as steps for the person
 * at that machine, and "Ask <machine> to set up", which puts a notice up
 * there. Nothing here can grant or turn anything on: only a person at that
 * Mac can.
 */
import type { EnvironmentId, ScreenShareMachineReadiness } from "@specweave-studio/contracts";
import { useCallback, useEffect, useState } from "react";

import { useTx } from "../../i18n";
import { useServerConfigs } from "../../state/entities";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { askMachineToSetUp, readMachineReadiness } from "./screenShareBrowser";
import { askSetupWords, machineReadinessModel } from "./screenShareReadiness.logic";

/** How often the card reads again while the page is visible. */
const READ_EVERY_MS = 30_000;

const DOT = {
  ready: "bg-success",
  missing: "bg-warning",
  unknown: "bg-muted-foreground/50",
} as const;

export function MachineScreenReadinessView({
  answer,
  machine,
  asking,
  onAsk,
}: {
  /** Undefined while the first read is under way; null when the machine did not say. */
  readonly answer: ScreenShareMachineReadiness | null | undefined;
  readonly machine: string;
  readonly asking: boolean;
  readonly onAsk: () => void;
}) {
  const tx = useTx();
  if (answer === undefined) return null;
  const model = machineReadinessModel(answer, machine);
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs" data-screen-share-readiness={model.tone}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${DOT[model.tone]}`} />
        <span className="min-w-0 text-foreground/80">
          {tx("Screen sharing:")} {tx(model.summary.text, model.summary.params)}
        </span>
        {model.askable ? (
          <Button
            size="xs"
            variant="outline"
            disabled={asking}
            onClick={onAsk}
            data-screen-share-ask-setup=""
          >
            {tx("Ask {machine} to set up", { machine })}
          </Button>
        ) : null}
      </div>
      {model.steps.length > 0 ? (
        <ol
          className="list-decimal space-y-0.5 pl-6 text-muted-foreground"
          data-screen-share-steps=""
        >
          {model.steps.map((step) => (
            <li key={step.text}>{tx(step.text, step.params)}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

export function MachineScreenReadiness({
  environmentId,
  name,
}: {
  readonly environmentId: EnvironmentId;
  /** The machine's name, as its card shows it. */
  readonly name: string;
}) {
  const tx = useTx();
  const configs = useServerConfigs();
  const shares = configs.get(environmentId)?.environment.capabilities.screenShare === true;
  const [answer, setAnswer] = useState<ScreenShareMachineReadiness | null | undefined>(undefined);
  const [asking, setAsking] = useState(false);

  const read = useCallback(
    () =>
      readMachineReadiness(environmentId).then(
        (next) => next,
        () => null,
      ),
    [environmentId],
  );

  useEffect(() => {
    if (!shares) return;
    let gone = false;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void read().then((next) => {
        if (!gone) setAnswer(next);
      });
    };
    refresh();
    const timer = setInterval(refresh, READ_EVERY_MS);
    // Back from System Settings or another app: read at once.
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [read, shares]);

  if (!shares) return null;
  const ask = () => {
    setAsking(true);
    void askMachineToSetUp(environmentId)
      .catch(() => null)
      .then((result) => {
        const words = askSetupWords(result, name);
        toastManager.add({ type: words.kind, title: tx(words.title.text, words.title.params) });
        setAsking(false);
      });
  };
  return <MachineScreenReadinessView answer={answer} machine={name} asking={asking} onAsk={ask} />;
}
