import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { useQuickAskStarter } from "../components/quickAsk/useQuickAsk";
import { useAideSettingSettled, useClientSettings } from "../hooks/useSettings";
import { useTx } from "../i18n";
import { usePrimaryEnvironmentId } from "../state/environments";

/**
 * The quick pop-up's start page (1678): it opens a draft for the default target and
 * shows that conversation in its place, so the composer the rest of the app uses takes
 * the message. Only the pop-up's own window lands here.
 */
function QuickAskStartView() {
  const tx = useTx();
  const target = useClientSettings((settings) => settings.quickAskTarget);
  const machine = useClientSettings((settings) => settings.quickAskMachine);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const assistantSettled = useAideSettingSettled();
  const { resolve, start } = useQuickAskStarter();
  const [waited, setWaited] = useState(false);
  const starting = useRef(false);
  const decision = resolve(target, machine);
  // The machine's projects arrive a moment after the window opens. Until they have, a
  // missing assistant only means "not loaded yet", so the plain-chat fallback waits.
  const settled =
    decision.kind === "assistant" ||
    (decision.kind === "chat" && (!decision.insteadOfAssistant || waited));

  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), 2500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (starting.current || !settled || !assistantSettled || primaryEnvironmentId === null) return;
    starting.current = true;
    void start(decision)
      .catch(() => false)
      .then((opened) => {
        // A machine that was not ready yet is asked again when its state changes.
        if (!opened) starting.current = false;
      });
  }, [assistantSettled, decision, primaryEnvironmentId, settled, start]);

  return (
    <div className="flex min-h-0 flex-1 items-center px-5" data-quick-ask-start="true">
      <p className="text-muted-foreground text-sm">
        {decision.kind === "none" && waited
          ? tx("No machine can take a message right now.")
          : tx("Getting ready…")}
      </p>
    </div>
  );
}

export const Route = createFileRoute("/quick")({
  component: QuickAskStartView,
});
