/**
 * Settings > Persi > Writing style (1903): the owner turns on "Reference my
 * writing style", ticks Gmail and Slack, and presses "Learn now". The host
 * measures the owner's habits in code and keeps a short guide and a few
 * sanitized examples per register, which this page shows, edits and deletes.
 * Every call is owner-only, so a sign-in without `settings:write` is never
 * shown the profile.
 *
 * @module WritingStyleSettings
 */
import type {
  EnvironmentId,
  WritingStyleRegister,
  WritingStyleRegisterProfile,
  WritingStyleSource,
  WritingStyleStatus,
} from "@specweave-studio/contracts";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  WRITING_STYLE_GUIDE_MAX_CHARS,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";
import { Link } from "@tanstack/react-router";
import { PenLineIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useLocale, useTx } from "../../i18n";
import { renderRich } from "../../i18n/rich";
import { useServerConfigs } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CharacterCount } from "../ui/character-count";
import { Checkbox } from "../ui/checkbox";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import {
  WRITING_STYLE_REGISTER_ORDER,
  WRITING_STYLE_REGISTER_TITLES,
  canLearnWritingStyle,
  formatWritingStyleDay,
  formatWritingStyleLearnedAt,
  learnBlockedReason,
  writingStyleCountPhrase,
  writingStyleOutcomePhrase,
} from "./writingStyleSettings.logic";

type Sources = { readonly gmail: boolean; readonly slack: boolean };

/** What a control is doing right now, and for which register; one at a time. */
export type WritingStyleBusy = {
  readonly kind: "learn" | "save" | "remove" | "delete";
  /** Null for Learn now and Delete profile. */
  readonly register: WritingStyleRegister | null;
} | null;

/** A refusal, and the control that caused it (register null: Learn now or Delete profile). */
export interface WritingStyleViewError {
  readonly message: string;
  readonly kind: NonNullable<WritingStyleBusy>["kind"];
  readonly register: WritingStyleRegister | null;
}

/** The refusal line, announced where the person is working. */
function ErrorLine({
  error,
  kind,
}: {
  readonly error: WritingStyleViewError | null;
  readonly kind?: WritingStyleViewError["kind"];
}) {
  if (error === null || (kind !== undefined && error.kind !== kind)) return null;
  return (
    <p role="alert" className="text-destructive-foreground text-xs">
      {error.message}
    </p>
  );
}

/** Draws an in-app link; the fixture swaps it for a plain anchor. */
export type WritingStyleLinkRenderer = (to: string, children: ReactNode) => ReactNode;

const routerLink: WritingStyleLinkRenderer = (to, children) => (
  <Link to={to} className="underline underline-offset-2">
    {children}
  </Link>
);

const SOURCE_ROWS: ReadonlyArray<{
  readonly source: WritingStyleSource;
  readonly label: string;
  readonly hint: string;
  readonly link: string;
  readonly linkLabel: string;
}> = [
  {
    source: "gmail",
    label: "Gmail (sent mail)",
    hint: "Google account is not connected. {a}",
    link: "/settings/google",
    linkLabel: "Set up Google account",
  },
  {
    source: "slack",
    label: "Slack (your messages in channels)",
    hint: "Slack is not connected. {a}",
    link: "/settings/integrations/slack",
    linkLabel: "Set up Slack",
  },
];

export interface WritingStyleViewProps {
  /** The host's answer; null while loading or when this sign-in may not ask. */
  readonly status: WritingStyleStatus | null;
  readonly enabled: boolean;
  readonly sources: Sources;
  /** This sign-in holds `settings:write` on the machine. */
  readonly canWrite: boolean;
  /** Whether Gmail and Slack are connected on the machine; null when unknown. */
  readonly connected: { readonly gmail: boolean | null; readonly slack: boolean | null };
  readonly busy: WritingStyleBusy;
  /** The last refusal, shown under the control that caused it. */
  readonly error: WritingStyleViewError | null;
  readonly loadError: string | null;
  readonly onEnabledChange: (enabled: boolean) => void;
  readonly onSourceChange: (source: WritingStyleSource, on: boolean) => void;
  readonly onLearn: () => void;
  readonly onSaveGuide: (register: WritingStyleRegister, guide: string) => void;
  readonly onRemoveExample: (register: WritingStyleRegister, exampleId: string) => void;
  readonly onDelete: (register?: WritingStyleRegister) => void;
  readonly renderLink?: WritingStyleLinkRenderer;
}

