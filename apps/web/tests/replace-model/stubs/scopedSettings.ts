import { fixture } from "./store";
export function useRunScopedPlan() {
  return async (plan: { serverWrites: Array<{ environmentId: string }> }) => {
    fixture.writes.push(plan);
    (window as unknown as { __writes: unknown[] }).__writes = fixture.writes;
    return {
      savedEnvironmentIds: new Set(plan.serverWrites.map((write) => write.environmentId)),
      failedLabels: [],
    };
  };
}
