/** The Cases section of the Evals view: the case table, the case form, drafting and saving. */
import type {
  SkillEvalCase,
  SkillEvalCaseSet,
  SkillEvalCaseSource,
  SkillEvalGrader,
  SkillEvalsSaveCasesResult,
} from "@specweave-studio/contracts";
import { useState } from "react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { SkillEvalTableScroll } from "./SkillEvalTableScroll";
import {
  caseIdProblem,
  evalsPathLabel,
  formatFieldChecks,
  isSyntheticOnly,
  nextCaseId,
  parseFieldChecks,
  SKILL_EVAL_DRAFT_MAX,
  sourceLabel,
  splitLabel,
  unverifiedCount,
} from "./SkillEvalsPanel.logic";

export interface SkillEvalSaveState {
  readonly busy: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  readonly preview: SkillEvalsSaveCasesResult | null;
}

export function SkillEvalCases({
  cases,
  caseSet,
  unsaved,
  canWrite,
  canDraft,
  draftBlocker,
  draftModelLabel,
  save,
  projectFolder,
  onChange,
  onDraft,
  onPreviewSave,
  onConfirmSave,
  onCancelSave,
  onDiscard,
}: {
  cases: ReadonlyArray<SkillEvalCase>;
  caseSet: SkillEvalCaseSet;
  unsaved: boolean;
  canWrite: boolean;
  canDraft: boolean;
  /** Why drafting is not possible now, or null. */
  draftBlocker: string | null;
  draftModelLabel: string | null;
  save: SkillEvalSaveState;
  /** The project folder the skill is read from, to show the evals file's path inside it. */
  projectFolder?: string | undefined;
  onChange: (cases: ReadonlyArray<SkillEvalCase>) => void;
  onDraft: (count: number) => Promise<string | null>;
  onPreviewSave: () => void;
  onConfirmSave: () => void;
  onCancelSave: () => void;
  onDiscard: () => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [draftCount, setDraftCount] = useState(5);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const unverified = unverifiedCount(cases);
  const synthetic = isSyntheticOnly(cases);
  const editingCase =
    editing && editing !== "new" ? cases.find((c) => c.id === editing) : undefined;

  const replace = (next: SkillEvalCase) =>
    onChange(cases.map((c) => (c.id === next.id ? next : c)));

  const runDraft = async () => {
    setDrafting(true);
    setDraftError(null);
    const error = await onDraft(Math.max(1, Math.min(SKILL_EVAL_DRAFT_MAX, draftCount)));
    setDrafting(false);
    setDraftError(error);
  };

  return (
    <section className="space-y-3" aria-label="Cases">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Cases</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {synthetic ? <Badge variant="warning">Synthetic only</Badge> : null}
          {unverified > 0 ? <Badge variant="warning">{unverified} unverified</Badge> : null}
          <span className="text-xs text-muted-foreground">
            {cases.length} {cases.length === 1 ? "case" : "cases"}
          </span>
        </div>
      </div>
      {synthetic ? (
        <p className="text-xs text-muted-foreground">
          No case was written by a person. The verdict can only be directional.
        </p>
      ) : null}

      {cases.length === 0 ? (
        <p className="text-muted-foreground">
          No cases yet. Add one by hand or draft some with a model, then review each one.
        </p>
      ) : (
        <SkillEvalTableScroll>
          <table className="w-full min-w-[30rem] text-left text-xs" aria-label="Eval cases">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Case</th>
                <th className="px-2 py-1.5 font-medium">Split</th>
                <th className="px-2 py-1.5 font-medium">Source</th>
                <th className="px-2 py-1.5 font-medium">Tag</th>
                <th className="px-2 py-1.5 font-medium">Group</th>
                <th className="px-2 py-1.5 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {cases.map((c) => (
                <tr key={c.id} className="border-t align-top" data-testid={`eval-case-${c.id}`}>
                  <td className="max-w-[18rem] px-2 py-1.5">
                    <p className="whitespace-nowrap font-mono text-2xs text-muted-foreground">
                      {c.id}
                    </p>
                    <p className="line-clamp-2 break-words text-sm">{c.name ?? c.prompt}</p>
                    <p className="text-2xs text-muted-foreground">
                      {c.grader === "exact" ? "Exact" : `Structured, ${c.checks.length} checks`}
                    </p>
                  </td>
                  <td className="px-2 py-1.5">
                    <Badge variant="outline" size="sm">
                      {splitLabel(c.split)}
                    </Badge>
                  </td>
                  <td className="px-2 py-1.5">
                    <Badge variant={c.source === "generated" ? "info" : "secondary"} size="sm">
                      {sourceLabel(c.source)}
                    </Badge>
                    {c.draftedBy ? (
                      <p className="mt-0.5 text-2xs text-muted-foreground">
                        Drafted by {c.draftedBy}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5">{c.tags[0] ?? ""}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 font-mono">{c.group ?? ""}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {c.verified ? (
                        <Button
                          size="xs"
                          variant="outline"
                          aria-label={`Edit ${c.id}`}
                          onClick={() => setEditing(c.id)}
                        >
                          Edit
                        </Button>
                      ) : (
                        <>
                          <Badge variant="warning" size="sm">
                            Unverified
                          </Badge>
                          {/* Approval happens in the form, where the expected answer and checks show. */}
                          <Button
                            size="xs"
                            variant="outline"
                            aria-label={`Review ${c.id}`}
                            onClick={() => setEditing(c.id)}
                          >
                            Review
                          </Button>
                        </>
                      )}
                      <Button
                        size="xs"
                        variant="destructive-outline"
                        aria-label={`Remove ${c.id}`}
                        onClick={() => onChange(cases.filter((other) => other.id !== c.id))}
                      >
                        Remove
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </SkillEvalTableScroll>
      )}

      {editing !== null ? (
        <SkillEvalCaseForm
          key={editing}
          existing={editingCase}
          cases={cases}
          newId={nextCaseId(cases)}
          onCancel={() => setEditing(null)}
          onSubmit={(next) => {
            if (editingCase) replace(next);
            else onChange([...cases, next]);
            setEditing(null);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
            Add case
          </Button>
          <label className="text-xs text-muted-foreground">
            Cases to draft
            <Input
              type="number"
              min={1}
              max={SKILL_EVAL_DRAFT_MAX}
              aria-label="Cases to draft"
              className="mt-1 w-20"
              value={draftCount}
              onChange={(e) => setDraftCount(Number(e.target.value) || 1)}
            />
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={!canDraft || draftBlocker !== null || drafting}
            title={draftBlocker ?? undefined}
            onClick={() => void runDraft()}
          >
            {drafting ? <Spinner className="size-3.5" /> : null}
            Draft cases with model
          </Button>
        </div>
      )}
      {draftBlocker ? (
        <p className="text-xs text-muted-foreground">{draftBlocker}</p>
      ) : draftModelLabel ? (
        <p className="text-xs text-muted-foreground">
          Drafts use {draftModelLabel}. Drafted answers stay unverified until you approve or edit
          them.
        </p>
      ) : null}
      {draftError ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {draftError}
        </p>
      ) : null}

      <SkillEvalSaveBar
        projectFolder={projectFolder}
        caseSet={caseSet}
        unsaved={unsaved}
        canWrite={canWrite}
        save={save}
        onPreview={onPreviewSave}
        onConfirm={onConfirmSave}
        onCancel={onCancelSave}
        onDiscard={onDiscard}
      />
    </section>
  );
}

function SaveTarget({ path, projectFolder }: { path: string; projectFolder: string | undefined }) {
  const [showFull, setShowFull] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 text-sm">
        {showFull ? "Full path" : "In this project"}:{" "}
        <span className="wrap-anywhere font-mono text-xs" data-testid="eval-save-target">
          {showFull ? path : evalsPathLabel(path, projectFolder)}
        </span>
      </p>
      <Button size="xs" variant="outline" type="button" onClick={() => setShowFull(!showFull)}>
        {showFull ? "Hide full path" : "Show full path"}
      </Button>
    </div>
  );
}

function SkillEvalSaveBar({
  projectFolder,
  caseSet,
  unsaved,
  canWrite,
  save,
  onPreview,
  onConfirm,
  onCancel,
  onDiscard,
}: {
  projectFolder: string | undefined;
  caseSet: SkillEvalCaseSet;
  unsaved: boolean;
  canWrite: boolean;
  save: SkillEvalSaveState;
  onPreview: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onDiscard: () => void;
}) {
  const preview = save.preview;
  const lines = preview?.diff ? diffLines(preview.diff) : [];
  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={caseSet.savable ? "default" : "outline"}
          disabled={!caseSet.savable || !canWrite || save.busy || preview !== null}
          onClick={onPreview}
        >
          Save cases to skill
        </Button>
        {caseSet.savable ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={!unsaved || !canWrite || save.busy || preview !== null}
            onClick={onPreview}
          >
            Save in app data
          </Button>
        )}
        {unsaved ? (
          <>
            <Badge variant="warning">Unsaved changes</Badge>
            <Button size="xs" variant="outline" disabled={save.busy} onClick={onDiscard}>
              Discard changes
            </Button>
          </>
        ) : null}
        {save.busy ? <Spinner className="size-4" /> : null}
      </div>
      {caseSet.savable ? (
        <p className="text-xs text-muted-foreground">
          Writes evals/evals.json in the skill folder after you review the change.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Cases for this skill stay in app data on this machine.
        </p>
      )}
      {!canWrite ? (
        <p className="text-xs text-muted-foreground">
          You do not have permission to write files on this machine.
        </p>
      ) : null}
      {preview ? (
        <div className="space-y-2" aria-label="Save preview">
          {preview.targetPath ? (
            <SaveTarget
              key={preview.targetPath}
              path={preview.targetPath}
              projectFolder={projectFolder}
            />
          ) : (
            <p className="text-sm">This updates the cases kept in app data.</p>
          )}
          {lines.length > 0 ? (
            <pre className="max-h-64 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-2xs">
              {lines.map((line) => (
                <div
                  key={line.key}
                  className={
                    line.kind === "added"
                      ? "text-success-foreground"
                      : line.kind === "removed"
                        ? "text-destructive-foreground"
                        : "text-muted-foreground"
                  }
                >
                  {line.text}
                </div>
              ))}
            </pre>
          ) : (
            <p className="text-xs text-muted-foreground">No change to write.</p>
          )}
          <div className="flex gap-2">
            <Button size="sm" disabled={save.busy} onClick={onConfirm}>
              Confirm and save
            </Button>
            <Button size="sm" variant="outline" disabled={save.busy} onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {save.error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {save.error}
        </p>
      ) : null}
      {save.notice ? (
        <p role="status" className="text-xs">
          {save.notice}
        </p>
      ) : null}
    </div>
  );
}

/** Lines of a unified diff, tagged for colour. */
function diffLines(diff: string) {
  const occurrences = new Map<string, number>();
  return (
    diff
      .split(/\r?\n/)
      // Older servers sent absolute filenames in all three patch headers.
      .filter((line) => !/^(?:===|Index:|--- |\+\+\+ )/.test(line))
      .map((text) => {
        const occurrence = occurrences.get(text) ?? 0;
        occurrences.set(text, occurrence + 1);
        return {
          key: `${occurrence}:${text}`,
          kind:
            text.startsWith("+") && !text.startsWith("+++")
              ? ("added" as const)
              : text.startsWith("-") && !text.startsWith("---")
                ? ("removed" as const)
                : ("same" as const),
          text,
        };
      })
  );
}

function SkillEvalCaseForm({
  existing,
  cases,
  newId,
  onSubmit,
  onCancel,
}: {
  existing: SkillEvalCase | undefined;
  cases: ReadonlyArray<SkillEvalCase>;
  newId: string;
  onSubmit: (next: SkillEvalCase) => void;
  onCancel: () => void;
}) {
  const [prompt, setPrompt] = useState(existing?.prompt ?? "");
  const [expected, setExpected] = useState(existing?.expected ?? "");
  const [grader, setGrader] = useState<SkillEvalGrader>(existing?.grader ?? "exact");
  const [checksText, setChecksText] = useState(formatFieldChecks(existing?.checks ?? []));
  const [tag, setTag] = useState(existing?.tags[0] ?? "");
  const [id, setId] = useState("");
  // A drafted case comes with no group; it starts as its own, named by its id.
  const [group, setGroup] = useState(
    existing?.group ?? (existing?.source === "generated" ? existing.id : ""),
  );
  const [source, setSource] = useState<Exclude<SkillEvalCaseSource, "generated">>(
    existing?.source === "production-derived" ? "production-derived" : "hand-written",
  );
  const [error, setError] = useState<string | null>(null);
  const generated = existing?.source === "generated";
  const reviewing = existing !== undefined && !existing.verified;

  const submit = () => {
    if (!prompt.trim()) return setError("Type the prompt.");
    if (grader === "exact" && !expected.trim()) return setError("Type the expected answer.");
    let checks: SkillEvalCase["checks"] = [];
    if (grader === "structured") {
      const parsed = parseFieldChecks(checksText);
      if ("error" in parsed) return setError(parsed.error);
      checks = parsed.checks;
    }
    const typedId = id.trim();
    if (!existing && typedId) {
      const problem = caseIdProblem(typedId, cases);
      if (problem) return setError(problem);
    }
    const trimmedTag = tag.trim().slice(0, 60);
    const trimmedGroup = group.trim().slice(0, 100);
    onSubmit({
      id: existing?.id ?? (typedId || newId),
      ...(existing?.name ? { name: existing.name } : {}),
      prompt: prompt.trim(),
      expected: expected.trim(),
      grader,
      checks,
      split: existing?.split ?? null,
      source: generated ? "generated" : source,
      ...(trimmedGroup ? { group: trimmedGroup } : {}),
      tags: trimmedTag ? [trimmedTag, ...(existing?.tags.slice(1) ?? [])] : [],
      ...(existing?.draftedBy ? { draftedBy: existing.draftedBy } : {}),
      // Writing or editing the expected answer is the human review (AC-02).
      verified: true,
      ...(existing?.veto !== undefined ? { veto: existing.veto } : {}),
    });
  };

  return (
    <form
      className="space-y-3 rounded-md border p-3"
      aria-label={existing ? `Edit case ${existing.id}` : "Add case"}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="font-medium">
        {reviewing ? `Review ${existing.id}` : existing ? `Edit ${existing.id}` : "New case"}
      </p>
      {reviewing ? (
        <p className="text-xs text-muted-foreground">
          Check the expected answer before you approve it.
        </p>
      ) : null}
      {existing ? null : (
        <label className="block space-y-1 text-xs text-muted-foreground">
          Id (optional)
          <Input
            aria-label="Id"
            value={id}
            placeholder={newId}
            onChange={(e) => setId(e.target.value)}
          />
        </label>
      )}
      <label className="block space-y-1 text-xs text-muted-foreground">
        Prompt
        <Textarea
          aria-label="Prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
        />
      </label>
      <label className="block space-y-1 text-xs text-muted-foreground">
        Expected answer
        <Textarea
          aria-label="Expected answer"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
          rows={3}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-xs text-muted-foreground">
          Grader
          <select
            aria-label="Grader"
            className="block w-full rounded-md border bg-background p-2 text-sm text-foreground"
            value={grader}
            onChange={(e) => setGrader(e.target.value as SkillEvalGrader)}
          >
            <option value="exact">Exact</option>
            <option value="structured">Structured</option>
          </select>
        </label>
        {generated ? (
          <p className="self-end text-xs text-muted-foreground">
            Source: generated{existing?.draftedBy ? ` by ${existing.draftedBy}` : ""}.
          </p>
        ) : (
          <label className="block space-y-1 text-xs text-muted-foreground">
            Source
            <select
              aria-label="Source"
              className="block w-full rounded-md border bg-background p-2 text-sm text-foreground"
              value={source}
              onChange={(e) => setSource(e.target.value as typeof source)}
            >
              <option value="hand-written">Hand-written</option>
              <option value="production-derived">Production-derived</option>
            </select>
          </label>
        )}
      </div>
      {source === "production-derived" && !generated ? (
        <p className="text-xs text-muted-foreground">
          Type a real request by hand and remove names, paths and links.
        </p>
      ) : null}
      {grader === "structured" ? (
        <label className="block space-y-1 text-xs text-muted-foreground">
          Field checks, one per line as path = value
          <Textarea
            aria-label="Field checks"
            value={checksText}
            placeholder={'status = "ok"\nitems[0].count = 3'}
            onChange={(e) => setChecksText(e.target.value)}
            rows={3}
          />
        </label>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-xs text-muted-foreground">
          Tag
          <Input aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)} />
        </label>
        <label className="block space-y-1 text-xs text-muted-foreground">
          Group
          <Input aria-label="Group" value={group} onChange={(e) => setGroup(e.target.value)} />
        </label>
      </div>
      <p className="text-2xs text-muted-foreground">
        A seed and its variants share a group, so they stay on one side of the split.
      </p>
      {error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button size="sm" type="submit">
          {reviewing ? "Approve" : existing ? "Save case" : "Add case"}
        </Button>
        <Button size="sm" variant="outline" type="button" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
