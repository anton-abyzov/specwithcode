"use client";

import { openModelPresetOfEnvironment } from "@specweave-studio/shared/openModelPresets";
import { useTx } from "../../i18n";
import { renderRich } from "../../i18n/rich";
import { Spinner } from "~/components/ui/spinner";

import {
  AlertTriangleIcon,
  ArrowUpCircleIcon,
  CopyIcon,
  DownloadIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Eye, EyeOff } from "lucide";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  localAcpAgentIdForCommand,
  isProviderDriverKind,
  resolveProviderInstanceEnabled,
  savedProviderDisplayName,
  type ProviderInstanceConfig,
  type ProviderInstanceEnvironmentVariable,
  type ProviderInstanceId,
  type EnvironmentId,
  type ProjectId,
  type ProviderDriverKind,
  type ServerProvider,
  type ServerProviderModel,
} from "@specweave-studio/contracts";

import {
  type CustomModelDefinition,
  readCustomModelEntries,
  toCustomModelSetting,
} from "@specweave-studio/shared/model";
import { cn } from "../../lib/utils";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import {
  normalizeProviderAccentColor,
  providerInstanceAccountLabel,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { MorphIcon } from "~/components/MorphIcon";
import { DraftInput } from "../ui/draft-input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  providerEnvironmentFields,
  type DriverOption,
  type ProviderEnvironmentFieldDefinition,
} from "./providerDriverMeta";
import { deriveProviderSettingsFields, ProviderSettingsForm } from "./ProviderSettingsForm";
import { ProviderModelsSection } from "./ProviderModelsSection";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ProviderAccentColorPicker } from "./ProviderAccentColorPicker";
import {
  SettingsRow,
  SettingsSection,
  SettingsDisclosure,
  SettingsReachLabel,
  type SettingsReach,
  TeamRulesLabel,
} from "./settingsLayout";
import { teamRulesProviderAllowed } from "@specweave-studio/shared/teamRules";
import { teamRulesProviderLock } from "../../teamRules/teamRulesView";
import { useTeamRules } from "../../teamRules/useTeamRules";
import { AcpSessionManagementSection } from "./AcpSessionManagementSection";
import { readCodexSetupMode } from "./CodexSetupSection.logic";
import {
  getProviderVersionAdvisoryPresentation,
  PROVIDER_STATUS_STYLES,
  getProviderSummary,
  getProviderVersionLabel,
  type ProviderStatusKey,
} from "./providerStatus";

const ENVIRONMENT_VARIABLE_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function ProviderStatusDiagnostic({
  detail,
  children,
}: {
  detail: string | null;
  children: ReactElement;
}) {
  if (!detail) return children;
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipPopup side="top">{detail}</TooltipPopup>
    </Tooltip>
  );
}

let environmentVariableDraftId = 0;
const nextEnvironmentVariableDraftId = () => `provider-env-${environmentVariableDraftId++}`;

type EnvironmentDraftRow = {
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly sensitive: boolean;
  readonly valueRedacted?: boolean;
};

function makeEnvironmentDraftRow(
  variable: ProviderInstanceEnvironmentVariable,
  index: number,
): EnvironmentDraftRow {
  return {
    id: `${index}:${variable.name}`,
    name: variable.name,
    value: variable.value,
    sensitive: variable.sensitive,
    ...(variable.valueRedacted !== undefined ? { valueRedacted: variable.valueRedacted } : {}),
  };
}

function providerEnvironmentsEqual(
  left: ReadonlyArray<ProviderInstanceEnvironmentVariable>,
  right: ReadonlyArray<ProviderInstanceEnvironmentVariable>,
): boolean {
  return (
    left.length === right.length &&
    left.every((variable, index) => {
      const other = right[index];
      return (
        other !== undefined &&
        variable.name === other.name &&
        variable.value === other.value &&
        variable.sensitive === other.sensitive &&
        variable.valueRedacted === other.valueRedacted
      );
    })
  );
}

/**
 * Read `customModels` from the opaque config blob. The concrete driver
 * schemas type it as `CustomModelSetting[]`, but it arrives here as
 * `Schema.Unknown`, so the shared reader does the shape checking.
 */
function readConfigCustomModels(config: unknown): ReadonlyArray<CustomModelDefinition> {
  if (config === null || typeof config !== "object") return [];
  return readCustomModelEntries((config as Record<string, unknown>).customModels);
}

