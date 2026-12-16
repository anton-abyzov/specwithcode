import {
  LIVE_AGENT_NAME,
  LIVE_AGENT_SETTINGS_LABEL,
} from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_VISION_MODELS as VISION_MODELS,
  LIVE_AGENT_CAP_USD,
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_PERMISSION_NAMES,
  LIVE_AGENT_REVEAL_PERMISSIONS,
  consentCovers,
  isAllowedBaseUrl,
  parseConfigPatch,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentDecider,
  type LiveAgentMode,
  type LiveAgentPermissionAction,
  type LiveAgentPermissionName,
  type LiveAgentPermissionReport,
  type LiveAgentPermissionState,
  type LiveAgentProvider,
  type LiveAgentStatus,
  type LiveAgentStatusReason,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { useTx } from "../../i18n";
import { ArrowRightIcon, MonitorIcon, MousePointer2Icon } from "lucide-react";
import { PersiMark } from "../PersiMark";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Switch } from "../ui/switch";
import {
  type HandsBridge,
  liveAgentErrorText,
  readLiveAgentBridge,
  useVoicePractice,
} from "./liveAgentBridge";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type Tx = ReturnType<typeof useTx>;

const PROVIDERS: ReadonlyArray<{
  readonly value: LiveAgentProvider;
  readonly label: string;
  readonly hint: string;
  readonly disabled?: boolean;
}> = [
  {
    value: "openai",
    label: "OpenAI key",
    hint: "Your own OpenAI API key. OpenAI bills your API account.",
  },
  {
    value: "openai-compatible",
    label: "OpenAI-compatible server",
    hint: "A server you choose, such as one that runs on this Mac.",
  },
  {
    value: "codex-plan",
    label: "Your ChatGPT plan (signed-in Codex CLI)",
    // Off until the installed client is shown isolated and keeping frames off disk (H-02): the
    // server refuses it as well, so this only says why it cannot be picked.
    hint: "Not available in this version. Persi has not yet shown that the Codex CLI keeps your screen off disk and runs no tools.",
    disabled: true,
  },
];

const DECIDERS: ReadonlyArray<{
  readonly value: LiveAgentDecider;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "planner",
    label: "Planner model",
    hint: "The planner's company also gets each check.",
  },
  {
    value: "openai-decisions",
    label: "OpenAI Decisions",
    hint: "OpenAI gets the step, the name of its target and your request.",
  },
  {
    value: "jev",
    label: "Jev",
    hint: "TypeSafe or OpenRouter, as set for Jev, gets the step, the name of its target and your request.",
  },
  {
    value: "off",
    label: "Off",
    hint: "Nothing is sent for checks. The built-in rules still ask before risky steps.",
  },
];

const MODES: ReadonlyArray<{
  readonly value: LiveAgentMode;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "guide",
    label: "Guide",
    hint: "Explains, points and highlights. Never clicks or types.",
  },
  {
    value: "act",
    label: "Act",
    hint: "Follows voice commands automatically. Sending, deleting and paying still need a click.",
  },
  { value: "dry-run", label: "Dry run", hint: "Plans each step and shows it without doing it." },
];

const PERMISSION_LABELS: Readonly<Record<LiveAgentPermissionName, string>> = {
  microphone: "Microphone",
  speech: "Speech Recognition",
  screen: "Screen Recording",
  accessibility: "Device Control and Data Access (Accessibility)",
  inputMonitoring: "Input Monitoring",
};

const PERMISSION_STATES: Readonly<Record<LiveAgentPermissionState, string>> = {
  missing: "Not allowed yet",
  denied: "Turned off",
  granted: "Allowed",
  restricted: "Blocked by this Mac's management",
  relaunch: "Quit and reopen Persi to apply",
  notRequired: "Not needed",
};

