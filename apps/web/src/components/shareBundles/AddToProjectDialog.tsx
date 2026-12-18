import {
  projectDisplayTitle,
  type EnvironmentId,
  type ShareBundleDetail,
  type ShareAddToProjectResult,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import { useState, useRef } from "react";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useTx } from "../../i18n";
import { useProjects } from "../../state/entities";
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
  const projects = useProjects().filter(
    (p) => p.environmentId === environmentId && !isPersonalAssistantProject(p),
  );
  const [projectId, setProjectId] = useState("");
  const project = projects.find((p) => p.id === projectId);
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
    if (!project || !validFolder(folder) || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (done) {
        const opened = await start(
          { environmentId, projectId: project.id },
          { environmentSelection: "manual" },
        );
        if (!opened) throw new Error();
        const store = useComposerDraftStore.getState();
        if (store.getComposerDraft(opened.draftId)?.prompt) throw new Error();
        store.setPrompt(opened.draftId, draftPrompt(detail, folder, tx));
        return;
      }
      const result = unwrap(
        await run({
          environmentId,
          input: {
            projectId: project.id,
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
                <bdi>{project?.title}</bdi> / <bdi>{folder}</bdi>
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
                    value={projectId}
                    onChange={(e) => {
                      setProjectId(e.target.value);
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
            {done ? tx("Start a thread") : review ? tx("Add to project") : tx("Review files")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
