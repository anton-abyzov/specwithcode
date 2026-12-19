import {
  LIVE_AGENT_NAME,
  LIVE_AGENT_SETTINGS_LABEL,
} from "@specweave-studio/shared/liveAgent/names";
import {
  FASTEST_VISION_MODEL,
  LIVE_AGENT_VISION_MODELS as VISION_MODELS,
  LIVE_AGENT_CAP_USD,
  LIVE_AGENT_CLOUD_SPEECH,
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_LIVE_VOICE,
  LIVE_AGENT_PERMISSION_NAMES,
  LIVE_AGENT_PLAN_VOICE,
  LIVE_AGENT_REVEAL_PERMISSIONS,
  consentCovers,
  isAllowedBaseUrl,
  parseConfigPatch,
  showsInRecordings,
  showsHeard,
  speechAudioRecipients,
  speechBackendOf,
  STEP_TIME_PHRASE,
  stepSeconds,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentDecider,
  type LiveAgentPermissionAction,
  type LiveAgentPermissionName,
  type LiveAgentPermissionReport,
  type LiveAgentPermissionState,
  type LiveAgentProvider,
  type LiveAgentSpeechBackend,
  type LiveAgentStatus,
  type LiveAgentStatusReason,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { modelShareText } from "./askPersiSummary";
import { SharePicker } from "./SharePicker";
import { useTx } from "../../i18n";
import { ArrowRightIcon, MonitorIcon, MousePointer2Icon } from "lucide-react";
import { PersiMark } from "../PersiMark";
import { AskPersiMark } from "./AskPersiMark";
import { StarOnGitHubButton } from "../github/StarOnGitHub";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Switch } from "../ui/switch";
import {
  PlanChoicePanel,
  PlanStatusPanel,
  planChoosable,
  planSummary,
  savePlanChoice,
  usePlanStatus,
} from "./AskPersiPlan";
import type { LiveAgentPlanChoice } from "@specweave-studio/shared/liveAgent/planStatus";
import {
  type HandsBridge,
  keyRejected,
  liveAgentErrorText,
  readLiveAgentBridge,
  rememberLiveAgentShortcut,
  showHandsWelcome,
  useVoicePractice,
} from "./liveAgentBridge";
import { ClaudePlanner } from "./ClaudePlanner";
import { InfoTip } from "./AskPersiInfoTip";
import { usePrimarySettings } from "../../hooks/useSettings";
import {
  DECIDER_MEASURED,
  JEV_SUGGESTED,
  MISSING_DECISIONS_KEY,
  SAFETY_CHECK_ROLE,
  SAFETY_CHECK_ROLE_SHORT,
  claudeModelLabel,
  deciderNote,
  deciderOrder,
  deciderSends,
  deciderTitle,
  decisionsNeedsOwnKey,
  friendlyModel,
  suggestsJev,
} from "./liveAgentDeciderText";
import { LiveAgentTextWindowRows } from "./LiveAgentTextWindowRows";
import { JarvisSpeechWave } from "./JarvisSpeechWave";
import {
  hasSpeechKey,
  liveVoiceBilling,
  liveVoiceConsent,
  planVoiceBilling,
  planVoiceConsent,
  speechBilling,
  speechKeyFrom,
  speechKeySource,
  usesSpeechKey,
} from "./jarvisSpeech";
import { SpeechBackendChoice, usePlanVoiceCheck } from "./SpeechBackendChoice";
import { JarvisJobsGlance, type JarvisGlanceRow } from "./JarvisJobsGlance";
import { jarvisModelRoles } from "./jarvisModelRoles";
import { localSpeechOption, WithLocalSpeech } from "./LocalSpeechModel";
import { voiceGrantMet } from "./speechAccess";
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
    value: "anthropic",
    label: "Claude",
    hint: "Direct access with your Anthropic API key. Anthropic bills your API account.",
  },
  {
    value: "openai-compatible",
    label: "OpenAI-compatible server",
    hint: "A server you choose, such as one that runs on this Mac.",
  },
  {
    value: "codex-plan",
    label: "Your ChatGPT plan (signed-in Codex app)",
    hint: "No API key. Uses your ChatGPT plan allowance, shared by ChatGPT and Codex. OpenAI’s terms and your plan’s data settings apply.",
  },
];

/**
 * The ChatGPT plan is offered once this Mac can check it. On a build without the check it shows
 * only as the saved choice, and cannot be chosen again.
 */