export function statusReasonText(
  reason: LiveAgentStatusReason,
  decider: LiveAgentDecider,
  tx: Tx,
): string {
  const name = LIVE_AGENT_NAME;
  switch (reason) {
    case "disabled":
      return tx("Turn on {name} to start.", { name });
    case "no_model":
      return tx("Choose a vision model in Model and spending.");
    case "no_key":
      return tx("Add an API key.");
    case "no_base_url":
      return tx("Enter the server address.");
    case "no_price":
      return tx(
        "Enter both prices for this model. A paid server without prices is refused. Enter 0 and 0 only for a free server on this Mac.",
      );
    case "no_decision_price":
      return tx(
        "OpenAI Decisions has no reviewed price yet, so it is refused. Pick another check.",
      );
    case "no_decision_key":
      return decider === "jev"
        ? tx(
            "Set up Jev in Settings > Providers > Decision model with its API key and default model, or pick another check.",
          )
        : tx("Add an OpenAI API key for OpenAI Decisions, or pick another check.");
    case "consent_required":
      return tx("Review who receives your screen, then agree.");
    case "rules_hold":
      return tx("Your team's rules hold {name} on this Mac.", { name });
    case "codex_unavailable":
      // The server keeps the installed Codex CLI off until its isolation is shown (H8), so a
      // sign-in alone does not make this choice work.
      return tx(
        "Your ChatGPT plan is not available as a planner in this version. Choose an OpenAI key or a compatible server.",
      );
    case "unsupported_os":
      return tx("{name} needs macOS 14 or later.", { name });
  }
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/**
 * Persi Hands settings for this Mac. Every read and change goes through the desktop bridge, which
 * talks to the owner-proved route; the generic settings patch never carries these values. The key
 * is write-only: the bridge only says whether one is saved.
 */
export function LiveAgentSettings(props: { readonly onThisMac: boolean }) {
  const tx = useTx();
  const bridge = props.onThisMac ? readLiveAgentBridge() : null;
  return (
    <SettingsSection id="live-agent" title={LIVE_AGENT_SETTINGS_LABEL} literal>
      {bridge === null ? (
        <SettingsRow
          title={LIVE_AGENT_NAME}
          literal
          description={tx("{name} is set up in the Persi app on your Mac.", {
            name: LIVE_AGENT_NAME,
          })}
        />
      ) : (
        <LiveAgentControls bridge={bridge} />
      )}
    </SettingsSection>
  );
}

function LiveAgentControls({ bridge }: { readonly bridge: HandsBridge }) {
  const tx = useTx();
  // Callbacks read the translator through a ref, so a language change never reloads the bridge.
  const txRef = useRef(tx);
  useEffect(() => {
    txRef.current = tx;
  }, [tx]);
  const errorText = useCallback((error: string) => liveAgentErrorText(error, txRef.current), []);
  const [config, setConfig] = useState<LiveAgentConfig | null>(null);
  const [status, setStatus] = useState<LiveAgentStatus | null>(null);
  const [permissions, setPermissions] = useState<LiveAgentPermissionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [practice, setPractice] = useState<"idle" | "access" | "opened">("idle");
  const [customModel, setCustomModel] = useState(false);
  const [listed, setListed] = useState<readonly string[] | null>(null);
  const [discovery, setDiscovery] = useState<
    "idle" | "checking" | "failed" | "changed" | "busy" | "not_configured" | "rules_hold"
  >("idle");
  const voicePractice = useVoicePractice(bridge);
  const practiceOpen = useRef(false);
  const refreshAfterPractice = useRef(false);
  const checkingVoice = practice === "opened";
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refreshStatus = useCallback(async () => {
    const result = await bridge.status();
    if (!alive.current) return;
    setStatus(result.ok ? result.value : null);
    if (!result.ok) setError(errorText(result.error));
  }, [bridge, errorText]);

  const receivePermissions = useCallback((report: LiveAgentPermissionReport) => {
    setPermissions(report);
    if (hasVoiceAccess(report)) {
      setPractice((current) => (current === "access" ? "idle" : current));
    }
  }, []);

  const refreshPermissions = useCallback(async () => {
    const result = await bridge.permissions();
    if (!alive.current) return;
    if (result.ok) receivePermissions(result.value);
    else setError(errorText(result.error));
  }, [bridge, errorText, receivePermissions]);

  const load = useCallback(async () => {
    const [read] = await Promise.all([bridge.getConfig(), refreshStatus()]);
    if (!alive.current) return;
    if (read.ok) {
      setConfig(read.value);
      if (read.value.enabled) await refreshPermissions();
    } else {
      setLoadFailed(true);
      setError(errorText(read.error));
    }
  }, [bridge, errorText, refreshPermissions, refreshStatus]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- state changes only after the bridge answers.
    void load();
  }, [load]);

  // While Hands is off, only watch for the two permissions the person is granting.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    if (busy || practice === "opened" || (!config?.enabled && practice !== "access")) return;
    const onFocus = () => void refreshPermissions();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [busy, config?.enabled, practice, refreshPermissions]);

  // The voice helper belongs to practice. A settings write can finish on either side
  // of its exit. Refresh once, using the saved mode, only when both have finished.
  useEffect(() => {
    if (checkingVoice || busy || !refreshAfterPractice.current) return;
    refreshAfterPractice.current = false;
    if (config?.enabled) void refreshPermissions();
  }, [busy, checkingVoice, config?.enabled, refreshPermissions]);

  const save = useCallback(
    async (patch: LiveAgentConfigPatch): Promise<boolean> => {
      if (parseConfigPatch(patch) === null) {
        setError(txRef.current("That value is not valid. Check it and try again."));
        return false;
      }
      setBusy(true);
      setNotice(null);
      if (
        patch.apiKey !== undefined ||
        patch.provider !== undefined ||
        patch.decider !== undefined ||
        patch.enabled === false
      ) {
        setListed(null);
        setDiscovery("idle");
      }
      try {
        const result = await bridge.saveConfig(patch);
        if (!alive.current) return false;
        if (!result.ok) {
          // A refused or half-applied save (a shortcut that could not be activated, a service
          // that answered late) may still have changed what is saved: show what is saved now,
          // never what this page assumed. An unreadable answer keeps the page as it was.
          const [read] = await Promise.all([bridge.getConfig(), refreshStatus()]);
          if (!alive.current) return false;
          if (read.ok) setConfig(read.value);
          setError(errorText(result.error));
          return false;
        }
        setError(null);
        setConfig(result.value);
        if (patch.model !== undefined) setDiscovery("idle");
        if (
          (patch.enabled === true || patch.mode) &&
          !practiceOpen.current &&
          !refreshAfterPractice.current
        )
          await refreshPermissions();
        await refreshStatus();
        return true;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [bridge, errorText, refreshStatus, refreshPermissions],
  );

  // No voice session starts on mount, permission grant, focus, or model selection.
  // The native panel waits for its own mic button before opening an audio device.
  const tryVoice = async () => {
    if (busy || practiceOpen.current || !bridge.permissionAction) return;
    let opened = false;
    let ready = false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await bridge.permissions();
      if (!alive.current) return;
      if (!result.ok) {
        setError(errorText(result.error));
        return;
      }
      setPermissions(result.value);
      if (!hasVoiceAccess(result.value)) {
        setPractice("access");
        return;
      }
      opened = true;
      practiceOpen.current = true;
      const checked = await voicePractice.start("voiceCheck", () => {
        ready = true;
        setPractice("opened");
        setBusy(false);
      });
      if (!alive.current || !checked) return;
      if (!checked.ok) setError(errorText(checked.error));
    } catch {
      if (alive.current) setError(errorText("unavailable"));
    } finally {
      if (alive.current) {
        if (opened) {
          practiceOpen.current = false;
          refreshAfterPractice.current = true;
          setPractice("idle");
        }
        if (!ready) setBusy(false);
      }
    }
  };

  const runPermissionAction = useCallback(
    async (name: LiveAgentPermissionName, action: Exclude<LiveAgentPermissionAction, "check">) => {
      if (bridge.permissionAction === undefined || action === "voiceCheck") return;
      setBusy(true);
      setError(null);
      try {
        const result = await bridge.permissionAction(name, action);
        if (!alive.current) return;
        if (result.ok) receivePermissions(result.value);
        else setError(errorText(result.error));
      } catch {
        if (alive.current) setError(errorText("unavailable"));
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [bridge, errorText, receivePermissions],
  );

  const start = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await bridge.start();
      if (!alive.current) return;
      if (result.ok) {
        setError(null);
        setNotice(
          result.value.state === "focused"
            ? txRef.current("{name} is already running. It is in front now.", {
                name: LIVE_AGENT_NAME,
              })
            : txRef.current("{name} started.", { name: LIVE_AGENT_NAME }),
        );
      } else setError(errorText(result.error));
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [bridge, errorText]);

  if (config === null) {
    return (
      <SettingsRow
        title={LIVE_AGENT_NAME}
        literal
        description={
          loadFailed ? (
            <span role="alert" className="flex flex-wrap items-center gap-2">
              {error}
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setLoadFailed(false);
                  setError(null);
                  void load();
                }}
              >
                {tx("Try again")}
              </Button>
            </span>
          ) : (
            <span role="status">{tx("Reading settings…")}</span>
          )
        }
      />
    );
  }

  const preset =
    config.provider === "openai"
      ? VISION_MODELS.find(
          (m) =>
            m.value === config.model &&
            m.prices.inputPerM === config.prices?.inputPerM &&
            m.prices.outputPerM === config.prices.outputPerM,
        )
      : undefined;
  const manual = config.provider !== "openai" || customModel || (!preset && config.model !== "");
  const checkModels = async () => {
    if (!bridge.visionModels || !config.hasKey || busy) return;
    setBusy(true);
    setDiscovery("checking");
    setListed(null);
    try {
      const result = await bridge.visionModels(config.version);
      if (!alive.current) return;
      if (result.ok) {
        setListed(result.value);
        setDiscovery("idle");
      } else if (result.error === "busy" || result.error === "not_configured") {
        // Another window may have replaced the key. Refresh the local view,
        // but never retry a provider request without a new click.
        const [read] = await Promise.all([bridge.getConfig(), refreshStatus()]);
        if (!alive.current) return;
        if (read.ok && read.value.version !== config.version) {
          setConfig(read.value);
          setCustomModel(false);
          setDiscovery(read.value.hasKey ? "changed" : "idle");
          if (
            read.value.enabled &&
            read.value.mode !== config.mode &&
            !practiceOpen.current &&
            !refreshAfterPractice.current
          ) {
            await refreshPermissions();
          }
        } else {
          setDiscovery(result.error);
          if (!read.ok) setError(errorText(read.error));
        }
      } else if (result.error === "rules_hold") {
        setDiscovery("rules_hold");
        await refreshStatus();
      } else {
        setDiscovery("failed");
      }
    } catch {
      if (alive.current) setDiscovery("failed");
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  function modelListStatus() {
    switch (discovery) {
      case "changed":
        return tx("Settings changed. Check availability again.");
      case "rules_hold":
      case "busy":
      case "not_configured":
        return errorText(discovery);
      case "failed":
        return tx("Couldn’t check availability. Showing all presets.");
      case "checking":
        return tx("Checking this account’s model list…");
      case "idle":
        if (!listed) return tx("Checks the model list only. No screen or prompt is sent.");
        return listed.length === 0
          ? tx("No matching presets for this key.")
          : tx("Showing presets listed for this key.");
    }
  }

  const recipients = status?.recipients ?? [];
  const consented = recipients.length > 0 && consentCovers(config, recipients);
  const blockingReason =
    status !== null && !status.ready && status.reason !== "consent_required"
      ? status.reason
      : undefined;

  const setupStep =
    blockingReason === "no_model"
      ? ([manual ? "custom-model" : "model", tx("Choose a vision model")] as const)
      : blockingReason === "no_key"
        ? (["key", tx("Add an API key")] as const)
        : blockingReason === "no_base_url"
          ? (["endpoint", tx("Set the server address")] as const)
          : blockingReason === "no_price"
            ? (["prices", tx("Set model prices")] as const)
            : blockingReason === "no_decision_key"
              ? (["decider", tx("Choose a risk check")] as const)
              : blockingReason
                ? null
                : !consented
                  ? (["consent", tx("Review screen sharing")] as const)
                  : !permissions?.ready
                    ? (["permissions", tx("Review Mac permissions")] as const)
                    : (["start", tx("Go to Start")] as const);
  function goToStep(id: string) {
    const row = document.getElementById("live-agent-" + id);
    if (!row) return;
    const section = row.closest("details");
    if (section) section.open = true;
    row.scrollIntoView({ block: "center" });
    row
      .querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), [role="radio"]')
      ?.focus({ preventScroll: true });
  }

  return (
    <>
      {bridge.permissionAction ? (
        <VoiceIntroduction
          busy={busy || checkingVoice}
          mode={config.mode}
          enabled={config.enabled}
          shortcut={config.shortcut}
          practice={practice}
          report={permissions}
          onTry={() => void tryVoice()}
          onPermission={(name, action) => void runPermissionAction(name, action)}
        />
      ) : null}
      {error && (
        <p role="alert" className="px-4 py-3 text-sm text-error-foreground">
          {error}
        </p>
      )}
      <SettingsRow
        id="live-agent-enabled"
        title={tx("Use {name}", { name: LIVE_AGENT_NAME })}
        literal
        description={tx(
          "Set up screen guidance and control for this Mac. In Act, Persi can click and type. Move the pointer to pause or press Esc twice to stop.",
        )}
        control={
          <Switch
            checked={config.enabled}
            disabled={busy}
            aria-label={tx("Use {name}", { name: LIVE_AGENT_NAME })}
            onCheckedChange={(enabled) => void save({ enabled })}
          />
        }
      />

      {config.enabled && setupStep ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-primary/5 px-4 py-3">
          <span className="text-compact font-medium" role="status">
            {tx("Next step")}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => goToStep(setupStep[0])}
          >
            {setupStep[1]} <ArrowRightIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      ) : null}
      <details open={config.enabled || undefined}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          {tx("Model and spending")}
        </summary>
        <ChoiceRow
          id="live-agent-provider"
          title={tx("Planner")}
          description={tx("The model that sees your screen and plans each step.")}
          value={config.provider}
          options={PROVIDERS}
          disabled={busy}
          onChange={(provider) => {
            setCustomModel(false);
            void save({ provider });
          }}
        />

        {config.provider === "openai" ? (
          <SettingsRow
            id="live-agent-model"
            title={tx("Vision model")}
            literal
            description={tx(
              "Choose a model your OpenAI API account can use. Prices are per million input and output tokens.",
            )}
          >
            <div className="grid gap-2 pb-3" role="group" aria-label={tx("Vision model")}>
              {config.enabled && bridge.visionModels ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={config.hasKey ? checkModels : () => goToStep("key")}
                  >
                    {!config.hasKey
                      ? tx("Add key to check availability")
                      : discovery === "checking"
                        ? tx("Checking…")
                        : tx("Check availability")}
                  </Button>
                  {listed ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setListed(null)}
                    >
                      {tx("Show all presets")}
                    </Button>
                  ) : null}
                  <span role="status">{modelListStatus()}</span>
                </div>
              ) : null}
              {listed && preset && !listed.includes(preset.value) ? (
                <p className="text-xs text-muted-foreground">
                  {tx("Your saved model, {model}, wasn’t listed. Your selection hasn’t changed.", {
                    model: preset.label,
                  })}
                </p>
              ) : null}
              {VISION_MODELS.filter((model) => !listed || listed.includes(model.value)).map(
                (model) => {
                  const selected = !manual && model === preset;
                  return (
                    <Button
                      key={model.value}
                      variant="outline"
                      disabled={busy}
                      aria-pressed={selected}
                      onClick={async () => {
                        if (selected) return;
                        if (await save({ model: model.value, prices: model.prices }))
                          setCustomModel(false);
                      }}
                      className="h-auto flex-wrap justify-between gap-y-1 whitespace-normal py-2 text-left aria-pressed:border-primary aria-pressed:bg-primary/8 sm:h-auto"
                    >
                      <span className="grid gap-0.5">
                        <span>{model.label}</span>
                        <span className="text-xs font-normal text-muted-foreground">
                          {tx(model.hint)}
                        </span>
                      </span>
                      <span className="text-xs font-normal tabular-nums">
                        {tx("{input} in · {output} out", {
                          input: usd.format(model.prices.inputPerM),
                          output: usd.format(model.prices.outputPerM),
                        })}
                      </span>
                    </Button>
                  );
                },
              )}
              {!manual ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  disabled={busy}
                  onClick={() => setCustomModel(true)}
                >
                  {tx("Custom model or prices")}
                </Button>
              ) : null}
            </div>
          </SettingsRow>
        ) : null}
        {manual ? (
          <TextRow
            id="live-agent-custom-model"
            title={tx("Custom model")}
            description={tx("Use the exact ID of a model that accepts images.")}
            key={config.model}
            saved={config.model}
            placeholder={tx("Model name")}
            disabled={busy}
            valid={(value) => parseConfigPatch({ model: value }) !== null}
            onSave={(model) => save({ model })}
          />
        ) : null}

        {config.provider === "openai-compatible" ? (
          <TextRow
            id="live-agent-endpoint"
            title={tx("Server address")}
            description={tx("Use https, or http only for a server on this Mac.")}
            key={config.baseUrl}
            saved={config.baseUrl}
            placeholder="https://api.example.com/v1"
            disabled={busy}
            valid={(value) => value === "" || isAllowedBaseUrl(value)}
            onSave={(baseUrl) => save({ baseUrl })}
          />
        ) : null}

        {config.provider === "codex-plan" ? null : (
          <KeyRow
            id="live-agent-key"
            title={tx("API key")}
            description={tx(
              "Kept in this Mac's secret store and sent only to the planner. It is never shown again.",
            )}
            hasKey={config.hasKey}
            disabled={busy}
            onSave={(apiKey) => save({ apiKey })}
          />
        )}

        {config.provider === "codex-plan" || !manual ? null : (
          <PricesRow
            key={
              config.prices === null
                ? "none"
                : `${config.prices.inputPerM}/${config.prices.outputPerM}`
            }
            saved={config.prices}
            disabled={busy}
            onSave={(prices) => save({ prices })}
          />
        )}

        <ChoiceRow
          id="live-agent-decider"
          title={tx("Quick risk checks")}
          description={tx(
            "A second model scores each click, typing and key press. A high score asks you first.",
          )}
          value={config.decider}
          options={DECIDERS}
          disabled={busy}
          onChange={(decider) => void save({ decider })}
        />

        {/* Shown whenever the slot holds a key, in every mode: a saved key is used first, so it
          must stay visible and removable even when the planner's own OpenAI key could serve. */}
        {(config.decider === "openai-decisions" && config.provider !== "openai") ||
        config.hasDecisionsKey === true ? (
          <KeyRow
            id="live-agent-decisions-key"
            title={tx("OpenAI key for checks")}
            description={`${tx(
              "OpenAI Decisions needs an OpenAI API key. Kept in this Mac's secret store and sent only to OpenAI for checks. It is never shown again.",
            )} ${decisionsKeySource(config, tx)}`}
            hasKey={config.hasDecisionsKey === true}
            disabled={busy}
            onSave={(decisionsApiKey) => save({ decisionsApiKey })}
          />
        ) : null}

        <TextRow
          id="live-agent-cap"
          title={tx("Spend cap per session")}
          description={
            status === null
              ? tx("In US dollars, from {min} to {max}. A session stops when it is reached.", {
                  min: usd.format(LIVE_AGENT_CAP_USD.min),
                  max: usd.format(LIVE_AGENT_CAP_USD.max),
                })
              : tx("{spent} of {cap} spent. A session stops when it reaches the cap.", {
                  spent: usd.format(status.spentUsd),
                  cap: usd.format(status.capUsd),
                })
          }
          key={String(config.capUsd)}
          saved={String(config.capUsd)}
          inputMode="decimal"
          disabled={busy}
          valid={(value) => parseConfigPatch({ capUsd: Number(value) }) !== null && value !== ""}
          onSave={(value) => save({ capUsd: Number(value) })}
        />
      </details>
      <details open={config.enabled || undefined}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          {tx("Mode, voice and shortcut")}
        </summary>
        <ChoiceRow
          id="live-agent-mode"
          title={tx("Starts in")}
          description={tx("You can switch modes in the panel while a session runs.")}
          value={config.mode}
          options={MODES}
          disabled={busy}
          onChange={(mode) => void save({ mode })}
        />

        <SettingsRow
          id="live-agent-speak"
          title={tx("Spoken replies")}
          description={tx(
            "Reads short replies aloud on this Mac. Listening pauses while it speaks.",
          )}
          control={
            <Switch
              checked={config.speak}
              disabled={busy}
              aria-label={tx("Spoken replies")}
              onCheckedChange={(speak) => void save({ speak })}
            />
          }
        />

        <TextRow
          id="live-agent-shortcut"
          title={tx("Shortcut")}
          description={tx("Starts {name} from any app. The default is Control+Alt+H.", {
            name: LIVE_AGENT_NAME,
          })}
          key={config.shortcut}
          saved={config.shortcut}
          mono
          disabled={busy}
          valid={(value) => parseConfigPatch({ shortcut: value }) !== null}
          onSave={(shortcut) => save({ shortcut })}
        />
      </details>
      {config.enabled ? (
        <>
          <PermissionsRow
            report={permissions}
            busy={busy || checkingVoice}
            canAct={bridge.permissionAction !== undefined}
            onCheck={() => void refreshPermissions()}
            onAction={(name, action) => void runPermissionAction(name, action)}
          />

          <ConsentRow
            recipients={recipients}
            consented={consented}
            changed={config.consent !== null && !consented}
            statusRead={status !== null}
            disabled={busy}
            onRetry={() => void refreshStatus()}
            onAgree={() =>
              void save({
                consent: { recipients: [...recipients], version: LIVE_AGENT_CONSENT_VERSION },
              })
            }
          />

          <SettingsRow
            id="live-agent-start"
            title={tx("Start {name}", { name: LIVE_AGENT_NAME })}
            literal
            description={
              <span className="grid gap-1">
                {checkingVoice ? (
                  <span>
                    {tx(
                      "Finish voice practice with the square on the floating bar before starting.",
                    )}
                  </span>
                ) : null}
                {blockingReason !== undefined ? (
                  <span>
                    {statusReasonText(blockingReason, status?.decider ?? config.decider, tx)}
                  </span>
                ) : null}
                {error !== null ? <span className="text-error-foreground">{error}</span> : null}
                {notice !== null ? <span role="status">{notice}</span> : null}
                {!checkingVoice &&
                error === null &&
                notice === null &&
                blockingReason === undefined ? (
                  <span>{tx("Esc twice or Stop ends a session at once.")}</span>
                ) : null}
              </span>
            }
            control={
              <Button
                size="sm"
                disabled={
                  busy ||
                  checkingVoice ||
                  !config.enabled ||
                  !consented ||
                  blockingReason !== undefined
                }
                onClick={() => void start()}
              >
                {tx("Start")}
              </Button>
            }
          />
        </>
      ) : null}
    </>
  );
}

