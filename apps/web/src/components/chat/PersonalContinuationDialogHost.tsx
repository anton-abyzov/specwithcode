import {
  AuthOrchestrationOperateScope,
  WS_METHODS,
  type EnvironmentId,
  type PersonalContinuationPreview,
  type ProjectId,
} from "@specweave-studio/contracts";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@specweave-studio/client-runtime/state/runtime";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import {
  createContinuationDraft,
  readContinuationDraft,
} from "../../lib/durableComposerDraftBindings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  readProjects,
  readThreadShell,
  useProjects,
  useThreadShell,
  waitForThreadShell,
} from "../../state/entities";
import { readEnvironments, useEnvironments } from "../../state/environments";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useMachineNicknames } from "../../studio/machineNickname";
import {
  checkPreview,
  continuationAttempt,
  continuationChoices,
  continuePersonalConversation,
} from "../../studio/personalContinuation";
import {
  checkDraftSnapshot,
  draftChanged,
  prepareDraftCopy,
  type LocalDraft,
  type PortableDraft,
} from "../../studio/personalContinuationDraft";
import { buildThreadRouteParams } from "../../threadRoutes";
import { toastManager } from "../ui/toast";
import {
  PersonalContinuationDialogView,
  type PersonalContinuationRequest,
} from "./PersonalContinuationDialog";

const previewRpc = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "personal-link:preview-continuation",
  tag: WS_METHODS.personalLinkPreviewContinuation,
});
const prepareRpc = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "personal-link:prepare-continuation",
  tag: WS_METHODS.personalLinkPrepareContinuation,
});
const sendRpc = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "personal-link:send-continuation",
  tag: WS_METHODS.personalLinkSendContinuation,
});

async function call<W, A, E>(
  command: AtomCommand<W, A, E>,
  value: W,
  onRemoved?: () => void,
): Promise<A> {
  const result = await runAtomCommand(appAtomRegistry, command, value, {
    reportFailure: false,
    reportDefect: false,
  });
  if (result._tag === "Success") return result.value;
  const error = squashAtomCommandFailure(result);
  // Only forward the server's user-facing refusal. A transport failure can include
  // an RPC body, a permission token or machine-specific debugging details.
  if (
    error &&
    typeof error === "object" &&
    "_tag" in error &&
    error._tag === "PersonalLinkError" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    // A deleted receipt can never be reused. All uncertain replies, including expired
    // permits, keep their request ID until a successful open.
    if ("code" in error && error.code === "not_found") onRemoved?.();
    throw new Error(error.message);
  }
  throw new Error(
    "Check that both machines are online, up to date and open through Persi Connect on an approved device. Then recheck.",
  );
}

interface Ready {
  preview: PersonalContinuationPreview;
  main: ProjectId | null;
  local: LocalDraft;
  revision: number | undefined;
  draft: PortableDraft | null;
}

