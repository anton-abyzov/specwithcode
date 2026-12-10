// Stand-ins for the app's live stores, as ModelPickerContent.test.tsx stubs them.
import { Atom } from "effect/reactivity";

export const primaryServerKeybindingsAtom = Atom.make([] as never[]);
export const environmentPresentations = { presentationsAtom: Atom.make(new Map()) };
export const OnActionMachine = () => null;
export const useClientSettings = (select?: (settings: Record<string, unknown>) => unknown) =>
  select ? select({}) : {};
export const usePrimarySettings = () => undefined;
export const useUpdateClientSettings = () => () => undefined;
