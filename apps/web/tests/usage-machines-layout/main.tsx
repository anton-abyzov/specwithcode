// Usage > Machines on invented data (increment 1938), wired the way UsageMachinesSection
// wires it. Query: ?scene=loaded|pending|partial|failed&theme=light|dark.
import type { UsageMachineReport } from "@specweave-studio/contracts";
import { usageAccountKey } from "@specweave-studio/shared/usageAccountKey";
import { shareMachineInput } from "@specweave-studio/shared/usageMachineShare";
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { MachineAccountGrid } from "../../src/components/usage/machines/MachineAccountGrid";
import { UsageMachines } from "../../src/components/usage/machines/UsageMachines";
import { buildAccountGrid } from "../../src/components/usage/machines/machineAccountGridModel";
import { accountProviderKeyResolver } from "../../src/components/usage/usageProviderFilter";
import { HISTORIES, KEPT_REPORT, MACHINES, NOW, SINCE_DAY, UNTIL_DAY, reportOf } from "./data";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
for (const element of [document.documentElement, document.body]) {
  element.style.background = "var(--background)";
}
const scene = params.get("scene") ?? "loaded";

type Answer = UsageMachineReport | "failed" | null;
function answerOf(index: number): Answer {
  const machine = MACHINES[index]!;
  if (!machine.connected) return null;
  if (scene === "pending") return null;
  if (scene === "failed") return "failed";
  if (scene === "partial")
    return index < 3 ? reportOf(machine, index) : index === 3 ? "failed" : null;
  return reportOf(machine, index);
}

const identities = (machineId: string) => {
  const machine = MACHINES.find((entry) => entry.id === machineId);
  return {
    environmentId: machineId,
    name: machine?.name ?? machineId,
    short: machine?.short ?? "?",
    derivedShort: machine?.short ?? "?",
    color: machine?.color ?? "slate",
    icon: "laptop",
  } as never;
};

function Harness() {
  const [followReset, setFollowReset] = useState(false);
  const inputs = useMemo(
    () =>
      MACHINES.map((machine, index) =>
        shareMachineInput({
          machineId: machine.id,
          name: machine.name,
          connected: machine.connected,
          canReport: true,
          permitted: true,
          heldAccountKeys: machine.providers
            .filter((entry) => entry.auth.status === "authenticated")
            .map((entry) => usageAccountKey(entry)),
          answer: answerOf(index),
          kept: machine.connected ? null : KEPT_REPORT,
          summary: null,
        }),
      ),
    [],
  );
  const grid = buildAccountGrid({
    machines: inputs.map((input, index) => ({
      machineId: input.machineId,
      name: input.name,
      online: MACHINES[index]!.connected,
      providers: MACHINES[index]!.providers,
      report: input.report,
    })),
    drivers: new Set(),
    sinceDay: SINCE_DAY,
    untilDay: UNTIL_DAY,
  } as never);
  const providerKeyOf = accountProviderKeyResolver(
    MACHINES.flatMap((machine) => machine.providers),
  );
  const period = followReset
    ? ({ kind: "reset" } as const)
    : ({ kind: "custom", sinceDay: SINCE_DAY, untilDay: UNTIL_DAY } as const);
  return (
    <div className="mx-auto flex max-w-[64rem] flex-col gap-4 p-4" data-fixture-ready>
      <MachineAccountGrid grid={grid} identityOf={identities} rangeLabel="30 days" />
      <UsageMachines
        inputs={inputs}
        providerKeyOf={providerKeyOf}
        histories={HISTORIES}
        scopedWindowIds={new Set()}
        identityOf={identities}
        now={NOW}
        period={period}
        pageRangeLabel="30 days"
        onFollowResetChange={setFollowReset}
        drivers={new Set()}
        loading={scene === "pending"}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
