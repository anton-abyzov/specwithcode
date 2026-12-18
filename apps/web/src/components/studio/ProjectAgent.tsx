import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpIcon, ArrowUpRightIcon, PhoneIcon, SquareIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { ThreadId, type ModelSelection } from "@specweave-studio/contracts";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";

import { modelSelectionsEqual } from "@specweave-studio/shared/model";
import { useEnvironmentQuery } from "../../state/query";
import { vcsEnvironment } from "../../state/vcs";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { readStudioProjectFile } from "../../lib/studioProjectFileDefaults";
import { newMessageId, newThreadId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useThreadProjection, useThreadShell, readThreadShell } from "../../state/entities";
import { threadEnvironment, environmentThreadDetails } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { PersiGlyph } from "../PersiGlyph";
import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogDescription } from "../ui/dialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { useVoiceCall, VoiceCallBar, VoiceConsentDialog } from "./VoiceCall";
import {
  askPersiTip,
  belongsToProject,
  needsDecision,
  openDecision,
  projectAgentKey,
  projectTurn,
  running,
  watchAgentReply,
} from "./ProjectAgent.logic";

type AgentProps = {
  project: EnvironmentProject;
  title: string;
  machine: string;
  coordinator: ThreadId | null;
  model: ModelSelection | null;
  tracks: boolean;
  workspace: "local" | "worktree" | null;
  fromOrigin: boolean;
  blocked: string | null;
  openThread: (id: ThreadId) => void;
};

export function ProjectAgent(props: AgentProps) {
  const [open, setOpen] = useState(false);
  useEffect(
    () =>
      window.desktopBridge?.onMenuAction?.((name) => {
        if (name === "ask-project-persi") setOpen(true);
      }),
    [],
  );
  return (
    <>
      <button
        type="button"
        className="sws-icon-button"
        title={askPersiTip(props.title)}
        aria-label="Ask Persi"
        onClick={() => setOpen(true)}
      >
        <PersiGlyph className="size-4" />
      </button>
      {open && (
        <Dialog open onOpenChange={(next) => setOpen(next)}>
          <DialogPopup className="max-w-lg" bottomStickOnMobile>
            <ProjectConversation {...props} close={() => setOpen(false)} />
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
  const { project, title, machine, coordinator, blocked, close, openThread } = props;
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
  const latest = useRef({
    id,
    problem,
    model,
    branch,
    workspace: props.workspace,
    fromOrigin: props.fromOrigin,
  });
  useLayoutEffect(() => {
    latest.current = {
      id,
      problem,
      model,
      branch,
      workspace: props.workspace,
      fromOrigin: props.fromOrigin,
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
  }, [detail?.messages]);

  const submit = async (request: string, signal?: AbortSignal) => {
    const before = latest.current;
    if (!request.trim() || pending.current || before.problem || !before.model)
      throw new Error(before.problem ?? "Wait for the current request to finish.");
    const threadId = before.id ?? newThreadId();
    const target = scopeThreadRef(environmentId, threadId);
    const messageId = newMessageId();
    pending.current = true;
    setSending(true);
    setError(null);
    try {
      const root = project.workspaceRoot;
      const workspace =
        !before.id && root && !props.workspace
          ? (await readStudioProjectFile(environmentId, root))?.defaultThreadEnvMode
          : props.workspace;
      signal?.throwIfAborted();
      if (
        !mounted.current ||
        before.id !== latest.current.id ||
        latest.current.problem ||
        !latest.current.model ||
        !modelSelectionsEqual(before.model, latest.current.model) ||
        before.workspace !== latest.current.workspace ||
        before.fromOrigin !== latest.current.fromOrigin ||
        (before.branch !== null && before.branch !== latest.current.branch)
      )
        throw new Error("The project changed. Try again.");
      if (before.id) {
        const current = readThreadShell(target);
        if (
          !belongsToProject(scope, before.id, current) ||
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
        text: request.trim(),
        model: before.model,
        first: !before.id,
        tracks: props.tracks,
        createdAt: new Date().toISOString(),
        worktree:
          root && workspace === "worktree"
            ? { root, fromOrigin: props.fromOrigin, branch: latest.current.branch }
            : null,
      });
      const result = await start({ environmentId, input });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      if (!before.id) {
        remember(threadId);
        if (mounted.current) setId(threadId);
      }
      if (!signal) {
        if (mounted.current) setText("");
        return null;
      }
      const atom = environmentThreadDetails.threadAtom(target);
      return await watchAgentReply({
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
    } finally {
      pending.current = false;
      if (mounted.current) setSending(false);
    }
  };

  const voiceAsk = async (words: string, signal: AbortSignal) => {
    if (latest.current.problem) return latest.current.problem;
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
    return submit(words, signal);
  };
  const call = useVoiceCall(
    voiceAsk,
    callsEnabled ? problem : "Enable project calls first.",
    title,
  );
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
    setError(null);
  }, [remember]);
  const visit = () => {
    if (valid && id) {
      close();
      openThread(id);
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <PersiGlyph className="size-5" />
          Ask Persi
        </DialogTitle>
        <DialogDescription className="truncate">
          {title} · {machine}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-3 px-5 pb-5">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">{model?.model ?? "No model"} · Approval required</span>
          {id && (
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
          {!messages.length && !id && (
            <div className="my-auto space-y-2">
              <p>Ask a question or give me work across this project.</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                I can inspect files, work on changes and follow up on tasks. This thread stays in
                the project, separate from the coordinator and your private chats.
              </p>
            </div>
          )}
          {messages.map((m) => (
            <p
              key={m.id}
              className={
                m.role === "user"
                  ? "max-w-[90%] self-end rounded-2xl bg-muted px-3 py-2 whitespace-pre-wrap break-words"
                  : "whitespace-pre-wrap break-words"
              }
            >
              {m.text}
            </p>
          ))}
        </div>
        {(error || problem) && (
          <p role="status" className="text-xs text-muted-foreground">
            {error ?? problem}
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
              if (!sending && !problem && text.trim())
                void submit(text).catch((e) => setError(failureText(e)));
            }}
          >
            <textarea
              rows={2}
              value={text}
              aria-label="Message Persi"
              placeholder="Ask about this project…"
              className="min-w-0 flex-1 resize-none bg-transparent p-1 text-sm outline-none"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <Button
              size="icon-sm"
              type="submit"
              aria-label="Send to Persi"
              disabled={!!problem || !text.trim() || sending}
            >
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
          open={callsEnabled && !problem && call.consentOpen}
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