/** One register's source, guide and examples. */
function RegisterProfile({
  profile,
  locked,
  busy,
  error,
  onSaveGuide,
  onRemoveExample,
  onDelete,
  onDirtyChange,
}: {
  readonly profile: WritingStyleRegisterProfile;
  readonly locked: boolean;
  readonly busy: WritingStyleBusy;
  /** A refusal from this register's own controls. */
  readonly error: WritingStyleViewError | null;
  readonly onSaveGuide: (guide: string) => void;
  readonly onRemoveExample: (exampleId: string) => void;
  readonly onDelete: () => void;
  /** Whether the guide field holds an edit not saved yet. */
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const tx = useTx();
  const locale = useLocale();
  const countId = useId();
  // A new learn or a saved edit replaces what the field shows; Learn now waits while it is dirty.
  const [edit, setEdit] = useState({ base: profile.guide, text: profile.guide });
  const draft = edit.base === profile.guide ? edit.text : profile.guide;
  const setDraft = (text: string) => setEdit({ base: profile.guide, text });
  const title = tx(WRITING_STYLE_REGISTER_TITLES[profile.register]);
  const count = writingStyleCountPhrase(profile.sampleCount);
  const trimmed = draft.trim();
  const changed = trimmed !== profile.guide.trim();
  const saving = busy?.kind === "save" && busy.register === profile.register;

  useEffect(() => {
    onDirtyChange(changed);
  }, [changed, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // Keyboard focus stays near the control that went away after a change.
  const guideRef = useRef<HTMLTextAreaElement>(null);
  const examplesRef = useRef<HTMLSpanElement>(null);
  const removeRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<
    { readonly kind: "save" } | { readonly kind: "remove"; readonly index: number } | null
  >(null);
  useEffect(() => {
    const pending = pendingFocus.current;
    if (pending === null) return;
    if (pending.kind === "save") {
      pendingFocus.current = null;
      guideRef.current?.focus();
      return;
    }
    pendingFocus.current = null;
    const next = profile.examples[Math.min(pending.index, profile.examples.length - 1)];
    const target = next === undefined ? undefined : removeRefs.current.get(next.id);
    (target ?? examplesRef.current)?.focus();
  }, [profile.guide, profile.examples]);
  const range =
    profile.from !== null && profile.to !== null
      ? tx("{from} to {to}", {
          from: formatWritingStyleDay(profile.from, locale),
          to: formatWritingStyleDay(profile.to, locale),
        })
      : null;
  return (
    <div
      className="flex flex-col gap-3 border-t px-3 py-4 sm:px-4"
      data-writing-style-register={profile.register}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="font-medium text-sm">{title}</h3>
          <span className="text-muted-foreground text-xs" data-writing-style-meta>
            {[profile.sourceLabel, tx(count.phrase, count.values), range]
              .filter((part) => part !== null && part !== "")
              .join(" · ")}
          </span>
        </div>
        <Button
          size="xs"
          variant="destructive-outline"
          disabled={locked}
          aria-label={tx("Delete the {register} style", { register: title })}
          onClick={onDelete}
        >
          {tx("Delete")}
        </Button>
      </div>
      <ErrorLine error={error} kind="delete" />

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-xs">{tx("Style guide")}</span>
          {profile.guideEdited ? <Badge variant="secondary">{tx("Edited by you")}</Badge> : null}
        </div>
        <Textarea
          ref={guideRef}
          aria-label={tx("{register} style guide", { register: title })}
          aria-describedby={countId}
          rows={6}
          maxLength={WRITING_STYLE_GUIDE_MAX_CHARS}
          value={draft}
          disabled={locked}
          onChange={(event) => setDraft(event.target.value)}
        />
        <CharacterCount id={countId} value={draft} max={WRITING_STYLE_GUIDE_MAX_CHARS} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground text-xs">
            {tx("Your edits stay until the next Learn now.")}
          </span>
          {changed ? (
            <div className="flex gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={locked}
                onClick={() => setDraft(profile.guide)}
              >
                {tx("Cancel")}
              </Button>
              <Button
                size="xs"
                disabled={locked || trimmed === ""}
                onClick={() => {
                  pendingFocus.current = { kind: "save" };
                  onSaveGuide(trimmed);
                }}
              >
                {saving ? <Spinner size="xs" /> : null}
                {tx("Save")}
              </Button>
            </div>
          ) : null}
        </div>
        <ErrorLine error={error} kind="save" />
      </div>

      <div className="flex flex-col gap-1.5">
        <span ref={examplesRef} tabIndex={-1} className="font-medium text-xs outline-none">
          {tx("Examples")}
        </span>
        {profile.examples.length === 0 ? (
          <span className="text-muted-foreground text-xs">{tx("No examples are kept.")}</span>
        ) : (
          <ul
            className="flex flex-col gap-2"
            aria-label={tx("{register} examples", { register: title })}
          >
            {profile.examples.map((example, index) => (
              <li
                key={example.id}
                data-writing-style-example={example.id}
                className="flex items-start gap-3 rounded-md bg-muted/40 p-2.5"
              >
                <blockquote className="min-w-0 flex-1 whitespace-pre-wrap border-border border-l-2 pl-3 text-sm [overflow-wrap:anywhere]">
                  {example.text}
                </blockquote>
                <Button
                  ref={(node: HTMLButtonElement | null) => {
                    if (node === null) removeRefs.current.delete(example.id);
                    else removeRefs.current.set(example.id, node);
                  }}
                  size="xs"
                  variant="outline"
                  className="shrink-0"
                  disabled={locked}
                  aria-label={tx("Remove example {number}", { number: index + 1 })}
                  onClick={() => {
                    pendingFocus.current = { kind: "remove", index };
                    onRemoveExample(example.id);
                  }}
                >
                  {tx("Remove")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ErrorLine error={error} kind="remove" />
    </div>
  );
}

/** The page body with its state passed in; the container below reads the host. */
export function WritingStyleView(props: WritingStyleViewProps) {
  const tx = useTx();
  const locale = useLocale();
  const renderLink = props.renderLink ?? routerLink;
  const { status, canWrite, busy } = props;
  const locked = !canWrite || busy !== null;
  const registers = WRITING_STYLE_REGISTER_ORDER.flatMap((register) =>
    (status?.registers ?? []).filter((entry) => entry.register === register),
  );
  const hasProfile = registers.length > 0;
  // Learn now replaces the guides, so it waits until an edited guide is saved or cancelled.
  const [dirty, setDirty] = useState<ReadonlySet<WritingStyleRegister>>(new Set());
  const dirtyChange = useRef(
    new Map<WritingStyleRegister, (changed: boolean) => void>(
      WRITING_STYLE_REGISTER_ORDER.map((register) => [
        register,
        (changed: boolean) =>
          setDirty((current) => {
            if (current.has(register) === changed) return current;
            const next = new Set(current);
            if (changed) next.add(register);
            else next.delete(register);
            return next;
          }),
      ]),
    ),
  ).current;
  const learnReason = learnBlockedReason({ ...props, editing: dirty.size > 0 });
  const pageError = props.error !== null && props.error.register === null ? props.error : null;
  // After a register or the profile is deleted, focus goes to the Learn now block.
  const learnBlockRef = useRef<HTMLDivElement>(null);
  const deleting = useRef(false);
  useEffect(() => {
    if (busy?.kind === "delete") {
      deleting.current = true;
      return;
    }
    if (busy === null && deleting.current) {
      deleting.current = false;
      learnBlockRef.current?.focus();
    }
  }, [busy]);

  return (
    <SettingsSection
      title="Writing style"
      icon={<PenLineIcon className="size-4" />}
      id="writing-style"
    >
      <div className="flex flex-col gap-1 px-3 py-3 text-muted-foreground text-sm sm:px-4">
        <p>
          {tx(
            "Persi can learn how you write from messages you sent and use it when an agent drafts an email or Slack message for you.",
          )}
        </p>
        <p className="text-xs">
          {tx("Learning runs on this machine; nothing is sent to a model to learn.")}
        </p>
      </div>

      {!canWrite ? (
        <p
          className="border-t px-3 py-3 text-muted-foreground text-sm sm:px-4"
          data-testid="writing-style-owner-only"
        >
          {tx(
            "Only the owner of this machine can see and change the writing style. This sign-in cannot.",
          )}
        </p>
      ) : null}

      <label className="flex items-center justify-between gap-4 border-t px-3 py-3 sm:px-4">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium text-sm">{tx("Reference my writing style")}</span>
          <span className="text-muted-foreground text-xs">
            {tx("Agents read your style before they draft a message you send.")}
          </span>
        </span>
        <Switch
          checked={props.enabled}
          disabled={locked}
          aria-label={tx("Reference my writing style")}
          onCheckedChange={(on) => props.onEnabledChange(on)}
        />
      </label>

      <div className="flex flex-col gap-2 border-t px-3 py-3 sm:px-4">
        <span className="font-medium text-sm">{tx("Learn from")}</span>
        {SOURCE_ROWS.map((row) => (
          <div key={row.source} className="flex flex-col gap-0.5">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={props.sources[row.source]}
                disabled={locked}
                aria-label={tx(row.label)}
                onCheckedChange={(on) => props.onSourceChange(row.source, on === true)}
              />
              {tx(row.label)}
            </label>
            {props.connected[row.source] === false ? (
              <span
                className="pl-6 text-muted-foreground text-xs"
                data-writing-style-hint={row.source}
              >
                {renderRich(tx(row.hint), { a: renderLink(row.link, tx(row.linkLabel)) })}
              </span>
            ) : null}
          </div>
        ))}
      </div>

      <div
        ref={learnBlockRef}
        tabIndex={-1}
        className="flex flex-col gap-2 border-t px-3 py-3 outline-none sm:px-4"
        id="writing-style-learn"
        data-testid="writing-style-learn"
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            disabled={locked || !canLearnWritingStyle(props) || dirty.size > 0}
            onClick={props.onLearn}
          >
            {busy?.kind === "learn" ? <Spinner size="sm" /> : null}
            {busy?.kind === "learn" ? tx("Learning…") : tx("Learn now")}
          </Button>
          {canWrite && learnReason !== null ? (
            <span className="text-muted-foreground text-xs">{tx(learnReason)}</span>
          ) : null}
        </div>
        <ErrorLine error={pageError} />
        {hasProfile && status?.learnedAt ? (
          <p className="font-medium text-xs" data-testid="writing-style-learned-at">
            {tx("Learned {date}", {
              date: formatWritingStyleLearnedAt(status.learnedAt, locale),
            })}
          </p>
        ) : null}
        {status !== null && status.outcomes.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-xs" data-testid="writing-style-outcomes">
            {status.outcomes.map((outcome) => {
              const line = writingStyleOutcomePhrase(outcome);
              // A source with a reason taught nothing new, whatever it counted.
              const used = outcome.skipped === null && outcome.used > 0;
              return (
                <li key={outcome.source} data-writing-style-outcome={outcome.source}>
                  <span className={used ? "text-foreground" : "text-muted-foreground"}>
                    {tx(line.phrase, line.values)}
                  </span>
                  {outcome.skipped !== null ? (
                    <span className="text-muted-foreground"> {outcome.skipped}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      {props.loadError !== null ? (
        <p className="border-t px-3 py-3 text-destructive-foreground text-sm sm:px-4">
          {props.loadError}
        </p>
      ) : null}

      {status !== null && !hasProfile ? (
        <p
          className="border-t px-3 py-4 text-muted-foreground text-sm sm:px-4"
          data-testid="writing-style-empty"
        >
          {props.enabled
            ? tx("Nothing learned yet. Press Learn now.")
            : tx("Nothing learned yet. Turn on Reference my writing style, then press Learn now.")}
        </p>
      ) : null}

      {hasProfile ? (
        <div className="flex flex-col" data-testid="writing-style-profile">
          {registers.map((profile) => (
            <RegisterProfile
              key={profile.register}
              profile={profile}
              locked={locked}
              busy={busy}
              error={props.error?.register === profile.register ? props.error : null}
              onSaveGuide={(guide) => props.onSaveGuide(profile.register, guide)}
              onRemoveExample={(id) => props.onRemoveExample(profile.register, id)}
              onDelete={() => props.onDelete(profile.register)}
              onDirtyChange={dirtyChange.get(profile.register)!}
            />
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-3 sm:px-4">
            <span className="text-muted-foreground text-xs">
              {tx("Delete profile removes every guide and example from this machine.")}
            </span>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={locked}
              onClick={() => props.onDelete()}
            >
              {busy?.kind === "delete" && busy.register === null ? <Spinner size="xs" /> : null}
              {tx("Delete profile")}
            </Button>
          </div>
        </div>
      ) : null}
    </SettingsSection>
  );
}

/** Asks before a delete; a deleted profile comes back only with another Learn now. */
async function confirmWritingStyleDelete(message: string, confirmLabel: string): Promise<boolean> {
  return (
    (await requestConfirmDialog(message, { variant: "destructive", confirmLabel })) ??
    // No themed dialog host is mounted; fall back to the native prompt rather than deleting unasked.
    window.confirm(message)
  );
}

/** The route's page: reads and changes the writing style on the picked machine. */
export function WritingStyleSettingsPanel() {
  const tx = useTx();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const settingsScope = useOptionalSettingsScope();
  const environmentId: EnvironmentId | null =
    settingsScope?.environment?.environmentId ?? primaryEnvironmentId;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  // Every writing-style call needs settings:write on the host, so only then is it asked.
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const configs = useServerConfigs();
  const config = environmentId === null ? undefined : configs.get(environmentId);
  const settings = useScopedSettings((all) => all.writingStyle);
  const updateSettings = useUpdateScopedSettings();

  const query = useEnvironmentQuery(
    environmentId === null || !canWrite
      ? null
      : serverEnvironment.writingStyleStatus({ environmentId, input: {} }),
  );
  const googleQuery = useEnvironmentQuery(
    environmentId === null || !canRead || config?.environment.capabilities.googleAccount !== true
      ? null
      : serverEnvironment.googleAccountStatus({ environmentId, input: {} }),
  );
  const slackQuery = useEnvironmentQuery(
    environmentId === null || !canRead || config?.environment.capabilities.slack !== true
      ? null
      : serverEnvironment.slackStatus({ environmentId, input: {} }),
  );
  const learn = useAtomCommand(serverEnvironment.learnWritingStyle, { reportFailure: false });
  const update = useAtomCommand(serverEnvironment.updateWritingStyle, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.deleteWritingStyle, { reportFailure: false });

  // The answer to the last change shows until the next read replaces it. It, the
  // busy action and the last refusal belong to the machine they came from, so
  // picking another machine never shows them; a sign-in that cannot write sees none.
  const [latest, setLatestState] = useState<{
    readonly environmentId: EnvironmentId;
    readonly basis: WritingStyleStatus | null;
    readonly status: WritingStyleStatus;
  } | null>(null);
  const [busyState, setBusyState] = useState<{
    readonly environmentId: EnvironmentId;
    readonly busy: NonNullable<WritingStyleBusy>;
  } | null>(null);
  const [errorState, setErrorState] = useState<{
    readonly environmentId: EnvironmentId;
    readonly error: WritingStyleViewError;
  } | null>(null);
  const { data: queried, refresh } = query;
  const owner = canWrite && environmentId !== null;
  const busy =
    busyState !== null && busyState.environmentId === environmentId ? busyState.busy : null;
  const error =
    owner && errorState !== null && errorState.environmentId === environmentId
      ? errorState.error
      : null;
  const status = owner
    ? ((latest !== null &&
      latest.environmentId === environmentId &&
      latest.basis === (queried ?? null)
        ? latest.status
        : null) ??
      queried ??
      null)
    : null;

  const google = googleQuery.data;
  const slack = slackQuery.data;
  const connected = {
    gmail:
      google === null
        ? null
        : google.connected || (google.accounts ?? []).some((account) => account.connected),
    slack: slack === null ? null : slack.connectionState === "connected",
  };

  const run = async (
    at: EnvironmentId,
    doing: NonNullable<WritingStyleBusy>,
    action: () => Promise<AtomCommandResult<WritingStyleStatus, unknown>>,
  ) => {
    if (busy !== null) return;
    const mine = { environmentId: at, busy: doing };
    const basis = queried ?? null;
    setBusyState(mine);
    setErrorState(null);
    try {
      const result = await action();
      if (result._tag === "Success") {
        setLatestState({ environmentId: at, basis, status: result.value });
        return;
      }
      if (isAtomCommandInterrupted(result)) return;
      const failure = squashAtomCommandFailure(result);
      setErrorState({
        environmentId: at,
        error: {
          message:
            failure instanceof Error && failure.message.trim() !== ""
              ? failure.message
              : tx("The machine refused the change."),
          kind: doing.kind,
          register: doing.register,
        },
      });
    } finally {
      // Another machine's action may have started since; its busy state stays.
      setBusyState((current) => (current === mine ? null : current));
      refresh();
    }
  };

  const deleteWith = async (register?: WritingStyleRegister) => {
    if (environmentId === null) return;
    const message =
      register === undefined
        ? tx("Delete the writing style learned on this machine? Agents stop using it.")
        : tx("Delete the {register} style learned on this machine?", {
            register: tx(WRITING_STYLE_REGISTER_TITLES[register]),
          });
    if (!(await confirmWritingStyleDelete(message, tx("Delete")))) return;
    await run(environmentId, { kind: "delete", register: register ?? null }, () =>
      remove({ environmentId, input: register === undefined ? {} : { register } }),
    );
  };

  return (
    <SettingsPageContainer>
      <WritingStyleView
        status={status}
        enabled={settings.enabled}
        sources={settings.sources}
        canWrite={owner}
        connected={connected}
        busy={busy}
        error={error}
        loadError={owner ? query.error : null}
        onEnabledChange={(enabled) => updateSettings({ writingStyle: { enabled } })}
        onSourceChange={(source, on) =>
          updateSettings({
            writingStyle: { sources: source === "gmail" ? { gmail: on } : { slack: on } },
          })
        }
        onLearn={() => {
          if (environmentId === null) return;
          void run(environmentId, { kind: "learn", register: null }, () =>
            learn({ environmentId, input: {} }),
          );
        }}
        onSaveGuide={(register, guide) => {
          if (environmentId === null) return;
          void run(environmentId, { kind: "save", register }, () =>
            update({ environmentId, input: { register, guide } }),
          );
        }}
        onRemoveExample={(register, removeExampleId) => {
          if (environmentId === null) return;
          void run(environmentId, { kind: "remove", register }, () =>
            update({ environmentId, input: { register, removeExampleId } }),
          );
        }}
        onDelete={(register) => void deleteWith(register)}
      />
    </SettingsPageContainer>
  );
}
