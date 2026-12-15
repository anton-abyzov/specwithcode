import { ModTemplate, StarterMod } from "./StarterMods";
import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import type { ModEntry, ModPermission, ModStatus } from "@specweave-studio/contracts";
import { AuthSettingsWriteScope } from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { PuzzleIcon } from "lucide-react";
import { useState } from "react";

import { useModsList, useModsSupport } from "../../mods/ModsHost";
import { ModApproveAction, modApproveBlocked } from "../../mods/ModApproveAction";
import { useEnvironmentCardAnswerPresence } from "../../state/session";
import { useModsStore } from "../../mods/modsStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";

const PERMISSION_COPY: Record<ModPermission, string> = {
  "threads:read": "See session titles, project names and status on this host (never messages)",
  "threads:open": "Open a session, only right after you use the mod",
  "specweave:read":
    "See SpecWeave increment titles, acceptance criteria, task titles and progress in this host's projects (never files, paths or who claimed a task)",
  "usage:read":
    "See each provider's kind (Claude, Codex), used percent, reset time and whether it is signed in (never the name you gave it, the account, plan or tokens)",
  "git:read":
    "See the branch names and pull request titles of every project on this machine, with ahead and behind counts, number of changed files and pull request state (never files, paths or diffs)",
  "artifacts:read":
    "See the names and kinds of what the open session produced (never paths, addresses, contents or messages; the session's title only with access to session titles)",
};

const STATUS_COPY: Record<
  ModStatus,
  { label: string; variant: "success" | "warning" | "info" | "error" | "secondary" }
> = {
  approved: { label: "Running", variant: "success" },
  pending: { label: "Needs review", variant: "info" },
  changed: { label: "Changed, paused", variant: "warning" },
  disabled: { label: "Off", variant: "secondary" },
  invalid: { label: "Cannot load", variant: "error" },
};

