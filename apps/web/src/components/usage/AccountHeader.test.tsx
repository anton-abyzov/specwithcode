// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { TooltipProvider } from "../ui/tooltip";
import { AccountHeader } from "./AccountHeader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});
function render(node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(<TooltipProvider>{node}</TooltipProvider>));
  return host;
}

describe("AccountHeader", () => {
  it("names provider, plan and email, and links to the provider's usage page", () => {
    const node = render(
      <AccountHeader
        driver="claudeAgent"
        openModelPreset={null}
        label="Claude"
        plan="Claude Ultra"
        email="dev@example.com"
      />,
    );
    expect(node.textContent).toContain("Claude Ultra");
    expect(node.textContent).toContain("d••••v@ex••••le.com");
    const link = node.querySelector("a[data-usage-link]");
    expect(link?.getAttribute("href")).toBe("https://claude.ai/settings/usage");
    expect(link?.getAttribute("aria-label")).toBe("Open Claude usage");
  });

  it("draws an open model on Claude Code as its vendor, with no Claude usage page", () => {
    const node = render(
      <AccountHeader
        driver="claudeAgent"
        openModelPreset="deepseek"
        label="DeepSeek"
        plan="Pay as you go"
        subscription
      />,
    );
    expect(node.querySelector("[data-provider-brand]")?.getAttribute("data-provider-brand")).toBe(
      "deepseek",
    );
    expect(node.querySelector("a[data-usage-link]")).toBeNull();
  });

  it("stacks name, plan and address on a card so none is cut", () => {
    const node = render(
      <AccountHeader
        driver="codex"
        openModelPreset={null}
        label="Codex"
        plan="ChatGPT Pro 500 Subscription"
        email="robin@example.test"
        layout="stack"
      />,
    );
    const header = node.querySelector("[data-account-header]");
    expect(header?.getAttribute("data-layout")).toBe("stack");
    // The whole plan is shown; the stacked card wraps it instead of shortening it.
    expect(node.querySelector(".sws-account-plan")?.textContent).toBe(
      "ChatGPT Pro 500 Subscription",
    );
  });
});
