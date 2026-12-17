import { useTx } from "../../i18n";
import { useMachineResourcesHot } from "../../lib/machineResourcesState";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { machineColorProps, useMachineIdentity } from "../../studio/machineIdentity";
import { windowMachinePillWords } from "../../studio/machineLabels";
import { useMachineNickname } from "../../studio/machineNickname";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Tip } from "../studio/shell/Tip";

/**
 * The sidebar header's machine pill: the name of the machine this window is served by ("M5"),
 * in its colour. Every page may show another machine's work, so the window's own machine is
 * always named (1427 AC-05); "This window runs on M5" is its tooltip and screen-reader text.
 * Nothing until the window knows its machine.
 */
export function SidebarWindowMachine() {
  const tx = useTx();
  const environmentId = usePrimaryEnvironmentId();
  const environment = useEnvironment(environmentId);
  const name = useWindowMachineName();
  const identity = useMachineIdentity(environmentId, environment?.label);
  // One owner is taking over this machine: the chip turns amber (1904 D-01).
  const hot = useMachineResourcesHot(environmentId);
  if (environmentId === null || name === null) return null;
  const words = windowMachinePillWords(name);
  const tip = tx(words.tip.text, words.tip.values);
  return (
    <Tip label={tip}>
      <span
        className="machine-chip relative z-10 inline-flex h-6 min-w-0 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border px-2 text-2xs text-muted-foreground"
        data-window-machine=""
        data-machine-hot={hot ? "" : undefined}
        {...machineColorProps(identity)}
      >
        <EnvironmentMachineIcon
          kind={identity?.icon ?? "laptop"}
          className="machine-mark size-3 shrink-0"
          aria-hidden
        />
        <span aria-hidden data-window-machine-name="">
          {words.name}
        </span>
        <span className="sr-only">{tip}</span>
      </span>
    </Tip>
  );
}

/** The name of the machine this window is served by; null until the window knows it. */
export function useWindowMachineName(): string | null {
  const environmentId = usePrimaryEnvironmentId();
  const name = useMachineNickname(environmentId, useEnvironment(environmentId)?.label);
  return environmentId === null || name === "" ? null : name;
}