function ModRow({
  mod,
  canWrite,
  busy,
  onReview,
  onDisable,
}: {
  mod: ModEntry;
  canWrite: boolean;
  busy: boolean;
  onReview: () => void;
  onDisable: () => void;
}) {
  const tx = useTx();
  const status = STATUS_COPY[mod.status];
  const runtimeError = useModsStore((state) => state.errors[mod.name]);
  return (
    <div className="flex flex-col gap-2 px-3 py-3 sm:px-4" id={`mod-${mod.name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-sm">{mod.name}</span>
          {mod.version ? (
            <span className="text-muted-foreground text-xs">{mod.version}</span>
          ) : null}
          <Badge variant={status.variant}>{status.label}</Badge>
        </div>
        {canWrite ? (
          <div className="flex items-center gap-2">
            {mod.status === "pending" || mod.status === "changed" || mod.status === "disabled" ? (
              <Button size="compact" disabled={busy} onClick={onReview}>
                {mod.status === "disabled" ? tx("Turn on") : tx("Review and approve")}
              </Button>
            ) : null}
            {mod.status === "approved" ? (
              <Button size="compact" variant="outline" disabled={busy} onClick={onDisable}>
                {tx("Turn off")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {mod.description ? <p className="text-muted-foreground text-sm">{mod.description}</p> : null}
      {mod.permissions.length > 0 ? (
        <ul className="list-disc pl-5 text-muted-foreground text-xs">
          {mod.permissions.map((permission) => (
            <li key={permission}>{PERMISSION_COPY[permission]}</li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-xs">
          {tx("Draws its own commands and panes only.")}
        </p>
      )}
      {mod.problems.map((problem) => (
        <p key={problem} className="text-destructive-foreground text-xs">
          {problem}
        </p>
      ))}
      {runtimeError && mod.status === "approved" ? (
        <p className="text-destructive-foreground text-xs">
          {renderRich(tx("Stopped with an error: {runtimeError}"), { runtimeError: runtimeError })}
        </p>
      ) : null}
    </div>
  );
}

export function ModsSettingsPanel() {
  const tx = useTx();
  const environmentId = usePrimaryEnvironmentId();
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const { data, error, isPending, refresh } = useModsList(environmentId);
  const { support, serverVersion } = useModsSupport(environmentId);
  const approveMod = useAtomCommand(serverEnvironment.approveMod, { reportFailure: false });
  const disableMod = useAtomCommand(serverEnvironment.disableMod, { reportFailure: false });
  // Who the machine says this window's session is; only a person's may approve.
  const approveBlocked = modApproveBlocked(useEnvironmentCardAnswerPresence(environmentId));
  const [reviewing, setReviewing] = useState<ModEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (name: string, action: () => ReturnType<typeof approveMod>) => {
    setBusy(name);
    try {
      const result = await action();
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: `Could not update ${name}`,
          description: failure instanceof Error ? failure.message : "The host refused the change.",
        });
      }
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const mods = data?.mods ?? [];
  const starters = mods.filter((mod) => mod.starter);
  const rowProps = (mod: ModEntry) => ({
    mod,
    canWrite: canWrite && environmentId !== null,
    busy: busy !== null,
    onReview: () => setReviewing(mod),
    onDisable: () => {
      if (environmentId === null) return;
      void run(mod.name, () => disableMod({ environmentId, input: { name: mod.name } }));
    },
  });
  return (
    <SettingsPageContainer>
      <SettingsSection title={tx("Mods")} icon={<PuzzleIcon className="size-4" />} id="mods">
        <div className="flex flex-col gap-1 px-3 py-3 text-muted-foreground text-sm sm:px-4">
          <p>
            {tx(
              "Mods add commands, panes and status to the workbench. Each runs in a sandbox with no network, files or credentials, and only after you approve its exact contents. Any edit pauses it until you approve again.",
            )}
          </p>
        </div>
        {support === "unsupported" ? (
          <p className="px-3 py-3 text-muted-foreground text-sm sm:px-4">
            {renderRich(
              tx(
                "The Persi service this app is connected to{value} is older than Mods, so it has no mods to show. Update that service to list, approve and run mods.",
              ),
              { value: serverVersion ? ` (version ${serverVersion})` : "" },
            )}
          </p>
        ) : null}
        {error ? (
          <p className="px-3 py-3 text-destructive-foreground text-sm sm:px-4">{error}</p>
        ) : null}
        {starters.length > 0 && (
          <div className="space-y-2 px-3 py-3 sm:px-4">
            <h3 className="text-sm font-semibold">{tx("Persi starters")}</h3>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Review access before turning one on. Open it here or search its name in the command palette.",
              )}
            </p>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3">
              {starters.map((mod) => (
                <StarterMod key={mod.name} {...rowProps(mod)} />
              ))}
            </div>
          </div>
        )}
        {data && (
          <div className="space-y-2 px-3 py-3 sm:px-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{tx("Local mods")}</h3>
              <Button
                size="compact"
                variant="outline"
                disabled={isPending || busy !== null}
                onClick={() => refresh()}
              >
                {tx("Refresh")}
              </Button>
            </div>
            <details className="text-sm text-muted-foreground">
              <summary className="cursor-pointer">
                {tx("Build a mod yourself or ask an agent")}
              </summary>
              <div className="mt-2 space-y-2">
                <p>
                  {tx(
                    "Create a uniquely named folder here with mod.json and register.js. A local folder with a starter’s name hides that starter.",
                  )}
                </p>
                <code className="block break-all text-xs">{data.modsDir}</code>
                <ModTemplate />
                <p>
                  {tx(
                    "Ask your agent to validate the folder, then refresh this list and review the files and permissions.",
                  )}
                </p>
                <code className="block break-all text-xs">
                  specweave-studio mods validate &lt;folder&gt;
                </code>
              </div>
            </details>
          </div>
        )}
        {mods
          .filter((mod) => !mod.starter)
          .map((mod) => (
            <ModRow key={mod.name} {...rowProps(mod)} />
          ))}
      </SettingsSection>
      <AlertDialog
        open={reviewing !== null}
        onOpenChange={(open) => {
          if (!open) setReviewing(null);
        }}
      >
        <AlertDialogPopup className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {renderRich(tx("Approve {name}?"), { name: reviewing?.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {reviewing?.starter
                ? tx(
                    "This starter comes with Persi. Approval runs this exact version in every window connected to this host. A change to its contents requires another review.",
                  )
                : renderRich(
                    tx(
                      "Read the files in {value}/{name} first. This approves exactly the contents with this fingerprint; the CLI's validate command prints the same one.",
                    ),
                    { value: data?.modsDir ?? "the mods folder", name: reviewing?.name },
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-2 px-6 text-sm">
            <span className="break-all font-mono text-xs">{reviewing?.sha256}</span>
            {reviewing && reviewing.permissions.length > 0 ? (
              <ul className="list-disc pl-5">
                {reviewing.permissions.map((permission) => (
                  <li key={permission}>{PERMISSION_COPY[permission]}</li>
                ))}
              </ul>
            ) : (
              <span>{tx("It asks for no permissions beyond drawing its own UI.")}</span>
            )}
            <span className="text-muted-foreground text-xs">
              {tx(
                "A mod can never answer approvals, grant folders, choose accounts or start a turn.",
              )}
            </span>
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {tx("Cancel")}
            </AlertDialogClose>
            <ModApproveAction
              blocked={approveBlocked}
              onApprove={() => {
                const mod = reviewing;
                setReviewing(null);
                if (mod === null || environmentId === null || mod.sha256 === undefined) return;
                const sha256 = mod.sha256;
                void run(mod.name, () =>
                  approveMod({ environmentId, input: { name: mod.name, sha256 } }),
                );
              }}
            />
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsPageContainer>
  );
}
