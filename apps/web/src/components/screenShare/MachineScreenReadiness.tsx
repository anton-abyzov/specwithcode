/**
 * Another Mac's screen sharing readiness on its card (1519): what it still
 * needs before this device can view and control it, as steps for the person
 * at that machine, and "Ask <machine> to set up", which puts a notice up
 * there. Nothing here can grant or turn anything on: only a person at that
 * Mac can.
 */
import type { EnvironmentId } from "@specweave-studio/contracts";
import { useEffect, useState } from "react";

import { useTx } from "../../i18n";
import { useServerConfigs } from "../../state/entities";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { askMachineToSetUp, readMachineReadiness } from "./screenShareBrowser";
import {
  askSetupWords,
  machineReadinessModel,
  type MachineReadinessAnswer,
  readinessWithoutAsking,
} from "./screenShareReadiness.logic";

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
  /** Undefined while the first read is under way. */
  readonly answer: MachineReadinessAnswer | undefined;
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
  // true: a Mac that shares. false: another system, which cannot (AC-25). Absent: an app
  // from before screen sharing; on Windows or Linux it still cannot, on a Mac it needs an update.
  const environment = configs.get(environmentId)?.environment;
  const capability = environment?.capabilities;
  const shares = capability?.screenShare === true;
  const [answer, setAnswer] = useState<MachineReadinessAnswer | undefined>(undefined);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!shares) return;
    let gone = false;
    let reading = false;
    let refused = false;
    /** `poll`: the timer. A device that machine refused is read again only when the window comes back. */
    const refresh = (poll = false) => {
      // One read at a time, so a slow older answer never replaces a newer one.
      if (reading || (poll && refused) || document.visibilityState !== "visible") return;
      reading = true;
      void readMachineReadiness(environmentId)
        .catch((): MachineReadinessAnswer => "unreachable")
        .then((next) => {
          reading = false;
          // Not on that machine's approved list: no polling, but approving it there shows on return.
          refused = next === "refused";
          if (!gone) setAnswer(next);
        });
    };
    const back = () => refresh();
    refresh();
    const timer = setInterval(() => refresh(true), READ_EVERY_MS);
    // Back from System Settings or another app: read at once.
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [environmentId, shares]);

  if (!shares) {
    if (capability === undefined) return null;
    const known = environment === undefined ? "old" : readinessWithoutAsking(environment);
    return (
      <MachineScreenReadinessView answer={known} machine={name} asking={false} onAsk={() => {}} />
    );
  }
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
