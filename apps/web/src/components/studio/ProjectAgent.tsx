import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpIcon, ArrowUpRightIcon, PhoneIcon, SquareIcon } from "lucide-react";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { ThreadId, type ModelSelection } from "@specweave-studio/contracts";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import {
  APPEARANCE_SETTINGS_PATH,
  computeFontSizeTransition,
  formatFontChangeConfirmation,
  formatFontHowToReply,
  formatWindowContextReply,
  formatZoomHowToReply,
  parseJarvisAssistantIntent,
  type JarvisAssistantIntent,
  type JarvisFontTransition,
} from "@specweave-studio/shared/liveAgent/jarvisAssistant";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { modelSelectionsEqual } from "@specweave-studio/shared/model";

import { projectRequest } from "@specweave-studio/shared/liveAgent/jarvisProject";
import { resolveRequest, lookupFact, type JarvisScope } from "./jarvisScope";
import { APP_VERSION } from "../../branding";
import {
  readPersistedClientSetting,
  readStoredClientSetting,
  updateStoredClientSetting,
  useClientSettings,
} from "../../hooks/useSettings";
import { useEnvironmentQuery } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { readStudioProjectFile } from "../../lib/studioProjectFileDefaults";
import { newMessageId, newThreadId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useThreadProjection, useThreadShell, readThreadShell } from "../../state/entities";
import { threadEnvironment, environmentThreadDetails } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readLiveAgentBridge } from "../settings/liveAgentBridge";
import { PersiGlyph } from "../PersiGlyph";
import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogDescription } from "../ui/dialog";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { useVoiceCall, VoiceCallBar, VoiceConsentDialog } from "./VoiceCall";
import {
  askPersiTip,
  belongsToProject,
  isMacPlatform,
  jarvisProviderLabel,
  needsDecision,
  openDecision,
  projectAgentKey,
  projectTurn,
  running,
  watchAgentReply,
  type LocalJarvisEntry,
} from "./ProjectAgent.logic";

type DesktopRequest = {
  text: string;
  controller: AbortController;
  authorize: (project: string) => Promise<boolean>;
  finish: (answer: string) => Promise<boolean>;
  started: boolean;
};
type AgentProps = {
  jarvisScope?: JarvisScope;
  desktopLocal?: boolean;
  desktopRequest?: DesktopRequest | null;
  project: EnvironmentProject;
  title: string;
  machine: string;
  viewLabel?: string | null;
  onOpenSettings?: (target: "appearance" | "jarvis") => void;
  coordinator: ThreadId | null;
  model: ModelSelection | null;
  tracks: boolean;
  workspace: "local" | "worktree" | null;
  fromOrigin: boolean;
  blocked: string | null;
  openThread: (id: ThreadId) => void;
};

type JarvisModelInfo = {
  readonly model: string | null;
  readonly providerLabel: string | null;
};