export default function PersonalContinuationDialogHost({
  request,
  onClose,
}: {
  request: PersonalContinuationRequest;
  onClose: () => void;
}) {
  const { threadRef, coordinatorProjectId } = request;
  const router = useRouter();
  const name = useMachineNicknames();
  const { environments } = useEnvironments();
  const authorized = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const thread = useThreadShell(threadRef);
  const projects = useProjects();
  const options = continuationChoices({
    threadRef,
    projectId: coordinatorProjectId ?? thread?.projectId ?? null,
    projects,
    machines: environments,
    canOperate: (id) => authorized.has(id),
    name,
  });
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const sending = useRef(false);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  // Always re-read both machine records after a wait. A stale render may precede
  // a revoked grant, a changed coordinator, or a disconnected host.
  function current(destination: EnvironmentId) {
    const list = readProjects();
    const shell = readThreadShell(threadRef);
    const projectId = coordinatorProjectId ?? shell?.projectId ?? null;
    const item = continuationChoices({
      threadRef,
      projectId,
      projects: list,
      machines: readEnvironments(),
      name,
      canOperate: (id) => readEnvironmentScope(id, AuthOrchestrationOperateScope),
    }).find((choice) => choice.environmentId === destination);
    const binding = item?.binding;
    if (!binding || (shell && shell.projectId !== binding.sourceProjectId)) {
      throw new Error(
        "Check that both machines are online and linked in Settings › Persi, then try again.",
      );
    }
    const project = list.find(
      (seat) =>
        seat.environmentId === threadRef.environmentId && seat.id === binding.sourceProjectId,
    );
    const main =
      project?.workspaceSettings?.coordinatorThreadId === threadRef.threadId
        ? binding.sourceProjectId
        : null;
    if (coordinatorProjectId && main !== coordinatorProjectId)
      throw new Error("Reopen the main conversation before continuing.");
    return { binding, main };
  }

  async function select(destination: EnvironmentId) {
    if (sending.current) return;
    const own = ++generation.current;
    setSelected(destination);
    setReady(null);
    setError(null);
    setChecking(true);
    try {
      const { binding, main } = current(destination);
      const preview = await call(previewRpc, {
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, targetEnvironmentId: destination },
      });
      if (own !== generation.current) return;
      checkPreview(binding, preview);
      const { local, host } = await readContinuationDraft(threadRef, main);
      checkDraftSnapshot(local, host);
      const draft = await prepareDraftCopy(local);
      if (own !== generation.current) return;
      checkPreview(current(destination).binding, preview);
      setReady({ preview, local, main, draft, revision: host?.revision });
    } catch (cause) {
      if (own === generation.current)
        setError(cause instanceof Error ? cause.message : "Check the conversation and try again.");
    } finally {
      if (own === generation.current) setChecking(false);
    }
  }

  async function confirm() {
    if (!ready || sending.current || checking || error || !selected) return;
    sending.current = true;
    const own = generation.current;
    setSubmitting(true);
    const { preview, local, main, draft, revision } = ready;
    const check = async () => {
      const latest = await readContinuationDraft(threadRef, main);
      if (latest.host?.revision !== revision || own !== generation.current)
        throw new Error(draftChanged);
      checkDraftSnapshot(latest.local, latest.host, local);
      const next = current(selected);
      if (next.main !== main) throw new Error(draftChanged);
      return next.binding;
    };
    try {
      const attempt = await continuationAttempt(preview.plan);
      const result = await continuePersonalConversation({
        preview,
        requestId: attempt.requestId,
        check,
        prepare: (environmentId, input) => call(prepareRpc, { environmentId, input }),
        send: (environmentId, input) => call(sendRpc, { environmentId, input }, attempt.finish),
      });
      const target = scopeThreadRef(result.environmentId, result.threadId);
      await waitForThreadShell(target);
      const shell = readThreadShell(target);
      if (
        !shell ||
        shell.projectId !== preview.plan.targetProjectId ||
        shell.archivedAt ||
        shell.id !== target.threadId ||
        shell.environmentId !== target.environmentId ||
        own !== generation.current
      ) {
        throw new Error(
          "The new topic has not appeared yet. Reconnect and recheck to open the same copy.",
        );
      }
      checkPreview(current(selected).binding, preview);
      let copied = !draft;
      if (draft && !result.reused && !shell.latestRun) {
        try {
          checkPreview(await check(), preview);
          copied = await createContinuationDraft(target, draft);
        } catch {
          // The history already landed. Preserve both composers and explain what remains.
        }
      }
      if (own !== generation.current) return;
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target),
      });
      attempt.finish();
      onClose();
      if (!copied)
        toastManager.add({
          type: "warning",
          title: "The topic opened without replacing its draft",
          description:
            "Your original draft is still on " +
            name(threadRef.environmentId) +
            ". Check both drafts before sending.",
        });
    } catch (cause) {
      setReady(null);
      setError(
        cause instanceof Error
          ? cause.message
          : "Reconnect the machines and recheck the conversation.",
      );
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <PersonalContinuationDialogView
      sourceLabel={name(threadRef.environmentId)}
      choices={options}
      selected={selected}
      preview={ready?.preview ?? null}
      hasDraft={!!ready?.draft}
      draftAttachmentCount={ready?.draft?.attachments.length ?? 0}
      checking={checking}
      submitting={submitting}
      error={error}
      onSelect={(destination) => void select(destination)}
      onCancel={() => {
        if (!sending.current) {
          generation.current++;
          onClose();
        }
      }}
      onConfirm={() => void confirm()}
    />
  );
}