/** The illustration never reads the microphone. Only the native panel has an input meter. */
function VoiceIllustration() {
  const bars = [
    2, 4, 6, 4, 8, 16, 10, 7, 22, 32, 20, 9, 5, 11, 24, 50, 38, 28, 12, 9, 14, 23, 12, 5, 3,
  ];
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 84"
      width="360"
      height="84"
      className="mx-auto h-auto w-full max-w-sm text-primary"
    >
      {[false, true].map((mirror) => (
        <g
          key={String(mirror)}
          transform={mirror ? "translate(360 0) scale(-1 1)" : undefined}
          fill="currentColor"
        >
          {bars.map((h, i) => (
            <rect
              key={i}
              x={i * 5.5 + 2}
              y={42 - h / 2}
              width="3"
              height={h}
              rx="1.5"
              opacity={0.16 + i / 32}
            />
          ))}
        </g>
      ))}
      <circle cx="180" cy="42" r="40" fill="currentColor" opacity=".07" />
      <circle cx="180" cy="42" r="33" fill="none" stroke="currentColor" opacity=".22" />
      <circle cx="180" cy="42" r="26" fill="currentColor" />
      <g
        className="text-primary-foreground"
        stroke="currentColor"
        strokeWidth="2.2"
        fill="none"
        strokeLinecap="round"
      >
        <rect x="175" y="28" width="10" height="19" rx="5" />
        <path d="M170 42a10 10 0 0 0 20 0M180 52v5M175 57h10" />
      </g>
    </svg>
  );
}