export function ProjectAgent(props: AgentProps) {
  const [open, setOpen] = useState(false);
  const [incoming, setIncoming] = useState<DesktopRequest | null>(null);
  useEffect(() => {
    if (!props.desktopLocal) return;
    let current: DesktopRequest | null = null;
    const off = window.desktopBridge?.liveAgent?.onProjectRequest?.((text, authorize, finish) => {
      current?.controller.abort();
      const req: DesktopRequest = {
        text,
        authorize,
        controller: new AbortController(),
        started: false,
        finish: async (answer) => {
          if (current !== req) return false;
          current = null;
          setIncoming(null);
          return finish(answer);
        },
      };
      current = req;
      setIncoming(req);
      setOpen(true);
      return () => req.controller.abort();
    });
    return () => {
      current?.controller.abort();
      void current?.finish("Project changed. Request stopped.");
      off?.();
    };
  }, [props.desktopLocal]);
  const closeDialog = () => {
    incoming?.controller.abort();
    void incoming?.finish("Request stopped.");
    setOpen(false);
  };
  useEffect(
    () =>
      props.desktopLocal
        ? undefined
        : window.desktopBridge?.onMenuAction?.((name) => {
            if (name === "ask-project-persi") setOpen(true);
          }),
    [props.desktopLocal],
  );
  return (
    <>
      {!props.desktopLocal && (
        <Tooltip>
          <TooltipTrigger
            render={<button type="button" />}
            className="sws-icon-button"
            aria-label={LIVE_AGENT_NAME}
            onClick={() => setOpen(true)}
          >
            <PersiGlyph className="size-4" />
          </TooltipTrigger>
          <TooltipPopup>{askPersiTip(props.title)}</TooltipPopup>
        </Tooltip>
      )}
      {open && (
        <Dialog open onOpenChange={(next) => (next ? setOpen(true) : closeDialog())}>
          <DialogPopup className="max-w-lg" bottomStickOnMobile>
            <ProjectConversation {...props} desktopRequest={incoming} close={closeDialog} />
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}

const savedThread = Schema.NullOr(ThreadId);
const failureText = (error: unknown) =>
  error instanceof Error ? error.message : "Open the thread to check this request.";

function ProjectConversation(props: AgentProps & { close: () => void }) {
  const {
    project,
    title,
    machine,
    viewLabel,
    onOpenSettings,
    coordinator,
    blocked,
    close,
    openThread,
  } = props;
  const { environmentId, id: projectId } = project;
  const scope = { projectId, environmentId, coordinator };
  const [stored, remember] = useLocalStorage(projectAgentKey(scope), null, savedThread);
  const [callsEnabled, setCallsEnabled] = useLocalStorage(
    projectAgentKey(scope) + ".calls",
    false,
    Schema.Boolean,
  );
  // Pin the selected thread while the dialog is open, even if another window starts a new chat.
  const [id, setId] = useState(stored);
  const status = useEnvironmentQuery(
    !id && project.workspaceRoot && props.fromOrigin && props.workspace !== "local" && !blocked
      ? vcsEnvironment.status({ environmentId, input: { cwd: project.workspaceRoot } })
      : null,
  );
  const branch = status.data?.refName ?? null;
  const ref = id ? scopeThreadRef(environmentId, id) : null;
  const shell = useThreadShell(ref);
  const valid = !!id && belongsToProject(scope, id, shell);
  const view = useThreadProjection(valid ? ref : null)?.projection;
  const detail = view?.thread.projectId === projectId && view.thread.id === id ? view : undefined;
  const model = valid ? shell?.modelSelection : props.model;
  const fontSizeInterface = useClientSettings((s) => s.fontSizeInterface);
  const [jarvisInfo, setJarvisInfo] = useState<JarvisModelInfo | null>(null);
  const [localEntries, setLocalEntries] = useState<readonly LocalJarvisEntry[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [review, setReview] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn);
  const working = !!shell && running.has(shell.runtime?.status ?? shell.latestRun?.status ?? "");
  const decision = valid && needsDecision(shell, detail);
  const problem =
    blocked ??
    (status.isPending && status.data === null ? "Checking the current branch…" : null) ??
    (id && (!valid || !detail)
      ? "Waiting for this project thread. Start fresh if it moved or was archived."
      : decision
        ? openDecision
        : valid &&
            (shell?.runtimeMode !== "approval-required" || shell.interactionMode !== "default")
          ? "The thread’s access or mode changed. Continue there or start fresh."
          : !model
            ? "Choose a model for new threads in project settings."
            : working
              ? "Persi is working in this thread."
              : null);

  useEffect(() => {
    const bridge = readLiveAgentBridge();
    if (!bridge) return;
    let active = true;
    void bridge
      .getConfig()
      .then((result) => {
        if (!active || !result.ok) return;
        setJarvisInfo({
          model: result.value.model ?? null,
          providerLabel: jarvisProviderLabel(result.value.provider),
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const context = useRef(props);
  useLayoutEffect(() => {
    context.current = props;
  });
  const latest = useRef({
    id,
    problem,
    model,
    branch,
    workspace: props.workspace,
    fromOrigin: props.fromOrigin,
    fontSizeInterface,
    jarvisInfo,
    viewLabel,
    onOpenSettings,
  });
  useLayoutEffect(() => {
    latest.current = {
      id,
      problem,
      model,
      branch,
      workspace: props.workspace,
      fromOrigin: props.fromOrigin,
      fontSizeInterface,
      jarvisInfo,
      viewLabel,
      onOpenSettings,
    };
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  });
  const messages =
    detail?.messages.filter((m) => m.role !== "system" && m.text.trim()).slice(-12) ?? [];
  const history = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = history.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [detail?.messages, localEntries]);

  const appendLocalExchange = useCallback((prompt: string, reply: string) => {
    if (!mounted.current) return;
    const now = Date.now();
    setLocalEntries((prev) => [
      ...prev.slice(-10),
      { id: newMessageId(), role: "user", text: prompt, createdAtMs: now },
      { id: newMessageId(), role: "assistant", text: reply, createdAtMs: now + 1 },
    ]);
  }, []);

  const handleLocalIntent = async (
    request: string,
    intent: JarvisAssistantIntent,
    signal?: AbortSignal,
  ): Promise<string> => {
    const trimmed = request.trim();
    const isMac = isMacPlatform();
    const snap = latest.current;
    let reply: string;
    let failedMessage: string | null = null;

    if (intent.kind === "window_info") {
      reply = formatWindowContextReply({
        appVersion: APP_VERSION,
        projectTitle: title,
        machine,
        viewLabel: snap.viewLabel ?? null,
        fontSizeInterface: snap.fontSizeInterface,
        jarvisModel: snap.jarvisInfo?.model ?? null,
        jarvisProviderLabel: snap.jarvisInfo?.providerLabel ?? null,
        canRunProjectWork: !snap.problem,
      });
    } else if (intent.kind === "font_how_to") {
      reply = formatFontHowToReply({
        fontSizeInterface: snap.fontSizeInterface,
        isMac,
        direction: intent.direction,
      });
    } else if (intent.kind === "open_appearance") {
      if (snap.onOpenSettings) {
        reply = `Opening ${APPEARANCE_SETTINGS_PATH}.`;
        appendLocalExchange(trimmed, reply);
        if (!signal && mounted.current) setText("");
        snap.onOpenSettings("appearance");
        close();
        return reply;
      }
      reply = `Open ${APPEARANCE_SETTINGS_PATH} to change interface font size.`;
    } else if (intent.kind === "open_jarvis_settings") {
      if (snap.onOpenSettings) {
        reply = `Opening Settings > ${LIVE_AGENT_NAME}.`;
        appendLocalExchange(trimmed, reply);
        if (!signal && mounted.current) setText("");
        snap.onOpenSettings("jarvis");
        close();
        return reply;
      }
      reply = `Open Settings > ${LIVE_AGENT_NAME} to review ${LIVE_AGENT_NAME} preferences.`;
    } else if (intent.kind === "zoom_change") {
      reply = formatZoomHowToReply(isMac);
    } else {
      // font_change or font_set: read stored setting first, write through serialized device lock,
      // and verify the effective value before confirming.
      try {
        const current = await readStoredClientSetting("fontSizeInterface");
        signal?.throwIfAborted();
        const preview = computeFontSizeTransition(current, intent);
        if (preview.status !== "changed") {
          const confirmation = formatFontChangeConfirmation({ transition: preview, isMac });
          reply = confirmation.text;
        } else {
          let applied: JarvisFontTransition = preview;
          await updateStoredClientSetting("fontSizeInterface", (storedCurrent) => {
            signal?.throwIfAborted();
            applied = computeFontSizeTransition(storedCurrent, intent);
            return applied.status === "changed" ? applied.next : storedCurrent;
          });
          signal?.throwIfAborted();
          const verifiedSize = await readPersistedClientSetting("fontSizeInterface");
          signal?.throwIfAborted();
          const confirmation = formatFontChangeConfirmation({
            transition: applied,
            effectiveSize: verifiedSize,
            isMac,
          });
          reply = confirmation.text;
          if (confirmation.failed) failedMessage = confirmation.text;
        }
      } catch (err) {
        const isAbortError =
          signal?.aborted ||
          (typeof err === "object" &&
            err !== null &&
            "name" in err &&
            (err as { readonly name?: unknown }).name === "AbortError");
        if (isAbortError) throw err;
        reply = `I couldn't save Persi's interface font size. Check ${APPEARANCE_SETTINGS_PATH}.`;
        failedMessage = reply;
      }
    }

    appendLocalExchange(trimmed, reply);
    if (mounted.current) {
      if (!signal) setText("");
      setError(failedMessage);
    }
    return reply;
  };

  const submit = async (request: string, signal?: AbortSignal, desktop?: DesktopRequest) => {
    const trimmed = request.trim();
    if (!trimmed || pending.current) throw new Error("Wait for the current request to finish.");

    const route = projectRequest(trimmed);
    if (desktop && !route) throw new Error("Repeat the full request.");
    if (route) {
      const respond = (answer: string) => {
        if (mounted.current && !signal?.aborted) {
          appendLocalExchange(trimmed, answer);
          if (!signal) setText("");
        }
        return answer;
      };
      const resolve = () => {
        const now = context.current;
        if (
          !mounted.current ||
          now.blocked ||
          !now.jarvisScope ||
          now.project.id !== projectId ||
          now.project.environmentId !== environmentId
        )
          return "Project access is unavailable.";
        return resolveRequest(now.jarvisScope, route);
      };
      const action = resolve();
      if (typeof action === "string") return respond(action);
      pending.current = true;
      setSending(true);
      setError(null);
      try {
        if (desktop && !(await desktop.authorize(title))) return respond("Request stopped.");
        signal?.throwIfAborted();
        const fresh = resolve();
        if (typeof fresh === "string") return respond(fresh);
        if (fresh.sources && (route.kind === "place" || route.kind === "preference")) {
          const selected = context.current.jarvisScope?.selected;
          const active =
            route.kind === "place" && route.use !== "home" && selected
              ? scopeThreadRef(environmentId, selected)
              : null;
          const projection =
            active && selected && belongsToProject(scope, selected, readThreadShell(active))
              ? appAtomRegistry.get(environmentThreadDetails.threadAtom(active))?.projection
              : null;
          const threadFacts =
            projection?.thread.projectId === projectId && projection.thread.id === selected
              ? projection.messages.slice(-24).flatMap((m) => {
                  if (m.role !== "user" || m.streaming) return [];
                  const stated =
                    /^I(?: am|'m|’m) (?:currently )?in ([\p{L}][\p{L} ’'-]{0,48})[.!]?$/iu.exec(
                      m.text.trim(),
                    );
                  if (!stated) return [];
                  const modifiedAt = DateTime.formatIso(m.createdAt);
                  return [
                    { excerpt: "Current city: " + stated[1] + " @ " + modifiedAt, modifiedAt },
                  ];
                })
              : [];
          const answer = await lookupFact(
            context.current.jarvisScope!,
            fresh.sources,
            route,
            signal,
            threadFacts,
          );
          const check = resolve();
          if (
            typeof check === "string" ||
            !check.sources ||
            context.current.jarvisScope?.selected !== selected ||
            check.sources.length !== fresh.sources.length ||
            check.sources.some(
              (p, i) =>
                p.id !== fresh.sources?.[i]?.id ||
                p.workspaceSettings?.revision !== fresh.sources?.[i]?.workspaceSettings?.revision,
            )
          )
            return respond("Project access changed.");
          if (desktop && !(await desktop.authorize(""))) return "Request stopped.";
          signal?.throwIfAborted();
          return respond(answer);
        }
        if (fresh.navigate) {
          // A route change can tear down this page before its reply reaches the desktop.
          if (desktop && !(await desktop.finish(fresh.answer))) return "Request stopped.";
          signal?.throwIfAborted();
          if (!mounted.current) return "Request stopped.";
          fresh.navigate();
          if (!signal || desktop) close();
          return fresh.answer;
        }
        if (!fresh.message || fresh.thread?.id !== action.thread?.id)
          return respond("The destination changed. Try again.");
        return await sendTurn(
          fresh.message,
          signal,
          fresh.thread ?? undefined,
          respond,
          desktop,
          resolve,
        );
      } finally {
        pending.current = false;
        if (mounted.current) setSending(false);
      }
    }
    const localIntent = parseJarvisAssistantIntent(trimmed);
    if (localIntent !== null) {
      pending.current = true;
      setSending(true);
      setError(null);
      try {
        return await handleLocalIntent(trimmed, localIntent, signal);
      } finally {
        pending.current = false;
        if (mounted.current) setSending(false);
      }
    }

    return sendTurn(trimmed, signal);
  };

  const sendTurn = async (
    trimmed: string,
    signal?: AbortSignal,
    named?: JarvisScope["threads"][number],
    respond?: (answer: string) => string,
    desktop?: DesktopRequest,
    resolve?: () => ReturnType<typeof resolveRequest>,
  ) => {
    const before = latest.current;
    const targetModel = named?.modelSelection ?? before.model;
    if (!named && (before.problem || !before.model))
      throw new Error(before.problem ?? "Wait for the current request to finish.");
    if (!targetModel) throw new Error("Choose a model in the thread.");
    const threadId = named?.id ?? before.id ?? newThreadId();
    const target = scopeThreadRef(environmentId, threadId);
    const messageId = newMessageId();
    pending.current = true;
    setSending(true);
    setError(null);
    try {
      const root = project.workspaceRoot;
      const workspace =
        !named && !before.id && root && !props.workspace
          ? (await readStudioProjectFile(environmentId, root))?.defaultThreadEnvMode
          : props.workspace;
      if (desktop && !(await desktop.authorize(""))) throw new Error("Request stopped.");
      signal?.throwIfAborted();
      const destination = resolve?.();
      if (
        resolve &&
        (!destination ||
          typeof destination === "string" ||
          destination.thread?.id !== named?.id ||
          destination.message !== trimmed)
      )
        throw new Error("The destination changed. Try again.");
      if (
        !named &&
        (!mounted.current ||
          before.id !== latest.current.id ||
          latest.current.problem ||
          !latest.current.model ||
          !modelSelectionsEqual(targetModel, latest.current.model) ||
          before.workspace !== latest.current.workspace ||
          before.fromOrigin !== latest.current.fromOrigin ||
          (before.branch !== null && before.branch !== latest.current.branch))
      )
        throw new Error("The project changed. Try again.");
      if (named || before.id) {
        const current = readThreadShell(target);
        if (
          !belongsToProject(scope, threadId, current) ||
          !current?.modelSelection ||
          !modelSelectionsEqual(targetModel, current.modelSelection) ||
          (current.heldQueuedCount ?? 0) > 0 ||
          current.hasActionableProposedPlan ||
          running.has(current.runtime?.status ?? "") ||
          running.has(current.latestRun?.status ?? "") ||
          current?.runtimeMode !== "approval-required" ||
          current.interactionMode !== "default" ||
          needsDecision(current)
        ) {
          throw new Error("Open the thread to review its current access and requests.");
        }
      }
      const input = projectTurn({
        projectId,
        threadId,
        messageId,
        text: trimmed,
        model: targetModel,
        first: !named && !before.id,
        tracks: props.tracks,
        createdAt: new Date().toISOString(),
        worktree:
          root && workspace === "worktree"
            ? { root, fromOrigin: props.fromOrigin, branch: latest.current.branch }
            : null,
      });
      const result = await start({ environmentId, input });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      if (!named && !before.id) {
        remember(threadId);
        if (mounted.current) setId(threadId);
      }
      if (!signal) {
        if (named && respond) return respond("Sent to the thread. Open it to follow the reply.");
        if (mounted.current) setText("");
        return null;
      }
      const atom = environmentThreadDetails.threadAtom(target);
      const reply = await watchAgentReply({
        projectId,
        threadId,
        messageId,
        signal,
        read: () => appAtomRegistry.get(atom)?.projection,
        subscribe: (observe) => appAtomRegistry.subscribe(atom, observe),
        interrupt: (runId) => {
          void interrupt({ environmentId, input: { threadId, runId } });
        },
      });
      if (named && respond && reply) respond(reply);
      return reply;
    } finally {
      pending.current = false;
      if (mounted.current) setSending(false);
    }
  };

  const voiceAsk = async (words: string, signal: AbortSignal) => {
    const voiceRoute = projectRequest(words);
    const beforeReview =
      voiceRoute?.kind === "send" && props.jarvisScope
        ? resolveRequest(props.jarvisScope, voiceRoute)
        : null;
    if (voiceRoute?.kind === "send") {
      if (props.blocked) return props.blocked;
      if (!beforeReview) return "Project access is unavailable.";
      if (typeof beforeReview === "string") return beforeReview;
    }
    if (voiceRoute?.kind === "clarify") return submit(words, signal);
    const isLocal = voiceRoute !== null || parseJarvisAssistantIntent(words) !== null;
    if (!isLocal && latest.current.problem) return latest.current.problem;
    setReview(words);
    try {
      await new Promise<void>((resolve, reject) => {
        const stop = () => {
          clearTimeout(timer);
          reject(new DOMException("Call ended", "AbortError"));
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", stop);
          resolve();
        }, 3000);
        signal.addEventListener("abort", stop, { once: true });
        if (signal.aborted) stop();
      });
    } finally {
      if (mounted.current) setReview(null);
    }
    signal.throwIfAborted();
    if (voiceRoute?.kind === "send") {
      const after = context.current.jarvisScope
        ? resolveRequest(context.current.jarvisScope, voiceRoute)
        : null;
      if (
        !beforeReview ||
        typeof beforeReview === "string" ||
        !after ||
        typeof after === "string" ||
        beforeReview.thread?.id !== after.thread?.id
      )
        return "Check the destination and try again.";
    }
    return submit(words, signal);
  };
  // Local Persi Jarvis help and settings work over voice even when no project model is selected;
  // voiceAsk still checks latest.current.problem before routing explicit project work.
  const callUnavailableReason = !callsEnabled ? "Enable project calls first." : blocked;
  const call = useVoiceCall(voiceAsk, callUnavailableReason, title);
  const end = call.end;
  const cancelConsent = call.cancelConsent;
  useLayoutEffect(() => {
    if (blocked || !callsEnabled) {
      cancelConsent();
      end();
    }
  }, [blocked, callsEnabled, cancelConsent, end]);
  useLayoutEffect(() => {
    if (!call.active) return;
    // Only the calling window owns Escape. A global shortcut would swallow it in other apps.
    const stopOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      end();
    };
    window.addEventListener("keydown", stopOnEscape, true);
    return () => window.removeEventListener("keydown", stopOnEscape, true);
  }, [call.active, end]);
  const reset = useCallback(() => {
    remember(null);
    setId(null);
    setLocalEntries([]);
    setError(null);
  }, [remember]);
  const visit = () => {
    if (valid && id) {
      close();
      openThread(id);
    }
  };
  useEffect(() => {
    const req = props.desktopRequest;
    if (!req || req.started) return;
    req.started = true;
    if (call.active || pending.current || req.controller.signal.aborted) {
      void req.finish("Finish the current request first.");
      return;
    }
    void submit(req.text, req.controller.signal, req).then(
      (answer) => req.finish(answer ?? "Check the thread for the result."),
      () => req.finish("Check access and approvals in the project."),
    );
  });
  const trimmedDraft = text.trim();
  const isLocalDraft =
    trimmedDraft.length > 0 &&
    (projectRequest(trimmedDraft) !== null || parseJarvisAssistantIntent(trimmedDraft) !== null);
  const canSubmit = !sending && trimmedDraft.length > 0 && (isLocalDraft || !problem);
  const hasConversation = messages.length > 0 || localEntries.length > 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-2">
            <PersiGlyph className="size-5" />
            {LIVE_AGENT_NAME}
          </span>
        </DialogTitle>
        <DialogDescription>
          <span className="block truncate">
            {title} · {machine}
            {viewLabel ? ` · ${viewLabel}` : ""}
          </span>
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-3 px-5 pb-5">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">
            {model?.model
              ? `Project thread: ${model.model} · Approval required`
              : "Local help ready · Approval required for project work"}
          </span>
          {(id || localEntries.length > 0) && (
            <button
              type="button"
              disabled={sending || call.active}
              className="shrink-0 hover:underline disabled:opacity-50"
              onClick={reset}
            >
              New conversation
            </button>
          )}
        </div>
        <div
          ref={history}
          role="log"
          aria-label="Project conversation"
          className="flex max-h-[40dvh] min-h-24 flex-col gap-3 overflow-y-auto py-1 text-sm"
        >
          {!hasConversation && !id && (
            <div className="my-auto space-y-2">
              <p>
                Ask about this window, change Persi settings, or request work across this project.
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Questions about Persi and settings like font size answer right away without opening
                a project thread. Code and project work runs in an approval-required project thread,
                separate from the coordinator and your private chats.
              </p>
            </div>
          )}
          {[
            ...messages.map((m, i) => {
              const ms =
                typeof m.createdAt === "string"
                  ? Date.parse(m.createdAt)
                  : DateTime.toEpochMillis(m.createdAt);
              return {
                id: m.id,
                role: m.role,
                text: m.text,
                createdAtMs: Number.isFinite(ms) ? ms : 0,
                order: i,
              };
            }),
            ...localEntries.map((entry, i) => ({
              id: entry.id,
              role: entry.role,
              text: entry.text,
              createdAtMs: entry.createdAtMs,
              order: messages.length + i,
            })),
          ]
            .toSorted((a, b) => a.createdAtMs - b.createdAtMs || a.order - b.order)
            .map((entry) => (
              <p
                key={entry.id}
                className={
                  entry.role === "user"
                    ? "max-w-[90%] self-end rounded-2xl bg-muted px-3 py-2 whitespace-pre-wrap break-words"
                    : "whitespace-pre-wrap break-words"
                }
              >
                {entry.text}
              </p>
            ))}
        </div>
        {(error || problem) && (
          <p role="status" className="text-xs text-muted-foreground">
            {error ?? `${problem} Local Persi help and settings still work here.`}
          </p>
        )}
        {valid && (
          <button
            type="button"
            className="inline-flex items-center gap-1 self-start text-xs hover:underline"
            onClick={visit}
          >
            {decision ? "Review request" : "Open full thread"}
            <ArrowUpRightIcon className="size-3.5" />
          </button>
        )}
        {review && (
          <div
            role="status"
            className="flex flex-col items-start gap-2 rounded-lg bg-muted p-3 text-sm"
          >
            <span className="max-h-24 w-full overflow-y-auto break-words">
              Sending in 3 seconds · {review}
            </span>
            <Button variant="destructive-outline" size="sm" onClick={end}>
              Cancel and end call
            </Button>
          </div>
        )}
        <VoiceCallBar call={call} />
        {!call.active && (
          <form
            className="flex items-end gap-2 rounded-xl border bg-background p-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSubmit) void submit(text).catch((e) => setError(failureText(e)));
            }}
          >
            <textarea
              rows={2}
              value={text}
              aria-label="Message Persi"
              placeholder="Ask about this window, change font size, or request project work…"
              className="min-w-0 flex-1 resize-none bg-transparent p-1 text-sm outline-none"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <Button size="icon-sm" type="submit" aria-label="Send to Persi" disabled={!canSubmit}>
              <ArrowUpIcon />
            </Button>
          </form>
        )}
        {call.available && !call.active && (
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={callsEnabled}
              onCheckedChange={(checked) => setCallsEnabled(checked === true)}
            />
            Enable calls for this project on this device
          </label>
        )}
        {call.available && callsEnabled && !call.active && (
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              disabled={sending || !!call.unavailableReason}
              title={call.unavailableReason ?? undefined}
              onClick={() => void call.start()}
            >
              <PhoneIcon />
              Call Persi
            </Button>
            <span className="text-xs text-muted-foreground">
              {call.unavailableReason ?? "Local voice · Spoken requests send after 3 seconds."}
            </span>
          </div>
        )}
        {call.active && (
          <Button variant="secondary" size="sm" onClick={end}>
            <SquareIcon />
            Stop call
          </Button>
        )}
        <VoiceConsentDialog
          open={callsEnabled && !blocked && call.consentOpen}
          setupBytes={call.hostStatus?.setupBytes ?? 0}
          onCancel={call.cancelConsent}
          onAllow={call.allow}
          allowLabel="Call Persi"
          projectName={title}
        />
      </div>
    </>
  );
}