function readConfigString(config: unknown, key: string): string | null {
  if (config === null || typeof config !== "object") return null;
  const value = (config as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Set `key` to an arbitrary value on the opaque config blob. Unlike
 * provider settings field updates, does not drop empty-looking values — the
 * caller is responsible for deciding whether an empty array / empty
 * object should be stored explicitly (e.g. `customModels: []` is a
 * meaningful "user cleared their custom list" state distinct from
 * "driver default").
 */
function nextConfigBlobWithValue(
  config: unknown,
  key: string,
  value: unknown,
): Record<string, unknown> {
  const base: Record<string, unknown> =
    config !== null && typeof config === "object" ? { ...(config as Record<string, unknown>) } : {};
  base[key] = value;
  return base;
}

/**
 * Custom rows come from current settings so name/descriptor edits show
 * instantly; a bare entry falls back to the live row's driver-default
 * capabilities (the server fills those in on its next probe).
 */
export function deriveProviderModelsForDisplay(input: {
  readonly liveModels: ReadonlyArray<ServerProviderModel> | undefined;
  readonly customModels: ReadonlyArray<CustomModelDefinition>;
}): ReadonlyArray<ServerProviderModel> {
  const liveCustomModelsBySlug = new Map(
    Arr.filterMap(input.liveModels ?? [], (model) =>
      model.isCustom ? Result.succeed([model.slug, model] as const) : Result.failVoid,
    ),
  );
  const serverModels = input.liveModels?.filter((model) => !model.isCustom) ?? [];
  const customModels = input.customModels.map((entry) => ({
    slug: entry.slug,
    name: entry.name,
    isCustom: true,
    capabilities:
      entry.capabilities ?? liveCustomModelsBySlug.get(entry.slug)?.capabilities ?? null,
  }));
  return [...serverModels, ...customModels];
}

export function readProviderEnvironmentVariable(
  environment: ReadonlyArray<ProviderInstanceEnvironmentVariable> | undefined,
  name: string,
): ProviderInstanceEnvironmentVariable | undefined {
  return environment?.find((variable) => variable.name === name);
}

export function providerEnvironmentWithoutNames(
  environment: ReadonlyArray<ProviderInstanceEnvironmentVariable> | undefined,
  names: ReadonlySet<string>,
): ReadonlyArray<ProviderInstanceEnvironmentVariable> {
  return (environment ?? []).filter((variable) => !names.has(variable.name));
}

export function nextProviderEnvironmentWithFieldValue(
  environment: ReadonlyArray<ProviderInstanceEnvironmentVariable> | undefined,
  field: ProviderEnvironmentFieldDefinition,
  value: string,
): ReadonlyArray<ProviderInstanceEnvironmentVariable> {
  const trimmed = value.trim();
  const next: ProviderInstanceEnvironmentVariable[] = [];
  let found = false;

  for (const variable of environment ?? []) {
    if (variable.name !== field.name) {
      next.push(variable);
      continue;
    }
    found = true;
    if (trimmed.length > 0) {
      next.push({
        name: variable.name,
        value: trimmed,
        sensitive: field.sensitive ?? true,
      });
    }
  }

  if (!found && trimmed.length > 0) {
    next.push({
      name: field.name,
      value: trimmed,
      sensitive: field.sensitive ?? true,
    });
  }

  return next;
}

/** The machine's value a field shows when the instance sets none (Gemini CLI's Vertex AI target). */
export function inheritedEnvironmentFieldValue(
  field: ProviderEnvironmentFieldDefinition,
  provider: ServerProvider | undefined,
): string | undefined {
  const target = provider?.auth.vertexTarget;
  if (!field.vertexTarget || !target) return undefined;
  return field.vertexTarget === "project"
    ? target.projectSource === "machine"
      ? target.project
      : undefined
    : target.locationSource === "machine"
      ? target.location
      : undefined;
}

function ProviderEnvironmentFieldRow(props: {
  readonly field: ProviderEnvironmentFieldDefinition;
  readonly variable: ProviderInstanceEnvironmentVariable | undefined;
  /** Shown, and kept on Save, when the instance has no value of its own. */
  readonly inheritedValue?: string | undefined;
  /** The ADC quota project, said beside the Vertex project so the two are not confused. */
  readonly quotaProject?: string | undefined;
  readonly idPrefix: string;
  readonly onCommit: (field: ProviderEnvironmentFieldDefinition, value: string) => void;
  readonly onRemove: (field: ProviderEnvironmentFieldDefinition) => void;
}) {
  const tx = useTx();
  const label = tx(props.field.label);
  const inputId = `${props.idPrefix}-environment-${props.field.name}`;
  const inherited = props.variable ? undefined : props.inheritedValue;
  const value = props.variable?.valueRedacted ? "" : (props.variable?.value ?? inherited ?? "");
  const placeholder = props.variable?.valueRedacted
    ? tx("Stored secret - enter a new value to replace")
    : props.field.placeholder === undefined
      ? undefined
      : tx(props.field.placeholder);

  return (
    <SettingsRow
      title={<label htmlFor={inputId}>{label}</label>}
      description={
        inherited || (props.field.vertexTarget === "project" && props.quotaProject) ? (
          <span className="grid gap-0.5">
            {props.field.description ? <span>{tx(props.field.description)}</span> : null}
            {inherited ? (
              <span data-inherited-value>
                {tx("From this machine's environment. Save to keep it on this instance.")}
              </span>
            ) : null}
            {props.field.vertexTarget === "project" && props.quotaProject ? (
              <span data-quota-project>
                {tx(
                  "Quota project of the shared Google sign-in (application-default credentials): {quotaProject}. Other Google tools on this machine use it too; it is not where Vertex AI requests go.",
                  { quotaProject: props.quotaProject },
                )}
              </span>
            ) : null}
          </span>
        ) : (
          props.field.description
        )
      }
      control={
        <div className="flex w-full min-w-0 items-center gap-2 @min-[32rem]/settings-row:w-56">
          <DraftInput
            id={inputId}
            size="sm"
            className="min-w-0 flex-1"
            type={props.field.sensitive === false ? undefined : "password"}
            autoComplete="off"
            value={value}
            onCommit={(next) => props.onCommit(props.field, next)}
            placeholder={placeholder}
            spellCheck={false}
          />
          {inherited ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => props.onCommit(props.field, inherited)}
            >
              {tx("Save")}
            </Button>
          ) : null}
          {props.variable ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost-destructive"
              onClick={() => props.onRemove(props.field)}
              aria-label={tx("Clear {name}", { name: label })}
            >
              <XIcon className="size-3.5" />
            </Button>
          ) : null}
        </div>
      }
    />
  );
}

