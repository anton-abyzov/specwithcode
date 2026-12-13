import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import type { EnvironmentId, ProjectReadFileError } from "@specweave-studio/contracts";
import { type ReactNode, useEffect, useState } from "react";

import { useFileMachines, type FileMachine } from "./fileMachines";
import { folderEntriesOnHost } from "./useExistingFileLinks";

const MAX_SIMILAR_FILES = 8;

/**
 * A read that failed finding the file, never one the server refused: a
 * protected file keeps its refusal rather than reading as missing.
 */
export function mayBeMissing(readError: ProjectReadFileError | null): boolean {
  return (
    readError !== null &&
    readError.failure === "operation_failed" &&
    readError.reason === undefined &&
    (readError.operation === "realpath-target" || readError.operation === "open")
  );
}

/** Files beside a missing one that a reader likely meant: same extension, same leading name. */
export function similarFileNames(name: string, siblings: ReadonlyArray<string>): string[] {
  const extension = /\.[^.]+$/.exec(name)?.[0] ?? "";
  const shared = (other: string) => {
    let length = 0;
    while (length < Math.min(name.length, other.length) && name[length] === other[length]) {
      length++;
    }
    return length;
  };
  return siblings
    .filter((sibling) => sibling !== name && sibling.endsWith(extension) && shared(sibling) >= 3)
    .toSorted((left, right) => shared(right) - shared(left) || left.localeCompare(right))
    .slice(0, MAX_SIMILAR_FILES);
}

type Check =
  | { readonly kind: "checking" }
  | { readonly kind: "offline" }
  | { readonly kind: "present" }
  | { readonly kind: "folder-missing"; readonly elsewhere: ReadonlyArray<FileMachine> }
  | {
      readonly kind: "missing";
      readonly similar: ReadonlyArray<string>;
      readonly elsewhere: ReadonlyArray<FileMachine>;
    };

/** The machines among `others` whose `folder` has a file `name` (not a folder), read in parallel; a failed read is a no. */
async function machinesWithFile(
  others: ReadonlyArray<FileMachine>,
  folder: string,
  name: string,
): Promise<ReadonlyArray<FileMachine>> {
  const found = await Promise.all(
    others.map((machine) =>
      folderEntriesOnHost(machine.environmentId, folder)
        .catch(() => null)
        .then(
          (entries) =>
            entries?.some((entry) => entry.kind === "file" && entry.path === name) === true,
        ),
    ),
  );
  return others.filter((_, index) => found[index]);
}

/**
 * Why a file did not open, told plainly and with the machine it was looked
 * for on: the host lists its folder, so a file that is not there says "File
 * not found on <machine>", with its full path and the files beside it that
 * look like what was meant (`findings-B.md` for `findings-{B,C,D,E}.md`). A
 * machine that cannot be reached says it is offline. When the file is on
 * another machine this device reaches, it offers "Open from <machine>". Any
 * other failure keeps the server's own words.
 */
