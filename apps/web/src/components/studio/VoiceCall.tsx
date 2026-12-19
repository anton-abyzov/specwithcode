import {
  MicIcon,
  MicOffIcon,
  PhoneIcon,
  PhoneOffIcon,
  SquareIcon,
  XIcon,
  SettingsIcon,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  VoiceCallController,
  type VoiceCallState,
} from "@specweave-studio/client-runtime/voice-call";
import {
  WS_METHODS,
  type DesktopBridge,
  type DesktopVoiceReplyRecord,
  type DesktopVoiceStatus,
  type EnvironmentId,
  type VoiceSettings as VoiceSettingsValue,
} from "@specweave-studio/contracts";
import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";

import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { useAtomValue } from "@effect/atom-react";
import { primaryServerConfigAtom } from "../../state/server";
import { connectionAtomRuntime } from "../../connection/runtime";
import {
  useClientSettings,
  usePrimarySettings,
  useUpdateClientSettings,
} from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { CoordinatorReplyWaiter, type CoordinatorReplySnapshot } from "../../studio/voiceCallReply";
import { measureCallAudio, openCallMicrophone, playCallAudio } from "../../studio/voiceCallAudio";
import { canHostVoiceCall, isLinuxVoiceHost, voiceHostName } from "../../studio/voiceCallSupport";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Tip } from "./shell/Tip";
import { VoiceSettings } from "./VoiceSettings";
import { markVoiceCallLive } from "./dictationShortcut";

type VoiceBridge = Required<
  Pick<
    DesktopBridge,
    | "getVoiceStatus"
    | "requestVoiceAccess"
    | "setVoiceCallActive"
    | "transcribeVoice"
    | "synthesizeVoice"
    | "openMicrophoneSettings"
  >
> &
  Pick<
    DesktopBridge,
    "getSystemLocale" | "recordVoiceReply" | "onProjectCallStop" | "updateProjectCall"
  >;

function voiceBridge(): VoiceBridge | null {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  if (!bridge || !canHostVoiceCall(bridge)) return null;
  const {
    getVoiceStatus,
    requestVoiceAccess,
    setVoiceCallActive,
    transcribeVoice,
    synthesizeVoice,
    openMicrophoneSettings,
  } = bridge;
  if (
    !getVoiceStatus ||
    !requestVoiceAccess ||
    !setVoiceCallActive ||
    !transcribeVoice ||
    !synthesizeVoice ||
    !openMicrophoneSettings
  )
    return null;
  return bridge as VoiceBridge;
}

const synthesizeOnServer = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "voice:synthesize",
  tag: WS_METHODS.voiceSynthesize,
});

/**
 * Speaks a reply with the voice saved in the primary server's settings: the
 * server calls ElevenLabs with the key it keeps, or this Mac speaks it.
 */
type ReplyFailureCause = NonNullable<DesktopVoiceReplyRecord["error"]>;

/** The server's own ElevenLabs messages (apps/server/src/voice), each with its code. */
const ELEVENLABS_FAILURES: ReadonlyMap<string, ReplyFailureCause> = new Map([
  ["Could not read voice settings.", "settings-unreadable"],
  ["ElevenLabs is not selected in Voice settings.", "not-configured"],
  ["Add your ElevenLabs API key and voice ID in Voice settings.", "not-configured"],
  ["Enter a valid ElevenLabs voice ID.", "not-configured"],
  ["Your team's rules do not approve ElevenLabs for spoken replies.", "team-rules"],
  ["ElevenLabs access was refused. Check the API key and voice access.", "refused"],
  ["ElevenLabs is at its usage or request limit. Check your ElevenLabs account.", "limit"],
  ["The selected ElevenLabs voice was not found. Check the voice ID.", "voice-not-found"],
  ["ElevenLabs could not be reached. Check your connection and try again.", "unreachable"],
  ["Voice call ended.", "unreachable"],
  ["ElevenLabs returned an invalid audio response.", "interrupted"],
  ["ElevenLabs returned no audio.", "interrupted"],
  ["ElevenLabs audio was interrupted or too large. Try again.", "interrupted"],
]);

/**
 * The cause of a failed ElevenLabs reply as one fixed code, by exact match on
 * the server's messages, so no free text reaches the trace. Anything else is
 * "failed".
 */
