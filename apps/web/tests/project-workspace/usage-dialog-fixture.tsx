// Only the host snapshots and the response time of the project query are synthetic.
import { useEffect, useState } from "react";
import { Atom } from "effect/reactivity";
import { useEnvironmentQuery as fixtureQuery } from "./mocks";

type Phase = "loading" | "ready" | "refreshing" | "stale" | "failed" | "empty" | "idle";
declare global {
  interface Window {
    setUsagePhase?: (phase: Phase) => void;
  }
}

const now = Date.now();
const reset = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
const names = ["Development Mac", "Linux build machine", "Windows workstation", "Travel laptop"];
const hosts = names.map((label, index) => {
  const providers = ["claudeAgent", "codex"].map((driver) => ({
    instanceId: driver,
    driver,
    enabled: true,
    installed: true,
    status: "ready",
    auth: {
      status: "authenticated",
      email: "developer@example.com",
      label: driver === "claudeAgent" ? "Claude Max 20x Subscription" : "ChatGPT Pro Subscription",
    },
    usageLimits: {
      checkedAt: reset(-0.1),
      windows: [
        { id: "five_hour", kind: "session", label: "5-hour", usedPercent: 32, resetsAt: reset(2) },
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: driver === "claudeAgent" ? 100 : 65,
          resetsAt: reset(22.4),
        },
      ],
    },
  }));
  const offline = index === names.length - 1;
  return [
    index === 0 ? "host" : String(index),
    {
      entry: { target: { label } },
      connection: { phase: offline ? "offline" : "connected" },
      serverConfig: offline ? null : { providers },
    },
  ] as const;
});
export const environmentPresentations = { presentationsAtom: Atom.make(new Map(hosts)) };

export function useEnvironmentQuery(query: unknown) {
  const source = fixtureQuery(query).data;
  const [phase, setPhase] = useState<Phase>("loading");
  useEffect(() => {
    window.setUsagePhase = setPhase;
    return () => {
      delete window.setUsagePhase;
    };
  }, []);
  const report = {
    ...source,
    threads: source.threads.map((thread, index) =>
      index === 0
        ? {
            ...thread,
            title:
              "Compare the measurements across the development machines and investigate the missing weekly report",
          }
        : thread,
    ),
  };
  const failed = phase === "failed" || phase === "stale";
  return {
    data:
      phase === "loading" || phase === "failed"
        ? null
        : phase === "empty" || phase === "idle"
          ? {
              ...report,
              threads: phase === "idle" ? report.threads.filter((t) => !t.models.length) : [],
              models: [],
              daily: [],
              folderSessions: null,
              coverage: undefined,
            }
          : report,
    isPending: phase === "loading" || phase === "refreshing",
    isFailure: failed,
    error: failed ? "The machine could not read the usage report." : null,
    refresh: () => setPhase(phase === "failed" ? "loading" : "refreshing"),
  };
}