function providerOptions(saved: LiveAgentProvider, planChecked: boolean) {
  return PROVIDERS.filter(
    (option) => option.value !== "codex-plan" || planChecked || saved === "codex-plan",
  ).map((option) =>
    option.value === "codex-plan" && !planChecked ? { ...option, disabled: true } : option,
  );
}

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
  provider?: LiveAgentProvider,
): string {
  if (provider === "anthropic") {
    if (reason === "no_key") return tx("Enter your Anthropic API key to list models.");
    if (reason === "no_model" || reason === "no_price")
      return tx("List Claude models and choose one that supports images and has known prices.");
  }
  const name = LIVE_AGENT_NAME;
  switch (reason) {
    case "disabled":
      return tx("Turn on {name} to start.", { name });
    case "no_model":
      return tx("Choose a model.");
    case "no_key":
      return tx("Add an API key.");
    case "no_base_url":
      return tx("Enter the server address.");
    case "no_price":
      return tx(
        "Enter both prices for this model. A paid server without prices is refused. Enter 0 and 0 only for a free server on this Mac.",
      );
    case "vision_failed":
      return tx("This model failed the picture check. Check again or choose another model.");
    case "no_decision_price":
      return tx(
        "OpenAI Decisions has no reviewed price yet, so it is refused. Pick another action risk check.",
      );
    case "no_decision_key":
      return decider === "jev"
        ? tx("Choose where Jev runs and add its key, or pick another action risk check.")
        : tx("Add an OpenAI API key for OpenAI Decisions, or pick another action risk check.");
    case "consent_required":
      return tx("Review what Jarvis shares, then agree.");
    case "rules_hold":
      return tx("Your team's rules hold {name} on this Mac.", { name });
    case "codex_unavailable":
      // The server reports this when it finds no installed Codex CLI to plan with.
      return tx(
        "Your ChatGPT plan needs the Codex app on this Mac. Install it in Settings > Providers > Codex, or choose an OpenAI key or a compatible server.",
      );
    case "unsupported_os":
      return tx("{name} needs macOS 14 or later.", { name });
  }
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/**
 * Ask Persi settings for this Mac. Every read and change goes through the desktop bridge, which
 * talks to the owner-proved route; the generic settings patch never carries these values. The key
 * is write-only: the bridge only says whether one is saved.
 */
export function LiveAgentSettings(props: {
  readonly onThisMac: boolean;
  /** Whether this build offers OpenAI speech; tests set it so they do not depend on the build. */
  readonly cloud?: boolean;
  /** Whether this build offers GPT-Live voice; tests set it so they do not depend on the build. */
  readonly live?: boolean;
  /** Whether this build offers ChatGPT voice; tests set it so they do not depend on the build. */
  readonly plan?: boolean;
}) {
  const tx = useTx();
  const bridge = props.onThisMac ? readLiveAgentBridge() : null;
  return (
    <SettingsSection
      id="live-agent"
      title={LIVE_AGENT_SETTINGS_LABEL}
      literal
      icon={<AskPersiMark small className="w-4 shrink-0" />}
      headerAction={<StarOnGitHubButton />}
    >
      {bridge === null ? (
        <SettingsRow
          title={LIVE_AGENT_NAME}
          literal
          description={tx("{name} is set up in the Persi app on your Mac.", {
            name: LIVE_AGENT_NAME,
          })}
        />
      ) : (
        <LiveAgentControls
          bridge={bridge}
          cloud={props.cloud ?? LIVE_AGENT_CLOUD_SPEECH}
          live={props.live ?? LIVE_AGENT_LIVE_VOICE}
          planVoice={props.plan ?? LIVE_AGENT_PLAN_VOICE}
        />
      )}
    </SettingsSection>
  );
}

function LiveAgentControls({
  bridge,
  cloud,
  live,
  planVoice,
}: {
  readonly bridge: HandsBridge;
  readonly cloud: boolean;
  readonly live: boolean;
  readonly planVoice: boolean;
}) {
  const tx = useTx();
  // Callbacks read the translator through a ref, so a language change never reloads the bridge.
  const txRef = useRef(tx);
  useEffect(() => {
    txRef.current = tx;
  }, [tx]);
  const errorText = useCallback((error: string) => liveAgentErrorText(error, txRef.current), []);
  const [config, setConfig] = useState<(LiveAgentConfig & { shortcutTaken?: true }) | null>(null);
  const [status, setStatus] = useState<LiveAgentStatus | null>(null);
  const [permissions, setPermissions] = useState<LiveAgentPermissionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const shortcutField = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [practice, setPractice] = useState<"idle" | "access" | "opened">("idle");
  const [customModel, setCustomModel] = useState(false);
  // Selecting Claude opens a draft. Keep the previous provider and its key until Save succeeds.
  const [choosingClaude, setChoosingClaude] = useState(false);
  const [claudeVisit, setClaudeVisit] = useState(0);
  const [claudeDraft, setClaudeDraft] = useState<LiveAgentConfigPatch | null>(null);
  const [listed, setListed] = useState<readonly string[] | null>(null);
  const [discovery, setDiscovery] = useState<
    | "idle"
    | "checking"
    | "failed"
    | "changed"
    | "busy"
    | "not_configured"
    | "rules_hold"
    | "key_rejected"
  >("idle");
  const voicePractice = useVoicePractice(bridge);
  const plan = usePlanStatus(bridge, config?.provider === "codex-plan");
  // Only reads the last ChatGPT voice check; a new one runs only from its button.
  const planVoiceCheck = usePlanVoiceCheck(bridge, planVoice);
  // Jev's provider, key and model live in the generic settings on this Mac. A change there (the
  // Decision model section on this page) changes the recipients, the consent and whether Start
  // can work, so this page reads its status again.
  const jev = usePrimarySettings((settings) => settings.decisionModel);
  const jevKey = `${jev.provider}\u0000${jev.apiKey.length > 0}\u0000${jev.model}`;
  const jevSeen = useRef(jevKey);
  // Set after the plan's model changed here: the consent row says why it asks again.
  const [modelChanged, setModelChanged] = useState(false);
  // Set after the speech choice changed here and cleared an earlier agreement.
  const [speechChanged, setSpeechChanged] = useState(false);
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
    if (!alive.current) return null;
    setStatus(result.ok ? result.value : null);
    if (!result.ok) setError(errorText(result.error));
    return result.ok ? result.value : null;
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
    const [initialRead, nextStatus] = await Promise.all([bridge.getConfig(), refreshStatus()]);
    if (!alive.current) return;
    const read =
      initialRead.ok &&
      initialRead.value.consent !== null &&
      nextStatus?.reason === "consent_required"
        ? await bridge.getConfig()
        : initialRead;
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
  useEffect(() => {
    if (jevSeen.current === jevKey) return;
    jevSeen.current = jevKey;
    // oxlint-disable-next-line react/set-state-in-effect -- state changes only after the bridge answers.
    void load();
  }, [jevKey, load]);
  // The launcher's tooltip names the shortcut this page last read.
  const shortcutEnabled = config?.shortcutTaken ? false : config?.enabled;
  const shortcutKeys = config?.shortcut;
  useEffect(() => {
    if (shortcutEnabled === undefined || shortcutKeys === undefined) return;
    rememberLiveAgentShortcut({ enabled: shortcutEnabled, shortcut: shortcutKeys });
  }, [shortcutEnabled, shortcutKeys]);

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

  /** Saves the plan's model or speed. A model change ends any session and clears consent. */
  async function choosePlan(choice: LiveAgentPlanChoice) {
    if (plan.check.kind !== "read") return;
    const current = plan.check.status;
    const modelChanges = choice.model !== undefined && choice.model !== current.model;
    const tierChanges = choice.tier !== undefined && choice.tier !== current.tier;
    if (!modelChanges && !tierChanges) return;
    const patch: LiveAgentPlanChoice = {
      ...(modelChanges ? { model: choice.model } : {}),
      ...(tierChanges ? { tier: choice.tier } : {}),
    };
    setBusy(true);
    setError(null);
    try {
      const result = await savePlanChoice(bridge, patch);
      if (!alive.current) return;
      if (!result.ok) return setError(errorText(result.error));
      plan.accept(result.value);
      if (modelChanges) {
        setModelChanged(true);
        setSpeechChanged(false);
        // Start and Agree stay off until the page shows what the new model needs.
        await load();
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }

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
          setError(
            patch.provider === "anthropic" && result.error === "bad_request"
              ? txRef.current("Couldn’t save Claude. Check the key and list models again.")
              : errorText(result.error),
          );
          return false;
        }
        setError(null);
        setConfig(result.value);
        setClaudeDraft(null);
        if (result.value.provider === "anthropic") setChoosingClaude(false);
        if (patch.model !== undefined) setDiscovery("idle");
        if (patch.enabled === true && !practiceOpen.current && !refreshAfterPractice.current)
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
      const result =
        bridge.shareableApps && config
          ? await bridge.start({ reviewedVersion: config.version })
          : await bridge.start();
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
      } else {
        setError(errorText(result.error));
        // A refused start (consent, a missing key, the rules) may mean this page is out of date:
        // show what holds now.
        await load();
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [bridge, config, errorText, load]);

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
  const providerShown = choosingClaude ? "anthropic" : config.provider;
  const claude = claudeDraft?.expectedVersion === config.version ? claudeDraft : null;
  const manual =
    providerShown !== "anthropic" &&
    (config.provider !== "openai" || customModel || (!preset && config.model !== ""));
  // The planner's name, for the Same model check: it rates the steps it picks.
  const plannerName = config.model ? friendlyModel(config.model) : tx("Your model");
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
          if (read.value.enabled && !practiceOpen.current && !refreshAfterPractice.current) {
            await refreshPermissions();
          }
        } else {
          setDiscovery(result.error);
          if (!read.ok) setError(errorText(read.error));
        }
      } else if (keyRejected(result.error)) {
        // Never show presets as if this key worked; the key field below takes another one.
        setDiscovery("key_rejected");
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
      case "key_rejected":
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
  const speech = speechBackendOf(config, cloud, false, live, planVoice);
  const audio = speechAudioRecipients(config, cloud, live, planVoice);
  // OpenAI speech and GPT-Live also need consent that named them for the microphone audio.
  const consented =
    recipients.length > 0 &&
    status?.reason !== "consent_required" &&
    consentCovers(config, recipients, audio);
  // Replacing the model key can change the API account that pays for speech. Changing only the
  // GPT-Live model keeps the recipient and the price, so it is not a speech change.
  const saveSpeechChoice = async (patch: LiveAgentConfigPatch) => {
    const saved = await save(patch);
    if (
      saved &&
      consented &&
      (patch.speechBackend !== undefined ||
        (usesSpeechKey(speech) && (patch.speechApiKey !== undefined || patch.apiKey !== undefined)))
    ) {
      setSpeechChanged(true);
      setModelChanged(false);
    }
    return saved;
  };
  const blockingReason =
    status !== null && !status.ready && status.reason !== "consent_required"
      ? status.reason
      : undefined;

  const modelStep =
    providerShown === "anthropic"
      ? "claude"
      : config.provider === "codex-plan"
        ? plan.supported
          ? "plan"
          : "provider"
        : manual
          ? "custom-model"
          : "model";
  const setupStep =
    providerShown === "anthropic" &&
    (choosingClaude ||
      blockingReason === "no_model" ||
      blockingReason === "no_key" ||
      blockingReason === "no_price")
      ? (["claude", tx("Choose a Claude model")] as const)
      : blockingReason === "no_model"
        ? ([modelStep, tx("Choose a model")] as const)
        : blockingReason === "no_key"
          ? (["key", tx("Add an API key")] as const)
          : blockingReason === "no_base_url"
            ? (["endpoint", tx("Set the server address")] as const)
            : blockingReason === "no_price"
              ? (["prices", tx("Set model prices")] as const)
              : blockingReason === "no_decision_key"
                ? (["decider", tx("Choose an action risk check")] as const)
                : blockingReason === "codex_unavailable"
                  ? // The setup window walks through each way to connect a model.
                    (["setup", tx("Connect a model")] as const)
                  : blockingReason === "vision_failed"
                    ? (["setup", tx("Check pictures again")] as const)
                    : blockingReason
                      ? null
                      : !consented
                        ? ([
                            "consent",
                            audio.length > 0
                              ? tx("Review screen and audio sharing")
                              : tx("Review screen sharing"),
                          ] as const)
                        : !permissions?.ready
                          ? (["permissions", tx("Review Mac permissions")] as const)
                          : (["start", tx("Go to Start")] as const);
  // The model now, as the run will use it: a plan speed the model lacks says what runs instead.
  const planRead = plan.check.kind === "read" ? plan.check.status : null;
  const modelNow =
    config.provider === "codex-plan"
      ? tx("{model} on your ChatGPT plan", {
          model:
            planRead && planRead.model === config.model
              ? planSummary(
                  planRead.models.find((entry) => entry.id === planRead.model),
                  plannerName,
                  planRead.tier,
                  tx,
                )
              : plannerName,
        })
      : config.provider === "anthropic"
        ? claudeModelLabel(config, tx)
        : config.provider === "openai"
          ? tx("{model} with your OpenAI key", { model: plannerName })
          : tx("{model} on your own server", { model: plannerName });
  // Who does what: the three jobs, then the safety check. Only the model and the check have a
  // Change here; hearing and speaking are set in the rows right below.
  const buildGlanceRows = (local: boolean): readonly JarvisGlanceRow[] => {
    const [plansJob, hearsJob, speaksJob] = jarvisModelRoles(
      config,
      { planner: modelNow, cloud, local, live, plan: planVoice },
      tx,
    );
    return [
      {
        ...plansJob!,
        id: "model",
        changeLabel: tx("Change the planning model"),
        onChange: () => goToStep(modelStep),
      },
      { ...hearsJob!, id: "hears" },
      { ...speaksJob!, id: "speaks" },
      {
        id: "check",
        label: tx("Action risk check"),
        role: tx(SAFETY_CHECK_ROLE_SHORT),
        value: deciderTitle(config.decider, tx),
        ...(blockingReason === "no_decision_key"
          ? { alert: statusReasonText(blockingReason, config.decider, tx) }
          : {}),
        onChange: () => goToStep("decider"),
      },
    ];
  };
  function goToStep(id: string) {
    if (id === "setup") return showHandsWelcome();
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
          enabled={config.enabled}
          shortcut={config.shortcut}
          practice={practice}
          report={permissions}
          speechBackup={
            speech === "openai-realtime" &&
            permissions?.speechBackup === true &&
            hasSpeechKey(config)
          }
          onTry={() => void tryVoice()}
          onPermission={(name, action) => void runPermissionAction(name, action)}
        />
      ) : null}
      {error && (
        <p role="alert" className="px-4 py-3 text-sm text-error-foreground">
          {error}
        </p>
      )}
      {config.modeChanged === true ? (
        // The saved file named Guide or Dry run, which no longer exist; the next saved change ends this.
        <p role="status" className="px-4 py-3 text-sm text-warning-foreground">
          {tx(
            "{name} now always acts when you ask. The Guide or Dry run mode you saved earlier is gone.",
            { name: LIVE_AGENT_NAME },
          )}
        </p>
      ) : null}
      <SettingsRow
        id="live-agent-enabled"
        title={tx("Use {name}", { name: LIVE_AGENT_NAME })}
        literal
        description={tx(
          "Ask out loud or type, and Persi does it on your screen. Move the pointer to pause or press Esc twice to stop.",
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
      <WithLocalSpeech>
        {(local) => (
          <>
            {config.enabled ? (
              <JarvisJobsGlance busy={busy} rows={buildGlanceRows(Boolean(local))} />
            ) : null}
            <SpeechBackendChoice
              config={config}
              busy={busy}
              cloud={cloud}
              live={live}
              plan={planVoice}
              planCheck={planVoiceCheck}
              save={saveSpeechChoice}
              extra={local ? [localSpeechOption(local, config, tx)] : []}
            />
          </>
        )}
      </WithLocalSpeech>
      <SettingsRow
        id="live-agent-speak"
        title={tx("Speak replies")}
        description={
          speech === "openai-live"
            ? tx(
                "Off by default. GPT-Live reads short replies aloud. Listening pauses while it speaks.",
              )
            : tx(
                "Off by default. Reads short replies aloud with your Mac voice. Listening pauses while it speaks.",
              )
        }
        control={
          <Switch
            checked={config.speak}
            disabled={busy}
            aria-label={tx("Speak replies")}
            onCheckedChange={(speak) => void save({ speak })}
          />
        }
      />
      <details open={config.enabled || undefined}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          {tx("Model and spending")}
        </summary>
        <ChoiceRow
          id="live-agent-provider"
          title={tx("Where the model runs")}
          description={tx("The model sees your screen and picks each step.")}
          value={providerShown}
          options={providerOptions(config.provider, plan.supported).map((option) => ({
            ...option,
            label: tx(option.label),
            hint: tx(option.hint),
          }))}
          disabled={busy}
          onChange={(provider) => {
            setCustomModel(false);
            setClaudeDraft(null);
            setChoosingClaude(provider === "anthropic");
            if (provider !== "anthropic" && provider !== config.provider) void save({ provider });
          }}
        />

        {providerShown === "anthropic" && (
          <SettingsRow
            id="live-agent-claude"
            title={tx("Claude model")}
            literal
            description={tx(
              "Choose a model that can read images. Your current model stays in use until you save.",
            )}
          >
            <div className="grid min-w-0 gap-3 pb-3">
              <ClaudePlanner
                key={String(config.version) + "/" + claudeVisit}
                config={config}
                bridge={bridge}
                busy={busy}
                selected={claude?.model}
                onSelect={setClaudeDraft}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={busy || !claude}
                  onClick={() => {
                    if (claude) void save(claude);
                  }}
                >
                  {tx("Save Claude model")}
                </Button>
                {(choosingClaude || claude) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setChoosingClaude(false);
                      setClaudeDraft(null);
                      setClaudeVisit((visit) => visit + 1);
                    }}
                  >
                    {tx("Cancel")}
                  </Button>
                )}
                {config.provider === "anthropic" && config.hasKey && (
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    disabled={busy}
                    onClick={() =>
                      void save({
                        provider: "anthropic",
                        apiKey: "",
                        expectedVersion: config.version,
                      })
                    }
                  >
                    {tx("Remove Anthropic key")}
                  </Button>
                )}
              </div>
            </div>
          </SettingsRow>
        )}
        {providerShown === "codex-plan" && plan.supported ? (
          <SettingsRow
            id="live-agent-plan"
            title={tx("ChatGPT plan")}
            literal
            description={tx(
              "Checked with the Codex app on this Mac. No screen is sent by a check.",
            )}
          >
            <PlanStatusPanel
              className="mb-3"
              check={plan.check}
              disabled={busy}
              onRecheck={() => void plan.recheck()}
            />
            {plan.check.kind === "read" && bridge.planChoose && planChoosable(plan.check) ? (
              <PlanChoicePanel
                className="mb-3"
                status={plan.check.status}
                model={plan.check.status.model}
                tier={plan.check.status.tier}
                savedModel={plan.check.status.model}
                disabled={busy}
                onModel={(model) => void choosePlan({ model })}
                onTier={(tier) => void choosePlan({ tier })}
              />
            ) : null}
          </SettingsRow>
        ) : null}
        {providerShown === "openai" ? (
          <SettingsRow
            id="live-agent-model"
            title={tx("Model")}
            literal
            description={tx(
              "Choose a model your OpenAI API account can use. Prices are per million tokens read and written.",
            )}
          >
            <div className="grid gap-2 pb-3" role="group" aria-label={tx("Model")}>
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
                        <span>
                          {model.label}
                          {model.value === FASTEST_VISION_MODEL ? (
                            <span className="ms-2 rounded-full bg-success/12 px-2 py-0.5 text-2xs font-medium text-success-foreground">
                              {tx("Fastest for planning")}
                            </span>
                          ) : null}
                        </span>
                        <span className="text-xs font-normal text-muted-foreground">
                          {model.stepMs === null
                            ? tx(model.hint)
                            : `${tx(model.hint)}. ${tx(STEP_TIME_PHRASE, { seconds: stepSeconds(model.stepMs) })}`}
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
        {/* The plan's own model list above is how a plan model is chosen. */}
        {manual && !(config.provider === "codex-plan" && plan.supported) ? (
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

        {providerShown === "openai-compatible" ? (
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

        {providerShown === "codex-plan" || providerShown === "anthropic" ? null : (
          <KeyRow
            id="live-agent-key"
            title={tx("API key")}
            description={tx(
              "Kept in this Mac's secret store and sent only to the model's company. It is never shown again.",
            )}
            hasKey={config.hasKey}
            disabled={busy}
            onSave={(apiKey) =>
              config.provider === "openai" ? saveSpeechChoice({ apiKey }) : save({ apiKey })
            }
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
          title={tx("Action risk check")}
          titleInfo={
            <InfoTip label={tx("About {topic}", { topic: tx("Action risk check") })}>
              {tx(SAFETY_CHECK_ROLE)}
            </InfoTip>
          }
          description={`${tx(SAFETY_CHECK_ROLE)} ${tx(DECIDER_MEASURED)}`}
          value={config.decider}
          options={deciderOrder(config).map((value) => ({
            value,
            label: deciderTitle(value, tx),
            hint: [
              deciderNote(
                value,
                {
                  provider: config.provider,
                  model: plannerName,
                  needsOwnKey: decisionsNeedsOwnKey(config),
                },
                tx,
              ),
              deciderSends(value, tx),
            ]
              .filter(Boolean)
              .join(" "),
          }))}
          disabled={busy}
          onChange={(decider) => void save({ decider })}
        />

        {suggestsJev(config, jev) ? (
          <SettingsRow
            id="live-agent-jev-suggested"
            title={tx("Suggested action risk check")}
            description={tx(JEV_SUGGESTED)}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void save({ decider: "jev" })}
              >
                {tx("Use Jev")}
              </Button>
            }
          />
        ) : null}

        {/* Shown whenever the slot holds a key, in every mode: a saved key is used first, so it
          must stay visible and removable even when the planner's own OpenAI key could serve. */}
        {(config.decider === "openai-decisions" && config.provider !== "openai") ||
        config.hasDecisionsKey === true ? (
          <KeyRow
            id="live-agent-decisions-key"
            title={tx("OpenAI key for checks")}
            description={`${
              blockingReason === "no_decision_key" && config.decider === "openai-decisions"
                ? `${tx(MISSING_DECISIONS_KEY)} `
                : ""
            }${
              usesSpeechKey(speech) && speechKeyFrom(config) === "decisions"
                ? tx(
                    "OpenAI Decisions needs an OpenAI API key. Kept in this Mac's secret store and sent only to OpenAI, for checks and for OpenAI speech. It is never shown again.",
                  )
                : tx(
                    "OpenAI Decisions needs an OpenAI API key. Kept in this Mac's secret store and sent only to OpenAI for checks. It is never shown again.",
                  )
            } ${decisionsKeySource(
              config,
              tx,
              usesSpeechKey(speech) && speechKeyFrom(config) === "decisions",
            )}`}
            hasKey={config.hasDecisionsKey === true}
            disabled={busy}
            onSave={(decisionsApiKey) => save({ decisionsApiKey })}
          />
        ) : null}

        {/* An OpenAI key saved while the model was OpenAI stays on this Mac after the model
          moved, and it can pay for OpenAI speech (M3-06): it stays visible and removable. */}
        {config.hasEarlierOpenAIKey === true ? (
          <KeyRow
            id="live-agent-earlier-openai-key"
            title={tx("OpenAI API key from an earlier model")}
            description={
              usesSpeechKey(speech) && speechKeyFrom(config) === "model"
                ? tx(
                    "Saved while the model was OpenAI and kept in this Mac's secret store. OpenAI speech uses it now, and it is sent only to OpenAI. Removing it asks you to agree again before speech uses another key.",
                  )
                : tx(
                    "Saved while the model was OpenAI and kept in this Mac's secret store. It is not used now, but OpenAI speech would use it if no other OpenAI key is saved. Remove it if you no longer need it.",
                  )
            }
            hasKey
            removeOnly
            disabled={busy}
            // Only the key this window saw: another window may have made the slot active since.
            onSave={(apiKey) => save({ apiKey, expectedVersion: config.version })}
          />
        ) : null}

        <TextRow
          id="live-agent-cap"
          title={tx("Spend cap per session")}
          description={
            (status === null
              ? tx("In US dollars, from {min} to {max}. A session stops when it is reached.", {
                  min: usd.format(LIVE_AGENT_CAP_USD.min),
                  max: usd.format(LIVE_AGENT_CAP_USD.max),
                })
              : tx("{spent} of {cap} spent. A session stops when it reaches the cap.", {
                  spent: usd.format(status.spentUsd),
                  cap: usd.format(status.capUsd),
                })) +
            (speech === "openai-realtime"
              ? " " + tx("OpenAI transcription is billed separately.")
              : speech === "openai-live"
                ? " " + tx("GPT-Live voice time counts toward it.")
                : "")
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
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{tx("Shortcut")}</summary>
        <TextRow
          id="live-agent-shortcut"
          fieldRef={shortcutField}
          title={tx("Shortcut")}
          description={
            config.shortcutTaken ? (
              <span role="alert" className="text-error-foreground">
                {errorText("shortcut_taken")}
              </span>
            ) : (
              tx("Starts {name} from any app. The default is Control+Option+H.", {
                name: LIVE_AGENT_NAME,
              })
            )
          }
          key={config.shortcut}
          saved={config.shortcut}
          mono
          disabled={busy}
          valid={(value) => parseConfigPatch({ shortcut: value }) !== null}
          onSave={(shortcut) => save({ shortcut })}
        />
        <Button
          variant="link"
          size="sm"
          className="mx-4 mb-2"
          disabled={busy}
          onClick={() => {
            shortcutField.current?.focus();
            shortcutField.current?.select();
          }}
        >
          {tx("Change")}
        </Button>
      </details>
      <details>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          {tx("More options")}
        </summary>
        <SettingsRow
          id="live-agent-heard"
          title={tx("Show what {name} heard", { name: LIVE_AGENT_NAME })}
          description={tx(
            "On by default. When off, the bar, the bubble and the practice check show only {name}'s replies, not your words. It changes only what shows on this Mac, for every speech choice.",
            { name: LIVE_AGENT_NAME },
          )}
          control={
            <Switch
              checked={showsHeard(config)}
              disabled={busy}
              aria-label={tx("Show what {name} heard", { name: LIVE_AGENT_NAME })}
              onCheckedChange={(showHeard) => void save({ showHeard })}
            />
          }
        />
        <SettingsRow
          id="live-agent-recordings"
          title={tx("Show {name} in screen recordings", { name: LIVE_AGENT_NAME })}
          description={tx(
            "Off by default. When on, the pill, labels and your request text are visible to screen recordings and screen sharing.",
          )}
          control={
            <Switch
              checked={showsInRecordings(config)}
              disabled={busy}
              aria-label={tx("Show {name} in screen recordings", { name: LIVE_AGENT_NAME })}
              onCheckedChange={(showInRecordings) => void save({ showInRecordings })}
            />
          }
        />
        <LiveAgentTextWindowRows config={config} busy={busy} save={save} />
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

          {bridge.shareableApps ? (
            <SettingsRow
              id="live-agent-share"
              title={tx("What {name} sees", { name: LIVE_AGENT_NAME })}
              literal
              description={tx(
                "The whole screen, or only the windows of one app you choose. A new choice asks you to agree again before the next start.",
              )}
              control={
                <SharePicker
                  bridge={bridge}
                  share={config.share}
                  busy={busy || choosingClaude || !!claude}
                  // The same save as setup: the server ends the old agreement for a new choice.
                  choose={(share) => void save({ share, expectedVersion: config.version })}
                />
              }
            />
          ) : null}

          <ConsentRow
            share={config.share}
            recipients={recipients}
            consented={consented}
            changed={config.consent !== null && !consented}
            outdated={
              config.consent !== null &&
              config.consent.version !== LIVE_AGENT_CONSENT_VERSION &&
              recipients.length > 0 &&
              consentCovers(
                {
                  ...config,
                  consent: {
                    ...config.consent,
                    version: LIVE_AGENT_CONSENT_VERSION,
                    share: config.consent.share ?? config.share,
                  },
                },
                recipients,
                audio,
              )
            }
            checks={config.decider !== "off"}
            modelChanged={modelChanged && !consented}
            speechChanged={speechChanged && !consented}
            speech={speech}
            audio={audio}
            speechKeyNote={speechKeySource(config, tx)}
            statusRead={status !== null}
            disabled={busy || choosingClaude || !!claude}
            onRetry={() => void refreshStatus()}
            onAgree={(audio) => {
              setSpeechChanged(false);
              // The agreement names what this page shows as shared; a save in between refuses it.
              void save({
                expectedVersion: config.version,
                consent: {
                  recipients: [...recipients],
                  version: LIVE_AGENT_CONSENT_VERSION,
                  share: config.share,
                  ...(audio.length > 0 ? { audio: [...audio] } : {}),
                },
              });
            }}
          />

          <SettingsRow
            id="live-agent-start"
            title={tx("Start {name}", { name: LIVE_AGENT_NAME })}
            literal
            description={
              <span className="grid gap-1">
                {checkingVoice ? (
                  <span>{tx("Click Stop to finish voice practice before starting.")}</span>
                ) : null}
                {blockingReason !== undefined ? (
                  <span>
                    {statusReasonText(
                      blockingReason,
                      status?.decider ?? config.decider,
                      tx,
                      config.provider,
                    )}
                  </span>
                ) : null}
                {error !== null ? <span className="text-error-foreground">{error}</span> : null}
                {notice !== null ? <span role="status">{notice}</span> : null}
                {!checkingVoice &&
                error === null &&
                notice === null &&
                blockingReason === undefined ? (
                  <span className="inline-flex items-center gap-1">
                    {tx("Esc twice or Stop ends a session at once.")}
                    <InfoTip label={tx("About {topic}", { topic: tx("Stop") })}>
                      {tx(
                        "Click Stop on the floating bar. Esc twice works in any app. Moving the pointer only pauses.",
                      )}
                    </InfoTip>
                  </span>
                ) : null}
              </span>
            }
            control={
              <Button
                size="sm"
                disabled={
                  busy ||
                  checkingVoice ||
                  choosingClaude ||
                  !!claude ||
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
  return (
    <span className="inline-flex items-center gap-3 rounded-full border border-border/60 bg-card px-4 py-2 shadow-sm">
      <AskPersiMark small className="size-7" />
      <JarvisSpeechWave />
    </span>
  );
}

const VOICE_ACCESS = ["microphone", "speech"] as const;

function hasVoiceAccess(report: LiveAgentPermissionReport): boolean {
  return VOICE_ACCESS.every((name) => voiceGrantMet(report.permissions[name]));
}

function VoiceIntroduction(props: {
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly shortcut: string;
  readonly practice: "idle" | "access" | "opened";
  readonly report: LiveAgentPermissionReport | null;
  /** OpenAI speech hears requests; Apple speech is only its backup and this practice's ear. */
  readonly speechBackup?: boolean;
  readonly onTry: () => void;
  readonly onPermission: (name: LiveAgentPermissionName, action: "request" | "openPane") => void;
}) {
  const tx = useTx();
  const [example, setExample] = useState(0);
  const lessons = [
    [tx("Can you hear me?"), tx("Listen for a spoken reply and check the words in the bar.")],
    [tx("What can you do?"), tx("Hear what it can do for you.")],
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
      ? VOICE_ACCESS.filter((name) => !voiceGrantMet(props.report?.permissions[name]))
      : [];
  const sample = tx("Open Persi releases on GitHub in a new tab.");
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
        {[tx("Sound"), tx("Help"), tx("Size"), tx("Stop")].map((label, i) => (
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
          {props.speechBackup && missing.includes("speech") && (
            <p data-speech-backup="" className="text-muted-foreground">
              {tx(
                "This practice listens with Apple speech on this Mac. OpenAI speech hears your requests without it; Apple speech is only its backup.",
              )}
            </p>
          )}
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
              "Click the mic on the floating bar and say the phrase. Click Stop to finish. You can change settings below while you practice.",
            )
          : tx(
              "Practice runs on this Mac with sample answers. It cannot see your screen, control apps or test an OpenAI key.",
            )}
      </p>
      {props.enabled ? (
        <p className="mt-4 border-t border-border/50 pt-3 text-sm">
          {tx("After setup, press {shortcut} to type or, with voice access, say one request.", {
            shortcut: props.shortcut.replace("Alt", "Option"),
          })}{" "}
          <span className="font-medium">{tx("Try “{sample}”", { sample })}</span>
        </p>
      ) : null}
    </div>
  );
}

export function ChoiceRow<Value extends string>(props: {
  readonly id: string;
  readonly title: string;
  readonly titleInfo?: ReactNode;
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
  const blocked = new Set(props.options.filter((o) => o.disabled === true).map((o) => o.value));
  return (
    <SettingsRow
      id={props.id}
      title={props.title}
      literal
      description={props.description}
      {...(props.titleInfo ? { titleInfo: props.titleInfo } : {})}
    >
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
                <span className="text-sm font-medium">{option.label}</span>
                <span className="text-xs text-muted-foreground">{option.hint}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </div>
    </SettingsRow>
  );
}

function TextRow(props: {
  readonly fieldRef?: React.RefObject<HTMLInputElement | null>;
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
          {...(props.fieldRef ? { ref: props.fieldRef } : {})}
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

/**
 * Which key the OpenAI Decisions checks use with this config, in one sentence. `paysForSpeech`:
 * OpenAI speech is chosen and this slot's key pays for it (M3-06).
 */
export function decisionsKeySource(
  config: Pick<LiveAgentConfig, "decider" | "provider" | "hasKey" | "hasDecisionsKey">,
  tx: ReturnType<typeof useTx>,
  paysForSpeech = false,
): string {
  const own = config.hasDecisionsKey === true;
  if (config.decider !== "openai-decisions")
    return own
      ? paysForSpeech
        ? tx("Checks do not use it: they are not set to OpenAI Decisions. OpenAI speech uses it.")
        : tx(
            "Not used now: checks are not set to OpenAI Decisions. Remove it if you no longer need it.",
          )
      : tx("Not used now.");
  if (own)
    return paysForSpeech
      ? tx("Checks and OpenAI speech use this key.")
      : config.provider === "openai"
        ? tx("Checks use this key, not the model's key.")
        : tx("Checks use this key.");
  return config.provider === "openai" && config.hasKey
    ? tx("Checks use the model's OpenAI key.")
    : tx("No key for checks yet.");
}

export function KeyRow(props: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly hasKey: boolean;
  readonly emptyLabel?: string | undefined;
  /** A key this slot can no longer take a new value for: it can only be removed. */
  readonly removeOnly?: boolean;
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
            {props.hasKey ? tx("Saved") : (props.emptyLabel ?? tx("No key saved"))}
          </span>
          {props.removeOnly ? null : (
            <Button
              size="xs"
              variant="outline"
              disabled={props.disabled}
              onClick={() => setEditing(true)}
            >
              {props.hasKey ? tx("Replace") : tx("Add key")}
            </Button>
          )}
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
      description={
        report?.permissions.speech === "notRequired"
          ? tx(
              "Allow control and screen recording so Persi can see and act. On older Macs, control is called Accessibility. Microphone is only needed for voice.",
            )
          : tx(
              "Allow control and screen recording so Persi can see and act. On older Macs, control is called Accessibility. Microphone and Speech Recognition are only needed for voice.",
            )
      }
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
            // The local speech model needs no Speech Recognition grant: no row asks for it.
            if (name === "speech" && state === "notRequired") return null;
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
                  {voice ? " · " + tx("Optional for voice") : ""}
                </span>
                {props.canAct && !met ? (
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
    </SettingsRow>
  );
}

export function ConsentRow(props: {
  readonly share?: LiveAgentConfig["share"];
  readonly recipients: readonly string[];
  readonly consented: boolean;
  readonly changed: boolean;
  /** Only the consent wording changed since the person agreed: the recipients are the same. */
  readonly outdated?: boolean;
  /** A safety check runs, and gets a short text of each action. */
  readonly checks?: boolean;
  /** The plan's model changed here, which cleared consent. */
  readonly modelChanged?: boolean;
  /** The speech choice changed here, which cleared consent. */
  readonly speechChanged?: boolean;
  /** Where speech becomes text: OpenAI speech adds microphone audio to what is sent. */
  readonly speech: LiveAgentSpeechBackend;
  /** Who receives microphone audio for this choice (`speechAudioRecipients`). */
  readonly audio: readonly string[];
  readonly speechKeyNote?: string;
  readonly statusRead: boolean;
  readonly disabled: boolean;
  readonly onRetry: () => void;
  /** `audio`: who receives microphone audio, as the text shown here named them. */
  readonly onAgree: (audio: readonly string[]) => void;
}) {
  const tx = useTx();
  return (
    <SettingsRow
      id="live-agent-consent"
      title={
        props.speech === "openai-live"
          ? tx("Who receives your screen, audio and replies")
          : props.speech === "openai-realtime" || props.speech === "chatgpt-voice"
            ? tx("Who receives your screen and audio")
            : tx("Who receives your screen")
      }
      literal
      description={
        // The same list the setup summary shows (`HandsWelcome.tsx`): consent covers all of it.
        modelShareText(props.share, tx) +
        (props.checks
          ? " " + tx("Checks get the request, action, target and app as text only.")
          : "") +
        " " +
        (props.speech === "openai-live"
          ? [
              liveVoiceConsent(tx),
              tx("Persi's own windows and password fields are never sent."),
              liveVoiceBilling(tx),
              props.speechKeyNote,
            ]
              .filter(Boolean)
              .join(" ")
          : props.speech === "chatgpt-voice"
            ? // Paid by the ChatGPT plan through Codex: no key, so no key note.
              [
                planVoiceConsent(tx),
                tx("Persi's own windows and password fields are never sent."),
                planVoiceBilling(tx),
              ].join(" ")
            : props.speech === "openai-realtime"
              ? [
                  tx(
                    "The microphone audio of each spoken request goes to OpenAI for speech to text. Persi's own windows and password fields are never sent.",
                  ),
                  speechBilling(tx),
                  tx("Your ChatGPT subscription does not cover transcription."),
                  props.speechKeyNote,
                ]
                  .filter(Boolean)
                  .join(" ")
              : tx("Audio, Persi's own windows and password fields are never sent."))
      }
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
                  {props.speechChanged
                    ? tx("Your speech settings changed. Review them and agree again.")
                    : props.modelChanged
                      ? tx("You chose another model. Agree again before the next start.")
                      : props.outdated
                        ? tx(
                            "The text about what is sent was updated. Agree again before the next start.",
                          )
                        : props.changed
                          ? tx(
                              "Who receives your screen changed. Agree again before the next start.",
                            )
                          : tx("Agree before the first start.")}
                </p>
                <Button
                  size="xs"
                  disabled={props.disabled || props.recipients.length === 0}
                  // The agreement names the audio recipients the text above named.
                  onClick={() => props.onAgree(props.audio)}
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
