import { useRouter } from "@tanstack/react-router";
import { coordinatorCheckout } from "../../studio/workersOnlyCopy";
import { projectWorkspaceSearch } from "../../studio/projectPaneThreads";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "../../logicalProject";
import { useClientSettings } from "../../hooks/useSettings";
import {
  projectDisplayTitle,
  type EnvironmentId,
  type ShareBundleDetail,
  type ShareAddToProjectResult,
} from "@specweave-studio/contracts";
import { isOrdinaryProjectChoice } from "../../studio/projectListVisibility";
import { useProjectCoordinatorHandoff } from "../../hooks/useProjectCoordinatorHandoff";
import { useLegacySidebarEnabled } from "../../hooks/useSettings";
import { useState, useRef } from "react";
import { composerDraftHasUserContent, useComposerDraftStore } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useTx } from "../../i18n";
import { readProjects, useProjects, useServerConfigs } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { shareBundles } from "../../studio/shareBundles";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
  DialogPopup,
} from "../ui/dialog";
import { draftPrompt, unwrap, validFolder } from "./sharingModel";
export function AddToProjectDialog({
  environmentId,
  detail,
  onClose,
}: {
  environmentId: EnvironmentId;
  detail: ShareBundleDetail;
  onClose: () => void;
}) {
  const tx = useTx();
  const configs = useServerConfigs();
  const scratchRootFor = (id: EnvironmentId) => configs.get(id)?.scratchWorkspaceRoot;
  const eligible = (p: ReturnType<typeof readProjects>[number]) =>
    p.environmentId === environmentId &&
    !!p.workspaceRoot?.trim() &&
    isOrdinaryProjectChoice(p, scratchRootFor);
  const projects = useProjects().filter(eligible);
  const [selection, setSelection] = useState<{ id: string; root: string } | null>(null);
  const selected = (p: ReturnType<typeof readProjects>[number]) =>
    p.id === selection?.id && p.workspaceRoot === selection.root;
  const project = projects.find(selected);
  const [unavailable, setUnavailable] = useState(false);
  const coordinator = useProjectCoordinatorHandoff();
  const legacy = useLegacySidebarEnabled();
  const router = useRouter();
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const [queued, setQueued] = useState<{ projectKey: string; checkout: string } | null>(null);
  const [folder, setFolder] = useState("");
  const [review, setReview] = useState<ShareAddToProjectResult | null>(null);
  const [done, setDone] = useState(false);
  const [settings, setSettings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const run = useAtomCommand(shareBundles.addToProject, { reportFailure: false });
  const start = useNewThreadHandler();
  async function submit() {
    if (!validFolder(folder) || lock.current) return;
    const catalog = readProjects();
    const current = catalog.find((p) => eligible(p) && selected(p));
    if (!current) {
      setUnavailable(true);
      return;
    }
    const ref = { environmentId, projectId: current.id };
    lock.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (done) {
        // A failed navigation still leaves the request in the coordinator queue.
        // Even an empty handoff would queue a second workers-only instruction.
        if (queued) {
          await router.navigate({
            to: "/projects/$projectKey",
            params: { projectKey: queued.projectKey },
            search: projectWorkspaceSearch(null, queued.checkout),
          });
          onClose();
          return;
        }
        const prompt = draftPrompt(detail, folder, tx);
        if (!legacy && !scratchRootFor(environmentId)) throw new Error();
        const destination = coordinatorCheckout(current, catalog);
        const outcome = await coordinator(ref, {
          prompt:
            tx("Start a new thread in this project for the following request.") + "\n\n" + prompt,
        });
        if (outcome.kind === "opened") {
          onClose();
          return;
        }
        if (outcome.kind === "unavailable") {
          setQueued({
            projectKey: deriveLogicalProjectKeyFromSettings(destination, grouping),
            checkout: destination.environmentId + ":" + destination.id,
          });
          throw new Error();
        }
        if (!legacy) throw new Error();
        const opened = await start(ref, { environmentSelection: "manual" });
        if (!opened) throw new Error();
        const store = useComposerDraftStore.getState();
        if (composerDraftHasUserContent(store.getComposerDraft(opened.draftId))) throw new Error();
        store.setPrompt(opened.draftId, prompt);
        onClose();
        return;
      }
      const result = unwrap(
        await run({
          environmentId,
          input: {
            projectId: current.id,
            id: detail.manifest.id,
            folder,
            dryRun: !review,
            settings,
          },
        }),
      );
      if (review) setDone(true);
      setReview(result);
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function reset() {
    setUnavailable(false);
    setReview(null);
    setSettings([]);
    setFailed(false);
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{done ? tx("Added to project") : tx("Add to project")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <p className="break-words font-medium">
              <bdi>{detail.manifest.title}</bdi>
            </p>
            {done ? (
              <p className="break-words">
                <bdi>{project && projectDisplayTitle(project, project.title)}</bdi> /{" "}
                <bdi>{folder}</bdi>
              </p>
            ) : (
              <>
                {detail.local.origin === "received" && (
                  <p>
                    {tx(
                      "These files come from another person. They will become ordinary project files.",
                    )}
                  </p>
                )}
                <label className="block">
                  {tx("Project")}
                  <select
                    className="mt-1 block w-full rounded-md border bg-background p-2"
                    disabled={busy || !!review}
                    value={project?.id ?? ""}
                    onChange={(e) => {
                      const choice = projects.find((p) => p.id === e.target.value);
                      setSelection(
                        choice?.workspaceRoot
                          ? { id: choice.id, root: choice.workspaceRoot }
                          : null,
                      );
                      reset();
                    }}
                  >
                    <option value="">{tx("Choose a project")}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {projectDisplayTitle(p, p.title)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  {tx("New folder name")}
                  <Input
                    value={folder}
                    disabled={busy || !!review}
                    onChange={(e) => {
                      setFolder(e.target.value);
                      reset();
                    }}
                  />
                </label>
                {review && review.risks.length === 0 && (
                  <p>
                    {tx(
                      "No scripts, HTML or tool settings were found. Confirm the destination to copy the files.",
                    )}
                  </p>
                )}
                {review && review.risks.length > 0 && (
                  <>
                    <p>
                      {tx(
                        "These files can run code or configure tools. Select each settings file you want to copy.",
                      )}
                    </p>
                    <ul className="divide-y">
                      {review.risks.map((r) => (
                        <li className="py-2 [overflow-wrap:anywhere]" key={r.path}>
                          {r.kind === "settings" ? (
                            <label className="flex items-center gap-2">
                              <Checkbox
                                disabled={busy}
                                checked={settings.includes(r.path)}
                                onCheckedChange={(checked) =>
                                  setSettings((old) =>
                                    checked ? [...old, r.path] : old.filter((p) => p !== r.path),
                                  )
                                }
                              />
                              <bdi>{r.path}</bdi>
                            </label>
                          ) : (
                            <bdi>{r.path}</bdi>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
            {(unavailable || (selection && !project)) && (
              <p role="alert">{tx("This project is no longer available.")}</p>
            )}
            {failed && (
              <p role="alert">
                {done
                  ? tx("Could not open a draft.")
                  : tx("Check the project and choose a new folder that does not exist.")}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter className="flex-wrap">
          <Button disabled={busy} variant="outline" onClick={onClose}>
            {done ? tx("Close") : tx("Cancel")}
          </Button>
          {review && !done && (
            <Button variant="outline" disabled={busy} onClick={reset}>
              {tx("Back")}
            </Button>
          )}
          <Button disabled={busy || !project || !validFolder(folder)} onClick={() => void submit()}>
            {done
              ? queued
                ? tx("Retry")
                : legacy
                  ? tx("Start a thread")
                  : tx("Draft a request in the coordinator")
              : review
                ? tx("Add to project")
                : tx("Review files")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
