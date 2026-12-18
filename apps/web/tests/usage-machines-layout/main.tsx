// Usage > Machines on invented data (increment 1938), wired the way UsageMachinesSection
// wires it. Query: ?scene=<scene>&theme=light|dark, scene one of loaded, pending (a first
// visit), warm-pending (reading, with only an out-of-reach machine's kept report), partial,
// refreshing, settling, failed (first visit), failed-warm (every read failed, kept reports
// stand in), retry-warm (Try again after that: reading again over the kept reports) and
// needs-update (Studio Mac cannot report; others answer).
// settling answers one machine every 400 ms, the way a slow read lands.
import type { UsageMachineReport } from "@specweave-studio/contracts";
import { usageAccountKey } from "@specweave-studio/shared/usageAccountKey";
import { shareMachineInput } from "@specweave-studio/shared/usageMachineShare";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { UsageMachines } from "../../src/components/usage/machines/UsageMachines";
import { buildAccountGrid } from "../../src/components/usage/machines/machineAccountGridModel";
import { machineReadState } from "../../src/components/usage/machines/machineReadState";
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
function answerOf(index: number, settled: number): Answer {
  const machine = MACHINES[index]!;
  if (!machine.connected) return null;
  if (scene === "pending" || scene === "warm-pending") return null;
  if (scene === "failed-warm" || scene === "retry-warm") return "failed";
  if (scene === "needs-update" && index === 0) return null;
  if (scene === "settling") return index < settled ? reportOf(machine, index) : null;
  if (scene === "failed") return "failed";
  if (scene === "partial")
    return index < 3 ? reportOf(machine, index) : index === 3 ? "failed" : null;
  return reportOf(machine, index);
}

// What each machine's report holds for its own signed-in accounts in the period, summed
// straight from the cells, for verify.mjs to hold the account rows to.
(window as unknown as { heldTokens: Record<string, number> }).heldTokens = Object.fromEntries(
  MACHINES.filter((machine) => machine.connected).map((machine) => {
    const held = new Set(
      machine.providers
        .filter((entry) => entry.auth.status === "authenticated")
        .map((entry) => usageAccountKey(entry)),
    );
    const report = reportOf(machine, MACHINES.indexOf(machine));
    return [
      machine.id,
      report.cells
        .filter(
          (cell) => cell.day >= SINCE_DAY && cell.day <= UNTIL_DAY && held.has(cell.accountKey),
        )
        .reduce((sum, cell) => sum + cell.tokens, 0),
    ];
  }),
);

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
  const [settled, setSettled] = useState(0);
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (scene !== "settling" || settled >= MACHINES.length) return;
    const timer = setTimeout(() => setSettled((count) => count + 1), 400);
    return () => clearTimeout(timer);
  }, [settled]);
  const readingOf = (index: number): boolean => {
    const machine = MACHINES[index]!;
    if (!machine.connected) return false;
    if (["pending", "warm-pending", "refreshing", "retry-warm"].includes(scene)) return true;
    if (scene === "settling") return index >= settled;
    if (scene === "partial") return index > 3;
    return false;
  };
  const inputs = useMemo(
    () =>
      MACHINES.map((machine, index) =>
        shareMachineInput({
          machineId: machine.id,
          name: machine.name,
          connected: machine.connected,
          canReport: !(scene === "needs-update" && index === 0),
          permitted: true,
          heldAccountKeys: machine.providers
            .filter((entry) => entry.auth.status === "authenticated")
            .map((entry) => usageAccountKey(entry)),
          answer: answerOf(index, settled),
          // pending and failed are a first visit: nothing was kept from before.
          kept:
            scene === "failed-warm" || scene === "retry-warm"
              ? KEPT_REPORT
              : machine.connected || scene === "pending" || scene === "failed"
                ? null
                : KEPT_REPORT,
          summary: null,
        }),
      ),
    [settled],
  );
  const machineStates = new Map(
    inputs.map((input, index) => [
      input.machineId,
      machineReadState(input, {
        connected: MACHINES[index]!.connected,
        reading: readingOf(index),
      }),
    ]),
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
    <div
      className="mx-auto flex max-w-[64rem] flex-col gap-4 p-4"
      data-fixture-ready
      data-retries={retries}
    >
      <UsageMachines
        inputs={inputs}
        machineStates={machineStates}
        grid={grid}
        providerKeyOf={providerKeyOf}
        histories={HISTORIES}
        scopedWindowIds={new Set()}
        identityOf={identities}
        now={NOW}
        period={period}
        pageRangeLabel="30 days"
        onFollowResetChange={setFollowReset}
        drivers={new Set()}
        onRetry={() => setRetries((count) => count + 1)}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
