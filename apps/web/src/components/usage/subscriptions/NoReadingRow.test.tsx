import { ProviderDriverKind } from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../chat/ProviderInstanceIcon", () => ({ ProviderInstanceIcon: () => null }));
vi.mock("../../studio/shell/Tip", () => ({
  Tip: ({ children }: { readonly children: unknown }) => children,
}));

import { NoReadingRow } from "./NoReadingRow";
import { noReadingRows } from "./subscriptionRows";

const claude = ProviderDriverKind.make("claudeAgent");

describe("NoReadingRow", () => {
  it("falls back to the driver's name and gives an API-billed account no plan link", () => {
    const [row] = noReadingRows(
      [
        {
          key: "desk:claudeAgent",
          driver: claude,
          environmentLabel: "Desk",
          offline: false,
          email: "api@example.com",
          plan: undefined,
          reason: "apiBilling",
          message: "Billed by API key. No plan limits.",
        },
      ],
      () => "Claude",
    );
    expect(row?.name).toBe("Claude");
    const html = renderToStaticMarkup(<NoReadingRow row={row!} />);
    expect(html).toContain("Billed by API key. No plan limits.");
    expect(html).not.toContain("claude.ai/settings/usage");
  });
});
