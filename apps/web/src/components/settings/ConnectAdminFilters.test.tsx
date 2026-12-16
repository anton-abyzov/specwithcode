import { act } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ToggleGroup } from "../ui/toggle-group";
import { ConnectAdminFilters } from "./ConnectAdminFilters";
import type { AdminAccountsView } from "./ConnectAdminFilters.logic";

let renderer: ReactTestRenderer | null = null;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");

function render(props: {
  view: AdminAccountsView;
  total: number | null;
  loading?: boolean;
  changes?: Array<AdminAccountsView>;
}) {
  const element = (
    <ConnectAdminFilters
      view={props.view}
      total={props.total}
      loading={props.loading ?? false}
      locale="en-US"
      onViewChange={(view) => props.changes?.push(view)}
    />
  );
  act(() => {
    if (renderer === null) renderer = create(element);
    else renderer.update(element);
  });
  return renderer!;
}

const status = () => renderer!.root.findByProps({ role: "status" });

describe("ConnectAdminFilters", () => {
  it("presses quick filters instead of repeating them as chips", () => {
    const changes: Array<AdminAccountsView> = [];
    render({ view: { machines: "2-", seen: "7d", phones: "2-" }, total: 4, changes });
    const group = renderer!.root.findByType(ToggleGroup);
    expect(group.props.value).toEqual(["machines", "seen"]);
    const removers = renderer!.root
      .findAll((node) => node.type === "button" && typeof node.props["aria-label"] === "string")
      .map((node) => node.props["aria-label"] as string)
      .filter((label) => label.startsWith("Remove filter"));
    expect(removers).toEqual(["Remove filter Phones: 2 or more"]);
    act(() => group.props.onValueChange(["seen", "founder"]));
    expect(changes).toEqual([{ seen: "7d", phones: "2-", founder: "yes" }]);
  });

  it("keeps the count in one live region and marks it busy while reading", () => {
    render({ view: {}, total: null });
    expect(textOf(status())).toBe("");
    const node = status();
    render({ view: {}, total: 12 });
    expect(textOf(status())).toBe("Matching accounts: 12");
    render({ view: { founder: "yes" }, total: null, loading: true });
    expect(status()).toBe(node);
    expect(textOf(status())).toBe("Matching accounts: 12");
    expect(status().props["aria-busy"]).toBe(true);
    expect(status().props["aria-live"]).toBe("polite");
    // A read that fails shows no count rather than the last view's.
    render({ view: { founder: "yes" }, total: null, loading: false });
    expect(textOf(status())).toBe("");
    expect(status()).toBe(node);
    // ...and a retry after it does not bring the old count back.
    render({ view: { founder: "yes" }, total: null, loading: true });
    expect(textOf(status())).toBe("");
  });

  it("shows Clear filters only while a filter is on and names no list roles", () => {
    render({ view: { by: "machines" }, total: 3 });
    const clear = () =>
      renderer!.root.findAll((node) => node.type === "button" && textOf(node) === "Clear filters");
    expect(clear()).toHaveLength(0);
    const changes: Array<AdminAccountsView> = [];
    render({ view: { by: "machines", plan: "free" }, total: 3, changes });
    expect(clear()).toHaveLength(1);
    act(() => clear()[0]!.props.onClick());
    expect(changes).toEqual([{ by: "machines" }]);
    expect(renderer!.root.findAllByProps({ role: "list" })).toHaveLength(0);
    expect(renderer!.root.findAllByProps({ role: "listitem" })).toHaveLength(0);
  });
});