export function elevenLabsFailureCause(failure: unknown): ReplyFailureCause {
  const detail = (failure as { readonly detail?: unknown } | null)?.detail;
  return (typeof detail === "string" && ELEVENLABS_FAILURES.get(detail)) || "failed";
}

async function speakReply(
  bridge: VoiceBridge,
  environmentId: EnvironmentId | null,
  voice: VoiceSettingsValue,
  text: string,
  language: string | undefined,
): Promise<Uint8Array> {
  // The language only labels the reply's trace span; it never picks the voice.
  const labelled = language ? { language } : {};
  if (voice.provider !== "elevenlabs") {
    return bridge.synthesizeVoice({
      text,
      voiceId: voice.localVoiceId,
      rate: voice.rate,
      ...labelled,
    });
  }
  if (environmentId === null) throw new Error("Voice settings are not available yet.");
  const started = performance.now();
  const result = await runAtomCommand(
    appAtomRegistry,
    synthesizeOnServer,
    { environmentId, input: { text, ...labelled } },
    { reportFailure: false, reportDefect: false },
  );
  const engineMs = performance.now() - started;
  const record = (fields: {
    audioMs?: number;
    peak?: number;
    outcome: "audio" | "error";
    error?: ReplyFailureCause;
  }) =>
    void bridge
      .recordVoiceReply?.({
        engine: "elevenlabs",
        ...labelled,
        characters: text.length,
        engineMs: Math.min(engineMs, 3_600_000),
        ...fields,
      })
      .catch(() => undefined);
  if (result._tag !== "Success") {
    const failure = squashAtomCommandFailure(result);
    // The server's own fixed messages; a provider's body never reaches here.
    record({ outcome: "error", error: elevenLabsFailureCause(failure) });
    throw failure;
  }
  const audio = Uint8Array.from(atob(result.value.audio), (char) => char.charCodeAt(0));
  // Measured off the reply's path, so playback never waits on the trace.
  void measureCallAudio(audio).then((measured) =>
    record(
      measured === "undecodable"
        ? { outcome: "error", error: "undecodable" }
        : {
            ...(measured === null
              ? {}
              : {
                  audioMs: Math.min(Math.round(measured.seconds * 1000), 3_600_000),
                  peak: measured.peak,
                }),
            outcome: "audio",
          },
    ),
  );
  return audio;
}

/**
 * Sends what the caller said to the coordinator and resolves with its answer,
 * read from the same conversation the page shows.
 */
