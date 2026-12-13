import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import { memo } from "react";
import { type PendingApproval } from "../../session-logic";
import { cn } from "~/lib/utils";
import { ComposerBanner } from "./ComposerBanner";
import { OnActionMachine, type ActionMachine } from "../../studio/actionMachine";
import { McpElicitationForm, type McpElicitationFormProps } from "./McpElicitationForm";
import { McpElicitationUrlCard } from "./McpElicitationUrlCard";
import { PersonOnlyTailnetNote, usePersonOnlyAcceptBlock } from "./CardAnswerNote";

/**
 * An MCP server's form the person can still answer: drawn as the form, with
 * its own Submit, Decline and Cancel instead of the approval actions (1481).
 */
export const isMcpElicitationFormApproval = (approval: PendingApproval) =>
  approval.requestKind === "mcp-elicitation" &&
  approval.elicitation?.mode === "form" &&
  approval.responseCapability === "live";

/** An MCP server's link the person can still answer: drawn as the link card (1498). */
export const isMcpElicitationUrlApproval = (approval: PendingApproval) =>
  approval.requestKind === "mcp-elicitation" &&
  approval.elicitation?.mode === "url" &&
  approval.responseCapability === "live";

/** A form or a link card: it brings its own actions, so the approval actions hide. */
export const isMcpElicitationCardApproval = (approval: PendingApproval) =>
  isMcpElicitationFormApproval(approval) || isMcpElicitationUrlApproval(approval);

interface ComposerPendingApprovalPanelProps {
  approval: PendingApproval;
  pendingCount: number;
  className?: string;
  /** The thread's machine when it is not the window's own (1427 AC-07). */
  machine?: ActionMachine | null | undefined;
  /** Answers an MCP server's form or link; without it the card shows as a plain approval. */
  onRespond?: McpElicitationFormProps["onRespond"];
  disabled?: boolean;
  isResponding?: boolean;
}

export const ComposerPendingApprovalPanel = memo(function ComposerPendingApprovalPanel({
  approval,
  pendingCount,
  className,
  machine,
  onRespond,
  disabled = false,
  isResponding = false,
}: ComposerPendingApprovalPanelProps) {
  const tx = useTx();
  // Over a fleet-paired tailnet route the machine refuses an accept (1550 AC-06).
  const acceptBlockedOn = usePersonOnlyAcceptBlock();
  if (onRespond !== undefined && approval.elicitation && isMcpElicitationUrlApproval(approval)) {
    return (
      <McpElicitationUrlCard
        key={approval.requestId}
        requestId={approval.requestId}
        elicitation={approval.elicitation}
        pendingCount={pendingCount}
        disabled={disabled}
        isResponding={isResponding}
        machine={machine}
        onRespond={onRespond}
      />
    );
  }
  if (onRespond !== undefined && approval.elicitation && isMcpElicitationFormApproval(approval)) {
    return (
      <McpElicitationForm
        key={approval.requestId}
        requestId={approval.requestId}
        elicitation={approval.elicitation}
        pendingCount={pendingCount}
        disabled={disabled}
        isResponding={isResponding}
        machine={machine}
        onRespond={onRespond}
      />
    );
  }
  const Detail = approval.requestKind === "mcp-elicitation" ? "span" : "code";
  const fallbackLabel =
    approval.requestKind === "mcp-elicitation"
      ? "App access approval"
      : approval.requestKind === "command"
        ? "Command approval"
        : approval.requestKind === "file-read"
          ? "File read approval"
          : approval.requestKind === "permission"
            ? "App permission approval"
            : "File change approval";
  const detailAriaLabel =
    approval.requestKind === "mcp-elicitation"
      ? "App access request"
      : approval.requestKind === "command"
        ? "Command"
        : approval.requestKind === "file-read"
          ? "File to read"
          : approval.requestKind === "permission"
            ? "Permission request"
            : "File change";

  const fileChange = approval.requestKind === "file-change" ? approval.fileChange : undefined;
  const notResumable = approval.responseCapability === "not_resumable";
  // A code well: long commands and paths wrap instead of scrolling sideways.
  const codeWell =
    "block w-full min-w-0 rounded-md bg-foreground/[0.04] px-2.5 py-1.5 font-mono text-xs/4 text-foreground whitespace-pre-wrap wrap-anywhere dark:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70";
  const hasFileDetails = Boolean(
    fileChange?.fileName || fileChange?.diffStr || fileChange?.changes?.length,
  );
  const previewUnavailable = (
    <span className="text-xs text-muted-foreground">{tx("Preview unavailable")}</span>
  );

  return (
    <span
      aria-label={fallbackLabel}
      className={cn("flex min-w-0 flex-1 flex-col items-stretch gap-1.5", className)}
      role="group"
    >
      <span className="flex w-full min-w-0 items-center gap-2 text-2xs text-muted-foreground">
        <span className="shrink-0 font-medium text-warning-foreground">{fallbackLabel}</span>
        <OnActionMachine machine={machine} />
        {approval.appName ? <span className="min-w-0 truncate">{approval.appName}</span> : null}
        {pendingCount > 1 ? (
          <span className="ml-auto shrink-0 tabular-nums">
            {renderRich(tx("1 of {pendingCount}"), { pendingCount: pendingCount })}
          </span>
        ) : null}
      </span>
      {notResumable ? (
        <span className="text-xs text-muted-foreground" role="status">
          {tx("Provider process is gone — interrupt or restart the run to respond.")}
        </span>
      ) : (
        <Detail
          aria-label={detailAriaLabel}
          className={cn(
            codeWell,
            // About seven lines, then a thin vertical scrollbar.
            "max-h-31 overflow-y-auto [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5",
            approval.requestKind === "mcp-elicitation" && "font-sans wrap-break-word break-normal",
          )}
          data-approval-detail="complete"
          tabIndex={0}
        >
          {approval.detail || fallbackLabel}
        </Detail>
      )}
      {fileChange && hasFileDetails ? (
        // One bounded list for every file, so a many-file change never pushes the composer away.
        <ComposerBanner.Scroll className="max-h-[min(20rem,36dvh)]">
          <span className="flex w-full min-w-0 flex-col gap-1.5">
            <code aria-label={tx("File path")} className={codeWell} tabIndex={0}>
              {fileChange.fileName}
            </code>
            {fileChange.diffStr ? (
              <code aria-label={tx("Supplied patch")} className={codeWell} tabIndex={0}>
                {fileChange.diffStr}
              </code>
            ) : null}
            {fileChange.changes?.map((change, index) => (
              <span className="flex w-full min-w-0 flex-col gap-1" key={index}>
                {change.oldPath ? (
                  <code aria-label={tx("Previous file path")} className={codeWell} tabIndex={0}>
                    {change.oldPath}
                  </code>
                ) : null}
                <code aria-label={tx("File path")} className={codeWell} tabIndex={0}>
                  {change.path}
                </code>
                {change.diffStr ? (
                  <code aria-label={tx("Supplied patch")} className={codeWell} tabIndex={0}>
                    {change.diffStr}
                  </code>
                ) : (
                  previewUnavailable
                )}
              </span>
            ))}
            {!fileChange.diffStr && !fileChange.changes?.length ? previewUnavailable : null}
          </span>
        </ComposerBanner.Scroll>
      ) : null}
      {approval.requestKind === "file-change" && !hasFileDetails ? previewUnavailable : null}
      {acceptBlockedOn !== null && !notResumable ? (
        <PersonOnlyTailnetNote machine={acceptBlockedOn} />
      ) : null}
    </span>
  );
});
