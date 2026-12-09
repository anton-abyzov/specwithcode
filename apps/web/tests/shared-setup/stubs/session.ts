import { fixture } from "./store";
export function useEnvironmentsWithScope() {
  return fixture.writable;
}
