/**
 * How far Persi reaches, in its Environment settings (1687 AC-06, AC-07).
 * "Use all my projects" never changes anything here: it raises the one card in
 * Persi's conversation, and only the person's answer there turns the reach on.
 * Turning it back off is a plain save: narrowing needs no card.
 */
import { useState } from "react";
import type { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { projectWorkspace } from "../../studio/projectWorkspace";

export function AssistantReachControl({
  environmentId,
  projectId,
  reach,
  revision,
  disabled,
  onSaved,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  reach: "folders" | "all" | undefined;
  revision: number;
  disabled: boolean;
  onSaved: () => void;
}) {
  const propose = useAtomCommand(projectWorkspace.assistantReachPropose, { reportFailure: false });
  const update = useAtomCommand(projectEnvironment.update);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const offer = async () => {
    setBusy(true);
    setNote(null);
    const result = await propose({ environmentId, input: { projectId } });
    setBusy(false);
    setNote(
      result._tag === "Failure"
        ? "The card could not be raised. Try again."
        : "Persi shows you a card in its conversation. Decide there.",
    );
  };

  const revert = async () => {
    setBusy(true);
    setNote(null);
    const result = await update({
      environmentId,
      input: {
        projectId,
        workspaceSettings: { expectedRevision: revision, reach: "folders" },
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setNote("The reach could not be changed. Try again.");
      return;
    }
    setNote(null);
    onSaved();
  };

  return (
    <div className="project-settings-field">
      {reach === "all" ? (
        <>
          <p className="project-muted">
            Persi can send work to the coordinators of all your projects from its narrow
            conversations. Reading a project&apos;s status follows that project&apos;s own Persi
            switch, whatever this setting says. Projects switched off for Persi stay off.
          </p>
          <button
            className="project-control"
            disabled={disabled || busy}
            onClick={() => void revert()}
          >
            Use only approved folders
          </button>
        </>
      ) : (
        <>
          <p className="project-muted">
            Persi sends work only to projects inside the folders you approved. It still reads the
            status of any project whose own Persi switch is on; turn that switch off in a
            project&apos;s settings to keep Persi out. Persi can also send work to every project,
            from narrow conversations only: you decide on a card in Persi&apos;s conversation.
          </p>
          <button
            className="project-control"
            disabled={disabled || busy}
            onClick={() => void offer()}
          >
            Use all my projects…
          </button>
        </>
      )}
      {note === null ? null : <p className="project-muted">{note}</p>}
    </div>
  );
}
