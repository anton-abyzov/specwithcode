"use client";

import { renderRich } from "../../i18n/rich";

import { useTx } from "../../i18n";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { CheckIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import {
  DEFAULT_UNIFIED_SETTINGS,
  type AcpRegistrySearchAgent,
  AuthProvidersManageScope,
  ProviderInstanceId,
  ProviderDriverKind,
  type EnvironmentId,
  type ProviderInstanceConfig,
  type ProviderInstanceEnvironmentVariable,
} from "@specweave-studio/contracts";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
} from "../../hooks/useSettings";
import * as Equal from "effect/Equal";

import { cn } from "../../lib/utils";
import { normalizeProviderAccentColor } from "../../providerInstances";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { Button, InlineButton } from "../ui/button";
import { ChatGptConnectionButton } from "./ChatGptConnectionButton";
import { Dialog } from "../ui/dialog";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { RadioGroup } from "../ui/radio-group";
import { toastManager } from "../ui/toast";
import {
  DRIVER_OPTION_BY_VALUE,
  DRIVER_OPTIONS,
  GROK_BUILD_CONNECTIONS,
  isGrokBuildDriver,
  providerTileDriver,
  providerTileOptions,
} from "./providerDriverMeta";
import { ProviderAccentColorPicker } from "./ProviderAccentColorPicker";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow } from "./settingsLayout";
import { ProviderSettingsForm, deriveProviderSettingsFields } from "./ProviderSettingsForm";
import { WizardPanel, WizardPopup, WizardHeader, WizardFooter } from "../ui/wizard";
import {
  ADD_PROVIDER_WIZARD_STEPS,
  ACP_REGISTRY_WIZARD_STEPS,
  LOCAL_ACP_WIZARD_STEPS,
  COPILOT_ACP_AGENT_ID,
  additionalCopilotHome,
  deriveAvailableInstanceId,
  isConfiguredAcpRegistryAgent,
  nextCopilotAccountLabel,
  resolveAcpRegistryWizardNavigation,
  resolveWizardNavigation,
  updateProviderIdentityDraft,
  type ProviderIdentityDraft,
  type WizardNavigation,
} from "./AddProviderInstanceDialog.logic";
import { AddProviderInstanceWizardSteps } from "./AddProviderInstanceWizardSteps";
import { AcpRegistrySearchStep } from "./AcpRegistrySearchStep";
import { ProviderWizardAuthenticationStep } from "./ProviderWizardAuthenticationStep";
import { resolveOfficialAcpRegistryIconUrl } from "./AcpRegistryIcon";
import { AddManagedCodexAccountDialog } from "./CodexSetupSection";
import { AddClaudeAccountDialog } from "./AddClaudeAccountDialog";
import { AddOpenModelDialog } from "./AddOpenModelDialog";
import { ClaudeAI } from "../Icons";
import { ProviderEnvironmentSection } from "./ProviderInstanceCard";

/**
 * Normalize a user-provided label into a slug suffix for the instance id.
 * The full id is formed by prefixing the driver slug. For example, label "Work" on
 * driver "codex" becomes `codex_work`. Output is trimmed to 48 chars so the
 * final composed id stays under the 64-char slug cap enforced by
 * `ProviderInstanceId` in `@specweave-studio/contracts`.
 */
