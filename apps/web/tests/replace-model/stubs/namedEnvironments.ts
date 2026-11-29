import { fixture } from "./store";
export function useNamedEnvironments() {
  return { environments: fixture.environments };
}