const VOICE_ACCESS = ["microphone", "speech"] as const;

function hasVoiceAccess(report: LiveAgentPermissionReport): boolean {
  return VOICE_ACCESS.every((name) => report.permissions[name] === "granted");
}

function VoiceIntroduction(props: {
  readonly enabled: boolean;
  readonly mode: LiveAgentMode;
  readonly busy: boolean;
  readonly shortcut: string;
  readonly practice: "idle" | "access" | "opened";
  readonly report: LiveAgentPermissionReport | null;
  readonly onTry: () => void;
  readonly onPermission: (name: LiveAgentPermissionName, action: "request" | "openPane") => void;
}) {
  const tx = useTx();
  const [example, setExample] = useState(0);
  const lessons = [
    [tx("Can you hear me?"), tx("Listen for a spoken reply and check the words in the bar.")],
    [tx("What can you do?"), tx("Hear how Guide and Act work.")],
    [
      tx("Make the reply bigger"),
      tx("Watch the bar grow. Then try “Move the reply to the bottom left.”"),
    ],
    [tx("Show me Stop"), tx("Look for the yellow ring around the Stop button.")],
  ] as const;
  const [phrase, result] = lessons[example] ?? lessons[0];
  const opened = props.practice === "opened";
  const missing =
    props.practice === "access" && props.report
      ? VOICE_ACCESS.filter((name) => props.report?.permissions[name] !== "granted")
      : [];
  const sample =
    props.mode === "guide"
      ? tx("Show me where to open a new tab.")
      : props.mode === "act"
        ? tx("Open Safari.")
        : tx("Show how you would open Safari.");
  return (
    <div className="rounded-t-xl bg-linear-to-b from-primary/5 to-transparent px-4 py-5 text-center">
      {opened ? (
        <VoiceIllustration />
      ) : (
        <button
          type="button"
          disabled={props.busy}
          className="mx-auto block w-full max-w-sm cursor-pointer rounded-lg outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          onClick={props.onTry}
          aria-label={tx("Open local voice practice")}
        >
          <VoiceIllustration />
        </button>
      )}
      <h3 className="mt-2 text-xl font-semibold tracking-tight">{tx("“{phrase}”", { phrase })}</h3>
      <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
        {result}
      </p>
      <div
        className="mt-3 flex flex-wrap justify-center gap-1.5"
        role="group"
        aria-label={tx("Practice questions")}
      >
        {[tx("Sound"), tx("Modes"), tx("Size"), tx("Stop")].map((label, i) => (
          <Button
            key={label}
            size="xs"
            variant={i === example ? "secondary" : "outline"}
            aria-pressed={i === example}
            onClick={() => setExample(i)}
          >
            {label}
          </Button>
        ))}
      </div>
      {missing.length ? (
        <div className="mx-auto mt-4 grid max-w-sm gap-2 text-left text-sm">
          <p>{tx("Allow both to practice. You can also skip voice and type.")}</p>
          {missing.map((name) => {
            const state = props.report!.permissions[name];
            const request = state === "missing";
            return (
              <div key={name} className="flex flex-wrap items-center justify-between gap-1">
                <span>{tx(PERMISSION_LABELS[name])}</span>
                {state === "restricted" || state === "relaunch" ? (
                  <span>{tx(PERMISSION_STATES[state])}</span>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={props.busy}
                    onClick={() => props.onPermission(name, request ? "request" : "openPane")}
                  >
                    {request
                      ? tx("Allow {name}", { name: tx(PERMISSION_LABELS[name]) })
                      : tx("Open System Settings")}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
      <div className="mt-4">
        <Button disabled={props.busy} onClick={props.onTry}>
          {opened
            ? tx("Voice check open")
            : missing.length
              ? tx("Check access again")
              : tx("Try voice")}
        </Button>
      </div>
      <p className="mx-auto mt-2 max-w-md text-compact text-muted-foreground" role="status">
        {opened
          ? tx(
              "Click the mic on the floating bar and say the phrase. Click the square to finish. You can change settings below while you practice.",
            )
          : tx(
              "Practice uses the Mac voice and sample answers. It cannot see your screen or control apps.",
            )}
      </p>
      {props.enabled ? (
        <p className="mt-4 border-t border-border/50 pt-3 text-sm">
          {tx("After setup, press {shortcut} and click the mic.", {
            shortcut: props.shortcut.replace("Alt", "Option"),
          })}{" "}
          <span className="font-medium">{tx("Try “{sample}”", { sample })}</span>
        </p>
      ) : null}
    </div>
  );
}

function ChoiceRow<Value extends string>(props: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{
    readonly value: Value;
    readonly label: string;
    readonly hint: string;
    readonly disabled?: boolean;
  }>;
  readonly disabled: boolean;
  readonly onChange: (value: Value) => void;
}) {
  const tx = useTx();
  const blocked = new Set(props.options.filter((o) => o.disabled === true).map((o) => o.value));
  return (
    <SettingsRow id={props.id} title={props.title} literal description={props.description}>
      <div className="pb-2">
        <RadioGroup
          aria-label={props.title}
          value={props.value}
          disabled={props.disabled}
          onValueChange={(next) => {
            if (typeof next !== "string" || next === props.value) return;
            if (blocked.has(next as Value)) return;
            props.onChange(next as Value);
          }}
        >
          {props.options.map((option) => (
            <label
              key={option.value}
              className={
                option.disabled === true
                  ? "flex cursor-not-allowed items-start gap-3 rounded-md border border-border/60 px-3 py-2 opacity-60"
                  : "flex cursor-pointer items-start gap-3 rounded-md border border-border/60 px-3 py-2"
              }
            >
              <Radio
                value={option.value}
                disabled={props.disabled || option.disabled === true}
                className="mt-0.5"
              />
              <span className="grid gap-0.5">
                <span className="text-sm font-medium">{tx(option.label)}</span>
                <span className="text-xs text-muted-foreground">{tx(option.hint)}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </div>
    </SettingsRow>
  );
}

function TextRow(props: {
  readonly id: string;
  readonly title: string;
  readonly description: ReactNode;
  readonly saved: string;
  readonly placeholder?: string;
  readonly inputMode?: "decimal";
  readonly mono?: boolean;
  readonly disabled: boolean;
  readonly valid: (value: string) => boolean;
  readonly onSave: (value: string) => Promise<boolean>;
}) {
  const tx = useTx();
  const [draft, setDraft] = useState(props.saved);
  const errorId = useId();
  const value = draft.trim();
  const invalid = value !== props.saved && !props.valid(value);
  const commit = () => {
    if (value === props.saved || invalid) return;
    void props.onSave(value).then((saved) => {
      if (!saved) setDraft((current) => (current === draft ? props.saved : current));
    });
  };
  return (
    <SettingsRow
      id={props.id}
      title={props.title}
      literal
      description={
        <>
          {props.description}
          {invalid ? (
            <span id={errorId} className="block text-error-foreground">
              {tx("That value is not valid.")}
            </span>
          ) : null}
        </>
      }
      control={
        <Input
          aria-label={props.title}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          size="sm"
          className="w-56"
          font={props.mono === true ? "mono" : "default"}
          autoComplete="off"
          spellCheck={false}
          inputMode={props.inputMode}
          placeholder={props.placeholder}
          value={draft}
          disabled={props.disabled}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
          }}
        />
      }
    />
  );
}

/** Which key the OpenAI Decisions checks use with this config, in one sentence. */
export function decisionsKeySource(
  config: Pick<LiveAgentConfig, "decider" | "provider" | "hasKey" | "hasDecisionsKey">,
  tx: ReturnType<typeof useTx>,
): string {
  const own = config.hasDecisionsKey === true;
  if (config.decider !== "openai-decisions")
    return own
      ? tx(
          "Not used now: checks are not set to OpenAI Decisions. Remove it if you no longer need it.",
        )
      : tx("Not used now.");
  if (own)
    return config.provider === "openai"
      ? tx("Checks use this key, not the planner's key.")
      : tx("Checks use this key.");
  return config.provider === "openai" && config.hasKey
    ? tx("Checks use the planner's OpenAI key.")
    : tx("No key for checks yet.");
}

function KeyRow(props: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly hasKey: boolean;
  readonly disabled: boolean;
  readonly onSave: (apiKey: string) => Promise<boolean>;
}) {
  const tx = useTx();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputId = useId();
  const key = draft.trim();
  const valid = key.length > 0 && parseConfigPatch({ apiKey: key }) !== null;
  const close = () => {
    setDraft("");
    setEditing(false);
  };
  const submit = async () => {
    if (!valid) return;
    // The field is cleared before the answer comes back, so the value never stays on screen.
    setDraft("");
    setEditing(false);
    await props.onSave(key);
  };
  return (
    <SettingsRow id={props.id} title={props.title} literal description={props.description}>
      {editing ? (
        <form
          className="flex flex-wrap items-center gap-2 pb-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            {props.title}
          </label>
          <Input
            id={inputId}
            type="password"
            size="sm"
            className="w-56"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" size="xs" disabled={props.disabled || !valid}>
            {tx("Save key")}
          </Button>
          <Button type="button" size="xs" variant="outline" onClick={close}>
            {tx("Cancel")}
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2 pb-2">
          <span role="status" className="text-sm font-medium">
            {props.hasKey ? tx("Saved") : tx("No key saved")}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={props.disabled}
            onClick={() => setEditing(true)}
          >
            {props.hasKey ? tx("Replace") : tx("Add key")}
          </Button>
          {props.hasKey ? (
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={props.disabled}
              onClick={() => void props.onSave("")}
            >
              {tx("Remove")}
            </Button>
          ) : null}
        </div>
      )}
    </SettingsRow>
  );
}

function PricesRow(props: {
  readonly saved: LiveAgentConfig["prices"];
  readonly disabled: boolean;
  readonly onSave: (prices: LiveAgentConfig["prices"]) => Promise<boolean>;
}) {
  const tx = useTx();
  const initial = (field: "inputPerM" | "outputPerM") =>
    props.saved === null ? "" : String(props.saved[field]);
  const [input, setInput] = useState(initial("inputPerM"));
  const [output, setOutput] = useState(initial("outputPerM"));
  const [checked, setChecked] = useState(false);
  const next =
    input.trim() === "" && output.trim() === ""
      ? null
      : { inputPerM: Number(input.trim()), outputPerM: Number(output.trim()) };
  const valid =
    next === null ||
    (input.trim() !== "" && output.trim() !== "" && parseConfigPatch({ prices: next }) !== null);
  const unchanged =
    next === null
      ? props.saved === null
      : props.saved !== null &&
        props.saved.inputPerM === next.inputPerM &&
        props.saved.outputPerM === next.outputPerM;
  const commit = () => {
    setChecked(true);
    if (!valid || unchanged) return;
    void props.onSave(next);
  };
  const field = (label: string, value: string, set: (value: string) => void) => (
    <Input
      aria-label={label}
      size="sm"
      className="w-28"
      inputMode="decimal"
      autoComplete="off"
      placeholder={tx("USD")}
      value={value}
      disabled={props.disabled}
      aria-invalid={(checked && !valid) || undefined}
      onChange={(event) => {
        setChecked(false);
        set(event.target.value);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
  return (
    <SettingsRow
      id="live-agent-prices"
      title={tx("Prices per million tokens")}
      literal
      description={
        <>
          {tx(
            "Copy both prices for this model from your provider's price page. A paid model without prices is refused. A new model needs its prices again. For a free server on this Mac, enter 0 and 0.",
          )}
          {!checked || valid ? null : (
            <span className="block text-error-foreground">
              {tx("Enter both prices, from 0 to 1000.")}
            </span>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2 pb-2">
        {field(tx("Input price, USD per million tokens"), input, setInput)}
        {field(tx("Output price, USD per million tokens"), output, setOutput)}
      </div>
    </SettingsRow>
  );
}

function PermissionsRow(props: {
  readonly report: LiveAgentPermissionReport | null;
  readonly busy: boolean;
  readonly canAct: boolean;
  readonly onCheck: () => void;
  readonly onAction: (
    name: LiveAgentPermissionName,
    action: Exclude<LiveAgentPermissionAction, "check">,
  ) => void;
}) {
  const tx = useTx();
  const { report } = props;
  const reveal: ReadonlyArray<LiveAgentPermissionName> = LIVE_AGENT_REVEAL_PERMISSIONS;
  const missing = report?.required.find(
    (name) =>
      reveal.includes(name) &&
      (report.permissions[name] === "missing" || report.permissions[name] === "denied"),
  );
  const host =
    typeof window !== "undefined"
      ? (window.desktopBridge?.getAppBranding?.()?.displayName ?? "Persi")
      : "Persi";
  return (
    <SettingsRow
      id="live-agent-permissions"
      title={tx("Permissions")}
      literal
      description={tx(
        "Allow control and screen recording to use Act. On older Macs, control is called Accessibility. Microphone and Speech Recognition are only needed for voice.",
      )}
      control={
        <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onCheck}>
          {tx("Check again")}
        </Button>
      }
    >
      {missing && props.canAct ? (
        <div className="mb-3 grid gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
          <div
            className="flex items-center justify-center gap-3 text-compact font-medium"
            aria-hidden="true"
          >
            <span className="relative flex flex-col items-center gap-1">
              <PersiMark className="size-10" />
              <MousePointer2Icon className="absolute top-6 left-1/2 size-4 fill-foreground text-background" />
              {host}
            </span>
            <ArrowRightIcon className="size-6 text-primary" />
            <span className="flex flex-col items-center gap-1">
              <MonitorIcon className="size-10 text-primary" strokeWidth={1.4} />
              {tx("System Settings")}
            </span>
          </div>
          <div className="grid gap-1 text-compact">
            <strong>
              {tx("Allow {permission}", { permission: tx(PERMISSION_LABELS[missing]) })}
            </strong>
            <p>
              {missing === "inputMonitoring"
                ? tx(
                    "Turn on {host} in Input Monitoring. If it’s missing, choose Find {host} and drag the selected app from Finder into the list. Then click Check again.",
                    { host },
                  )
                : tx(
                    "Open the list and turn on {host}. If it’s missing, drag the app from the card beside System Settings into the list. Then click Check again.",
                    { host },
                  )}
            </p>
            {missing !== "inputMonitoring" ? (
              <p>
                {tx("No card? Choose Find {host} and drag the selected app from Finder.", { host })}
              </p>
            ) : null}
            {host !== "Persi" ? <p>{tx("This build has its own permissions.")}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={props.busy}
              onClick={() => props.onAction(missing, "openPane")}
            >
              {tx("Open permission list")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={props.busy}
              onClick={() => props.onAction(missing, "reveal")}
            >
              {tx("Find {host}", { host })}
            </Button>
          </div>
        </div>
      ) : null}
      {report === null ? (
        <p className="pb-2 text-xs text-muted-foreground">{tx("Could not read permissions.")}</p>
      ) : (
        <ul className="grid gap-1.5 pb-2" aria-label={tx("Permissions")}>
          {[
            ...report.required,
            ...LIVE_AGENT_PERMISSION_NAMES.filter((name) => !report.required.includes(name)),
          ].map((name) => {
            const state = report.permissions[name];
            const voice = name === "microphone" || name === "speech";
            const needed = !voice && report.required.includes(name);
            if (
              name === "inputMonitoring" &&
              (state === "notRequired" ||
                (report.required.includes("accessibility") &&
                  report.permissions.accessibility !== "granted"))
            )
              return null;
            const met = state === "granted" || state === "notRequired";
            return (
              <li key={name} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-40 font-medium">{tx(PERMISSION_LABELS[name])}</span>
                <span
                  className={
                    met
                      ? "text-xs text-success-foreground"
                      : needed
                        ? "text-xs text-warning-foreground"
                        : "text-xs text-muted-foreground"
                  }
                >
                  {tx(PERMISSION_STATES[state])}
                  {voice
                    ? " · " + tx("Optional for voice")
                    : !met && !needed
                      ? ` · ${tx("Not needed for this mode")}`
                      : ""}
                </span>
                {props.canAct && !met && state !== "relaunch" ? (
                  <span className="flex flex-wrap gap-1.5">
                    {/* Voice grants are available on request without blocking a typed session. */}
                    {state === "missing" && (needed || voice) ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={props.busy}
                        onClick={() => props.onAction(name, "request")}
                      >
                        {tx("Allow")}
                      </Button>
                    ) : null}
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={props.busy}
                      onClick={() => props.onAction(name, "openPane")}
                    >
                      {tx("Open System Settings")}
                    </Button>
                    {reveal.includes(name) && name !== missing ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={props.busy}
                        onClick={() => props.onAction(name, "reveal")}
                      >
                        {tx("Show {host} in Finder", { host })}
                      </Button>
                    ) : null}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {report !== null && !report.ready ? (
        <p className="pb-2 text-xs text-muted-foreground">
          {report.modes.length === 0
            ? tx("No mode can start with these permissions yet.")
            : tx("With these permissions you can start in: {modes}.", {
                modes: report.modes
                  .map((mode) => tx(MODES.find((option) => option.value === mode)?.label ?? mode))
                  .join(", "),
              })}
        </p>
      ) : null}
    </SettingsRow>
  );
}

function ConsentRow(props: {
  readonly recipients: readonly string[];
  readonly consented: boolean;
  readonly changed: boolean;
  readonly statusRead: boolean;
  readonly disabled: boolean;
  readonly onRetry: () => void;
  readonly onAgree: () => void;
}) {
  const tx = useTx();
  return (
    <SettingsRow
      id="live-agent-consent"
      title={tx("Who receives your screen")}
      literal
      description={tx(
        "While a session runs, each request sends a picture of the screen, the words of your request and the names of controls on screen. Audio, Persi's own windows and password fields are never sent.",
      )}
    >
      <div className="grid gap-2 pb-2">
        {!props.statusRead ? (
          <p className="flex flex-wrap items-center gap-2 text-xs">
            {tx("Could not read who receives your screen.")}
            <Button size="xs" variant="outline" onClick={props.onRetry}>
              {tx("Check again")}
            </Button>
          </p>
        ) : (
          <>
            <ul aria-label={tx("Recipients")} className="grid gap-1 text-sm font-medium">
              {props.recipients.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            {props.consented ? (
              <p role="status" className="text-xs text-success-foreground">
                {tx("You agreed to send to these companies.")}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-warning-foreground">
                  {props.changed
                    ? tx("Who receives your screen changed. Agree again before the next start.")
                    : tx("Agree before the first start.")}
                </p>
                <Button
                  size="xs"
                  disabled={props.disabled || props.recipients.length === 0}
                  onClick={props.onAgree}
                >
                  {tx("Agree and allow")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </SettingsRow>
  );
}