export function MissingFileNotice(props: {
  readonly environmentId: EnvironmentId;
  /** Absolute host path of the file that did not open. */
  readonly path: string;
  readonly error: string | null;
  readonly onOpen?: ((path: string) => void) | undefined;
  /** Opens the same path read-only from another machine that has it; without it none is offered. */
  readonly onOpenFrom?: ((machine: FileMachine, path: string) => void) | undefined;
  readonly actions?: ReactNode;
}) {
  const tx = useTx();
  const { environmentId, path } = props;
  const machines = useFileMachines(environmentId);
  const { home } = machines;
  const lookElsewhere = props.onOpenFrom !== undefined;
  // Read in the effect without restarting it whenever another machine's reach changes.
  const othersKey = lookElsewhere
    ? machines.others.map((machine) => machine.environmentId).join("\u0000")
    : "";
  const slash = path.lastIndexOf("/");
  const folder = slash > 0 ? path.slice(0, slash) : "/";
  const name = path.slice(slash + 1);
  // The answer is kept with the path it is about, so another path checks afresh.
  const [answer, setAnswer] = useState<{ readonly path: string; readonly check: Check } | null>(
    null,
  );
  const check: Check = answer?.path === path ? answer.check : { kind: "checking" };

  useEffect(() => {
    let active = true;
    const settle = (next: Check) => {
      if (active) setAnswer({ path, check: next });
    };
    if (home.offline) {
      settle({ kind: "offline" });
      return () => {
        active = false;
      };
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `others` changes through `othersKey`.
    const others = machines.others;
    void folderEntriesOnHost(environmentId, folder)
      .catch(() => null)
      .then(async (entries) => {
        if (entries?.some((entry) => entry.path === name)) return settle({ kind: "present" });
        const elsewhere = lookElsewhere ? await machinesWithFile(others, folder, name) : [];
        if (entries === null || entries === undefined)
          return settle({ kind: "folder-missing", elsewhere });
        const files = entries
          .filter((entry) => entry.kind === "file" && !entry.path.includes("/"))
          .map((entry) => entry.path);
        settle({ kind: "missing", similar: similarFileNames(name, files), elsewhere });
      });
    return () => {
      active = false;
    };
  }, [environmentId, folder, name, path, home.offline, lookElsewhere, othersKey]);

  if (check.kind === "checking") {
    return <p className="p-4 text-muted-foreground text-sm">{tx("Checking where the file is…")}</p>;
  }
  if (check.kind === "offline") {
    return (
      <div className="flex flex-col gap-2 p-4 text-sm" role="status" data-offline-file={path}>
        <p>{`${home.name} is offline, so ${name} cannot be opened now.`}</p>
        <p className="break-all font-mono text-muted-foreground text-xs">{path}</p>
        <p className="text-muted-foreground">{`Open it again once ${home.name} is back online.`}</p>
        <div className="flex gap-1">{props.actions}</div>
      </div>
    );
  }
  // A folder that cannot be listed still leaves the file not found, said with its path.
  if (check.kind === "present") {
    return (
      <div className="flex flex-col items-start gap-2 p-4 text-sm" role="alert">
        <p className="text-destructive-foreground">{props.error ?? `${name} could not be read.`}</p>
        <div className="flex gap-1">{props.actions}</div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 p-4 text-sm" role="status" data-missing-file={path}>
      <p>
        {check.kind === "folder-missing"
          ? `File not found on ${home.name}: its folder does not exist or cannot be read there.`
          : `File not found on ${home.name}.`}
      </p>
      <p className="break-all font-mono text-muted-foreground text-xs">{path}</p>
      {check.elsewhere.length > 0 && props.onOpenFrom ? (
        <div className="flex flex-wrap items-center gap-2" data-file-elsewhere="true">
          <span>{`${name} is on ${check.elsewhere.map((machine) => machine.name).join(", ")}.`}</span>
          {check.elsewhere.map((machine) => (
            <button
              key={machine.environmentId}
              type="button"
              className="rounded-md border px-2 py-0.5 text-xs hover:bg-accent"
              onClick={() => props.onOpenFrom?.(machine, path)}
            >
              {`Open from ${machine.name}`}
            </button>
          ))}
        </div>
      ) : null}
      {check.kind === "missing" && check.similar.length > 0 ? (
        <>
          <p>{renderRich(tx("Files with similar names in {folder}:"), { folder: folder })}</p>
          <ul className="flex flex-col gap-1" data-similar-files="true">
            {check.similar.map((similar) => (
              <li key={similar}>
                {props.onOpen ? (
                  <button
                    type="button"
                    className="font-mono text-xs underline underline-offset-2 hover:text-foreground"
                    onClick={() => props.onOpen?.(`${folder}/${similar}`)}
                  >
                    {similar}
                  </button>
                ) : (
                  <span className="font-mono text-xs">{similar}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="flex gap-1">{props.actions}</div>
    </div>
  );
}
