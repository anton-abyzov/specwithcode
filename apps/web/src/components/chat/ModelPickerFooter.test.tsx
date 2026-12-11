import { describe, expect, it, vi } from "vite-plus/test";

import { visitElements } from "../../test/reactElementTree";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}));

import { ModelPickerActions } from "./ModelPickerFooter";

describe("ModelPickerActions", () => {
  it("closes the picker before opening the Add open model dialog", () => {
    const calls: string[] = [];
    const tree = ModelPickerActions({
      onRequestClose: () => calls.push("close"),
      onManageProviders: undefined,
      onAddOpenModel: () => calls.push("add"),
      secondaryAction: undefined,
      onEditFallbackOrder: undefined,
    });
    const action = visitElements(
      tree,
      (element) => element.props["data-model-picker-add-open-model"] !== undefined,
    );
    if (!action) throw new Error("Missing Add open model action");
    (action.props.onClick as () => void)();
    expect(calls).toEqual(["close", "add"]);
  });
});