function slugifyLabel(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

function deriveInstanceId(driver: ProviderDriverKind, label: string): string {
  const slug = slugifyLabel(label);
  return slug ? `${driver}_${slug}` : "";
}

const INSTANCE_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const DEFAULT_DRIVER_KIND = ProviderDriverKind.make("codex");
const ACP_REGISTRY_DRIVER_KIND = ProviderDriverKind.make("acpRegistry");
const DEFAULT_DRIVER_OPTION = DRIVER_OPTIONS[0]!;
const EMPTY_CONFIG_DRAFT: Record<string, unknown> = {};
/**
 * Validate an instance id against the same slug rules the server applies in
 * `ProviderInstanceId` (see `packages/contracts/src/providerInstance.ts`).
 * Returns a user-facing error string, or `null` if valid.
 */
function validateInstanceId(id: string, existing: ReadonlySet<string>): string | null {
  if (id.length === 0) return "Instance ID is required.";
  if (id.length > 64) return "Instance ID must be 64 characters or fewer.";
  if (!INSTANCE_ID_PATTERN.test(id)) {
    return "Instance ID must start with a letter and use only letters, digits, '-', or '_'.";
  }
  if (existing.has(id)) return `An instance named '${id}' already exists.`;
  return null;
}

interface AddProviderInstanceDialogProps {
  readonly open: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated?: (instanceId: ProviderInstanceId) => void;
}

export function AddProviderInstanceDialog({
  open,
  environmentId,
  environmentLabel,
  onOpenChange,
  onCreated,
}: AddProviderInstanceDialogProps) {
  const tx = useTx();
  const settings = useEnvironmentSettings(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);

  const [wizardStep, setWizardStep] = useState(0);
  const [addingChatGptAccount, setAddingChatGptAccount] = useState(false);
  const [addingClaudeAccount, setAddingClaudeAccount] = useState(false);
  const [addingOpenModel, setAddingOpenModel] = useState(false);
  const [driver, setDriver] = useState<ProviderDriverKind>(DEFAULT_DRIVER_KIND);
  const [identityByDriver, setIdentityByDriver] = useState<Record<string, ProviderIdentityDraft>>(
    {},
  );
  const [selectedAcp, setSelectedAcp] = useState<AcpRegistrySearchAgent | null>(null);
  const [localEnvironment, setLocalEnvironment] = useState<
    ReadonlyArray<ProviderInstanceEnvironmentVariable>
  >([]);
  const [isManualAcpConfiguration, setIsManualAcpConfiguration] = useState(false);
  // Set when Copilot is already added: this instance signs in to another
  // GitHub account and keeps it in its own COPILOT_HOME.
  const [isAdditionalCopilotAccount, setIsAdditionalCopilotAccount] = useState(false);
  const [isRegistryLoading, setIsRegistryLoading] = useState(false);
  const [isMoreAgentsOpen, setIsMoreAgentsOpen] = useState(false);
  const [isPreparingRegistryAgent, setIsPreparingRegistryAgent] = useState(false);
  // Driver-specific config drafts keyed by driver so toggling between drivers
  // during the same dialog session does not lose in-progress input.
  const [configByDriver, setConfigByDriver] = useState<Record<string, Record<string, unknown>>>({});
  // Errors are suppressed until the user has tried to submit once. After that
  // they update live so fixing the problem clears the message in place.
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [createdInstanceId, setCreatedInstanceId] = useState<ProviderInstanceId | null>(null);

  const existingIds = useMemo(() => {
    const ids = new Set(["codex", "claudeAgent", ...Object.keys(settings.providerInstances ?? {})]);
    const defaults = DEFAULT_UNIFIED_SETTINGS.providers as Record<string, unknown>;
    // Reserve configured legacy slots too, so adding an account cannot replace them.
    for (const [kind, config] of Object.entries(settings.providers ?? {})) {
      if (!Equal.equals(config, defaults[kind])) ids.add(kind);
    }
    return ids;
  }, [settings.providerInstances, settings.providers]);

  const driverOption = DRIVER_OPTION_BY_VALUE[driver] ?? DEFAULT_DRIVER_OPTION;
  const isAcpRegistry = driver === ACP_REGISTRY_DRIVER_KIND;
  const defaultIdentity: ProviderIdentityDraft = {
    label: driverOption.label,
    accentColor: "",
    instanceIdOverride: null,
  };
  const { label, accentColor, instanceIdOverride } = identityByDriver[driver] ?? defaultIdentity;
  const instanceId =
    instanceIdOverride ??
    deriveAvailableInstanceId(
      (candidateLabel) => {
        if (!candidateLabel.trim() || candidateLabel === driverOption.label) {
          return isAcpRegistry ? `${driver}_custom` : driver;
        }
        return deriveInstanceId(driver, candidateLabel);
      },
      label,
      existingIds,
    );
  const driverSettingsFields = useMemo(
    () => deriveProviderSettingsFields(driverOption),
    [driverOption],
  );
  const instanceIdError = validateInstanceId(instanceId, existingIds);
  const showInstanceIdError = hasAttemptedSubmit && instanceIdError !== null;
  const identityStep = 1;
  const previewLabel = label.trim() || `${driverOption.label} Workspace`;

  const configDraft = configByDriver[driver] ?? EMPTY_CONFIG_DRAFT;
  const isLocalAcp = isAcpRegistry && isManualAcpConfiguration && configDraft.source === "local";
  const localCommandPath =
    typeof configDraft.commandPath === "string" ? configDraft.commandPath.trim() : "";
  const manualAgentId = typeof configDraft.agentId === "string" ? configDraft.agentId.trim() : "";
  const acpSelectionError = isLocalAcp
    ? localCommandPath.length > 0
      ? null
      : "Executable is required."
    : selectedAcp !== null || (isManualAcpConfiguration && manualAgentId.length > 0)
      ? null
      : "Select an ACP or configure one manually.";
  const wizardStepSummaries = isAcpRegistry
    ? ([
        isLocalAcp ? "Local ACP command" : (selectedAcp?.name ?? (manualAgentId || null)),
        previewLabel,
        null,
      ] as const)
    : ([driverOption.label, previewLabel, null] as const);
  const setConfigDraft = (config: Record<string, unknown> | undefined) => {
    setConfigByDriver((existing) => {
      const next = { ...existing };
      if (config === undefined || Object.keys(config).length === 0) {
        delete next[driver];
      } else {
        next[driver] = config;
      }
      return next;
    });
  };
  const setIdentityDraft = (update: Partial<ProviderIdentityDraft>) => {
    setIdentityByDriver((existing) => ({
      ...existing,
      [driver]: { ...(existing[driver] ?? defaultIdentity), ...update },
    }));
  };

  const applyWizardNavigation = (navigation: WizardNavigation) => {
    if (isSaving || isPreparingRegistryAgent || createdInstanceId) return;
    if (navigation.kind === "blocked") {
      setHasAttemptedSubmit(true);
    }
    if (isAcpRegistry && !isLocalAcp && navigation.kind === "navigate" && navigation.step === 2) {
      void handleSave();
      return;
    }
    setWizardStep(navigation.step);
  };

  const navigateToStep = (requestedStep: number) => {
    applyWizardNavigation(
      isAcpRegistry
        ? isLocalAcp
          ? resolveWizardNavigation(wizardStep, requestedStep, LOCAL_ACP_WIZARD_STEPS.length, {
              instanceIdError,
              prerequisite: { step: 0, error: acpSelectionError },
            })
          : resolveAcpRegistryWizardNavigation(wizardStep, requestedStep, {
              instanceIdError,
              selectionError: acpSelectionError,
            })
        : resolveWizardNavigation(wizardStep, requestedStep, ADD_PROVIDER_WIZARD_STEPS.length, {
            instanceIdError,
          }),
    );
  };

  const handleAcpPrepared = (agent: AcpRegistrySearchAgent) => {
    setDriver(ACP_REGISTRY_DRIVER_KIND);
    const providerInstances = settings.providerInstances ?? {};
    const additionalCopilotAccount =
      agent.id === COPILOT_ACP_AGENT_ID &&
      isConfiguredAcpRegistryAgent(providerInstances, COPILOT_ACP_AGENT_ID);
    setIsAdditionalCopilotAccount(additionalCopilotAccount);
    const nextLabel = additionalCopilotAccount
      ? nextCopilotAccountLabel(providerInstances)
      : agent.name;
    const registryIconUrl = resolveOfficialAcpRegistryIconUrl(agent.icon);
    const nextInstanceId = deriveAvailableInstanceId(
      (candidateLabel) => deriveInstanceId(ACP_REGISTRY_DRIVER_KIND, candidateLabel),
      nextLabel,
      existingIds,
    );
    setSelectedAcp(agent);
    setIsManualAcpConfiguration(false);
    setIdentityByDriver((existing) =>
      updateProviderIdentityDraft(existing, ACP_REGISTRY_DRIVER_KIND, {
        label: nextLabel,
        instanceIdOverride: nextInstanceId,
      }),
    );
    setConfigByDriver((existing) => ({
      ...existing,
      [ACP_REGISTRY_DRIVER_KIND]: {
        agentId: agent.id,
        distribution: "auto",
        ...(registryIconUrl ? { registryIconUrl } : {}),
      },
    }));
    setHasAttemptedSubmit(false);
    setWizardStep(1);
  };

  const handleManualAcpConfiguration = () => {
    setDriver(ACP_REGISTRY_DRIVER_KIND);
    setSelectedAcp(null);
    setIsAdditionalCopilotAccount(false);
    setIsManualAcpConfiguration(true);
    setConfigByDriver((existing) => {
      const next = { ...existing };
      delete next[ACP_REGISTRY_DRIVER_KIND];
      return next;
    });
    setIdentityByDriver((existing) =>
      updateProviderIdentityDraft(existing, ACP_REGISTRY_DRIVER_KIND, {
        label: "",
        instanceIdOverride: null,
      }),
    );
    setHasAttemptedSubmit(false);
  };

  const handleLocalAcpConfiguration = () => {
    setDriver(ACP_REGISTRY_DRIVER_KIND);
    setSelectedAcp(null);
    setIsAdditionalCopilotAccount(false);
    setIsManualAcpConfiguration(true);
    setConfigByDriver((existing) => ({
      ...existing,
      [ACP_REGISTRY_DRIVER_KIND]: { source: "local", commandArgs: [] },
    }));
    setIdentityByDriver((existing) =>
      updateProviderIdentityDraft(existing, ACP_REGISTRY_DRIVER_KIND, {
        label: "Local ACP",
        instanceIdOverride: null,
      }),
    );
    setLocalEnvironment([]);
    setHasAttemptedSubmit(false);
  };

  const handleSave = async () => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    if (isSaving || createdInstanceId) return;
    setHasAttemptedSubmit(true);
    if (instanceIdError !== null || (isAcpRegistry && acpSelectionError !== null)) return;

    const config =
      driver === "codex"
        ? { ...configByDriver[driver], setupMode: "existing" }
        : (configByDriver[driver] ?? {});
    const hasConfig = Object.keys(config).length > 0;
    const addsCopilotAccount =
      isAcpRegistry &&
      !isLocalAcp &&
      isAdditionalCopilotAccount &&
      (config as Record<string, unknown>).agentId === COPILOT_ACP_AGENT_ID;
    const normalizedAccentColor = normalizeProviderAccentColor(accentColor);

    const nextInstance: ProviderInstanceConfig = {
      driver,
      enabled: true,
      ...(label.trim().length > 0 ? { displayName: label.trim() } : {}),
      ...(normalizedAccentColor ? { accentColor: normalizedAccentColor } : {}),
      ...(hasConfig ? { config } : {}),
      ...(isLocalAcp && localEnvironment.length > 0 ? { environment: localEnvironment } : {}),
      ...(addsCopilotAccount
        ? {
            environment: [
              { name: "COPILOT_HOME", value: additionalCopilotHome(instanceId), sensitive: false },
            ],
          }
        : {}),
    };
    // `ProviderInstanceId.make` revalidates the slug; we've already checked
    // it via `validateInstanceId`, but going through the brand constructor
    // keeps the type boundary honest and guards against any future drift in
    // the slug rules.
    const brandedId = ProviderInstanceId.make(instanceId);
    setIsSaving(true);
    const result = await persistProviderInstance({
      operation: "create",
      instanceId: brandedId,
      instance: nextInstance,
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      setIsSaving(false);
      toastManager.add({
        type: "error",
        title: "Could not add provider instance",
        description: error instanceof Error ? error.message : "The settings update failed.",
      });
      return;
    }
    onCreated?.(brandedId);
    if (isAcpRegistry && !isLocalAcp) {
      setCreatedInstanceId(brandedId);
      setIsSaving(false);
      setWizardStep(2);
      return;
    }
    toastManager.add({
      type: "success",
      title: "Provider instance added",
      description: `${driverOption.label} instance '${instanceId}' was added.`,
    });
    onOpenChange(false);
  };

  if (addingClaudeAccount) {
    return (
      <AddClaudeAccountDialog
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        onClose={() => onOpenChange(false)}
      />
    );
  }

  if (addingOpenModel) {
    return (
      <AddOpenModelDialog
        open={open}
        environmentId={environmentId}
        onOpenChange={(next) => {
          if (!next) onOpenChange(false);
        }}
        {...(onCreated ? { onCreated } : {})}
      />
    );
  }

  if (addingChatGptAccount) {
    return (
      <AddManagedCodexAccountDialog
        environmentId={environmentId}
        onClose={() => onOpenChange(false)}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WizardPopup size="wide">
        <WizardHeader
          title={tx("Add provider")}
          description={
            <>
              {renderRich(tx("Add an account or configure a provider on {environmentLabel}."), {
                environmentLabel: environmentLabel,
              })}
            </>
          }
        >
          {isAcpRegistry ? (
            <AddProviderInstanceWizardSteps
              currentStep={wizardStep}
              summaries={wizardStepSummaries}
              instanceIdError={instanceIdError}
              steps={isLocalAcp ? LOCAL_ACP_WIZARD_STEPS : ACP_REGISTRY_WIZARD_STEPS}
              disabled={isSaving || isPreparingRegistryAgent || createdInstanceId !== null}
              identityStep={1}
              prerequisite={{ step: 0, error: acpSelectionError }}
              onNavigation={applyWizardNavigation}
            />
          ) : (
            <AddProviderInstanceWizardSteps
              currentStep={wizardStep}
              summaries={wizardStepSummaries}
              instanceIdError={instanceIdError}
              disabled={isSaving || isPreparingRegistryAgent}
              onNavigation={applyWizardNavigation}
            />
          )}
        </WizardHeader>

        {createdInstanceId ? (
          <ProviderWizardAuthenticationStep
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={createdInstanceId}
            onFinish={() => onOpenChange(false)}
          />
        ) : (
          <>
            <WizardPanel
              className={cn(isAcpRegistry && wizardStep === identityStep && "min-h-72")}
              holdHeight={wizardStep === 0 && !isManualAcpConfiguration && isRegistryLoading}
            >
              <div className={cn("grid gap-2", wizardStep !== 0 && "hidden")}>
                <div id="add-instance-driver-label" className="text-sm font-medium text-foreground">
                  {tx("Built-in providers")}
                </div>
                <RadioGroup
                  disabled={isPreparingRegistryAgent}
                  value={providerTileDriver(driver)}
                  onValueChange={(value) => {
                    const picked = ProviderDriverKind.make(value);
                    // Re-picking the Grok Build tile keeps the connection already chosen.
                    if (providerTileDriver(driver) === picked) return;
                    setDriver(picked);
                    setIsManualAcpConfiguration(false);
                    setHasAttemptedSubmit(false);
                  }}
                  aria-labelledby="add-instance-driver-label"
                  className="grid grid-cols-1 sm:grid-cols-2"
                >
                  {providerTileOptions()
                    .filter((option) => option.value !== ACP_REGISTRY_DRIVER_KIND)
                    .map((option) => {
                      return (
                        <RadioPrimitive.Root
                          key={option.value}
                          value={option.value}
                          className="relative flex cursor-pointer items-center gap-3 rounded-lg bg-card px-3 py-3 text-left text-muted-foreground outline-none ring-1 ring-black/5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-checked:bg-primary/8 data-checked:text-foreground data-checked:ring-2 data-checked:ring-primary data-checked:hover:bg-primary/8 dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5 dark:data-checked:bg-primary/15 dark:data-checked:ring-primary dark:data-checked:hover:bg-primary/15"
                        >
                          <ProviderInstanceIcon
                            driverKind={option.value}
                            displayName={option.label}
                            iconClassName="size-4"
                          />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                            {option.label}
                          </span>
                          <RadioPrimitive.Indicator
                            className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
                            aria-hidden
                          >
                            <CheckIcon className="size-3.5 shrink-0" />
                          </RadioPrimitive.Indicator>
                          {option.badgeLabel ? (
                            <Badge variant="warning" size="sm">
                              {option.badgeLabel}
                            </Badge>
                          ) : null}
                        </RadioPrimitive.Root>
                      );
                    })}
                </RadioGroup>
                {isGrokBuildDriver(driver) ? (
                  <div className="grid gap-2 rounded-lg px-3 py-3 ring-1 ring-black/5 dark:ring-white/5">
                    <div
                      id="add-instance-connection-label"
                      className="text-xs font-medium text-foreground"
                    >
                      {tx("How to connect")}
                    </div>
                    <RadioGroup
                      disabled={isPreparingRegistryAgent}
                      value={driver}
                      onValueChange={(value) => {
                        setDriver(ProviderDriverKind.make(value));
                        setIsManualAcpConfiguration(false);
                        setHasAttemptedSubmit(false);
                      }}
                      aria-labelledby="add-instance-connection-label"
                      className="grid grid-cols-1 sm:grid-cols-2"
                    >
                      {GROK_BUILD_CONNECTIONS.map((connection) => (
                        <RadioPrimitive.Root
                          key={connection.driver}
                          value={connection.driver}
                          data-grok-build-connection={connection.driver}
                          className="flex cursor-pointer flex-col gap-0.5 rounded-lg bg-card px-3 py-2 text-left outline-none ring-1 ring-black/5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-checked:bg-primary/8 data-checked:ring-2 data-checked:ring-primary data-checked:hover:bg-primary/8 dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5 dark:data-checked:bg-primary/15 dark:data-checked:ring-primary dark:data-checked:hover:bg-primary/15"
                        >
                          <span className="text-sm font-medium text-foreground">
                            {tx(connection.label)}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {tx(connection.description)}
                          </span>
                        </RadioPrimitive.Root>
                      ))}
                    </RadioGroup>
                    {driver === "grok" ? (
                      <p className="text-xs text-muted-foreground">
                        {renderRich(
                          tx(
                            "Grok Build CLI runs the grok CLI already on {environmentLabel}. No CLI there? Add the Grok Build registry agent below instead; it installs its own copy.",
                          ),
                          { environmentLabel: environmentLabel },
                        )}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 ring-1 ring-black/5 dark:ring-white/5">
                  <p className="min-w-0 text-xs text-muted-foreground">
                    {tx(
                      "DeepSeek, Kimi, Z.ai GLM or OpenRouter with your own key, or Ollama and LM Studio on this machine.",
                    )}
                  </p>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={isPreparingRegistryAgent}
                    onClick={() => setAddingOpenModel(true)}
                  >
                    {tx("Add an open model")}
                  </Button>
                </div>
              </div>

              {wizardStep === 0 ? (
                <div className="mt-5 border-t border-border/70 pt-5">
                  {isAcpRegistry && isManualAcpConfiguration ? (
                    <div className="grid gap-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-medium text-foreground">
                            {isLocalAcp ? tx("Local ACP command") : tx("Enter manually")}
                          </h3>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {isLocalAcp
                              ? `Run an installed ACP executable on ${environmentLabel}.`
                              : tx(
                                  "Enter an official registry ID and any local executable or auth override.",
                                )}
                          </p>
                        </div>
                        <Button
                          onClick={() => {
                            setIsManualAcpConfiguration(false);
                            setHasAttemptedSubmit(false);
                          }}
                          size="xs"
                          variant="outline"
                        >
                          {tx("Search registry")}
                        </Button>
                      </div>
                      <SettingsGroup variant="plain">
                        <ProviderSettingsForm
                          definition={driverOption}
                          value={configDraft}
                          idPrefix="add-provider-acpRegistry-manual"
                          variant="settings"
                          onChange={setConfigDraft}
                        />
                        {isLocalAcp ? (
                          <ProviderEnvironmentSection
                            environment={localEnvironment}
                            onChange={setLocalEnvironment}
                          />
                        ) : null}
                      </SettingsGroup>
                      {isAcpRegistry && hasAttemptedSubmit && acpSelectionError ? (
                        <p className="text-2xs text-destructive-foreground">{acpSelectionError}</p>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      <AcpRegistrySearchStep
                        key={environmentId}
                        environmentId={environmentId}
                        providerInstances={settings.providerInstances}
                        onPrepared={handleAcpPrepared}
                        onManage={(instanceId) => {
                          onCreated?.(instanceId);
                          onOpenChange(false);
                        }}
                        onManualConfiguration={handleManualAcpConfiguration}
                        onLocalConfiguration={handleLocalAcpConfiguration}
                        onLoadingChange={setIsRegistryLoading}
                        onPreparingChange={setIsPreparingRegistryAgent}
                        showGrokInstaller={driver === "grok" || selectedAcp?.id === "grok-build"}
                        moreAgentsOpen={isMoreAgentsOpen}
                        onMoreAgentsOpenChange={setIsMoreAgentsOpen}
                      />
                      {isAcpRegistry && hasAttemptedSubmit && acpSelectionError ? (
                        <p className="mt-2 text-2xs text-destructive-foreground">
                          {acpSelectionError}
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}

              {isAcpRegistry && wizardStep === 1 && selectedAcp ? (
                <div className="mb-4 flex items-start justify-between gap-3 border-b border-border/70 pb-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {selectedAcp.name}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      v{selectedAcp.version} · {selectedAcp.distribution}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2 text-2xs">
                    {selectedAcp.website ? (
                      <InlineButton
                        tone="muted"
                        aria-label={`Open documentation for ${selectedAcp.name} (${selectedAcp.id})`}
                        render={<a href={selectedAcp.website} rel="noreferrer" target="_blank" />}
                      >
                        {tx("Docs")}
                      </InlineButton>
                    ) : null}
                    {selectedAcp.repository ? (
                      <InlineButton
                        tone="muted"
                        aria-label={`Open source for ${selectedAcp.name} (${selectedAcp.id})`}
                        render={
                          <a href={selectedAcp.repository} rel="noreferrer" target="_blank" />
                        }
                      >
                        {tx("Source")}
                      </InlineButton>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <SettingsGroup
                variant="plain"
                className={cn(wizardStep !== identityStep && "hidden")}
              >
                <SettingsRow
                  title={<label htmlFor="add-provider-label">{tx("Label")}</label>}
                  description={
                    <span id="add-provider-label-description">
                      {tx("Shown in the provider list.")}
                    </span>
                  }
                  control={
                    <Input
                      id="add-provider-label"
                      aria-describedby="add-provider-label-description"
                      size="sm"
                      className="w-full @min-[32rem]/settings-row:w-56"
                      placeholder={tx("e.g. Work")}
                      value={label}
                      onChange={(event) => setIdentityDraft({ label: event.target.value })}
                    />
                  }
                />
                <SettingsRow
                  title={<label htmlFor="add-provider-instance-id">{tx("Instance ID")}</label>}
                  description={
                    <span id="add-provider-instance-id-description">
                      {tx("Letters, digits, '-', or '_'.")}
                    </span>
                  }
                  status={
                    showInstanceIdError ? (
                      <span
                        id="add-provider-instance-id-error"
                        role="alert"
                        className="text-destructive-foreground"
                      >
                        {instanceIdError}
                      </span>
                    ) : undefined
                  }
                  control={
                    <Input
                      id="add-provider-instance-id"
                      aria-describedby={
                        showInstanceIdError
                          ? "add-provider-instance-id-description add-provider-instance-id-error"
                          : "add-provider-instance-id-description"
                      }
                      size="sm"
                      className="w-full @min-[32rem]/settings-row:w-56"
                      placeholder={`${driver}_work`}
                      value={instanceId}
                      onChange={(event) => {
                        setIdentityDraft({ instanceIdOverride: event.target.value });
                      }}
                      aria-invalid={showInstanceIdError}
                    />
                  }
                />
                <SettingsRow
                  title="Accent color"
                  description="Optional marker shown in the picker."
                  control={
                    <ProviderAccentColorPicker
                      displayName={label || driverOption.label}
                      value={accentColor || undefined}
                      onCommit={(value) => setIdentityDraft({ accentColor: value })}
                      layout="inline"
                    />
                  }
                />
              </SettingsGroup>

              {!isAcpRegistry && driverSettingsFields.length > 0 ? (
                <SettingsGroup variant="plain" className={cn(wizardStep !== 2 && "hidden")}>
                  <ProviderSettingsForm
                    definition={driverOption}
                    value={configDraft}
                    idPrefix={`add-provider-${driver}`}
                    variant="settings"
                    onChange={setConfigDraft}
                  />
                </SettingsGroup>
              ) : !isAcpRegistry && wizardStep === 2 ? (
                <div className="grid gap-2">
                  <p className="text-sm text-muted-foreground">
                    {tx("This driver has no required configuration. You can add the instance now.")}
                  </p>
                </div>
              ) : null}
            </WizardPanel>

            <WizardFooter buttonOrder="source">
              <Button
                variant="outline"
                size="sm"
                disabled={isSaving || isPreparingRegistryAgent}
                onClick={() => {
                  if (wizardStep === 0) {
                    onOpenChange(false);
                    return;
                  }
                  setWizardStep((step) => Math.max(0, step - 1));
                }}
              >
                {wizardStep === 0 ? tx("Cancel") : tx("Back")}
              </Button>
              {wizardStep === 0 && driver === "codex" ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => navigateToStep(1)}>
                    {tx("Configure manually")}
                  </Button>
                  <ChatGptConnectionButton
                    size="sm"
                    onClick={() => setAddingChatGptAccount(true)}
                  />
                </>
              ) : wizardStep === 0 && driver === "claudeAgent" ? (
                <>
                  <Button variant="outline" size="sm" onClick={() => navigateToStep(1)}>
                    {tx("Configure manually")}
                  </Button>
                  <Button size="sm" onClick={() => setAddingClaudeAccount(true)}>
                    {renderRich(tx("{claudeAI}Add Claude account"), {
                      claudeAI: <ClaudeAI className="size-4 shrink-0" aria-hidden="true" />,
                    })}
                  </Button>
                </>
              ) : wizardStep < (isAcpRegistry ? 1 : 2) ? (
                <Button
                  size="sm"
                  disabled={isPreparingRegistryAgent}
                  onClick={() => navigateToStep(wizardStep + 1)}
                >
                  {tx("Next")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={isSaving || !canManageProviders}
                  onClick={() => void handleSave()}
                >
                  {isSaving
                    ? "Adding..."
                    : isAcpRegistry && !isLocalAcp
                      ? tx("Continue to sign-in")
                      : tx("Add instance")}
                </Button>
              )}
            </WizardFooter>
          </>
        )}
      </WizardPopup>
    </Dialog>
  );
}