export function useCoordinatorVoiceAsk(
  snapshot: CoordinatorReplySnapshot,
  send: (text: string) => Promise<void>,
): (text: string, signal: AbortSignal) => Promise<string | null> {
  const latest = useRef(snapshot);
  const sendRef = useRef(send);
  const waiters = useRef(new Set<(snapshot: CoordinatorReplySnapshot) => void>());
  useLayoutEffect(() => {
    latest.current = snapshot;
    sendRef.current = send;
  });
  useEffect(() => {
    // A waiter that settles removes itself; Set iteration tolerates that.
    for (const observe of waiters.current) observe(snapshot);
  }, [snapshot]);
  useEffect(() => {
    // A finished turn's answer can arrive without any further change to wait on.
    const timer = window.setInterval(() => {
      for (const observe of waiters.current) observe(latest.current);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return useCallback(async (text, signal) => {
    if (!latest.current.loaded) {
      // Without the conversation so far, any old reply would look like the answer.
      throw new Error(
        "The conversation with the coordinator is still loading. Try again in a moment.",
      );
    }
    const waiter = new CoordinatorReplyWaiter(latest.current, text);
    let stopWaiting = () => {};
    const answer = new Promise<string | null>((resolve, reject) => {
      const observe = (current: CoordinatorReplySnapshot) => {
        const outcome = waiter.observe(current, Date.now());
        if (outcome.kind === "pending") return;
        stopWaiting();
        if (outcome.kind === "failed") reject(new Error(outcome.message));
        else resolve(outcome.text);
      };
      const abort = () => {
        stopWaiting();
        reject(new DOMException("Call ended", "AbortError"));
      };
      stopWaiting = () => {
        waiters.current.delete(observe);
        signal.removeEventListener("abort", abort);
      };
      waiters.current.add(observe);
      signal.addEventListener("abort", abort, { once: true });
    });
    // A failed send rejects through here; the reply promise is then never awaited.
    answer.catch(() => undefined);
    try {
      await sendRef.current(text);
    } catch (error) {
      stopWaiting();
      throw error;
    }
    return answer;
  }, []);
}

const IDLE: VoiceCallState = {
  phase: "idle",
  muted: false,
  heard: null,
  spoken: null,
  notice: null,
  error: null,
};

const PHASE_LABEL: Record<VoiceCallState["phase"], string> = {
  idle: "",
  connecting: "Connecting…",
  listening: "Listening",
  transcribing: "Transcribing…",
  thinking: "Thinking…",
  speaking: "Speaking",
  ended: "Call ended",
  error: "Call failed",
};

export type VoiceCall = ReturnType<typeof useVoiceCall>;

// The Swift decoder rejects lone surrogate code units. Keep the wire limit in
// UTF-16 units, including when a caption ends in the middle of an emoji.
function displayText(text: string, units: number) {
  return text.slice(0, units).replace(/[\uD800-\uDFFF]/gu, "");
}

export function useVoiceCall(
  ask: (text: string, signal: AbortSignal) => Promise<string | null>,
  coordinatorProblem: string | null = null,
  projectName?: string,
) {
  const bridge = voiceBridge();
  const allowed = useClientSettings((settings) => settings.voiceCallsAllowed);
  const environmentId = usePrimaryEnvironmentId();
  const voice = usePrimarySettings((settings) => settings.voice);
  const settingsLoaded = useAtomValue(primaryServerConfigAtom) !== null;
  // Read at speaking time, so a call picks up the voice saved just before it.
  // A call listens in the language dictation does: the one chosen in Settings, else the computer's.
  const language = useClientSettings((settings) => settings.dictationLanguage);
  const languageRef = useRef(language);
  const voiceRef = useRef({ environmentId, voice });
  const updateSettings = useUpdateClientSettings();
  const [state, setState] = useState<VoiceCallState>(IDLE);
  const [hostStatus, setHostStatus] = useState<DesktopVoiceStatus | null>(null);
  useEffect(() => {
    let alive = true;
    if (bridge)
      void bridge
        .getVoiceStatus()
        .then((status) => {
          if (alive) setHostStatus(status);
        })
        .catch(() => {
          if (alive)
            setHostStatus({
              supported: false,
              microphone: "unknown",
              reason: "Could not check voice support. Reopen the app and try again.",
            });
        });
    return () => {
      alive = false;
    };
  }, [bridge]);
  const unavailableReason = !bridge
    ? "Voice needs the Persi app on macOS or Linux."
    : (coordinatorProblem ??
      (!settingsLoaded
        ? "Voice settings are still loading…"
        : !hostStatus
          ? "Checking voice support…"
          : !hostStatus.supported
            ? (hostStatus.reason ?? "Voice calls are unavailable on this device.")
            : !projectName &&
                voice.provider === "elevenlabs" &&
                (!voice.elevenLabsApiKey.trim() ||
                  !/^[a-zA-Z0-9_-]+$/.test(voice.elevenLabsVoiceId))
              ? `Add your ElevenLabs API key and voice ID in Voice settings, or select the free ${isLinuxVoiceHost() ? "local" : "macOS"} voice.`
              : null));
  const [consentOpen, setConsentOpen] = useState(false);
  const [microphoneBlocked, setMicrophoneBlocked] = useState(false);
  const levelTarget = useRef<HTMLElement | null>(null);
  const controller = useRef<VoiceCallController | null>(null);
  const askRef = useRef(ask);
  useLayoutEffect(() => {
    askRef.current = ask;
    voiceRef.current = { environmentId, voice };
    languageRef.current = language;
  });
  const setLevelTarget = useCallback((element: HTMLElement | null) => {
    levelTarget.current = element;
  }, []);

  // Each connect attempt gets a number; hanging up or leaving moves it on, so
  // an attempt still waiting on the macOS prompt never opens the microphone.
  const attempt = useRef(0);
  const mirror = useRef<{ id: string; name: string } | null>(null);
  const ownsGrant = useRef(false);
  const release = useCallback(() => {
    const projectCall = mirror.current;
    mirror.current = null;
    if (!ownsGrant.current && !projectCall) return;
    ownsGrant.current = false;
    void bridge
      ?.setVoiceCallActive({ active: false, ...(projectCall ? { projectCall } : {}) })
      .catch(() => undefined);
  }, [bridge]);

  const end = useCallback(() => {
    attempt.current += 1;
    const call = controller.current;
    controller.current = null;
    if (call) call.end();
    else
      setState((current) =>
        current.phase === "connecting" ? { ...IDLE, phase: "ended" } : current,
      );
    release();
  }, [release]);

  useLayoutEffect(() => end, [end]);
  useEffect(
    () =>
      bridge?.onProjectCallStop?.((id) => {
        if (id === mirror.current?.id) end();
      }),
    [bridge, end],
  );
  useEffect(() => {
    const id = mirror.current?.id;
    if (
      id &&
      ownsGrant.current &&
      bridge?.updateProjectCall &&
      state.phase !== "error" &&
      state.phase !== "idle" &&
      state.phase !== "ended"
    ) {
      const caption =
        state.phase === "thinking"
          ? state.heard
          : state.phase === "speaking"
            ? state.spoken
            : state.notice;
      void bridge
        .updateProjectCall({
          id,
          phase: state.muted ? "muted" : state.phase,
          caption: displayText(caption ?? "", 140),
        })
        .catch(() => {
          if (mirror.current?.id === id) end();
        });
    }
  }, [state, bridge, end]);

  const connect = useCallback(async () => {
    if (!bridge || controller.current) return;
    if (unavailableReason) {
      setState({ ...IDLE, phase: "error", error: unavailableReason });
      return;
    }
    const id = ++attempt.current;
    const cancelled = () => attempt.current !== id;
    setMicrophoneBlocked(false);
    setState({ ...IDLE, phase: "connecting" });
    const status = await bridge.requestVoiceAccess().catch(() => null);
    if (cancelled()) return;
    if (!status?.supported || status.microphone !== "granted") {
      setMicrophoneBlocked(status?.supported === true);
      setState({
        ...IDLE,
        phase: "error",
        error:
          status?.reason ??
          "Microphone access is off for Persi. Turn it on in System Settings, then call again.",
      });
      return;
    }
    const projectCall =
      projectName && bridge.updateProjectCall && !isLinuxVoiceHost()
        ? { id: randomUUID(), name: displayText(projectName, 80) || "Project" }
        : undefined;
    mirror.current = projectCall ?? null;
    try {
      await bridge.setVoiceCallActive({ active: true, ...(projectCall ? { projectCall } : {}) });
    } catch {
      if (cancelled()) return;
      mirror.current = null;
      setState({
        ...IDLE,
        phase: "error",
        error: projectCall
          ? "Could not start the call. Unlock this Mac and close any remote screen session, Live Control or other call."
          : "Could not start the call. End any other call and try again.",
      });
      return;
    }
    if (cancelled()) {
      // A pending Mac display was already cancelled by its own session ID.
      if (!projectCall) void bridge.setVoiceCallActive({ active: false }).catch(() => undefined);
      return;
    }
    ownsGrant.current = true;
    const locale = bridge.getSystemLocale?.() ?? undefined;
    const call: VoiceCallController = new VoiceCallController({
      projectCall: !!projectName,
      openMicrophone: openCallMicrophone,
      transcribe: (audio) => {
        const chosen = languageRef.current;
        return bridge.transcribeVoice(
          chosen
            ? { audio, locale: chosen, pinLanguage: true }
            : locale
              ? { audio, locale }
              : { audio },
        );
      },
      ask: (text, signal) => askRef.current(text, signal),
      synthesize: (text) =>
        speakReply(
          bridge,
          voiceRef.current.environmentId,
          projectName ? { ...voiceRef.current.voice, provider: "local" } : voiceRef.current.voice,
          text,
          languageRef.current || locale,
        ),
      play: playCallAudio,
      onStateChange: (next) => {
        setState(next);
        if (next.phase === "ended") {
          if (controller.current === call) controller.current = null;
          release();
        }
        if (next.phase === "error") {
          // Only a microphone problem gets the microphone settings button; a
          // speech recognition one names its own place in System Settings.
          setMicrophoneBlocked(
            /microphone/i.test(next.error ?? "") &&
              /System Settings|Sound settings/.test(next.error ?? ""),
          );
          if (controller.current === call) controller.current = null;
          release();
        }
      },
      onLevel: (level) => {
        levelTarget.current?.style.setProperty("--voice-level", Math.min(1, level * 12).toFixed(3));
      },
    });
    controller.current = call;
    await call.start();
  }, [bridge, unavailableReason, projectName, release]);

  const start = useCallback(async () => {
    if (!bridge) return;
    // A download never starts unasked, even after an earlier yes or the Settings switch.
    const attemptId = ++attempt.current;
    const status = await bridge.getVoiceStatus().catch(() => null);
    if (attempt.current !== attemptId) return;
    if (status) setHostStatus(status);
    if (!allowed || status === null || (status.setupBytes ?? 0) > 0) {
      setConsentOpen(true);
      return;
    }
    void connect();
  }, [allowed, bridge, connect]);

  const allow = useCallback(() => {
    setConsentOpen(false);
    updateSettings({ voiceCallsAllowed: true });
    void connect();
  }, [connect, updateSettings]);

  const cancelConsent = useCallback(() => setConsentOpen(false), []);
  const dismiss = useCallback(() => setState(IDLE), []);
  const setupPercent = useVoiceSetupPercent(bridge, state.phase === "connecting");
  const toggleMute = useCallback(() => {
    const call = controller.current;
    call?.setMuted(!call.getState().muted);
  }, []);
  const interrupt = useCallback(() => controller.current?.interrupt(), []);
  const openMicrophoneSettings = useCallback(() => {
    void bridge?.openMicrophoneSettings();
  }, [bridge]);

  const active = state.phase !== "idle" && state.phase !== "ended" && state.phase !== "error";
  // Dictation elsewhere in the window would end this call's microphone grant.
  useEffect(() => (active ? markVoiceCallLive() : undefined), [active]);
  return {
    projectName,
    available: bridge !== null,
    unavailableReason,
    active,
    state,
    setupPercent,
    hostStatus,
    consentOpen,
    microphoneBlocked,
    setLevelTarget,
    start,
    end,
    allow,
    cancelConsent,
    dismiss,
    toggleMute,
    interrupt,
    openMicrophoneSettings,
  };
}

/** Asks during the first download on Linux how far it has got. */
export function useVoiceSetupPercent(
  bridge: Pick<DesktopBridge, "getVoiceStatus"> | null,
  watching: boolean,
): number | null {
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => {
    if (!watching || !bridge?.getVoiceStatus) return;
    const timer = window.setInterval(() => {
      void bridge
        .getVoiceStatus?.()
        .then((status) => setPercent(status.setupPercent ?? null))
        .catch(() => undefined);
    }, 500);
    return () => window.clearInterval(timer);
  }, [bridge, watching]);
  return watching ? percent : null;
}

/**
 * The one consent for the microphone, for calls and dictation alike. On Linux
 * there is no system prompt behind it, so this dialog is the whole question.
 */
export function VoiceConsentDialog({
  open,
  setupBytes,
  onCancel,
  onAllow,
  allowLabel,
  projectName,
}: {
  projectName?: string;
  open: boolean;
  setupBytes: number;
  onCancel: () => void;
  onAllow: () => void;
  allowLabel: string;
}) {
  const host = voiceHostName();
  const linux = isLinuxVoiceHost();
  const setupMegabytes = Math.ceil(setupBytes / (1024 * 1024));
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Allow voice?</AlertDialogTitle>
          {projectName ? (
            <AlertDialogDescription>
              Call Persi in {projectName}. Speech is transcribed and played locally. After three
              seconds, your words go to the project model as a message that can start work. Stop
              cancels a pending message. The model uses your configured plan.
            </AlertDialogDescription>
          ) : (
            <>
              <AlertDialogDescription>
                Call the coordinator and hear it answer, or dictate into the message box. The
                microphone is on only during a call or dictation, and you can stop at any time.
              </AlertDialogDescription>
              <AlertDialogDescription>
                What you say is turned into text on {host}. In a call that text is sent as your
                message, so it shows in the conversation like anything you type. Microphone audio
                stays on {host}. When ElevenLabs is selected, reply text is sent to ElevenLabs and
                uses your paid ElevenLabs credits. Otherwise replies use free{" "}
                {linux ? "local" : "macOS"} speech. Your selected AI provider still handles
                coordinator messages under its own subscription or billing settings.
                {linux ? "" : " macOS will ask once for microphone access."}
              </AlertDialogDescription>
            </>
          )}
          {setupMegabytes > 0 ? (
            <AlertDialogDescription>
              First use downloads about {setupMegabytes} MB of free speech files once, from Hugging
              Face and GitHub. After that voice works offline.
            </AlertDialogDescription>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>Not now</AlertDialogClose>
          <Button onClick={onAllow}>{allowLabel}</Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** The phone button beside Attach in the coordinator composer. */
export function VoiceCallButton({ call, disabled }: { call: VoiceCall; disabled: boolean }) {
  if (!call.available) return null;
  return (
    <>
      <Tip
        label={
          call.active
            ? "End the voice call"
            : (call.unavailableReason ?? "Call the coordinator and talk")
        }
      >
        <button
          type="button"
          className={`sws-icon-button sws-voice-call-button${call.active ? " sws-icon-button-on" : ""}`}
          aria-label={call.active ? "End voice call" : "Start voice call"}
          aria-pressed={call.active}
          disabled={(disabled || call.unavailableReason !== null) && !call.active}
          onClick={call.active ? call.end : () => void call.start()}
        >
          {call.active ? <PhoneOffIcon aria-hidden /> : <PhoneIcon aria-hidden />}
        </button>
      </Tip>
      <VoiceSettings disabled={call.active} />
      <VoiceConsentDialog
        open={call.consentOpen}
        setupBytes={call.hostStatus?.setupBytes ?? 0}
        onCancel={call.cancelConsent}
        onAllow={call.allow}
        allowLabel="Allow and call"
      />
    </>
  );
}

/** The live call strip above the composer: animated dots, what was heard, controls. */
export function VoiceCallBar({
  call,
  say = (text) => text,
}: {
  call: VoiceCall;
  /** Rewords for the page, such as `paneWords` on the personal Persi page. */
  say?: (text: string) => string;
}) {
  const { state } = call;
  if (state.phase === "idle" || state.phase === "ended") return null;
  if (state.phase === "error") {
    return (
      <div className="sws-voice-call" data-phase="error" role="alert">
        <p className="sws-voice-call-text">{say(state.error ?? "")}</p>
        <span className="sws-voice-call-actions">
          {call.microphoneBlocked ? (
            <Tip label="Open microphone settings">
              <button
                type="button"
                className="sws-icon-button"
                aria-label="Open microphone settings"
                onClick={call.openMicrophoneSettings}
              >
                <SettingsIcon aria-hidden />
              </button>
            </Tip>
          ) : null}
          <Tip label="Dismiss error">
            <button
              type="button"
              className="sws-icon-button"
              aria-label="Dismiss voice call error"
              onClick={call.dismiss}
            >
              <XIcon aria-hidden />
            </button>
          </Tip>
        </span>
      </div>
    );
  }
  const caption =
    (state.phase === "connecting" && call.setupPercent !== null
      ? `Downloading free speech files: ${call.setupPercent}%`
      : null) ??
    (state.notice === null ? null : say(state.notice)) ??
    (state.phase === "speaking" && state.spoken
      ? state.spoken
      : state.heard
        ? `“${state.heard}”`
        : call.projectName
          ? `Ask ${LIVE_AGENT_NAME} about this project.`
          : say("Say something to the coordinator."));
  return (
    <div
      className="sws-voice-call"
      data-phase={state.phase}
      data-muted={state.muted || undefined}
      ref={call.setLevelTarget}
    >
      <span className="sws-voice-dots" aria-hidden>
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="sws-voice-call-body">
        <span className="sws-voice-call-phase" role="status">
          {state.muted ? "Muted" : PHASE_LABEL[state.phase]}
        </span>
        <span className="sws-voice-call-text" data-notice={state.notice ? true : undefined}>
          {caption}
        </span>
      </span>
      <span className="sws-voice-call-actions">
        {state.phase === "speaking" ? (
          <Tip label="Stop speaking and listen">
            <button
              type="button"
              className="sws-icon-button"
              aria-label="Stop speaking and listen"
              onClick={call.interrupt}
            >
              <SquareIcon aria-hidden />
            </button>
          </Tip>
        ) : null}
        <Tip label={state.muted ? "Unmute" : "Mute"}>
          <button
            type="button"
            className="sws-icon-button"
            aria-label={state.muted ? "Unmute microphone" : "Mute microphone"}
            aria-pressed={state.muted}
            onClick={call.toggleMute}
          >
            {state.muted ? <MicOffIcon aria-hidden /> : <MicIcon aria-hidden />}
          </button>
        </Tip>
        <Tip label="Hang up">
          <button
            type="button"
            className="sws-icon-button sws-voice-hangup"
            aria-label="End voice call"
            onClick={call.end}
          >
            <PhoneOffIcon aria-hidden />
          </button>
        </Tip>
      </span>
    </div>
  );
}
