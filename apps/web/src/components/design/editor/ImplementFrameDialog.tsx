import type { DesignThreadBinding } from "@specweave-studio/contracts";
import { SearchIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import {
  FinderDictationButton,
  FinderDictationStatus,
  useFinderDictation,
} from "~/components/FinderDictation";
import { filterByFinderQuery } from "~/components/finderSearch";
import { useThreadShells } from "~/state/entities";
import type { DesignCodingThread } from "./backend";
import type { ImplementTarget as Target } from "./handoff";

const sameBinding = (a: DesignThreadBinding, b: DesignThreadBinding) =>
  a.environmentId === b.environmentId && a.threadId === b.threadId;

/**
 * Picks the coding thread that receives "Implement this frame": a new thread
 * in the design's project, or one of its existing threads. Without a ready
 * provider a new thread is created with the frame waiting in its composer.
 */
export function ImplementFrameDialog({
  open,
  onOpenChange,
  frameName,
  threads,
  canStartNew,
  providerReady = true,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  frameName: string;
  threads: readonly DesignCodingThread[];
  canStartNew: boolean;
  /** False when no provider on the design's machine can start a turn. */
  providerReady?: boolean;
  onSend: (target: Target) => Promise<void>;
}) {
  const [target, setTarget] = useState<Target | null>(canStartNew ? { kind: "new" } : null);
  const [query, setQuery] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  // Closing the dialog turns the microphone off.
  const dictation = useFinderDictation({
    inputRef: findRef,
    onChange: setQuery,
    open,
    scope: "implement-frame-thread",
  });
  const shells = useThreadShells(open);
  const shellByKey = useMemo(
    () => new Map(shells.map((shell) => [`${shell.environmentId}:${shell.id}`, shell] as const)),
    [shells],
  );
  const shown = useMemo(
    () =>
      filterByFinderQuery(threads, query, {
        kind: "thread",
        texts: (thread) => [thread.title],
        // "yesterday": the project's threads active then, from the shells already loaded.
        activity: (thread) => {
          const shell = shellByKey.get(
            `${thread.binding.environmentId}:${thread.binding.threadId}`,
          );
          return shell ? [shell.createdAt, shell.updatedAt, shell.latestUserMessageAt] : [];
        },
      }).slice(0, 50),
    [threads, query, shellByKey],
  );
  const send = async () => {
    if (target === null) return;
    setSending(true);
    setError(null);
    try {
      await onSend(target);
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md" data-testid="implement-frame-dialog">
        <DialogHeader>
          <DialogTitle>Implement {frameName}</DialogTitle>
          <DialogDescription data-testid="implement-frame-description">
            {providerReady
              ? "Sends the frame as JSON with a PNG, the tokens it uses and the matching design-system components to a coding thread."
              : "Puts the frame as JSON with a PNG, the tokens it uses and the matching design-system components in a coding thread. No provider is ready, so a new thread holds it for you to send."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            <div role="radiogroup" aria-label="Coding thread" className="flex flex-col gap-1">
              {canStartNew && (
                <Option
                  selected={target?.kind === "new"}
                  onSelect={() => setTarget({ kind: "new" })}
                  title="New coding thread"
                  detail={
                    providerReady
                      ? "Starts in this design's project with its worker model"
                      : "Created in this design's project with the frame waiting to send. Nothing runs until you press Send."
                  }
                />
              )}
              {threads.length > 6 && (
                <InputGroup className="mt-1">
                  <InputGroupAddon>
                    <SearchIcon aria-hidden className="size-3" />
                  </InputGroupAddon>
                  <InputGroupInput
                    ref={findRef}
                    size="compact"
                    placeholder="Find a thread"
                    aria-label="Find a thread"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                  />
                  {dictation.available ? (
                    <InputGroupAddon align="inline-end">
                      <FinderDictationButton dictation={dictation} label="threads" />
                    </InputGroupAddon>
                  ) : null}
                </InputGroup>
              )}
              {threads.length > 6 && <FinderDictationStatus dictation={dictation} />}
              <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
                {shown.map((thread) => (
                  <Option
                    key={`${thread.binding.environmentId}:${thread.binding.threadId}`}
                    selected={
                      target?.kind === "existing" && sameBinding(target.binding, thread.binding)
                    }
                    onSelect={() => setTarget({ kind: "existing", binding: thread.binding })}
                    title={thread.title}
                    detail="Existing thread"
                  />
                ))}
              </div>
              {!canStartNew && threads.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  This design has no project, so there is no coding thread to send it to. Copy it to
                  a project first.
                </p>
              )}
            </div>
            {error !== null && <p className="text-xs text-destructive-foreground">{error}</p>}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={target === null || sending} onClick={() => void send()}>
            {sending && <Spinner />}
            {target?.kind === "new" && !providerReady ? "Create thread" : "Send frame"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Option({
  selected,
  onSelect,
  title,
  detail,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  detail: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={cn(
        "flex flex-col rounded-md border px-3 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        selected ? "border-primary bg-primary/5" : "border-border",
      )}
      onClick={onSelect}
    >
      <span className="truncate text-sm">{title}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </button>
  );
}