export function ProviderEnvironmentSection(props: {
  readonly environment: ReadonlyArray<ProviderInstanceEnvironmentVariable>;
  readonly onChange: (environment: ReadonlyArray<ProviderInstanceEnvironmentVariable>) => void;
}) {
  const tx = useTx();
  const [rows, setRows] = useState<ReadonlyArray<EnvironmentDraftRow>>(() =>
    props.environment.map(makeEnvironmentDraftRow),
  );
  const previousEnvironmentRef = useRef(props.environment);
  const lastPublishedEnvironmentRef = useRef<
    ReadonlyArray<ProviderInstanceEnvironmentVariable> | undefined
  >(undefined);

  useEffect(() => {
    const previousEnvironment = previousEnvironmentRef.current;
    const lastPublishedEnvironment = lastPublishedEnvironmentRef.current;
    previousEnvironmentRef.current = props.environment;
    lastPublishedEnvironmentRef.current = undefined;
    if (
      previousEnvironment === props.environment ||
      providerEnvironmentsEqual(previousEnvironment, props.environment) ||
      (lastPublishedEnvironment !== undefined &&
        providerEnvironmentsEqual(lastPublishedEnvironment, props.environment))
    ) {
      return;
    }
    setRows(props.environment.map(makeEnvironmentDraftRow));
  }, [props.environment]);

  const publishRows = (nextRows: ReadonlyArray<EnvironmentDraftRow>) => {
    const published: ProviderInstanceEnvironmentVariable[] = [];
    for (const row of nextRows) {
      const name = row.name.trim();
      if (!ENVIRONMENT_VARIABLE_NAME_PATTERN.test(name)) {
        if (
          name.length > 0 ||
          row.value.length > 0 ||
          row.sensitive !== true ||
          row.valueRedacted !== undefined
        ) {
          return;
        }
        continue;
      }
      const { id: _id, ...rest } = row;
      published.push({ ...rest, name });
    }
    lastPublishedEnvironmentRef.current = published;
    props.onChange(published);
  };

  const updateVariable = (id: string, patch: Partial<Omit<EnvironmentDraftRow, "id">>) => {
    const nextRows = rows.map((row) =>
      row.id === id
        ? {
            ...row,
            ...patch,
            ...(patch.value !== undefined ? { valueRedacted: false } : {}),
          }
        : row,
    );
    setRows(nextRows);
    publishRows(nextRows);
  };

  const removeVariable = (id: string) => {
    const nextRows = rows.filter((row) => row.id !== id);
    setRows(nextRows);
    publishRows(nextRows);
  };

  const addVariable = () =>
    setRows([
      ...rows,
      {
        id: nextEnvironmentVariableDraftId(),
        name: "",
        value: "",
        sensitive: true,
      },
    ]);

  return (
    <SettingsRow
      title="Variables"
      description="API keys, base URLs, and other per-instance CLI settings."
      control={
        <Button type="button" size="sm" variant="outline" onClick={addVariable}>
          <PlusIcon className="size-3" />
          {tx("Add variable")}
        </Button>
      }
    >
      {rows.length > 0 ? (
        <div className="mt-3 min-w-0 space-y-2 pb-2">
          {rows.map((variable, index) => (
            <div key={variable.id} className="flex min-w-0 flex-wrap items-center gap-1.5">
              <DraftInput
                size="sm"
                font="mono"
                className="w-full min-w-0 sm:w-44 sm:shrink-0"
                value={variable.name}
                onCommit={(name) => updateVariable(variable.id, { name: name.trim() })}
                // A stored secret is found by its name, and the client never holds its value.
                disabled={variable.valueRedacted === true}
                placeholder="VARIABLE_NAME"
                spellCheck={false}
                aria-label={`Environment variable name ${index + 1}`}
              />
              <span className="hidden text-xs text-muted-foreground sm:inline" aria-hidden>
                =
              </span>
              <DraftInput
                size="sm"
                font="mono"
                className="min-w-0 flex-1"
                value={variable.valueRedacted ? "" : variable.value}
                onCommit={(value) => updateVariable(variable.id, { value })}
                type={variable.sensitive ? "password" : undefined}
                autoComplete="off"
                placeholder={
                  variable.valueRedacted
                    ? tx("Stored secret, enter a new value to replace")
                    : tx("value")
                }
                spellCheck={false}
                aria-label={`Environment variable value ${index + 1}`}
              />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-micro"
                      variant="ghost-muted"
                      disabled={variable.valueRedacted === true}
                      onClick={() => {
                        const sensitive = !variable.sensitive;
                        updateVariable(variable.id, {
                          sensitive,
                          ...(sensitive && variable.valueRedacted === undefined
                            ? {}
                            : { valueRedacted: sensitive ? variable.valueRedacted : false }),
                        });
                      }}
                      aria-pressed={variable.sensitive}
                      aria-label={`Mark environment variable ${variable.name || index + 1} as sensitive`}
                    >
                      <MorphIcon className="size-3" icon={variable.sensitive ? EyeOff : Eye} />
                    </Button>
                  }
                />
                <TooltipPopup side="top">
                  {variable.sensitive ? tx("Sensitive, stored separately") : tx("Plain text")}
                </TooltipPopup>
              </Tooltip>
              <Button
                type="button"
                size="icon-micro"
                variant="ghost-destructive"
                onClick={() => removeVariable(variable.id)}
                aria-label={`Remove environment variable ${variable.name || index + 1}`}
              >
                <XIcon className="size-3" />
              </Button>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            {tx("Sensitive values are stored separately and never returned to the app.")}
          </p>
        </div>
      ) : null}
    </SettingsRow>
  );
}

interface ProviderInstanceCardProps {
  readonly instanceId: ProviderInstanceId;
  readonly instance: ProviderInstanceConfig;
  readonly driverOption: DriverOption | undefined;
  readonly liveProvider: ServerProvider | undefined;
  /** Every provider instance on this machine, so the badge follows the composer's rule (1798). */
  readonly instanceSiblings?: ReadonlyArray<ProviderInstanceEntry> | undefined;
  readonly mode: "list" | "editor";
  readonly selected?: boolean | undefined;
  readonly onSelect?: (() => void) | undefined;
  readonly readOnly?: boolean | undefined;
  readonly canWriteSettings?: boolean;
  readonly onUpdate: (nextInstance: ProviderInstanceConfig) => void;
  /**
   * Pass `undefined` to hide the delete footer entirely. Built-in default
   * instance slots use `undefined` — they can't be deleted without losing
   * the slot, and their "reset to defaults" affordance lives on an outer
   * reset button instead. Explicit `| undefined` in the type accommodates
   * `exactOptionalPropertyTypes: true`, where an absent key and
   * `{ onDelete: undefined }` are treated as distinct shapes.
   */
  readonly onDelete?: (() => void) | undefined;
  /**
   * The server turned this provider on at startup because its CLI was
   * installed and signed in. Shows a notice with an Undo while it stays on.
   */
  readonly autoEnabled?: boolean | undefined;
  /**
   * Optional outer reset button rendered next to the driver icon. Built-in
   * default slots supply a reset-to-factory control here; custom instances
   * omit it.
   */
  readonly headerAction?: ReactNode | undefined;
  readonly setup?: ReactNode;
  readonly runtime?: ReactNode;
  readonly environmentLabel?: string;
  readonly hiddenModels: ReadonlyArray<string>;
  readonly favoriteModels: ReadonlyArray<string>;
  readonly modelOrder: ReadonlyArray<string>;
  readonly onHiddenModelsChange: (next: ReadonlyArray<string>) => void;
  readonly onFavoriteModelsChange: (next: ReadonlyArray<string>) => void;
  readonly onModelOrderChange: (next: ReadonlyArray<string>) => void;
  readonly onRunUpdate?: (() => void) | undefined;
  readonly onInstallRecommended?: (() => void) | undefined;
  readonly isUpdating?: boolean | undefined;
  readonly environmentId?: EnvironmentId | undefined;
  readonly acpProjects?:
    | ReadonlyArray<{
        readonly id: ProjectId;
        readonly title: string;
        readonly workspaceRoot: string | null;
      }>
    | undefined;
}

const EMPTY_ACP_PROJECTS: NonNullable<ProviderInstanceCardProps["acpProjects"]> = [];

/**
 * Renders one provider instance as either a compact selectable list row or
 * the full editor shown beside that list. Both modes use the same enabled
 * state and provider metadata.
 *
 * Behavior notes:
 *   - `liveProvider` is matched by the caller via `instanceId`; when no
 *     match is available (e.g. the server hasn't checked it yet, or the
 *     driver is not shipped by the current build) the card still renders
 *     with a neutral "checking" summary.
 *   - Unknown drivers (`driverOption === undefined`) get a read-only
 *     notice instead of editable fields, so fork instances round-trip
 *     without accidentally destroying their config.
 *   - The enabled Switch writes to the envelope's `instance.enabled`
 *     field, which is the single enabled flag: the server folds any legacy
 *     driver-specific `config.enabled` into the envelope on load and both
 *     sides resolve through `resolveProviderInstanceEnabled` (an explicit
 *     false wins, then envelope, then config, then the driver default).
 */
export function ProviderInstanceCard({
  instanceId,
  instanceSiblings,
  instance,
  driverOption,
  liveProvider,
  mode,
  selected = false,
  onSelect,
  readOnly = false,
  canWriteSettings = true,
  onUpdate,
  onDelete,
  autoEnabled = false,
  headerAction,
  setup,
  runtime,
  environmentLabel,
  hiddenModels,
  favoriteModels,
  modelOrder,
  onHiddenModelsChange,
  onFavoriteModelsChange,
  onModelOrderChange,
  onRunUpdate,
  onInstallRecommended,
  isUpdating = false,
  environmentId,
  acpProjects = EMPTY_ACP_PROJECTS,
}: ProviderInstanceCardProps) {
  const tx = useTx();
  const machineReach: SettingsReach = {
    kind: "machine",
    ...(environmentLabel ? { name: environmentLabel } : {}),
  };
  const enabled = resolveProviderInstanceEnabled(instance);
  const compatibility = enabled ? liveProvider?.compatibilityAdvisory : undefined;
  // A locally disabled provider reads "Disabled" with a muted dot even if its
  // last server status is stale. Enabled providers use the server status.
  const statusKey: ProviderStatusKey = enabled
    ? ((liveProvider?.status as ProviderStatusKey | undefined) ?? "warning")
    : "disabled";
  const statusStyle = PROVIDER_STATUS_STYLES[statusKey];
  const summary = enabled
    ? getProviderSummary(liveProvider, tx)
    : { headline: tx("Disabled"), detail: null };
  const versionLabel = getProviderVersionLabel(liveProvider?.version);
  const versionAdvisory = getProviderVersionAdvisoryPresentation(
    liveProvider?.versionAdvisory,
    liveProvider?.compatibilityAdvisory,
    enabled,
  );
  const updateCommand = versionAdvisory?.updateCommand ?? null;
  const [advisoryOpen, setAdvisoryOpen] = useState(false);
  const hasCompatibilityWarning =
    compatibility !== undefined &&
    compatibility.status !== "supported" &&
    compatibility.status !== "unknown";
  const VersionAdvisoryIcon = hasCompatibilityWarning ? AlertTriangleIcon : ArrowUpCircleIcon;
  const teamRules = useTeamRules(environmentId);
  const teamLock = teamRulesProviderLock(teamRules.summary, String(instance.driver));
  const providerAllowed = teamRulesProviderAllowed(teamRules.state, String(instance.driver));
  const launchReadOnly = readOnly || teamLock !== null;
  const onRunVersionAction = readOnly
    ? undefined
    : versionAdvisory?.targetVersion
      ? onInstallRecommended
      : onRunUpdate;
  const displayName =
    savedProviderDisplayName(String(instance.driver), instance.displayName) ||
    driverOption?.label ||
    String(instance.driver);
  const accentColor = normalizeProviderAccentColor(instance.accentColor);
  const { copyToClipboard } = useCopyToClipboard<{ providerName: string }>({
    onCopy: ({ providerName }) => {
      toastManager.add({
        type: "success",
        title: `${providerName} update command copied`,
        description: "Run it in a terminal when you are ready to update.",
      });
    },
    onError: (error, { providerName }) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: `Could not copy ${providerName} update command`,
          description: error.message,
        }),
      );
    },
  });

  // Narrow `instance.driver` for callers that key on the closed
  // `ProviderDriverKind` union (e.g. `normalizeModelSlug`'s alias table). Custom
  // fork drivers pass through as `null` and those callers fall back to
  // verbatim behaviour.
  const driverKind: ProviderDriverKind | null = isProviderDriverKind(instance.driver)
    ? instance.driver
    : null;
  const customModels =
    instance.driver === "antigravity" ? [] : readConfigCustomModels(instance.config);
  // Server-returned models may lag behind settings writes. Treat server
  // models as the source for built-ins only; custom rows come directly
  // from the current instance config so add/remove reflects immediately.
  const modelsForDisplay = deriveProviderModelsForDisplay({
    liveModels: liveProvider?.models,
    customModels,
  });
  const updateDisplayName = (value: string) => {
    const trimmed = value.trim();
    const { displayName: _omit, ...rest } = instance;
    onUpdate(
      trimmed.length > 0
        ? ({ ...rest, displayName: trimmed } as ProviderInstanceConfig)
        : (rest as ProviderInstanceConfig),
    );
  };

  const updateEnabled = (value: boolean) => {
    onUpdate({ ...instance, enabled: value });
  };

  const updateAccentColor = (value: string) => {
    const normalized = normalizeProviderAccentColor(value);
    const { accentColor: _omit, ...rest } = instance;
    onUpdate(
      normalized
        ? ({ ...rest, accentColor: normalized } as ProviderInstanceConfig)
        : (rest as ProviderInstanceConfig),
    );
  };

  const updateConfig = (nextConfig: Record<string, unknown> | undefined) => {
    const { config: _omit, ...rest } = instance;
    onUpdate(
      nextConfig !== undefined
        ? ({ ...rest, config: nextConfig } as ProviderInstanceConfig)
        : (rest as ProviderInstanceConfig),
    );
  };

  const updateCustomModels = (next: ReadonlyArray<CustomModelDefinition>) => {
    const nextConfig = nextConfigBlobWithValue(
      instance.config,
      "customModels",
      next.map(toCustomModelSetting),
    );
    const { config: _omit, ...rest } = instance;
    onUpdate({ ...rest, config: nextConfig } as ProviderInstanceConfig);
  };

  const updateEnvironment = (environment: ReadonlyArray<ProviderInstanceEnvironmentVariable>) => {
    const cleaned = environment.filter((variable) => variable.name.trim().length > 0);
    const { environment: _omit, ...rest } = instance;
    onUpdate(
      cleaned.length > 0
        ? ({ ...rest, environment: cleaned } as ProviderInstanceConfig)
        : (rest as ProviderInstanceConfig),
    );
  };
  // Drivers that need a named secret (Cursor's API key) get a dedicated field;
  // the generic editor only shows the remaining variables.
  const environmentFields = providerEnvironmentFields(driverOption, instance.config);
  const environmentFieldNames = new Set(environmentFields.map((field) => field.name));
  const genericEnvironment = providerEnvironmentWithoutNames(
    instance.environment,
    environmentFieldNames,
  );
  const updateGenericEnvironment = (
    environment: ReadonlyArray<ProviderInstanceEnvironmentVariable>,
  ) => {
    const dedicatedEnvironment = (instance.environment ?? []).filter((variable) =>
      environmentFieldNames.has(variable.name),
    );
    updateEnvironment([...dedicatedEnvironment, ...environment]);
  };
  const updateEnvironmentField = (field: ProviderEnvironmentFieldDefinition, value: string) => {
    updateEnvironment(nextProviderEnvironmentWithFieldValue(instance.environment, field, value));
  };
  const removeEnvironmentField = (field: ProviderEnvironmentFieldDefinition) => {
    updateEnvironment(providerEnvironmentWithoutNames(instance.environment, new Set([field.name])));
  };

  const titleIconAgentId =
    readConfigString(instance.config, "source") !== "local"
      ? (readConfigString(instance.config, "agentId") ?? undefined)
      : (localAcpAgentIdForCommand(
          readConfigString(instance.config, "agentId"),
          readConfigString(instance.config, "commandPath"),
        ) ?? undefined);
  // Same rule as the composer: never on the default instance, and only when the logo is ambiguous (1798).
  const titleIconBadge = shouldShowInstanceBadge(
    {
      instanceId,
      driverKind: driverKind ?? instance.driver,
      accentColor,
      acpRegistryAgentId: titleIconAgentId,
    },
    instanceSiblings ?? [],
  );
  const titleIconLabel = titleIconBadge
    ? providerInstanceAccountLabel({
        instanceId,
        driverKind: driverKind ?? instance.driver,
        displayName,
        openModelPreset: openModelPresetOfEnvironment(instance.environment)?.id,
      })
    : null;
  const titleIconNode = (
    <ProviderInstanceIcon
      driverKind={driverKind ?? instance.driver}
      displayName={displayName}
      accentColor={accentColor}
      acpRegistryAgentId={titleIconAgentId}
      acpRegistryIconUrl={
        readConfigString(instance.config, "source") === "local"
          ? undefined
          : (readConfigString(instance.config, "registryIconUrl") ?? undefined)
      }
      openModelPreset={openModelPresetOfEnvironment(instance.environment)?.id}
      showBadge={titleIconBadge}
      {...(titleIconLabel ? { label: titleIconLabel } : {})}
      className="size-5"
      iconClassName="size-4 text-foreground/80"
      badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
    />
  );

  const titleTailNode = headerAction ? (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">{headerAction}</span>
  ) : null;

  // Healthy and disabled rows read fine from their text; only trouble gets a dot.
  const statusDotNode =
    statusKey === "warning" || statusKey === "error" ? (
      <span className={cn("size-1.5 shrink-0 rounded-full", statusStyle.dot)} aria-hidden />
    ) : null;
  const needsAttention = statusKey === "warning" || statusKey === "error";
  const statusDiagnostic = hasCompatibilityWarning && needsAttention ? summary.detail : null;
  // Keep compatibility copy compact; the version popover carries the explanation.
  const inlineStatusDetail = hasCompatibilityWarning
    ? compatibility?.status === "broken"
      ? "Incompatible"
      : compatibility?.status === "unsupported"
        ? "Unsupported"
        : "Limited support"
    : summary.detail;
  // With a one-click update the badge opens the Update dialog itself (the manual
  // command sits there behind a disclosure), so no popover can float above it.
  const versionAdvisoryNode =
    versionAdvisory && onRunVersionAction ? (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size={mode === "list" ? "icon-micro" : "icon-xs"}
              variant="ghost-muted"
              className={mode === "list" ? "pointer-events-auto relative shrink-0" : undefined}
              aria-label={`${versionAdvisory.title} — open update`}
              disabled={isUpdating}
              onClick={onRunVersionAction}
            >
              {isUpdating ? (
                <Spinner />
              ) : (
                <VersionAdvisoryIcon
                  className={cn(
                    mode === "list" && "size-3.5",
                    hasCompatibilityWarning && "text-warning-foreground",
                  )}
                />
              )}
            </Button>
          }
        />
        <TooltipPopup side="top">
          {isUpdating
            ? tx("Updating")
            : `${versionAdvisory.title}. ${versionAdvisory.detail ?? ""}`}
        </TooltipPopup>
      </Tooltip>
    ) : versionAdvisory ? (
      <Popover open={advisoryOpen} onOpenChange={setAdvisoryOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    size={mode === "list" ? "icon-micro" : "icon-xs"}
                    variant="ghost-muted"
                    className={
                      mode === "list" ? "pointer-events-auto relative shrink-0" : undefined
                    }
                    aria-label={`${versionAdvisory.title} — view details`}
                  >
                    <VersionAdvisoryIcon
                      className={cn(
                        mode === "list" && "size-3.5",
                        hasCompatibilityWarning && "text-warning-foreground",
                      )}
                    />
                  </Button>
                }
              />
            }
          />
          <TooltipPopup side="top">{versionAdvisory.title}</TooltipPopup>
        </Tooltip>
        <PopoverPopup side="bottom" align="end" width="md" aria-label={versionAdvisory.title}>
          <div className="grid min-w-0 gap-3">
            <div className="grid gap-0.5">
              <p className="text-sm font-semibold leading-tight text-foreground">
                {versionAdvisory.title}
              </p>
              <p
                className={cn(
                  "text-xs leading-snug",
                  versionAdvisory.emphasis === "strong"
                    ? "text-warning-foreground"
                    : "text-muted-foreground",
                )}
              >
                {versionAdvisory.detail}
              </p>
            </div>
            {onRunVersionAction ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="w-full"
                disabled={isUpdating}
                onClick={() => {
                  // The update dialog opens next; this popover must not sit over it.
                  setAdvisoryOpen(false);
                  onRunVersionAction();
                }}
              >
                {isUpdating ? <Spinner /> : <DownloadIcon />}
                {isUpdating
                  ? tx("Updating")
                  : versionAdvisory.targetVersion
                    ? `Install ${getProviderVersionLabel(versionAdvisory.targetVersion)}`
                    : tx("Update now")}
              </Button>
            ) : null}
            {onRunVersionAction && updateCommand ? (
              <div className="flex items-center gap-2 text-3xs font-medium uppercase tracking-wider text-muted-foreground">
                {renderRich(tx("{span}or, update manually using{span2}"), {
                  span: <span aria-hidden className="h-px flex-1 bg-border" />,
                  span2: <span aria-hidden className="h-px flex-1 bg-border" />,
                })}
              </div>
            ) : null}
            {updateCommand ? (
              <div className="flex min-w-0 items-center gap-1 rounded-md border border-border/70 bg-muted/40 py-0.5 pr-0.5 pl-2">
                <code className="min-w-0 flex-1 truncate font-mono text-2xs text-foreground">
                  {updateCommand}
                </code>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost-muted"
                        className="shrink-0"
                        onClick={() =>
                          copyToClipboard(updateCommand, { providerName: displayName })
                        }
                        aria-label={tx("Copy update command")}
                      >
                        <CopyIcon className="size-3" />
                      </Button>
                    }
                  />
                  <TooltipPopup side="top">{tx("Copy command")}</TooltipPopup>
                </Tooltip>
              </div>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
    ) : null;

  const autoEnabledNotice =
    autoEnabled && enabled ? (
      <span
        data-testid="provider-auto-enabled-notice"
        className="pointer-events-auto relative z-10 mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"
      >
        {renderRich(tx("Turned on automatically because its CLI is signed in.{button}"), {
          button: (
            <button
              type="button"
              className="font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50"
              disabled={readOnly}
              aria-label={`Undo: turn off ${displayName}`}
              onClick={(event) => {
                // The notice unmounts with this button; keep focus on the card's switch.
                const card = event.currentTarget.closest('[data-slot="settings-row"], section');
                updateEnabled(false);
                requestAnimationFrame(() =>
                  card?.querySelector<HTMLElement>('[role="switch"]')?.focus(),
                );
              }}
            >
              {tx("Undo")}
            </button>
          ),
        })}
      </span>
    ) : null;

  if (mode === "list") {
    return (
      <div
        data-slot="settings-row"
        className={cn(
          "group flex min-h-18 items-center gap-3 px-3 py-3 transition-colors sm:px-4",
          selected ? "bg-muted/45" : "hover:bg-muted/25",
        )}
      >
        <div
          className={cn(
            "pointer-events-none relative flex min-w-0 flex-1 items-start gap-3 rounded-md text-left transition-opacity",
            !enabled && !selected && "opacity-60 group-hover:opacity-100",
          )}
        >
          <button
            type="button"
            className="pointer-events-auto absolute inset-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onSelect}
            aria-label={
              titleIconLabel
                ? `${tx("Select {name}", { name: displayName })}, ${titleIconLabel}`
                : tx("Select {name}", { name: displayName })
            }
            aria-pressed={selected}
            // The button covers the row, so it carries the badge's hover title (1798).
            {...(titleIconLabel ? { title: titleIconLabel } : {})}
          />
          {titleIconNode}
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="break-words text-sm font-medium text-foreground">{displayName}</span>
              {versionLabel ? (
                <code className="max-w-24 shrink-0 truncate text-xs text-muted-foreground">
                  {versionLabel}
                </code>
              ) : null}
              {versionAdvisoryNode}
            </span>
            <span className="mt-0.5 flex items-start gap-1.5 text-xs leading-normal text-muted-foreground">
              {statusDotNode ? (
                <span className="flex h-[1.45em] shrink-0 items-center">{statusDotNode}</span>
              ) : null}
              <ProviderStatusDiagnostic detail={statusDiagnostic}>
                <span
                  tabIndex={statusDiagnostic ? 0 : undefined}
                  className="pointer-events-auto line-clamp-2 [overflow-wrap:anywhere]"
                >
                  {summary.headline}
                  {needsAttention && inlineStatusDetail ? ` · ${inlineStatusDetail}` : null}
                </span>
              </ProviderStatusDiagnostic>
            </span>
            {autoEnabledNotice}
          </span>
        </div>
        <span className="flex h-5 shrink-0 items-center">
          <Switch
            checked={enabled}
            disabled={readOnly || (!providerAllowed && !enabled)}
            onCheckedChange={(checked) => updateEnabled(Boolean(checked))}
            aria-label={tx("Enable {name}", { name: displayName })}
          />
        </span>
      </div>
    );
  }

  const editorHeaderAction = (
    <div className="flex shrink-0 items-center gap-1.5">
      {driverOption?.badgeLabel ? (
        <Badge variant="warning" size="sm" className="shrink-0">
          {driverOption.badgeLabel}
        </Badge>
      ) : null}
      {versionAdvisoryNode}
      <span
        inert={readOnly}
        aria-disabled={readOnly || undefined}
        className={cn("inline-flex items-center gap-1", readOnly && "opacity-50")}
      >
        {titleTailNode}
        {onDelete ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-destructive"
            disabled={readOnly}
            onClick={onDelete}
            aria-label={`Delete instance ${instanceId}`}
          >
            <Trash2Icon />
          </Button>
        ) : null}
      </span>
    </div>
  );

  const runtimeFields = driverOption ? (
    <ProviderSettingsForm
      definition={driverOption}
      value={instance.config}
      idPrefix={`provider-instance-${instanceId}`}
      variant="settings"
      launchLockedBy={teamLock}
      onChange={updateConfig}
    />
  ) : (
    <SettingsRow
      title="Driver"
      description={
        <span>
          {renderRich(
            tx(
              "This instance uses {code}, which is not available in this build. Its configuration is preserved.",
            ),
            { code: <code className="text-foreground">{String(instance.driver)}</code> },
          )}
        </span>
      }
    />
  );

  return (
    <>
      <SettingsSection
        title={displayName}
        literal
        reach={machineReach}
        icon={titleIconNode}
        headerAction={editorHeaderAction}
      >
        {liveProvider?.updateState &&
        liveProvider.updateState.status !== "idle" &&
        liveProvider.updateState.status !== "succeeded" ? (
          <SettingsRow
            title={
              liveProvider.updateState.status === "running" ||
              liveProvider.updateState.status === "queued"
                ? "Provider update"
                : "Last update"
            }
            description={
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  {liveProvider.updateState.status === "running" ||
                  liveProvider.updateState.status === "queued" ? (
                    <Spinner className="size-3 shrink-0" />
                  ) : null}
                  <span
                    className={cn(
                      liveProvider.updateState.status === "failed" && "text-destructive-foreground",
                      liveProvider.updateState.status === "unchanged" && "text-warning-foreground",
                    )}
                  >
                    {liveProvider.updateState.message ??
                      (liveProvider.updateState.status === "running"
                        ? "Updating provider…"
                        : liveProvider.updateState.status === "queued"
                          ? "Update queued…"
                          : "Provider update did not complete.")}
                  </span>
                </div>
                {liveProvider.updateState.output ? (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      Installer output
                    </summary>
                    <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded border bg-muted/40 p-2 font-mono text-2xs text-foreground">
                      {liveProvider.updateState.output}
                    </pre>
                  </details>
                ) : null}
              </div>
            }
          />
        ) : null}
        <SettingsRow
          title="Display name"
          status={autoEnabledNotice}
          control={
            <div
              inert={readOnly}
              aria-disabled={readOnly || undefined}
              className={cn(
                "flex w-full min-w-0 items-center justify-end gap-2 @min-[32rem]/settings-row:w-auto",
                readOnly && "opacity-50 select-none",
              )}
            >
              <ProviderAccentColorPicker
                layout="inline"
                displayName={displayName}
                value={accentColor}
                onCommit={updateAccentColor}
                commitDelayMs={120}
              />
              <DraftInput
                id={`provider-instance-${instanceId}-display-name`}
                size="sm"
                className="min-w-0 flex-1 @min-[32rem]/settings-row:w-56"
                value={instance.displayName ?? ""}
                onCommit={updateDisplayName}
                placeholder={driverOption?.label ?? tx("Instance label")}
                spellCheck={false}
              />
            </div>
          }
        />
      </SettingsSection>

      {setup || driverOption?.setupDescription || environmentFields.length > 0 ? (
        <SettingsSection title="Setup" reach={machineReach}>
          {driverOption?.setupDescription ? (
            <div className="px-4 py-3 text-xs leading-relaxed text-muted-foreground">
              <p>{tx(driverOption.setupDescription)}</p>
              {instance.driver === "cursor" && !enabled ? (
                <p className="mt-2">
                  {tx(
                    "Grok Build (Cursor account) is turned off on this machine, so account model discovery is not running. Enable it and complete setup to check available models.",
                  )}
                </p>
              ) : null}
              {driverOption.setupDocsUrl ? (
                <a
                  className="mt-2 inline-block text-primary underline underline-offset-4"
                  href={driverOption.setupDocsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {tx("SDK access and billing")}
                </a>
              ) : null}
            </div>
          ) : null}
          {setup}
          <div
            inert={launchReadOnly}
            aria-disabled={launchReadOnly || undefined}
            className={launchReadOnly ? "opacity-50 select-none" : undefined}
          >
            {environmentFields.length > 0 ? (
              <>
                {environmentFields.map((field) => (
                  <ProviderEnvironmentFieldRow
                    key={field.name}
                    field={field}
                    variable={readProviderEnvironmentVariable(instance.environment, field.name)}
                    inheritedValue={inheritedEnvironmentFieldValue(field, liveProvider)}
                    quotaProject={liveProvider?.auth.quotaProject}
                    idPrefix={`provider-instance-${instanceId}`}
                    onCommit={updateEnvironmentField}
                    onRemove={removeEnvironmentField}
                  />
                ))}
              </>
            ) : null}
          </div>
        </SettingsSection>
      ) : null}

      {!driverOption || deriveProviderSettingsFields(driverOption).length > 0 || runtime ? (
        <SettingsDisclosure
          key={`${instanceId}-runtime`}
          id={`provider-instance-${instanceId}-runtime`}
          title={tx("Runtime")}
          reach={machineReach}
        >
          <div
            inert={readOnly}
            aria-disabled={readOnly || undefined}
            className={readOnly ? "opacity-50 select-none" : undefined}
          >
            {instance.driver === "codex" && readCodexSetupMode(instance.config) === "managed"
              ? (runtime ?? runtimeFields)
              : runtimeFields}
          </div>
        </SettingsDisclosure>
      ) : null}
      <SettingsDisclosure
        key={`${instanceId}-environment`}
        id={`provider-instance-${instanceId}-environment`}
        title={tx("Environment variables")}
        reach={machineReach}
      >
        {teamLock !== null ? (
          <div className="px-3 pt-3 sm:px-4">
            <TeamRulesLabel>{teamLock}</TeamRulesLabel>
          </div>
        ) : null}
        <div
          inert={launchReadOnly}
          aria-disabled={launchReadOnly || undefined}
          className={launchReadOnly ? "opacity-50 select-none" : undefined}
        >
          <ProviderEnvironmentSection
            environment={genericEnvironment}
            onChange={updateGenericEnvironment}
          />
        </div>
      </SettingsDisclosure>
      {environmentId !== undefined && liveProvider?.driver === "acpRegistry" ? (
        <AcpSessionManagementSection
          environmentId={environmentId}
          instanceId={instanceId}
          provider={liveProvider}
          projects={acpProjects}
          readOnly={readOnly}
        />
      ) : null}

      {driverOption !== undefined ? (
        <SettingsSection title={tx("Models")}>
          <div className="px-3 py-3 sm:px-4">
            <p className="mb-3 text-xs text-muted-foreground">
              {renderRich(
                tx(
                  "{reach}: favorites, visibility and order. These preferences follow the provider instance ID, including matching default slots on other machines.",
                ),
                { reach: <SettingsReachLabel reach={{ kind: "device" }} /> },
              )}
              <br />
              {renderRich(tx("Custom models: {reach}."), {
                reach: <SettingsReachLabel reach={machineReach} />,
              })}
            </p>
            <ProviderModelsSection
              canManageCustomModels={!readOnly}
              canWritePreferences={canWriteSettings}
              instanceId={instanceId}
              driverKind={driverKind}
              models={modelsForDisplay}
              customModels={customModels}
              hiddenModels={hiddenModels}
              favoriteModels={favoriteModels}
              modelOrder={modelOrder}
              onChange={updateCustomModels}
              onHiddenModelsChange={onHiddenModelsChange}
              onFavoriteModelsChange={onFavoriteModelsChange}
              onModelOrderChange={onModelOrderChange}
            />
          </div>
        </SettingsSection>
      ) : null}
    </>
  );
}
