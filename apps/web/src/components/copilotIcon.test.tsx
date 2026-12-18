import { renderToStaticMarkup } from "react-dom/server";
import {
  GITHUB_COPILOT_ICON_PATHS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyProviderInstanceSettings, deriveProviderInstanceEntries } from "../providerInstances";
import { ProviderInstanceIcon } from "./chat/ProviderInstanceIcon";

const acpRegistry = ProviderDriverKind.make("acpRegistry");
const copilotIconUrl =
  "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg";

function expectCanonicalCopilot(markup: string) {
  expect(markup).toContain('data-provider-icon="github-copilot"');
  expect(markup).toContain('viewBox="0 0 16 16"');
  for (const d of GITHUB_COPILOT_ICON_PATHS) expect(markup).toContain(d);
  // No remote image, no generic ACP fallback, no second glyph.
  expect(markup).not.toContain("<img");
  expect(markup.match(/<svg/g)).toHaveLength(1);
}

describe("Copilot icon", () => {
  it.each([
    ["registry identity", { acpRegistryAgentId: "github-copilot-cli" }],
    ["snapshot icon only", { acpRegistryIconUrl: copilotIconUrl }],
    ["both", { acpRegistryAgentId: "github-copilot-cli", acpRegistryIconUrl: copilotIconUrl }],
  ])("is canonical on provider surfaces given %s", (_name, identity) => {
    expectCanonicalCopilot(
      renderToStaticMarkup(
        <ProviderInstanceIcon
          driverKind={acpRegistry}
          openModelPreset={null}
          displayName="GitHub Copilot"
          {...identity}
        />,
      ),
    );
  });

  it("is canonical for both a local install and a Studio-managed install", () => {
    const snapshot = (instanceId: string): ServerProvider =>
      ({
        instanceId: ProviderInstanceId.make(instanceId),
        driver: acpRegistry,
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "unknown" },
        checkedAt: "2026-10-15T00:00:00.000Z",
        models: [],
      }) as never;
    const entries = applyProviderInstanceSettings(
      deriveProviderInstanceEntries([snapshot("copilot-local"), snapshot("copilot-managed")]),
      {
        providers: {} as never,
        providerInstances: {
          [ProviderInstanceId.make("copilot-local")]: {
            driver: acpRegistry,
            enabled: true,
            config: {
              source: "local",
              agentId: "github-copilot-cli",
              commandPath: "/opt/node/lib/node_modules/@github/copilot-darwin-arm64/copilot",
            },
          },
          [ProviderInstanceId.make("copilot-managed")]: {
            driver: acpRegistry,
            enabled: true,
            config: { agentId: "github-copilot-cli" },
          },
        },
      },
    );
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expectCanonicalCopilot(
        renderToStaticMarkup(
          <ProviderInstanceIcon
            driverKind={entry.driverKind}
            openModelPreset={null}
            displayName={entry.displayName}
            acpRegistryAgentId={entry.acpRegistryAgentId}
            acpRegistryIconUrl={entry.acpRegistryIconUrl}
          />,
        ),
      );
    }
  });
});
