import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_VISION_MODELS,
  consentCovers,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentPermissionReport,
  type LiveAgentPermissionName,
  type LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  MicIcon,
  MonitorIcon,
  MousePointer2Icon,
  SettingsIcon,
  KeyboardIcon,
  AudioLinesIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isThisMachineTarget } from "../../connection/desktopLocal";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useTx } from "../../i18n";
import { canHostVoiceCall } from "../../studio/voiceCallSupport";
import { usePrimaryEnvironment } from "../../state/environments";
import { VoiceSettings } from "../studio/VoiceSettings";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { HandsArtwork, macShortcut } from "./HandsArtwork";
import { statusReasonText } from "./LiveAgentSettings";
import {
  readLiveAgentBridge,
  liveAgentErrorText,
  type HandsBridge,
  useVoicePractice,
} from "./liveAgentBridge";
import { handsSettingsLocation } from "./settingsScopeNavigation";

type Page = "welcome" | "access" | "voice" | "model" | "shortcut" | "review";
type Setup = { config: LiveAgentConfig; status: LiveAgentStatus };
const descriptions = {
  accessibility: [
    "Device Control and Data Access",
    "Allow clicks and typing in Act mode.",
    MousePointer2Icon,
  ],
  screen: ["Screen Recording", "Let Persi see the screen while helping you.", MonitorIcon],
  inputMonitoring: [
    "Input Monitoring",
    "Pause when you take over and stop on double Esc.",
    KeyboardIcon,
  ],
  microphone: ["Microphone", "Listen when you click the mic.", MicIcon],
  speech: ["Speech Recognition", "Turn speech into words on this Mac.", AudioLinesIcon],
} as const;

