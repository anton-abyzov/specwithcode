import {
  AcpRegistrySettings,
  AntigravitySettings,
  ClaudeSettings,
  CodexSettings,
  CursorSettings,
  GROK_BUILD_CURSOR_ACCOUNT_NAME,
  GROK_BUILD_PROVIDER_NAME,
  GrokSettings,
  MuseSettings,
  OpenCodeSettings,
  PiSettings,
  ProviderDriverKind,
} from "@specweave-studio/contracts";
import type * as Schema from "effect/Schema";

type ProviderSettingsSchema = {
  readonly fields: Readonly<Record<string, Schema.Top>>;
} & Schema.Top;

/**
 * Browser-safe provider definition. This is deliberately shaped like the
 * future provider package client export: the core web app gets a schema with
 * field annotations plus provider-level presentation metadata, then renders
 * settings generically.
 */
export interface ProviderClientDefinition {
  readonly value: ProviderDriverKind;
  readonly label: string;
  readonly settingsSchema: ProviderSettingsSchema;
  readonly environmentFields?: readonly ProviderEnvironmentFieldDefinition[];
  /** Whether this driver has a built-in default instance backed by legacy settings. */
  readonly hasDefaultInstance?: boolean;
  /**
   * Optional short label rendered as a `variant="warning"` badge next to
   * the instance title. Used to flag drivers that still ship under an
   * early-access or preview gate — the flag is a property of the driver
   * kind (not a specific instance), so every instance of that driver —
   * built-in default or custom — advertises the same marker.
   */
  readonly badgeLabel?: string;
  readonly setupDescription?: string;
  readonly setupDocsUrl?: string;
}

export interface ProviderEnvironmentFieldDefinition {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly placeholder?: string;
  readonly sensitive?: boolean;
  /** The provider's live Vertex AI target value this field prefills from when the instance has none. */
  readonly vertexTarget?: "project" | "location";
}

/**
 * Gemini CLI sends Vertex AI requests to GOOGLE_CLOUD_PROJECT in
 * GOOGLE_CLOUD_LOCATION. On m3 (December 8, 2026) chat failed until both were
 * set on the instance, so they are named fields rather than free variables.
 */
export const GEMINI_VERTEX_ENVIRONMENT_FIELDS: readonly ProviderEnvironmentFieldDefinition[] = [
  {
    name: "GOOGLE_CLOUD_PROJECT",
    label: "Vertex AI project",
    description:
      "The Google Cloud project Gemini CLI sends Vertex AI requests to from this instance.",
    placeholder: "Project ID",
    sensitive: false,
    vertexTarget: "project",
  },
  {
    name: "GOOGLE_CLOUD_LOCATION",
    label: "Vertex AI location",
    description: "The Vertex AI region, or global.",
    placeholder: "global",
    sensitive: false,
    vertexTarget: "location",
  },
];

/** The named environment fields of one instance: its driver's, plus its ACP agent's. */
export function providerEnvironmentFields(
  driverOption: ProviderClientDefinition | undefined,
  config: unknown,
): readonly ProviderEnvironmentFieldDefinition[] {
  const base = driverOption?.environmentFields ?? [];
  const record =
    typeof config === "object" && config !== null ? (config as Record<string, unknown>) : {};
  return driverOption?.value === "acpRegistry" &&
    record.source !== "local" &&
    record.agentId === "gemini"
    ? [...base, ...GEMINI_VERTEX_ENVIRONMENT_FIELDS]
    : base;
}

const PROVIDER_CLIENT_DEFINITIONS: readonly ProviderClientDefinition[] = [
  {
    value: ProviderDriverKind.make("codex"),
    label: "Codex",
    settingsSchema: CodexSettings,
  },
  {
    value: ProviderDriverKind.make("claudeAgent"),
    label: "Claude",
    settingsSchema: ClaudeSettings,
  },
  {
    value: ProviderDriverKind.make("cursor"),
    label: GROK_BUILD_CURSOR_ACCOUNT_NAME,
    settingsSchema: CursorSettings,
    setupDescription:
      "Uses Cursor’s Agent SDK with a local agent loop and hosted inference. Sign in with your Cursor account or use an API key. SDK access may require a paid Cursor plan; models and usage depend on your account.",
    setupDocsUrl: "https://cursor.com/docs/sdk/typescript",
    environmentFields: [
      {
        name: "CURSOR_API_KEY",
        label: "Cursor API key",
        description: "Optional. Overrides browser sign-in for this provider.",
        placeholder: "Paste API key",
        sensitive: true,
      },
    ],
  },
  {
    value: ProviderDriverKind.make("grok"),
    label: GROK_BUILD_PROVIDER_NAME,
    settingsSchema: GrokSettings,
  },
  {
    value: ProviderDriverKind.make("muse"),
    label: "Muse Code",
    settingsSchema: MuseSettings,
    hasDefaultInstance: false,
    badgeLabel: "Preview",
    environmentFields: [
      {
        name: "META_API_KEY",
        label: "Meta API key",
        sensitive: true,
        description:
          "Optional pay-as-you-go route. Wonder Full requires native subscription sign-in instead.",
      },
    ],
  },
  {
    value: ProviderDriverKind.make("opencode"),
    label: "OpenCode",
    settingsSchema: OpenCodeSettings,
  },
  {
    value: ProviderDriverKind.make("antigravity"),
    label: "Antigravity",
    settingsSchema: AntigravitySettings,
  },
  {
    value: ProviderDriverKind.make("pi"),
    label: "Pi",
    settingsSchema: PiSettings,
  },
  {
    value: ProviderDriverKind.make("acpRegistry"),
    label: "ACP Registry",
    settingsSchema: AcpRegistrySettings,
    hasDefaultInstance: false,
  },
];

const PROVIDER_CLIENT_DEFINITION_BY_VALUE: Partial<
  Record<ProviderDriverKind, ProviderClientDefinition>
> = Object.fromEntries(
  PROVIDER_CLIENT_DEFINITIONS.map((definition) => [definition.value, definition]),
);

export const DRIVER_OPTIONS = PROVIDER_CLIENT_DEFINITIONS;

export const DRIVER_OPTION_BY_VALUE = PROVIDER_CLIENT_DEFINITION_BY_VALUE;
export type DriverOption = ProviderClientDefinition;

/**
 * Look up the driver metadata for an instance's `driver` field. Accepts
 * Returns `undefined` for fork / unknown drivers so callers can decide how
 * to render them — typically by falling back to a generic card.
 */
export function getDriverOption(driver: ProviderDriverKind | undefined): DriverOption | undefined {
  if (driver === undefined) return undefined;
  return PROVIDER_CLIENT_DEFINITION_BY_VALUE[driver];
}
