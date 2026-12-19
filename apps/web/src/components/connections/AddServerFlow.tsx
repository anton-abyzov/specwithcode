/**
 * The guided add on the MCP servers tab: paste what a server's setup page
 * gives you or pick a known server, read a plain summary, choose the AI tools
 * and the machines, review every machine's files, then save. Each machine is
 * written through its own reviewed change and keeps its own Undo.
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  type EnvironmentId,
  type NativeConnectionApplyInput,
  type NativeConnectionsSnapshot,
  type NativeTool,
} from "@specweave-studio/contracts";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";

import { useLocale, useTx } from "../../i18n";
import { useEnvironments } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import {
  AddResults,
  AddReview,
  machineDisabled,
  OtherMachineProbe,
  type AddMachineFacts,
  type ResultRow,
  type ReviewRow,
} from "./AddServerParts";
import type { AccountCheck } from "./AccountConnectors";
import { ServerAvailability } from "./ServerAvailability";
import { SignInStep } from "./SignInStep";
import { toolLabels } from "./toolLabels";
import {
  applyRefusal,
  builtInOverlap,
  draftFromCatalog,
  draftFromPaste,
  machineAdd,
  missingSecrets,
  needsSignInStep,
  saveLabel,
  signInCommands,
  toolChoices,
  whereSentence,
  type BuiltInOverlap,
  type ServerDraft,
} from "./addServer.logic";
import { BuiltInLink } from "./BuiltInLink";
import { BUILT_IN_TOOLS } from "./builtInTools";
import { SERVER_CATALOG, type CatalogEntry } from "./serverCatalog";
import { parseServerPaste, SERVER_NAME, type Phrase } from "./serverPaste";

type Step = "pick" | "overlap" | "summary" | "review" | "done";

const KIND_LABEL = { http: "Web address", stdio: "Program on this machine" } as const;
const LINK_CLASS =
  "inline-flex min-h-8 items-center rounded-md px-1 text-sm text-foreground underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring";

export function AddServerFlow({
  account,
  environmentId,
  machine,
  snapshot,
  existing,
  onManage,
  onChanged,
  onByHand,
}: {
  readonly account?: AccountCheck;
  readonly environmentId: EnvironmentId;
  /** The machine the page sets up. */
  readonly machine: string;
  readonly snapshot: NativeConnectionsSnapshot;
  readonly onManage: (name: string) => void;
  readonly existing: ReadonlyArray<string>;
  /** A write happened on the page's machine, so its list is stale. */
  readonly onChanged: () => void;
  readonly onByHand: () => void;
}) {
  const tx = useTx();
  const locale = useLocale();
  const apply = useAtomCommand(projectWorkspace.nativeConnectionApply);
  const { environments } = useEnvironments();
  const others = environments.filter((item) => item.environmentId !== environmentId);
  const [step, setStep] = useState<Step>("pick");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<Phrase | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [draft, setDraft] = useState<ServerDraft | null>(null);
  const [overlap, setOverlap] = useState<BuiltInOverlap | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [tools, setTools] = useState<ReadonlyArray<NativeTool>>([]);
  const [ticked, setTicked] = useState<ReadonlyArray<EnvironmentId>>([]);
  const [facts, setFacts] = useState<ReadonlyMap<EnvironmentId, AddMachineFacts>>(new Map());
  const [review, setReview] = useState<ReadonlyArray<ReviewRow>>([]);
  const [results, setResults] = useState<ReadonlyArray<ResultRow>>([]);
  const [pendingId, setPendingId] = useState<string | null>(null);

  // The save loop awaits each machine in turn, so it reads the latest facts, not those of the click.
  const liveFacts = useRef(facts);
  useLayoutEffect(() => {
    liveFacts.current = facts;
  }, [facts]);
  const onFacts = useCallback((id: EnvironmentId, next: AddMachineFacts) => {
    setFacts((current) => {
      const previous = current.get(id);
      if (
        previous &&
        previous.label === next.label &&
        previous.connected === next.connected &&
        previous.canChange === next.canChange &&
        previous.snapshot === next.snapshot &&
        previous.account === next.account &&
        previous.failed === next.failed
      )
        return current;
      return new Map(current).set(id, next);
    });
  }, []);

  /** One call to one machine; a refusal comes back as its code and words. */
  async function call(target: EnvironmentId, input: NativeConnectionApplyInput) {
    try {
      const result = await apply({ environmentId: target, input });
      if (result._tag === "Success") return { ok: true as const, value: result.value };
      const cause = squashAtomCommandFailure(result);
      const code =
        typeof cause === "object" && cause !== null && "code" in cause
          ? String((cause as { code: unknown }).code)
          : undefined;
      return {
        ok: false as const,
        code,
        message: cause instanceof Error ? cause.message : null,
      };
    } catch {
      return {
        ok: false as const,
        code: undefined,
        message: null,
      };
    }
  }

  function reset() {
    setStep("pick");
    setText("");
    setProblem(null);
    setDraft(null);
    setOverlap(null);
    setRenaming(false);
    setTicked([]);
    setReview([]);
    setResults([]);
  }

  /** Every new add opens with the tools that can take it ticked and no other machine. */
  function openSummary(next: ServerDraft) {
    setDraft(next);
    setTools(
      toolChoices(snapshot, next.kind)
        .filter((choice) => choice.accepted)
        .map((choice) => choice.tool),
    );
    setTicked([]);
    setRenaming(next.name === "");
    setProblem(null);
    setStep("summary");
  }

  function start(next: ServerDraft) {
    const found = builtInOverlap(next);
    setDraft(next);
    if (found) {
      setOverlap(found);
      setStep("overlap");
    } else openSummary(next);
  }

  function addPasted() {
    const parsed = parseServerPaste(text);
    if (!parsed.ok) {
      setProblem(parsed.reason);
      return;
    }
    // A pasted address the catalog knows gets the catalog's name and sign-in words.
    const known =
      parsed.server.kind === "http" && parsed.server.server.headers === undefined
        ? SERVER_CATALOG.find(
            (entry) =>
              !entry.token &&
              entry.url.replace(/\/+$/, "") === parsed.server.server.url?.replace(/\/+$/, ""),
          )
        : undefined;
    start(known ? draftFromCatalog(known) : draftFromPaste(parsed.server));
  }

  const otherLabel = (id: EnvironmentId) =>
    others.find((item) => item.environmentId === id)?.label ?? "";
  /** Machines that are ticked and may still be asked. */
  const reachable = ticked.filter((id) => machineDisabled(facts.get(id), otherLabel(id)) === null);

  /** `only`: the machines to review again after a save that some of them refused. */
  async function openReview(only?: ReadonlySet<EnvironmentId>) {
    if (!draft || pendingId !== null) return;
    if (!SERVER_NAME.test(draft.name)) {
      setRenaming(true);
      setProblem({ text: "Use a name that starts with a letter: letters, digits, - and _." });
      return;
    }
    if (tools.length === 0) {
      setProblem({ text: "Tick at least one tool." });
      return;
    }
    const missing = missingSecrets(draft);
    if (missing.length > 0) {
      setProblem({ text: "Fill in {key} first.", values: { key: missing[0]! } });
      return;
    }
    setProblem(null);
    setPendingId("review");
    const targets = [
      { id: environmentId, label: machine, data: snapshot },
      ...reachable.map((id) => ({ id, label: otherLabel(id), data: facts.get(id)!.snapshot! })),
    ].filter((target) => only === undefined || only.has(target.id));
    const rows: ReviewRow[] = [];
    // A failed machine that cannot be reached now still shows in the review, with why, uncalled.
    for (const id of only ?? [])
      if (!targets.some((target) => target.id === id))
        rows.push({
          environmentId: id,
          machine: otherLabel(id),
          input: null,
          change: null,
          refusal: machineDisabled(facts.get(id), otherLabel(id)),
        });
    for (const target of targets) {
      const planned = machineAdd(draft, tools, target.data, target.label);
      if (!planned.ok) {
        rows.push({
          environmentId: target.id,
          machine: target.label,
          input: null,
          change: null,
          refusal: planned.reason,
        });
        continue;
      }
      const answer = await call(target.id, { ...planned.input, preview: true });
      const shown = answer.ok ? (answer.value.change ?? null) : null;
      // A machine whose review carries no receipt could not refuse a file changed before Save.
      const unbound = shown !== null && shown.review === undefined;
      const change = unbound ? null : shown;
      rows.push({
        environmentId: target.id,
        machine: target.label,
        input: planned.input,
        change,
        refusal: unbound
          ? {
              text: "Update Persi on {machine} to add servers from here.",
              values: { machine: target.label },
            }
          : change !== null
            ? null
            : applyRefusal(
                answer.ok ? undefined : answer.code,
                answer.ok ? null : answer.message,
                target.label,
                draft.name,
                answer.ok ? "show" : "confirm",
              ),
      });
    }
    setPendingId(null);
    setReview(rows);
    setStep("review");
  }

  async function save() {
    if (!draft || pendingId !== null) return;
    setPendingId("save");
    const rows: ResultRow[] = [];
    for (const row of review) {
      const rowTools = row.input?.tools ?? [];
      // A machine that went offline or lost its rights since the review is skipped, never called.
      const gone =
        row.environmentId === environmentId
          ? null
          : machineDisabled(liveFacts.current.get(row.environmentId), row.machine);
      if (row.input === null || row.change === null || gone !== null) {
        rows.push({
          environmentId: row.environmentId,
          machine: row.machine,
          tools: rowTools,
          state: "skipped",
          changeId: null,
          reason: row.refusal ?? gone,
        });
        continue;
      }
      const answer = await call(row.environmentId, {
        ...row.input,
        ...(row.change.review !== undefined ? { review: row.change.review } : {}),
      });
      const entries = answer.ok ? (answer.value.otherTools ?? []) : [];
      const added = (tool: "gemini" | "copilot") =>
        rowTools.includes(tool)
          ? entries
              .find((entry) => entry.tool === tool)
              ?.connections.find((item) => item.name === draft.name)
          : undefined;
      const copilot = added("copilot");
      rows.push({
        environmentId: row.environmentId,
        machine: row.machine,
        tools: rowTools,
        copilotId: copilot?.copilotDisabled ? copilot.id : undefined,
        geminiTrust: added("gemini")?.geminiTrust,
        state: answer.ok ? "added" : "failed",
        changeId: answer.ok ? (answer.value.change?.id ?? null) : null,
        reason: answer.ok
          ? null
          : applyRefusal(answer.code, answer.message, row.machine, draft.name),
      });
    }
    setPendingId(null);
    // A second save, after another review of the machines that failed, keeps the others' results
    // and their Undo.
    const again = new Map(rows.map((row) => [row.environmentId, row]));
    setResults([
      ...results.map((row) => {
        const next = again.get(row.environmentId);
        if (next === undefined) return row;
        // A failed machine that could not be reached this time stays failed, so it can be tried again.
        return next.state === "skipped" && row.state === "failed"
          ? { ...row, reason: next.reason ?? row.reason }
          : next;
      }),
      ...rows.filter((row) => !results.some((old) => old.environmentId === row.environmentId)),
    ]);
    setStep("done");
    onChanged();
  }

  async function undo(target: EnvironmentId) {
    const row = results.find((item) => item.environmentId === target);
    if (!row?.changeId || row.state !== "added" || pendingId !== null) return;
    setPendingId(`undo:${target}`);
    const answer = await call(target, { action: "undo", changeId: row.changeId });
    setPendingId(null);
    // A refused undo stays "Added", with the machine's reason beside it.
    setResults(
      results.map((item) =>
        item.environmentId !== target
          ? item
          : answer.ok
            ? { ...item, state: "undone", reason: null }
            : { ...item, reason: applyRefusal(answer.code, answer.message, row.machine, "") },
      ),
    );
    if (target === environmentId) onChanged();
  }

  const probes =
    // Also while a refused save waits for another review: that needs the machines' latest facts.
    step === "summary" ||
    step === "review" ||
    (step === "done" && results.some((row) => row.state === "failed"))
      ? others.map((item) => (
          <OtherMachineProbe
            key={item.environmentId}
            environmentId={item.environmentId}
            label={item.label}
            onFacts={onFacts}
          />
        ))
      : null;

  const catalog = showAll ? SERVER_CATALOG : SERVER_CATALOG.filter((entry) => entry.popular);
  const title = draft?.catalog?.name ?? draft?.name ?? "";

  return (
    <section
      aria-labelledby="add-server-title"
      className="space-y-2 rounded-lg border border-border p-3"
      data-testid="add-server"
      data-step={step}
    >
      {probes}
      <h3 id="add-server-title" className="text-sm font-medium">
        {step === "pick" || !draft
          ? tx("Add a server")
          : tx("Add {server}", { server: title || tx("a server") })}
      </h3>

      {step === "pick" ? (
        <>
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              addPasted();
            }}
          >
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">
                {tx(
                  "Paste what the server's setup page gives you: a web address, a command, or a settings block.",
                )}
              </span>
              <Textarea
                value={text}
                rows={2}
                className="[&_textarea]:min-h-12"
                spellCheck={false}
                autoComplete="off"
                aria-label={tx("Web address, command or settings block")}
                placeholder="https://mcp.example.com/mcp"
                onChange={(event) => {
                  setText(event.target.value);
                  setProblem(null);
                }}
              />
            </label>
            {problem ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {tx(problem.text, problem.values)}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={text.trim() === ""}>
                {tx("Add")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={onByHand}>
                {tx("Enter details by hand")}
              </Button>
            </div>
          </form>
          <div className="space-y-1.5">
            <h4 className="text-sm font-medium">{tx("Popular servers")}</h4>
            <ul
              className="divide-y divide-border/60 rounded-lg border border-border/60"
              data-testid="server-catalog"
            >
              {catalog.map((entry) => (
                <CatalogRow
                  key={entry.id}
                  entry={entry}
                  added={existing.includes(entry.id)}
                  onManage={() => onManage(entry.id)}
                  onAdd={() => start(draftFromCatalog(entry))}
                />
              ))}
            </ul>
            {showAll ? null : (
              <Button size="sm" variant="outline" onClick={() => setShowAll(true)}>
                {tx("Show all")}
              </Button>
            )}
          </div>
        </>
      ) : null}

      {step === "overlap" && draft && overlap ? (
        <OverlapNotice overlap={overlap} onAdd={() => openSummary(draft)} onCancel={reset} />
      ) : null}

      {step === "summary" && draft ? (
        <div className="space-y-4" data-testid="add-summary">
          {draft.catalog ? (
            <p className="text-sm text-muted-foreground">{tx(draft.catalog.line)}</p>
          ) : null}
          <div className="space-y-2">
            <h4 className="text-sm font-medium">{tx("What will be added")}</h4>
            <dl className="grid grid-cols-[minmax(5rem,auto)_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{tx("Name")}</dt>
              <dd className="flex flex-wrap items-center gap-2">
                {renaming ? (
                  <Input
                    value={draft.name}
                    aria-label={tx("Server name")}
                    className="max-w-64"
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                ) : (
                  <>
                    <span className="[overflow-wrap:anywhere]">{draft.name}</span>
                    <Button size="sm" variant="outline" onClick={() => setRenaming(true)}>
                      {tx("Rename")}
                    </Button>
                  </>
                )}
              </dd>
              <dt className="text-muted-foreground">{tx("Kind")}</dt>
              <dd data-testid="add-kind">{tx(KIND_LABEL[draft.kind])}</dd>
              {draft.kind === "http" ? (
                <>
                  <dt className="text-muted-foreground">{tx("Address")}</dt>
                  <dd className="[overflow-wrap:anywhere]">{draft.server.url}</dd>
                  <dt className="text-muted-foreground">{tx("Sign-in")}</dt>
                  <dd>
                    {draft.catalog
                      ? tx(draft.catalog.signIn)
                      : tx("In each tool, if the server asks for it.")}
                  </dd>
                </>
              ) : (
                <>
                  <dt className="text-muted-foreground">{tx("Command")}</dt>
                  <dd>
                    <code className="text-xs [overflow-wrap:anywhere]">
                      {[draft.server.command, ...(draft.server.args ?? [])].join(" ")}
                    </code>
                  </dd>
                </>
              )}
              <SecretFields draft={draft} onChange={setDraft} />
            </dl>
            {draft.kind === "stdio" ? (
              <p className="text-sm" data-testid="add-program-note">
                {tx(
                  "This is a program. It will run on each machine you tick, with your account's rights.",
                )}
              </p>
            ) : null}
            {draft.catalog?.plan ? (
              <p className="text-xs text-muted-foreground">{tx(draft.catalog.plan)}</p>
            ) : null}
            {draft.catalog?.note ? (
              <p className="text-xs text-muted-foreground">{tx(draft.catalog.note)}</p>
            ) : null}
          </div>

          <fieldset className="space-y-1.5 text-sm" data-testid="add-tools">
            <legend className="text-sm font-medium">{tx("Which AI tools get it")}</legend>
            <ul className="space-y-1">
              {toolChoices(snapshot, draft.kind).map((choice) => (
                <li key={choice.tool}>
                  <label className="flex min-h-8 items-center gap-2">
                    <Checkbox
                      aria-label={toolLabels[choice.tool]}
                      disabled={!choice.accepted}
                      checked={choice.accepted && tools.includes(choice.tool)}
                      onCheckedChange={(checked) =>
                        setTools((list) =>
                          checked
                            ? [...list, choice.tool]
                            : list.filter((item) => item !== choice.tool),
                        )
                      }
                    />
                    {choice.accepted ? (
                      toolLabels[choice.tool]
                    ) : (
                      <span className="text-muted-foreground">
                        {tx("Persi cannot add web addresses to {tool}", {
                          tool: toolLabels[choice.tool],
                        })}
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground" data-testid="add-tools-line">
              {tx(
                "Each tool keeps its own list. A thread sees this server when the tool it runs on is ticked. Grok Build threads read Claude Code's list.",
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Other AI tools, such as Cursor or Gemini CLI, appear here once they are installed on {machine}.",
                { machine },
              )}
            </p>
          </fieldset>

          <fieldset className="space-y-1.5 text-sm" data-testid="add-where">
            <legend className="text-sm font-medium">{tx("Where")}</legend>
            <p data-testid="add-where-line">
              {(() => {
                const where = whereSentence(machine, reachable.map(otherLabel), locale);
                return tx(where.text, where.values);
              })()}
            </p>
            {others.length > 0 ? (
              <>
                <p className="text-xs text-muted-foreground">{tx("Also add on")}</p>
                <ul className="space-y-1">
                  {others.map((item) => {
                    const disabled = machineDisabled(facts.get(item.environmentId), item.label);
                    return (
                      <li key={item.environmentId} data-testid="add-machine">
                        <label className="flex min-h-8 items-center gap-2">
                          <Checkbox
                            aria-label={item.label}
                            disabled={disabled !== null}
                            checked={disabled === null && ticked.includes(item.environmentId)}
                            onCheckedChange={(checked) =>
                              setTicked((list) =>
                                checked
                                  ? [...list, item.environmentId]
                                  : list.filter((id) => id !== item.environmentId),
                              )
                            }
                          />
                          {disabled ? (
                            <span className="text-muted-foreground">
                              {tx(disabled.text, disabled.values)}
                            </span>
                          ) : (
                            item.label
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}
          </fieldset>

          {problem ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {tx(problem.text, problem.values)}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pendingId !== null} onClick={() => void openReview()}>
              {pendingId === "review" ? tx("Checking…") : tx("Review")}
            </Button>
            <Button size="sm" variant="outline" disabled={pendingId !== null} onClick={reset}>
              {tx("Cancel")}
            </Button>
          </div>
        </div>
      ) : null}

      {step === "review" ? (
        <AddReview
          rows={review}
          accountFor={(id) => (id === environmentId ? account : facts.get(id)?.account)}
          saveText={(() => {
            const label = saveLabel(
              review.filter((row) => row.change !== null).map((row) => row.machine),
              locale,
            );
            return review.some((row) => row.change !== null)
              ? tx(label.text, label.values)
              : tx("Save");
          })()}
          pending={pendingId === "save"}
          onSave={() => void save()}
          // A review after a refused save goes back to its results: the draft that some
          // machines already saved is not edited again, or their Undo would not match it.
          onBack={() => setStep(results.length > 0 ? "done" : "summary")}
        />
      ) : null}

      {step === "done" && draft ? (
        <div className="space-y-3">
          <AddResults rows={results} pendingId={pendingId} onUndo={(id) => void undo(id)} />
          {results
            .filter((row) => row.state === "added")
            .map((row) => (
              <ServerAvailability
                key={row.environmentId}
                machine={row.machine}
                copilotDisabled={!!row.copilotId}
                geminiTrust={row.geminiTrust}
                target={
                  row.copilotId
                    ? {
                        environmentId: row.environmentId,
                        connectionId: row.copilotId,
                        busy: pendingId !== null,
                        onChanged: () => {
                          setResults((items) =>
                            items.map((item) =>
                              item === row ? { ...item, copilotId: undefined } : item,
                            ),
                          );
                          onChanged();
                        },
                      }
                    : undefined
                }
              />
            ))}
          {draft.kind === "http" ? (
            <SignInStep
              server={needsSignInStep(draft) ? title : undefined}
              browser={draft.catalog?.signInKind === "browser"}
              machines={results
                .filter((row) => row.state === "added")
                .map((row) => ({
                  id: row.environmentId,
                  machine: row.machine,
                  commands: signInCommands(
                    draft.name,
                    row.tools.filter((tool) => tool !== "copilot" || !row.copilotId),
                  ),
                }))}
            />
          ) : null}
          {/* A machine that failed, say because a file changed since the review, gets another one. */}
          {results.some((row) => row.state === "failed") ? (
            <Button
              size="sm"
              disabled={pendingId !== null}
              onClick={() =>
                void openReview(
                  new Set(
                    results.filter((row) => row.state === "failed").map((row) => row.environmentId),
                  ),
                )
              }
            >
              {tx("Review")}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" disabled={pendingId !== null} onClick={reset}>
            {tx("Done")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function CatalogRow({
  entry,
  added,
  onManage,
  onAdd,
}: {
  readonly entry: CatalogEntry;
  readonly added: boolean;
  readonly onManage: () => void;
  readonly onAdd: () => void;
}) {
  const tx = useTx();
  return (
    <li
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1"
      data-testid="catalog-entry"
    >
      <div className="min-w-40 flex-1">
        <p className="text-sm text-foreground">{entry.name}</p>
        <p className="text-xs text-muted-foreground">{tx(entry.line)}</p>
      </div>
      <Button
        size="sm"
        variant="outline"
        aria-label={`${added ? tx("Manage") : tx("Add")}: ${entry.name}`}
        onClick={added ? onManage : onAdd}
      >
        {added ? tx("Manage") : tx("Add")}
      </Button>
    </li>
  );
}

function OverlapNotice({
  overlap,
  onAdd,
  onCancel,
}: {
  readonly overlap: BuiltInOverlap;
  readonly onAdd: () => void;
  readonly onCancel: () => void;
}) {
  const tx = useTx();
  const builtIn = BUILT_IN_TOOLS.find((tool) => tool.id === overlap.tool)!;
  return (
    <div className="space-y-2" data-testid="add-overlap">
      <h4 className="text-sm font-medium">{tx("This overlaps with something built in")}</h4>
      <p className="text-sm">
        {tx(overlap.does)} {tx(overlap.adds)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <BuiltInLink tool={builtIn} className={LINK_CLASS}>
          {tx("Open {page}: {tool}", { page: tx(builtIn.link), tool: tx(builtIn.name) })}
        </BuiltInLink>
        <Button size="sm" onClick={onAdd}>
          {tx("Add anyway")}
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel}>
          {tx("Cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Environment and header values as masked fields: shown as dots, still editable. */
function SecretFields({
  draft,
  onChange,
}: {
  readonly draft: ServerDraft;
  readonly onChange: (draft: ServerDraft) => void;
}) {
  const tx = useTx();
  const token = draft.catalog?.token;
  const fields = [
    ...Object.keys(draft.server.env ?? {}).map((key) => ({ table: "env" as const, key })),
    ...Object.keys(draft.server.headers ?? {}).map((key) => ({ table: "headers" as const, key })),
  ];
  return (
    <>
      {fields.map(({ table, key }) => {
        const label = table === "headers" && token?.header === key ? tx(token.label) : key;
        return (
          <div key={`${table}:${key}`} className="contents" data-testid="add-secret">
            <dt className="text-muted-foreground [overflow-wrap:anywhere]">{label}</dt>
            <dd>
              <Input
                type="password"
                autoComplete="off"
                className="max-w-80"
                aria-label={label}
                value={draft.server[table]?.[key] ?? ""}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    server: {
                      ...draft.server,
                      [table]: { ...draft.server[table], [key]: event.target.value },
                    },
                  })
                }
              />
            </dd>
          </div>
        );
      })}
    </>
  );
}