export default function HandsWelcome({ onClose }: { onClose: () => void }) {
  const primary = usePrimaryEnvironment();
  const bridge = readLiveAgentBridge();
  const navigate = useNavigate();
  const tx = useTx();
  const local =
    primary?.entry.target._tag === "PrimaryConnectionTarget" && isThisMachineTarget(primary.entry);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        bottomStickOnMobile={false}
        className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto bg-popover p-0 [&_[data-slot=dialog-close]]:bg-popover/90"
      >
        {bridge && local ? (
          <HandsSteps
            bridge={bridge}
            onClose={onClose}
            advanced={() => {
              onClose();
              void navigate(handsSettingsLocation(primary.environmentId));
            }}
          />
        ) : (
          <div className="space-y-2 p-7">
            <DialogTitle>{LIVE_AGENT_NAME}</DialogTitle>
            <DialogDescription>{tx("Open Persi on the Mac you want to use.")}</DialogDescription>
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
}

export function HandsSteps({
  bridge,
  onClose,
  advanced,
}: {
  bridge: HandsBridge;
  onClose: () => void;
  advanced: () => void;
}) {
  const tx = useTx();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [report, setReport] = useState<LiveAgentPermissionReport | null>(null);
  const [page, setPage] = useState<Page>("welcome");
  const [found, setFound] = useState(false);
  const [voiceOnly, setVoiceOnly] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [practice, setPractice] = useState<"preparing" | "ready" | null>(null);
  const voicePractice = useVoicePractice(bridge);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const conflict = conflicts.at(-1);
  const canEditVoice = !!window.desktopBridge?.synthesizeVoice && canHostVoiceCall();
  const [tested, setTested] = useState(false);
  const [pendingPane, setPendingPane] = useState<LiveAgentPermissionName | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<readonly string[] | null>(null);
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const voice = usePrimarySettings((settings) => settings.voice);
  const paid =
    voice.provider === "elevenlabs" && !!voice.elevenLabsApiKey && !!voice.elevenLabsVoiceId;
  const lock = useRef(false);
  const active = useRef(true);
  const host = window.desktopBridge?.getAppBranding?.()?.displayName ?? "Persi";
  const config = setup?.config;
  const status = setup?.status;
  const selected = LIVE_AGENT_VISION_MODELS.find((p) => p.value === model);
  const consent = !!setup && consentCovers(setup.config, setup.status.recipients);
  const missingVoice = (["microphone", "speech"] as const).filter(
    (name) => report?.permissions[name] !== "granted",
  );
  const ready = !!status && (status.ready || status.reason === "consent_required");
  const fail = (code: string) => setError(liveAgentErrorText(code, tx));
  // A single owner for probes and practice. A focus change while a mic or a
  // permission sheet is up must never launch a second helper.
  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch {
      if (active.current) fail("unavailable");
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  function go(next: Page) {
    setVoiceOpen(false);
    setError("");
    setKey("");
    setPendingPane(null);
    setPage(next);
  }
  async function read(patch?: LiveAgentConfigPatch) {
    const saved = patch ? await bridge.saveConfig(patch) : await bridge.getConfig();
    if (!active.current) return;
    if (!saved.ok) {
      if (saved.error === "shortcut_taken" && patch?.enabled) {
        const chord = patch.shortcut ?? config?.shortcut ?? "";
        setConflicts((previous) => [...previous.filter((item) => item !== chord), chord]);
        return;
      }
      fail(saved.error);
      return;
    }
    const result = await bridge.status();
    if (!active.current) return;
    if (!result.ok) {
      fail(result.error);
      return;
    }
    const next = { config: saved.value, status: result.value };
    setSetup(next);
    setConflicts([]);
    if (!patch || patch.model !== undefined) setModel(next.config.model);
    return next;
  }
  async function refresh() {
    const result = await bridge.permissions();
    if (!active.current) return;
    if (result.ok) {
      setReport(result.value);
      return result.value;
    }
    setReport(null);
    fail(result.error);
  }
  useLayoutEffect(() => {
    active.current = true;
    void run(async () => {
      await read();
    });
    return () => {
      active.current = false;
    };
  }, [bridge]);
  useEffect(() => {
    if (page !== "access" && page !== "voice") return;
    if (voiceOpen) return;
    const check = () =>
      void run(async () => {
        await refresh();
      });
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [bridge, page, voiceOpen]);
  async function begin(only: boolean, shortcut?: string) {
    setVoiceOnly(only);
    if (
      !only &&
      !config?.enabled &&
      !(await read({ enabled: true, ...(shortcut ? { shortcut } : {}) }))
    )
      return;
    if (!active.current) return;
    go(only ? "voice" : "access");
    await refresh();
  }
  async function allow(name: LiveAgentPermissionName, reveal = false) {
    if (!bridge.permissionAction) return fail("unavailable");
    const mic = name === "speech" || name === "microphone";
    const action = reveal
      ? "reveal"
      : mic && report?.permissions[name] === "missing"
        ? "request"
        : "openPane";
    setPendingPane(null);
    const result = await bridge.permissionAction(name, action);
    if (!active.current) return;
    if (!result.ok) return fail(result.error);
    if (action === "openPane" || reveal) setPendingPane(name);
    setReport(result.value);
    if (action === "openPane" && document.hasFocus()) await refresh();
  }
  async function rehearse(action: "voiceCheck" | "elevenLabsCheck" | "rehearsalCheck") {
    const cloud = action === "elevenLabsCheck";
    if (!bridge.permissionAction) return fail("unavailable");
    if (missingVoice.length > 0 || (cloud && !paid)) return;
    if (!bridge.cancelVoiceCheck || !globalThis.crypto?.getRandomValues) {
      setError(tx("Quit and reopen the app to try the new voice check."));
      return;
    }
    setPractice("preparing");
    setTested(false);
    try {
      const result = await voicePractice.start(action, () => setPractice("ready"));
      if (!active.current || !result) return;
      if (!result.ok) {
        if (cloud && result.error === "unavailable") {
          // Access can change after the wizard's last check. Show the rows
          // for revoked permissions before suggesting a provider issue.
          const latest = await refresh();
          if (
            !latest ||
            latest.permissions.microphone !== "granted" ||
            latest.permissions.speech !== "granted"
          )
            return;
          setError(
            tx(
              "ElevenLabs could not play the sample. Check your voice, key and usage, or try the Mac voice.",
            ),
          );
        } else fail(result.error);
        return;
      }
      setTested(true);
      await refresh(); // the practice report describes Guide, even for an Act setup
    } finally {
      if (active.current) setPractice(null);
    }
  }
  async function checkModels() {
    if (!bridge.visionModels || !config) return;
    setModels(null);
    const current = key.trim() ? await read({ apiKey: key.trim() }) : setup;
    if (!active.current) return;
    setKey("");
    if (!current?.config.hasKey) return;
    const result = await bridge.visionModels(current.config.version);
    if (!active.current) return;
    if (!result.ok) {
      if (result.error === "busy" || result.error === "not_configured") {
        if (await read()) setError(tx("Setup changed. Check your models again."));
        return;
      }
      fail(result.error);
      return;
    }
    setModels(result.value);
    if (!result.value.includes(model)) setModel(result.value.length === 1 ? result.value[0]! : "");
  }
  async function choose() {
    if (!config || !selected || !models?.includes(selected.value)) return;
    const fresh = await bridge.getConfig();
    if (!active.current) return;
    if (!fresh.ok) return fail(fresh.error);
    if (fresh.value.version !== config.version) {
      setModels(null);
      if (await read()) setError(tx("Setup changed. Check your models again."));
      return;
    }
    const next = await read({ model: selected.value, prices: selected.prices });
    if (!next) return;
    if (next.status.ready || next.status.reason === "consent_required") go("review");
    else if (next.status.reason)
      setError(statusReasonText(next.status.reason, next.config.decider, tx));
  }
  async function launch() {
    if (!setup || !ready || !report?.ready || !status?.recipients.length) return;
    const current = await bridge.getConfig();
    if (!active.current) return;
    if (!current.ok) return fail(current.error);
    if (current.value.version !== setup.config.version) {
      setModels(null);
      go("welcome");
      if (await read()) setError(tx("Setup changed. Review the new choices before starting."));
      return;
    }
    if (!consent) {
      const saved = await read({
        consent: { recipients: [...status.recipients], version: LIVE_AGENT_CONSENT_VERSION },
      });
      if (!saved?.status.ready) {
        if (saved?.status.reason)
          setError(statusReasonText(saved.status.reason, saved.config.decider, tx));
        else if (saved) fail("unavailable");
        return;
      }
    }
    if (!active.current) return;
    const result = await bridge.start();
    if (!active.current) return;
    if (result.ok) onClose();
    else fail(result.error);
  }
  function row(name: LiveAgentPermissionName) {
    const [title, hint, Icon] = descriptions[name];
    const state = report?.permissions[name];
    const granted = state === "granted";
    const canDrag = name === "accessibility" || name === "screen";
    const pane = pendingPane === name && !granted;
    return (
      <div key={name} className="rounded-xl border bg-background/80 p-4 text-left shadow-xs">
        <div className="flex items-center gap-3">
          <Icon aria-hidden className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">{tx(title)}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {state === "relaunch"
                ? tx("Quit and reopen {host} to apply this change.", { host })
                : state === "restricted"
                  ? tx("Restricted by this Mac’s administrator.")
                  : tx(hint)}
            </p>
          </div>
          {granted ? (
            <span className="flex items-center gap-1 text-xs text-primary">
              <CheckCircle2Icon className="size-4" />
              {tx("Allowed")}
            </span>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !state || state === "restricted" || state === "relaunch"}
              onClick={() => void run(() => allow(name))}
            >
              {state === "denied" || pane ? tx("Open list") : tx("Allow")}
            </Button>
          )}
        </div>
        {pane && (
          <div className="mt-3 border-t pt-3 text-xs text-muted-foreground">
            {canDrag
              ? tx("Drag {host} from the card into the macOS list, then switch it on.", { host })
              : tx("Turn on {host} in System Settings.", { host })}
            {(canDrag || name === "inputMonitoring") && (
              <Button
                size="sm"
                variant="link"
                disabled={busy}
                onClick={() => void run(() => allow(name, true))}
              >
                {tx("Show in Finder")}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }
  const checkAgain = (
    <Button
      disabled={busy}
      variant="outline"
      onClick={() =>
        void run(async () => {
          await refresh();
        })
      }
    >
      {busy ? tx("Checking…") : tx("Check again")}
    </Button>
  );
  const titles = {
    welcome: tx("Welcome to {name}", { name: LIVE_AGENT_NAME }),
    access: tx("Allow access on this Mac"),
    voice:
      practice === "preparing"
        ? tx("Preparing your voice check…")
        : practice
          ? tx("Click the mic in the floating bar")
          : tx("Try your voice"),
    model: tx("Choose a vision model"),
    review: tx("Ready to help on this Mac"),
    shortcut: tx("Your shortcut is {keys}", { keys: macShortcut(config?.shortcut ?? "") }),
  };
  const copy = {
    welcome: tx(
      "Ask Persi to show you where to click or do it for you. Try the sample calendar without touching your apps.",
    ),
    access: tx("Choose how Persi can help. Allow access for {host} in the list that opens.", {
      host,
    }),
    voice:
      practice === "preparing"
        ? tx("The floating bar will appear when the sample is ready.")
        : practice
          ? tx("Ask “Can you hear me?” Click the square to finish.")
          : !report
            ? tx(
                "Check microphone and speech recognition access to try voice. Your mic stays off during this check.",
              )
            : tx(
                "Ask “Can you hear me?” Your mic opens only when you click it. Practice can’t see your screen or control apps.",
              ),
    model: tx(
      "Persi uses this model to understand your screen. Checking availability sends no screen or prompt.",
    ),
    review:
      config?.mode === "act"
        ? tx(
            "Act can click and type for you. Move the pointer to pause, or press Esc twice to stop.",
          )
        : tx("Start in {mode}. Press Esc twice to stop.", {
            mode: config?.mode === "guide" ? "Guide" : "Dry run",
          }),
    shortcut: tx(
      "After setup, press it in the app you want help with. Move the pointer to pause. Press Esc twice to stop.",
    ),
  };
  const artwork = page === "welcome" || page === "voice" || page === "shortcut";
  const goFromVoice = () => {
    if (voiceOnly) {
      onClose();
      return;
    }
    go(report?.ready ? (ready ? "review" : "model") : "access");
  };
  return (
    <>
      {artwork ? (
        <HandsArtwork kind={page} found={found} shortcut={config?.shortcut ?? ""} />
      ) : (
        <div className="mx-auto mt-10 grid size-14 place-items-center rounded-dialog bg-primary/10 text-primary">
          {page === "access" ? (
            <SettingsIcon className="size-8" />
          ) : (
            <MonitorIcon className="size-8" />
          )}
        </div>
      )}
      <div
        className="flex flex-col items-center gap-2 px-6 pt-6 text-center sm:px-10"
        aria-live="polite"
      >
        <DialogTitle className="text-2xl font-semibold tracking-tight">{titles[page]}</DialogTitle>
        <DialogDescription className="max-w-sm text-sm text-muted-foreground">
          {copy[page]}
        </DialogDescription>
        {page === "welcome" && (
          <Button variant="link" aria-pressed={found} onClick={() => setFound(!found)}>
            {found ? tx("Reset sample") : tx("Find 30 minutes")}
          </Button>
        )}
        {page === "welcome" && conflict !== undefined && (
          <div className="mt-2 w-full rounded-xl bg-muted p-3 text-sm">
            {!error && (
              <p role="alert">
                {tx("{shortcut} is taken. Choose another shortcut to enable Hands.", {
                  shortcut: macShortcut(conflict),
                })}
              </p>
            )}
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {["Control+Alt+H", "Control+Alt+K", "Control+Alt+J"]
                .filter(
                  (shortcut) => !conflicts.includes(shortcut) && shortcut !== config?.shortcut,
                )
                .map((shortcut) => (
                  <Button
                    key={shortcut}
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(() => begin(false, shortcut))}
                  >
                    {macShortcut(shortcut)}
                  </Button>
                ))}
              <Button variant="link" disabled={busy} onClick={advanced}>
                {tx("More shortcuts")}
              </Button>
            </div>
          </div>
        )}
        {page === "access" && config && (
          <>
            <div role="group" aria-label={tx("Mode")} className="my-2 flex gap-2">
              {(["guide", "act", "dry-run"] as const).map((mode) => (
                <Button
                  key={mode}
                  disabled={busy}
                  aria-pressed={mode === config.mode}
                  variant={mode === config.mode ? "default" : "outline"}
                  onClick={() =>
                    void run(async () => {
                      if (mode === config.mode) return;
                      if (await read({ mode })) {
                        setPendingPane(null);
                        setReport(null);
                        await refresh();
                      }
                    })
                  }
                >
                  {mode === "guide" ? tx("Guide") : mode === "act" ? tx("Act") : tx("Dry run")}
                </Button>
              ))}
            </div>
            <p className="mb-2 text-xs text-muted-foreground">
              {config.mode === "guide"
                ? tx("Persi points to controls. You make every click.")
                : config.mode === "act"
                  ? tx("Persi can click and type for you after you ask.")
                  : tx("Persi previews actions without clicking or typing.")}
            </p>
            <div className="grid w-full gap-2">
              {report?.required
                .filter(
                  (name) =>
                    name !== "inputMonitoring" ||
                    config.mode === "guide" ||
                    report.permissions.accessibility === "granted",
                )
                .map(row)}
            </div>
          </>
        )}
        {page === "voice" && !practice && (
          <>
            {!report ? (
              checkAgain
            ) : missingVoice.length > 0 ? (
              <div className="mt-2 grid w-full gap-2">{missingVoice.map(row)}</div>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  {report?.hasRehearsal && (
                    <Button
                      disabled={busy}
                      onClick={() => void run(() => rehearse("rehearsalCheck"))}
                    >
                      {tx("Try ElevenLabs demo")}
                    </Button>
                  )}
                  {paid && (
                    <Button
                      variant={report?.hasRehearsal ? "outline" : "default"}
                      disabled={busy}
                      onClick={() => void run(() => rehearse("elevenLabsCheck"))}
                    >
                      {tx("Try ElevenLabs")}
                    </Button>
                  )}
                  <Button
                    variant={paid || report?.hasRehearsal ? "outline" : "default"}
                    disabled={busy}
                    onClick={() => void run(() => rehearse("voiceCheck"))}
                  >
                    {tx("Try Mac voice")}
                  </Button>
                </div>
                {report?.hasRehearsal && (
                  <p className="text-xs text-muted-foreground">
                    {tx("The demo plays a saved ElevenLabs reply offline. Repeat it for free.")}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {paid
                    ? tx(
                        "ElevenLabs receives one sample sentence. Voice credits apply. Your audio stays on this Mac.",
                      )
                    : report?.hasRehearsal
                      ? null
                      : canEditVoice
                        ? tx("The Mac voice is free. Connect ElevenLabs to try your saved voice.")
                        : tx("The Mac voice is free.")}
                </p>
              </>
            )}
            {canEditVoice && (
              <Button variant="link" size="sm" disabled={busy} onClick={() => setVoiceOpen(true)}>
                {paid ? tx("Change ElevenLabs voice") : tx("Connect ElevenLabs")}
              </Button>
            )}
            {canEditVoice && voiceOpen && (
              <VoiceSettings controlledOpen onControlledOpenChange={setVoiceOpen} />
            )}
          </>
        )}
        {page === "model" && config && (
          <div className="mt-3 grid w-full gap-3 text-left text-sm">
            {config.provider === "openai" && (
              <>
                {(!config.hasKey || models?.length === 0 || error) && (
                  <Input
                    disabled={busy}
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    aria-label={tx("OpenAI API key")}
                    placeholder={tx("OpenAI API key")}
                  />
                )}
                <Button
                  variant="outline"
                  disabled={busy || (!config.hasKey && !key.trim()) || !bridge.visionModels}
                  onClick={() => void run(checkModels)}
                >
                  {key.trim() ? tx("Save key and check models") : tx("Check available models")}
                </Button>
                {models?.length === 0 && (
                  <p>{tx("No supported vision models were listed for this key.")}</p>
                )}
                {LIVE_AGENT_VISION_MODELS.filter((p) => models?.includes(p.value)).map((p) => (
                  <Button
                    key={p.value}
                    variant="outline"
                    className="h-auto justify-between whitespace-normal py-2 text-left aria-pressed:border-primary aria-pressed:bg-primary/10 sm:h-auto"
                    aria-pressed={p.value === model}
                    disabled={busy}
                    onClick={() => setModel(p.value)}
                  >
                    <span>
                      {p.label}
                      <span className="block text-xs font-normal">{tx(p.hint)}</span>
                    </span>
                    <span className="text-xs">
                      {tx("${input} in · ${output} out", {
                        input: p.prices.inputPerM,
                        output: p.prices.outputPerM,
                      })}
                    </span>
                  </Button>
                ))}
                <div className="text-xs text-muted-foreground">
                  {tx(
                    "OpenAI bills API usage per million tokens at the rates shown. Your session cap is ${cap}.",
                    { cap: config.capUsd },
                  )}
                </div>
              </>
            )}
            {status?.reason &&
              (config.provider !== "openai" ||
                !["no_model", "no_key", "no_price"].includes(status.reason)) && (
                <p>{statusReasonText(status.reason, config.decider, tx)}</p>
              )}
            <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
              {tx(
                "ChatGPT subscription access for screen tasks is unavailable in this build. Try voice without a key or use a compatible server.",
              )}
            </p>
            <Button variant="link" onClick={advanced} disabled={busy}>
              {config.provider === "openai-compatible"
                ? tx("Configure compatible server")
                : tx("Compatible server and advanced options")}
            </Button>
          </div>
        )}
        {page === "review" && config && status && (
          <div className="mt-2 rounded-lg bg-muted p-3 text-left text-sm">
            <p className="font-medium">
              {config.model} · {status.recipients.join(", ")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tx(
                "The planner receives your screen, request and control names. Risk checks receive the proposed action, target and request. Audio stays on this Mac. Live replies use the Mac voice.",
              )}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive-foreground">
            {error}
          </p>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 p-5 pt-7">
        {page === "welcome" ? (
          <Button variant="outline" disabled={busy} onClick={() => void run(() => begin(true))}>
            {tx("Just try voice")}
          </Button>
        ) : (
          <Button
            disabled={busy}
            variant="outline"
            onClick={() =>
              go(
                page === "access" || voiceOnly
                  ? "welcome"
                  : page === "shortcut"
                    ? "access"
                    : page === "voice"
                      ? "shortcut"
                      : page === "review" && models
                        ? "model"
                        : "voice",
              )
            }
          >
            <ChevronLeftIcon />
            {tx("Back")}
          </Button>
        )}
        {page === "welcome" && (
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (!config) {
                  await read();
                  return;
                }
                await begin(false);
              })
            }
          >
            {!config && error ? tx("Retry") : config?.enabled ? tx("Continue") : tx("Enable Hands")}
          </Button>
        )}
        {page === "access" &&
          (report?.ready ? (
            <Button disabled={busy} onClick={() => go("shortcut")}>
              {tx("Continue")}
            </Button>
          ) : (
            checkAgain
          ))}
        {page === "shortcut" && (
          <Button disabled={busy} onClick={() => go("voice")}>
            {tx("Continue")}
          </Button>
        )}
        {page === "voice" && !practice && (
          <Button variant="outline" disabled={busy} onClick={goFromVoice}>
            {voiceOnly ? tx("Finish") : tested ? tx("Continue") : tx("Skip voice")}
          </Button>
        )}
        {page === "voice" && practice && (
          <Button
            variant="outline"
            onClick={() => {
              voicePractice.stop();
              setPractice(null);
            }}
          >
            {tx("Stop voice check")}
          </Button>
        )}
        {page === "model" && config?.provider === "openai" && (
          <Button disabled={busy || !models?.includes(model)} onClick={() => void run(choose)}>
            {tx("Continue")}
          </Button>
        )}
        {page === "review" && (
          <Button
            disabled={busy || !report?.ready || !status?.recipients.length}
            onClick={() => void run(launch)}
          >
            {consent ? tx("Start Hands") : tx("Agree and start")}
          </Button>
        )}
      </div>
    </>
  );
}
