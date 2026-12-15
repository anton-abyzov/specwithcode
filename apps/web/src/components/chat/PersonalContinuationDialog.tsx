import type {
  EnvironmentId,
  PersonalContinuationPreview,
  ProjectId,
  ScopedThreadRef,
} from "@specweave-studio/contracts";
import { lazy, Suspense } from "react";
import { create } from "zustand";
import { MachineOptionRows } from "../handoff/MachineOptionRows";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

const ConnectedDialog = lazy(() => import("./PersonalContinuationDialogHost"));

export interface PersonalContinuationRequest {
  readonly threadRef: ScopedThreadRef;
  /** The main assistant's draft belongs to the project composer. */
  readonly coordinatorProjectId?: ProjectId;
}

const useRequest = create<{ request: PersonalContinuationRequest | null }>(() => ({
  request: null,
}));

export function requestPersonalContinuation(
  threadRef: ScopedThreadRef,
  coordinatorProjectId?: ProjectId,
) {
  if (useRequest.getState().request) return;
  useRequest.setState({
    request: coordinatorProjectId ? { threadRef, coordinatorProjectId } : { threadRef },
  });
}

export function PersonalContinuationDialogHost() {
  const request = useRequest((state) => state.request);
  return request ? (
    <Suspense fallback={null}>
      <ConnectedDialog request={request} onClose={() => useRequest.setState({ request: null })} />
    </Suspense>
  ) : null;
}

export interface PersonalContinuationDialogProps {
  sourceLabel: string;
  choices: readonly { environmentId: EnvironmentId; label: string; reason: string | null }[];
  selected: EnvironmentId | null;
  preview: Pick<
    PersonalContinuationPreview,
    "messageCount" | "attachmentCount" | "skippedCount"
  > | null;
  hasDraft: boolean;
  draftAttachmentCount?: number;
  checking: boolean;
  submitting: boolean;
  error: string | null;
  onSelect: (id: EnvironmentId) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function count(n: number, name: string) {
  return n.toLocaleString() + " " + name + (n === 1 ? "" : "s");
}

export function PersonalContinuationDialogView(props: PersonalContinuationDialogProps) {
  const { preview, submitting, checking, sourceLabel, selected } = props;
  const target = props.choices.find(
    (choice) => choice.environmentId === selected && !choice.reason,
  );
  const ready = target && preview && !checking && !submitting && !props.error;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) props.onCancel();
      }}
    >
      <DialogPopup className="sm:max-w-md" showCloseButton={!submitting}>
        <DialogHeader>
          <DialogTitle>Continue on another machine</DialogTitle>
          <DialogDescription>
            Open a new topic. Your original conversation stays on {sourceLabel}.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4 text-sm">
            {props.choices.length > 0 && (
              <MachineOptionRows
                aria-label="Run the next message on"
                options={props.choices.map(({ environmentId, label, reason }) => ({
                  value: environmentId,
                  label,
                  reason,
                  disabled: reason !== null,
                  tone: reason ? "off" : "ready",
                }))}
                value={selected}
                disabled={submitting}
                onChange={(id) => props.onSelect(id as EnvironmentId)}
              />
            )}
            <div role="status" className="flex flex-col gap-2">
              {checking ? (
                <p>Checking the conversation…</p>
              ) : target && preview ? (
                <>
                  <p className="font-medium">
                    Copy {count(preview.messageCount, "message")}
                    {preview.attachmentCount > 0 &&
                      " and " + count(preview.attachmentCount, "sent attachment")}
                    .
                  </p>
                  {props.hasDraft && (
                    <p>
                      Your draft
                      {props.draftAttachmentCount === 1
                        ? " and its attachment"
                        : props.draftAttachmentCount
                          ? " and its " + count(props.draftAttachmentCount, "attachment")
                          : ""}{" "}
                      will stay editable.
                    </p>
                  )}
                  {preview.skippedCount > 0 && (
                    <p className="text-warning-foreground">
                      {count(preview.skippedCount, "other message")} will stay on {sourceLabel}.
                    </p>
                  )}
                  <p>
                    Replies may include private information. Local files and permissions stay on{" "}
                    {sourceLabel}.
                  </p>
                  <p className="text-muted-foreground">
                    {target.label} uses its own model and connected accounts. Nothing runs until you
                    send a message.
                  </p>
                </>
              ) : !props.error ? (
                <p className="text-muted-foreground">
                  {props.choices.some((choice) => choice.reason === null)
                    ? "Choose a machine to see what will copy. Open both machines through Persi Connect on an approved device."
                    : "Bring both machines online and turn on Persi in Settings › Persi on each. Connect from an approved device."}
                </p>
              ) : null}
            </div>
            {props.error && (
              <p role="alert" className="text-destructive-foreground">
                {props.error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={props.onCancel} disabled={submitting}>
            Cancel
          </Button>
          {props.error && target && !submitting && (
            <Button
              type="button"
              variant="outline"
              onClick={() => props.onSelect(target.environmentId)}
            >
              Recheck
            </Button>
          )}
          <Button type="button" disabled={!ready} onClick={props.onConfirm}>
            {submitting ? "Copying…" : target ? "Continue on " + target.label : "Continue"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
