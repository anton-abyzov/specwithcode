export function useRunScopedPlan() {
  return async () => ({ savedEnvironmentIds: new Set(), failedLabels: [] });
}
