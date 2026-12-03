import { ProviderDriverKind, ProviderInstanceId } from "@specweave-studio/contracts";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../ui/combobox", () => ({
  ComboboxItem: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./ProviderInstanceIcon", () => ({ ProviderInstanceIcon: () => null }));

import { ModelListRow } from "./ModelListRow";

const row = (overrides: Partial<ComponentProps<typeof ModelListRow>> = {}) =>
  renderToStaticMarkup(
    <ModelListRow
      index={0}
      model={{ slug: "claude-opus-5.5", name: "claude-opus-5.5" }}
      instanceId={ProviderInstanceId.make("acpRegistry_copilot")}
      driverKind={ProviderDriverKind.make("acpRegistry")}
      providerDisplayName="Copilot"
      isFavorite={false}
      isSelected={false}
      onToggleFavorite={() => {}}
      {...overrides}
    />,
  );

describe("ModelListRow hand-added mark", () => {
  it("shows the mark on a hand-added model the agent does not list", () => {
    const html = row({ handAdded: true });
    expect(html).toContain("data-model-hand-added");
    expect(html).toContain("Added by hand");
  });

  it("shows no mark otherwise", () => {
    expect(row()).not.toContain("data-model-hand-added");
  });
});
