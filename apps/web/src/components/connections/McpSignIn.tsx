import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type McpSignInCheckResult,
  type McpSignInFlowState,
  type McpSignInTool,
  type NativeTool,
  type ProjectId,
} from "@specweave-studio/contracts";
import { ArrowUpIcon, CopyIcon, ExternalLinkIcon, LinkIcon, TriangleAlertIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import { useTx } from "../../i18n";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { mcpSignIn, useMcpSignInSupported } from "../../studio/mcpSignIn";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  checkTargets,
  elsewhere,
  entriesByKey,
  entryKey,
  isSignInTool,
  linkParts,
  lookalikeHost,
  offersSignIn,
  remoteServers,
  stateLabel,
  stateTip,
} from "./mcpSignIn.logic";
import type { ServerListRow } from "./serverRows";

const POLL_MS = 1_500;
const IDLE_POLL_MS = 10_000;
/** Failed reads in a row before the fast poll gives up and says so. */
const MAX_MISSES = 5;
const ACTIVE = new Set<McpSignInFlowState["phase"]>(["starting", "waiting", "verifying"]);
const TOOL_NAME: Record<McpSignInTool, string> = { codex: "Codex", claude: "Claude Code" };

function reveal(target: HTMLElement | null) {
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({ block: "start", inline: "nearest" });
}

const reason = (value: unknown, fallback: string) => {
  const cause = squashAtomCommandFailure(value as never);
  return cause instanceof Error && cause.message ? cause.message : fallback;
};

/** A hover and focus tooltip around a cell's sign-in words. */
function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-default" />}>{children}</TooltipTrigger>
      <TooltipPopup>{content}</TooltipPopup>
    </Tooltip>
  );
}

const TONE: Record<string, string> = {
  "signed-in": "text-success-foreground",
  "no-sign-in": "text-success-foreground",
  "uses-key": "text-success-foreground",
  "needs-sign-in": "text-warning-foreground",
  failed: "text-warning-foreground",
};
const cellClass = (state: string) =>
  `mt-0.5 flex flex-wrap items-center gap-1 text-xs ${TONE[state] ?? "text-muted-foreground"}`;

export interface McpSignInView {
  /** Check one list row without contacting other servers. */
  readonly rowCheck: (name: string) => ReactNode;
  /** Above the list or matrix: Check sign-in, or why it is not offered. Null without web-address servers. */
  readonly bar: ReactNode;
  /** Inside a cell, under its mark. */
  readonly cell: (name: string, tool: NativeTool) => ReactNode;
}

/**
 * Each AI tool's own sign-in to the web-address MCP servers in the matrix (1557).
 * The machine being set up asks Claude Code and Codex and runs their login; this
 * window shows the authorize link and passes back the address the browser shows.
 * Tokens stay in each tool's store on that machine.
 */
