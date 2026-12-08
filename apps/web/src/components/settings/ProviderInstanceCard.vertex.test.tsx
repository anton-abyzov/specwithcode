import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";

import {
  inheritedEnvironmentFieldValue,
  nextProviderEnvironmentWithFieldValue,
  ProviderInstanceCard,
} from "./ProviderInstanceCard";
import {
  GEMINI_VERTEX_ENVIRONMENT_FIELDS,
  getDriverOption,
  providerEnvironmentFields,
} from "./providerDriverMeta";

const acp = getDriverOption(ProviderDriverKind.make("acpRegistry"));
const [projectField, locationField] = GEMINI_VERTEX_ENVIRONMENT_FIELDS as [
  (typeof GEMINI_VERTEX_ENVIRONMENT_FIELDS)[number],
  (typeof GEMINI_VERTEX_ENVIRONMENT_FIELDS)[number],
];
const gemini = (auth: ServerProvider["auth"]) =>
  ({
    instanceId: ProviderInstanceId.make("gemini_work"),
    driver: ProviderDriverKind.make("acpRegistry"),
    displayName: "Gemini CLI",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth,
    checkedAt: "2026-12-08T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  }) as ServerProvider;

function renderCard(input: {
  readonly environment?: ReadonlyArray<{ name: string; value: string; sensitive: boolean }>;
  readonly liveProvider?: ServerProvider;
  readonly onUpdate?: (instance: unknown) => void;
}) {
  return renderToStaticMarkup(
    createElement(ProviderInstanceCard, {
      instanceId: ProviderInstanceId.make("gemini_work"),
      instance: {
        driver: ProviderDriverKind.make("acpRegistry"),
        config: { source: "registry", agentId: "gemini" },
        ...(input.environment ? { environment: input.environment } : {}),
      },
      driverOption: acp,
      liveProvider: input.liveProvider,
      mode: "editor",
      onUpdate: input.onUpdate ?? (() => undefined),
      hiddenModels: [],
      favoriteModels: [],
      modelOrder: [],
      onHiddenModelsChange: () => undefined,
      onFavoriteModelsChange: () => undefined,
      onModelOrderChange: () => undefined,
    }),
  );
}

describe("Gemini CLI Vertex AI project and location", () => {
  it("adds the two fields only to a registry Gemini CLI instance", () => {
    const names = (config: unknown) =>
      providerEnvironmentFields(acp, config).map((field) => field.name);
    expect(names({ source: "registry", agentId: "gemini" })).toEqual([
      "GOOGLE_CLOUD_PROJECT",
      "GOOGLE_CLOUD_LOCATION",
    ]);
    expect(names({ source: "registry", agentId: "github-copilot-cli" })).toEqual([]);
    expect(names({ source: "local", agentId: "gemini" })).toEqual([]);
  });

  it("shows the instance's own values, editable and not hidden as secrets", () => {
    const markup = renderCard({
      environment: [
        { name: "GOOGLE_CLOUD_PROJECT", value: "example-project", sensitive: false },
        { name: "GOOGLE_CLOUD_LOCATION", value: "us-central1", sensitive: false },
      ],
    });
    expect(markup).toContain("Vertex AI project");
    expect(markup).toContain("Vertex AI location");
    expect(markup).toContain('value="example-project"');
    expect(markup).toContain('value="us-central1"');
    expect(markup).not.toContain("From this machine");
  });

  it("prefills from the machine when the instance sets none, and says so", () => {
    const provider = gemini({
      status: "authenticated",
      label: "Vertex AI",
      vertexTarget: {
        project: "machine-project",
        projectSource: "machine",
        location: "global",
        locationSource: "machine",
      },
      quotaProject: "example-quota",
    });
    expect(inheritedEnvironmentFieldValue(projectField, provider)).toBe("machine-project");
    expect(inheritedEnvironmentFieldValue(locationField, provider)).toBe("global");
    // A value the instance already sets is never shown as the machine's.
    const own = gemini({
      status: "authenticated",
      vertexTarget: { project: "own", projectSource: "instance" },
    });
    expect(inheritedEnvironmentFieldValue(projectField, own)).toBeUndefined();

    const markup = renderCard({ liveProvider: provider });
    expect(markup).toContain('value="machine-project"');
    expect(markup).toContain("From this machine&#x27;s environment");
    // The quota project is named apart from the Vertex project.
    expect(markup).toContain("Quota project of the shared Google sign-in");
    expect(markup).toContain("example-quota");
    expect(markup).toContain("it is not where Vertex AI requests go");
  });

  it("saves the values on this instance only, as plain settings", () => {
    const other = { name: "GOOGLE_GENAI_USE_VERTEXAI", value: "true", sensitive: false };
    const next = nextProviderEnvironmentWithFieldValue(
      nextProviderEnvironmentWithFieldValue([other], projectField, " example-project "),
      locationField,
      "global",
    );
    expect(next).toEqual([
      other,
      { name: "GOOGLE_CLOUD_PROJECT", value: "example-project", sensitive: false },
      { name: "GOOGLE_CLOUD_LOCATION", value: "global", sensitive: false },
    ]);
    // Clearing removes the variable, so the machine's value applies again.
    expect(nextProviderEnvironmentWithFieldValue(next, locationField, "")).toEqual(
      next.slice(0, 2),
    );
  });
});
