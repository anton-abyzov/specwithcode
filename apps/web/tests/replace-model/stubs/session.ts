import { fixture } from "./store";
export function useEnvironmentsWithScope() {
  return fixture.writable;
}
export function readEnvironmentScope() {
  return true;
}