export function useMcpSignIn({
  environmentId,
  environmentLabel,
  rows,
  projectId,
  list = false,
}: {
  readonly list?: boolean;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly rows: ReadonlyArray<ServerListRow>;
  readonly projectId?: ProjectId | undefined;
}): McpSignInView {
  const tx = useTx();
  const supported = useMcpSignInSupported(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const enabled = supported && allowed;
  const options = { reportFailure: false } as const;
  const clearCopilotFailure = useAtomCommand(mcpSignIn.clearCopilotFailure, options);
  const [copilot, setCopilot] = useState<{
    machine: EnvironmentId;
    canRetry: boolean;
    rows: readonly {
      homeId: string;
      instanceId?: string;
      name: string;
      reason: string;
      failedAt: number;
    }[];
  }>();
  const check = useAtomCommand(mcpSignIn.check, options);
  const start = useAtomCommand(mcpSignIn.start, options);
  const status = useAtomCommand(mcpSignIn.status, options);
  const submit = useAtomCommand(mcpSignIn.submit, options);
  const cancel = useAtomCommand(mcpSignIn.cancel, options);
  const servers = useMemo(() => remoteServers(rows), [rows]);
  const targets = useMemo(() => checkTargets(servers), [servers]);
  const [last, setLast] = useState<{
    rows: typeof rows;
    entries: McpSignInCheckResult["entries"];
    checkedAt: number | null;
  } | null>(null);
  // A refresh may replace a server with a different endpoint under the same name.
  const result = last?.rows === rows ? last : null;
  const [checking, setChecking] = useState<string | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const revealStart = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [flow, setFlow] = useState<McpSignInFlowState | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const verified = useRef<string | null>(null);
  const byKey = useMemo(() => entriesByKey(result?.entries ?? []), [result]);
  const failures = enabled && copilot?.machine === environmentId ? copilot.rows : [];
  const unlisted = failures.filter((row) => !servers.get("copilot")?.has(row.name));
  const hasRemote = servers.size > 0;

  const runCheck = useCallback(
    async (name?: string) => {
      const requested = name === undefined ? targets : checkTargets(servers, name);
      if (!enabled || requested.length === 0) return;
      setChecking(name ?? "");
      setError(null);
      try {
        const done = await check({
          environmentId,
          input: { servers: requested, ...(projectId ? { projectId } : {}) },
        });
        setLast((previous) => ({
          rows,
          entries: [
            ...(name !== undefined && previous?.rows === rows
              ? (previous?.entries ?? []).filter((entry) => entry.name !== name)
              : []),
            ...(done._tag === "Success" ? done.value.entries : []),
          ],
          checkedAt: name === undefined && done._tag === "Success" ? done.value.checkedAt : null,
        }));
        if (done._tag !== "Success")
          setError(reason(done, `${environmentLabel} could not check sign-in.`));
      } finally {
        setChecking(null);
      }
    },
    [check, enabled, environmentId, environmentLabel, projectId, rows, servers, targets],
  );

  // One poll for the shared sign-in on that machine: fast while one runs, slow
  // otherwise so a sign-in started in another window shows here too, and slow
  // again once the machine stops answering.
  const phase = flow?.phase ?? "idle";
  const heldFlowId = flow?.flowId ?? null;
  // Only a click in this window should move focus. The card is above the rows
  // in both views and may not exist until the start response has rendered.
  useLayoutEffect(() => {
    if (!revealStart.current) return;
    revealStart.current = false;
    if (!enabled) return;
    reveal(error ? errorRef.current : cardRef.current);
  }, [busy, enabled, error, flow]);

  // A tool may need another poll to produce its approval link. Respect a user
  // who has already moved on instead of taking focus back.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (phase === "waiting" && card && card.ownerDocument.activeElement === card)
      card.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [phase]);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const active = ACTIVE.has(phase);
    const schedule = () => {
      if (!live) return;
      timer = setTimeout(tick, active && misses < MAX_MISSES ? POLL_MS : IDLE_POLL_MS);
    };
    const tick = () => {
      if (!active && document.visibilityState === "hidden") return schedule();
      void status({
        environmentId,
        input: { includeCopilotFailures: true },
      }).then((read) => {
        if (!live) return;
        if (read._tag !== "Success") {
          misses += 1;
          if (misses === MAX_MISSES)
            setError(
              tx("{machine} stopped answering. Check sign-in again when it is back.", {
                machine: environmentLabel,
              }),
            );
          return schedule();
        }
        if (misses >= MAX_MISSES) setError(null);
        misses = 0;
        const next = read.value;
        // Preserve the last readable Copilot snapshot when a poll omits it on read failure.
        if (next.copilotFailures !== undefined) {
          setCopilot({
            canRetry: next.canRetryCopilot === true,
            machine: environmentId,
            rows: next.copilotFailures,
          });
        }
        const held = heldFlowId !== null && next.flowId === heldFlowId;
        if (ACTIVE.has(next.phase) || held) setFlow(next);
        else if (active)
          // The machine no longer has this sign-in, as after its server restarted.
          setFlow((current) =>
            current === null
              ? current
              : {
                  ...current,
                  phase: "failed",
                  failure: "unavailable",
                  message: tx("The sign-in stopped on {machine}. Start again.", {
                    machine: environmentLabel,
                  }),
                },
          );
        // The sign-in this window showed refreshes the cells, once. A finished one
        // from before this window opened does not: the check runs only on request.
        if (held && next.phase === "succeeded" && verified.current !== next.flowId) {
          verified.current = next.flowId;
          if (next.name) void runCheck(next.name);
        }
        schedule();
      });
    };
    tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [enabled, environmentId, environmentLabel, heldFlowId, phase, runCheck, status, tx]);

  const begin = async (tool: McpSignInTool, name: string) => {
    setBusy(true);
    setError(null);
    setPasteError(null);
    try {
      const done = await start({
        environmentId,
        input: { tool, name, ...(projectId ? { projectId } : {}) },
      });
      revealStart.current = true;
      if (done._tag === "Success") setFlow(done.value);
      else setError(reason(done, `${environmentLabel} could not start the sign-in.`));
    } finally {
      setBusy(false);
    }
  };
  const send = async (pasted: string) => {
    if (!enabled || !flow?.flowId) return;
    setBusy(true);
    setPasteError(null);
    try {
      const done = await submit({
        environmentId,
        input: { flowId: flow.flowId, redirectUrl: pasted },
      });
      if (done._tag === "Success") setFlow(done.value);
      else setPasteError(reason(done, "The address was not sent."));
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    try {
      const done = await cancel({
        environmentId,
        input: flow?.flowId ? { flowId: flow.flowId } : {},
      });
      if (done._tag === "Success") setFlow(done.value);
    } finally {
      setBusy(false);
    }
  };
  const copy = (text: string, what: string) =>
    void writeTextToClipboard(text, what)
      .then(() => setCopied(text))
      .catch(() => setError(tx("Could not copy. Select the text and copy it.")));
  const openLink = (link: string) =>
    ensureLocalApi()
      .shell.openExternal(link)
      .catch(() => setError(tx("Could not open the link. Copy it into your browser.")));

  const card =
    enabled && flow && flow.tool && flow.name && dismissed !== flow.flowId ? (
      <SignInCard
        key={flow.flowId}
        cardRef={cardRef}
        flow={flow}
        tool={flow.tool}
        name={flow.name}
        environmentLabel={environmentLabel}
        busy={busy}
        pasteError={pasteError}
        copied={copied}
        onSend={(address) => void send(address)}
        onCancel={() => void stop()}
        onClose={() => setDismissed(flow.flowId)}
        onOpen={openLink}
        onCopy={copy}
      />
    ) : null;

  const failureRow = (row: (typeof failures)[number]) => {
    const { name } = row;
    return (
      <span key={row.homeId + ":" + name} className={cellClass("failed")}>
        <span>
          {row.instanceId ? row.instanceId + " · " : ""}
          {tx("Sign-in did not finish")} · {new Date(row.failedAt).toLocaleString()} · {row.reason}
        </span>
        {copilot?.canRetry && (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const done = await clearCopilotFailure({
                  environmentId,
                  input: { name, homeId: row.homeId },
                });
                if (done._tag === "Success")
                  setCopilot((current) =>
                    current?.machine === environmentId
                      ? {
                          ...current,
                          rows: current.rows.filter(
                            (r) => r.name !== name || r.homeId !== row.homeId,
                          ),
                        }
                      : current,
                  );
                else setError(reason(done, tx("Sign-in did not finish")));
              } finally {
                setBusy(false);
              }
            }}
          >
            {tx("Try again")}
          </Button>
        )}
      </span>
    );
  };
  const rowCheck = (name: string) =>
    enabled && checkTargets(servers, name).length > 0 ? (
      <Button
        variant="outline"
        size="sm"
        aria-label={`${tx("Check sign-in")}: ${name}`}
        disabled={checking !== null || busy || ACTIVE.has(phase)}
        onClick={() => void runCheck(name)}
      >
        {checking === name ? tx("Checking sign-in…") : tx("Check sign-in")}
      </Button>
    ) : null;

  const bar =
    !hasRemote && !unlisted.length && !card ? null : (
      <div className="grid min-w-0 gap-2 text-xs" data-slot="mcp-sign-in-bar">
        {!supported ? (
          <p className="text-muted-foreground">
            {tx("Update Persi on {machine} to check sign-in from here.", {
              machine: environmentLabel,
            })}
          </p>
        ) : !allowed ? (
          <p className="text-muted-foreground">
            {tx("Checking sign-in needs permission to change settings on {machine}.", {
              machine: environmentLabel,
            })}
          </p>
        ) : (
          <>
            {!list && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={checking !== null || busy || ACTIVE.has(phase) || targets.length === 0}
                  onClick={() => void runCheck()}
                >
                  {checking !== null ? tx("Checking sign-in…") : tx("Check sign-in")}
                </Button>
                {result?.checkedAt != null ? (
                  <span className="text-muted-foreground" role="status">
                    {tx("Checked at {time}", {
                      time: new Date(result.checkedAt).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      }),
                    })}
                  </span>
                ) : null}
              </div>
            )}
            <p className="text-muted-foreground">
              {tx(
                "Each AI tool signs in to a web-address server on its own. Check asks Claude Code and Codex on {machine}; each sign-in stays in that tool.",
                { machine: environmentLabel },
              )}
            </p>
          </>
        )}
        {error ? (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="scroll-mt-4 text-destructive-foreground"
          >
            {error}
          </p>
        ) : null}
        {unlisted.map((row) => (
          <div key={row.homeId + ":" + row.name}>
            Copilot · {row.name} {failureRow(row)}
          </div>
        ))}
        {card}
      </div>
    );

  const cell = (name: string, tool: NativeTool): ReactNode => {
    if (!servers.get(tool)?.has(name)) return null;
    if (tool === "copilot") {
      const rows = failures.filter((r) => r.name === name);
      if (!rows.length)
        return (
          <span className={cellClass("not-checked")}>
            {tx(
              "In a terminal on {machine}: run copilot, then /mcp auth {name}. Keep it open until the browser says you are signed in.",
              { machine: environmentLabel, name },
            )}
          </span>
        );
      return rows.map(failureRow);
    }
    if (!isSignInTool(tool)) {
      const hint = elsewhere(tool, name);
      if (!hint) return null;
      const text =
        hint.kind === "command"
          ? tx("Not checked. Sign in from the tool: {command}", { command: hint.text })
          : tx(hint.text);
      return (
        <span className={cellClass("not-checked")} data-state="not-checked">
          <Tip content={text}>{tx("Not checked")}</Tip>
          {hint.kind === "command" ? (
            <button
              type="button"
              className="inline-flex cursor-pointer rounded p-0.5 hover:bg-accent hover:text-foreground"
              aria-label={`${tx("Copy command")}: ${hint.text}`}
              onClick={() => copy(hint.text, "Sign-in command")}
            >
              <CopyIcon aria-hidden className="size-3" />
            </button>
          ) : null}
        </span>
      );
    }
    if (!enabled) return null;
    // The machine can still be waiting for approval after a refresh clears the last check.
    if (card && flow?.tool === tool && flow.name === name && ACTIVE.has(flow.phase)) {
      if (flow.phase === "waiting" && flow.link) {
        return (
          <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs font-medium">
            {tx("Approval link ready")}
            <Button
              size="xs"
              variant="outline"
              aria-label={`${tx("Show link")}: ${name}, ${TOOL_NAME[tool]}`}
              onClick={() => reveal(cardRef.current)}
            >
              <ArrowUpIcon aria-hidden />
              {tx("Show link")}
            </Button>
          </span>
        );
      }
      return (
        <span className="mt-0.5 text-xs text-info-foreground">
          {flow.phase === "verifying" ? tx("Checking sign-in…") : tx("Preparing link…")}
        </span>
      );
    }
    const entry = byKey.get(entryKey(tool, name));
    if (!entry)
      return list ? <span className={cellClass("not-checked")}>{tx("Not checked")}</span> : null;
    const running = ACTIVE.has(phase);
    return (
      <span className={cellClass(entry.state)} data-state={entry.state}>
        <Tip content={entry.detail ?? tx(stateTip[entry.state])}>
          {tx(stateLabel(tool, entry.state))}
        </Tip>
        {offersSignIn(entry.state) ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy || running || checking !== null}
            aria-label={`${tx("Sign in")}: ${name}, ${TOOL_NAME[tool]}`}
            onClick={() => void begin(tool, name)}
          >
            {tx("Sign in")}
          </Button>
        ) : null}
      </span>
    );
  };

  return { bar, cell, rowCheck };
}

function SignInCard({
  cardRef,
  flow,
  tool,
  name,
  environmentLabel,
  busy,
  pasteError,
  copied,
  onSend,
  onCancel,
  onClose,
  onOpen,
  onCopy,
}: {
  readonly cardRef: Ref<HTMLElement>;
  readonly flow: McpSignInFlowState;
  readonly tool: McpSignInTool;
  readonly name: string;
  readonly environmentLabel: string;
  readonly busy: boolean;
  readonly pasteError: string | null;
  readonly copied: string | null;
  readonly onSend: (address: string) => void;
  readonly onCancel: () => void;
  readonly onClose: () => void;
  readonly onOpen: (link: string) => void;
  readonly onCopy: (text: string, what: string) => void;
}) {
  const tx = useTx();
  // The address carries a sign-in code. It belongs only to this approval card.
  const [pasted, setPasted] = useState("");
  const values = { tool: TOOL_NAME[tool], name, machine: environmentLabel };
  const parts = flow.link ? linkParts(flow.link) : null;
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      aria-label={tx("{tool} sign-in to {name}", values)}
      className="grid min-w-0 scroll-mt-4 gap-2 rounded-md border border-border bg-muted/30 p-3"
      data-slot="mcp-sign-in-card"
      data-phase={flow.phase}
      aria-live="polite"
    >
      <p className="font-medium">{tx("{tool} sign-in to {name}", values)}</p>
      {flow.phase === "starting" ? (
        <p className="text-muted-foreground">
          {tx("Starting {tool}'s sign-in on {machine}…", values)}
        </p>
      ) : null}
      {flow.phase === "waiting" && flow.link ? (
        <>
          <div className="grid min-w-0 gap-2 rounded-md border border-primary/60 bg-primary/8 p-3 ring-1 ring-primary/20">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <LinkIcon aria-hidden className="size-4 shrink-0 text-primary" />
              {tx("Approval link ready")}
            </p>
            <p>
              {tx(
                "Open this page and approve. The sign-in is saved in {tool} on {machine} only.",
                values,
              )}
            </p>
            {parts && lookalikeHost(parts.host) ? (
              <p
                role="alert"
                className="flex items-center gap-1 text-warning-foreground [overflow-wrap:anywhere]"
              >
                <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                {tx("This address may imitate another site. Check {host} before you sign in.", {
                  host: parts.host,
                })}
              </p>
            ) : null}
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <code className="max-h-24 min-w-0 flex-[1_1_15rem] overflow-auto break-all rounded bg-background p-2 font-mono text-2xs text-muted-foreground">
                {parts ? (
                  <>
                    {parts.before}
                    <strong className="text-foreground">{parts.host}</strong>
                    {parts.after}
                  </>
                ) : (
                  flow.link
                )}
              </code>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => onOpen(flow.link ?? "")}>
                  <ExternalLinkIcon />
                  {tx("Open link")}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onCopy(flow.link ?? "", "Sign-in link")}
                >
                  <CopyIcon />
                  {tx("Copy link")}
                </Button>
                {copied === flow.link ? (
                  <span role="status" className="text-muted-foreground">
                    {tx("Copied")}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          <p className="text-muted-foreground">
            {tx(
              "After approving, the page returns to {machine}. If it does not load there, copy its address from the address bar and paste it here.",
              values,
            )}
          </p>
          <form
            className="flex min-w-0 flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              onSend(pasted);
              setPasted("");
            }}
          >
            <Input
              className="min-w-0 flex-1"
              size="sm"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="http://localhost:…/callback?code=…"
              aria-label={tx("Address the browser showed after approving")}
              value={pasted}
              onChange={(event) => setPasted(event.currentTarget.value)}
            />
            <Button size="xs" type="submit" disabled={busy || pasted.trim() === ""}>
              {tx("Send")}
            </Button>
          </form>
          {pasteError ? (
            <p role="alert" className="text-destructive-foreground">
              {pasteError}
            </p>
          ) : flow.message ? (
            <p role="status" className="text-warning-foreground">
              {flow.message}
            </p>
          ) : null}
        </>
      ) : null}
      {flow.phase === "verifying" ? (
        <p className="text-muted-foreground">{tx("Checking the sign-in on {machine}…", values)}</p>
      ) : null}
      {flow.phase === "succeeded" ? (
        <p role="status" className="text-success-foreground">
          {tx("{tool} on {machine} is signed in to {name}.", values)}
        </p>
      ) : null}
      {(flow.phase === "failed" || flow.phase === "cancelled") && flow.message ? (
        <p role={flow.phase === "failed" ? "alert" : "status"} className="text-muted-foreground">
          {flow.message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {ACTIVE.has(flow.phase) ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={onCancel}>
            {tx("Cancel")}
          </Button>
        ) : (
          <Button size="xs" variant="outline" onClick={onClose}>
            {tx("Close")}
          </Button>
        )}
      </div>
    </section>
  );
}
