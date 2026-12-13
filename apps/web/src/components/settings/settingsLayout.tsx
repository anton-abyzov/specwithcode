import { CollapsibleSection } from "./CollapsibleSection";
import { SettingsGroup } from "./SettingsGroup";
import { AuthSettingsWriteScope } from "@specweave-studio/contracts";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { InfoIcon, ShieldIcon, Undo2Icon } from "lucide-react";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@specweave-studio/contracts";
import * as Equal from "effect/Equal";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  createContext,
  type ComponentPropsWithoutRef,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE,
  usePrimarySettingsAvailable,
} from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { isArchivedMember } from "../../studio/projectListVisibility";
import { WorkspacePageContainer, type WorkspacePageWidth } from "../WorkspacePageContainer";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeSentence } from "./SettingsScopeSentence";
import {
  isProjectFieldSettingKey,
  isProjectScopedSettingKey,
  listProjectOverrides,
  type ProjectOverrideEntry,
  scopedSettingFieldMixed,
  scopedSettingFieldSource,
  scopedSettingsAreMixed,
  scopedSettingsSource,
} from "./scopedSettings";
import { useClearProjectOverrides, useClearScopedSettings } from "./useScopedSettings";
import { useProjectPartMode } from "./projectPartMode";
import {
  SettingInheritance,
  type SettingInheritanceState,
  type SettingOverridingProject,
} from "./SettingInheritance";
import { useTx } from "../../i18n";

const EMPTY_SETTING_KEYS: readonly (keyof ServerSettings)[] = [];

declare module "@tanstack/react-router" {
  interface HistoryState {
    settingsTargetHighlight?: boolean;
  }
}

interface SettingsSearchTargetContextValue {
  readonly targetId: string | null;
  readonly highlightTarget: boolean;
  readonly onTargetHandled: () => void;
}

const noop = () => undefined;
const SettingsSearchTargetContext = createContext<SettingsSearchTargetContextValue>({
  targetId: null,
  highlightTarget: true,
  onTargetHandled: noop,
});

function SettingsSearchTargetProvider({
  targetId,
  highlightTarget = true,
  onTargetHandled = noop,
  children,
}: {
  targetId: string | null;
  highlightTarget?: boolean;
  onTargetHandled?: () => void;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ targetId, highlightTarget, onTargetHandled }),
    [highlightTarget, onTargetHandled, targetId],
  );
  return <SettingsSearchTargetContext value={value}>{children}</SettingsSearchTargetContext>;
}

function scrollAndFocusSettingsTarget(target: HTMLElement, highlight = true): void {
  // Native disclosures keep search destinations mounted. Reveal their ancestors
  // before measuring, scrolling or focusing the destination.
  let ancestor: HTMLElement | null = target;
  while (ancestor) {
    if (ancestor.tagName === "DETAILS") (ancestor as HTMLDetailsElement).open = true;
    ancestor = ancestor.parentElement;
  }
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const markedScrollTarget =
    typeof target.querySelector === "function"
      ? target.querySelector<HTMLElement>(":scope > [data-settings-scroll-target]")
      : null;
  const scrollTarget =
    markedScrollTarget ??
    (target.tagName === "SECTION" && target.firstElementChild
      ? (target.firstElementChild as HTMLElement)
      : target);

  scrollTarget.scrollIntoView({
    behavior: prefersReducedMotion ? "auto" : "smooth",
    block: "center",
  });
  target.focus({ preventScroll: true });
  target.classList.remove("settings-search-target-pulse");
  if (!highlight || prefersReducedMotion) return;
  void target.offsetWidth;
  target.classList.add("settings-search-target-pulse");
  // The class also suppresses the focus outline (the pulse is the destination
  // indicator), so drop it once the element is no longer the destination.
  target.addEventListener("blur", () => target.classList.remove("settings-search-target-pulse"), {
    once: true,
  });
}

/** The row id a settings-search jump is currently trying to reach, if any. */
export function useSettingsSearchTargetId(): string | null {
  return useContext(SettingsSearchTargetContext).targetId;
}

export function useSettingsSearchTarget<T extends HTMLElement>(id: string | undefined) {
  const { targetId, highlightTarget, onTargetHandled } = useContext(SettingsSearchTargetContext);
  const isSearchTarget = id !== undefined && id === targetId;
  const targetRef = useCallback(
    (target: T | null) => {
      if (target && isSearchTarget) {
        scrollAndFocusSettingsTarget(target, highlightTarget);
        onTargetHandled();
      }
    },
    [highlightTarget, isSearchTarget, onTargetHandled],
  );

  return targetRef;
}

export function SettingsSearchTarget({
  children,
  ...targetProps
}: ComponentPropsWithoutRef<"div">) {
  const targetRef = useSettingsSearchTarget<HTMLDivElement>(targetProps.id);
  return (
    <div {...targetProps} ref={targetRef} tabIndex={targetProps.id ? -1 : targetProps.tabIndex}>
      {children}
    </div>
  );
}

/** Layout for the composer model/traits pickers in a settings row: drop the composer's max-width. */
export const SETTINGS_PICKER_TRIGGER_CLASSNAME = "min-w-0 max-w-none shrink-0";

/**
 * A page that sets this shows a long description behind an info button beside
 * the title instead of printing it under every row. Short ones still print.
 */
const SettingsCompactDescriptionsContext = createContext(false);

export function SettingsCompactDescriptions({ children }: { readonly children: ReactNode }) {
  return (
    <SettingsCompactDescriptionsContext value={true}>{children}</SettingsCompactDescriptionsContext>
  );
}

/** Descriptions longer than this move behind the info button on a compact page. */
export const COMPACT_DESCRIPTION_MAX_LENGTH = 90;

export function descriptionGoesBehindInfo(description: unknown, compact: boolean): boolean {
  return (
    compact &&
    typeof description === "string" &&
    description.length > COMPACT_DESCRIPTION_MAX_LENGTH
  );
}

function DescriptionTooltip({ label, children }: { readonly label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={150}
        render={
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={label}
            data-slot="settings-row-info"
          >
            <InfoIcon className="size-3.5" />
          </Button>
        }
      />
      <TooltipPopup side="top" className="max-w-xs">
        {children}
      </TooltipPopup>
    </Tooltip>
  );
}

/**
 * Info affordance explaining how a setting interacts with the shared background
 * policy. `label` names the button for another kind of note (already translated).
 */
export function PolicyTooltip({
  children,
  label,
}: {
  readonly children: string;
  readonly label?: string;
}) {
  const tx = useTx();
  return (
    <Tooltip>
      <TooltipTrigger
        delay={200}
        render={
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={label ?? tx("Background policy details")}
          >
            <InfoIcon className="size-3.5" />
          </Button>
        }
      />
      <TooltipPopup side="top">{children}</TooltipPopup>
    </Tooltip>
  );
}

/** Names who set a limit the row cannot go past. */
export function TeamRulesLabel({ children }: { readonly children: string }) {
  return (
    <span
      data-slot="team-rules-set-by"
      className="inline-flex items-center gap-1 text-xs font-normal leading-5 text-muted-foreground"
    >
      <ShieldIcon aria-hidden className="size-3 shrink-0" />
      {children}
    </span>
  );
}

/** Re-render every `intervalMs`; return a stable timestamp snapshot for render-time relative labels. */
export function useRelativeTimeTick(intervalMs = 1_000) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return nowMs;
}

export type SettingsReach =
  | { readonly kind: "device" }
  | { readonly kind: "machine"; readonly name?: string }
  | { readonly kind: "all" }
  | { readonly kind: "project" };

export function SettingsReachLabel({ reach }: { readonly reach: SettingsReach }) {
  const tx = useTx();
  if (reach.kind === "machine" && !reach.name?.trim()) return null;
  const label =
    reach.kind === "device"
      ? tx("This device")
      : reach.kind === "all"
        ? tx("All connected machines")
        : reach.kind === "project"
          ? tx("This project")
          : tx("This machine: {name}", { name: reach.name ?? "" });
  return (
    <span
      data-slot="settings-reach"
      className="text-xs font-normal leading-5 text-muted-foreground"
    >
      {label}
    </span>
  );
}

/** Keeps fields mounted so settings-search can reveal and focus any descendant. */
export function SettingsDisclosure({
  title,
  reach,
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<"details">, "title"> & {
  title: string;
  reach?: SettingsReach;
  children: ReactNode;
}) {
  const targetRef = useSettingsSearchTarget<HTMLDetailsElement>(props.id);
  const tx = useTx();
  return (
    <details
      {...props}
      ref={targetRef}
      tabIndex={props.id ? -1 : undefined}
      className={cn("group rounded-xl border border-border/60", props.className)}
    >
      <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
        <span className="ml-2">{tx(title)}</span>
        {reach ? (
          <span className="ml-3 inline-block align-middle">
            <SettingsReachLabel reach={reach} />
          </span>
        ) : null}
      </summary>
      <div className="border-t border-border/50">{children}</div>
    </details>
  );
}

/** Muted section headings have no descriptions; explanatory copy belongs to individual settings. */
export function SettingsSection({
  title,
  hideTitle = false,
  reach,
  icon,
  headerAction,
  variant = "grouped",
  children,
  className,
  literal = false,
  ...sectionProps
}: ComponentPropsWithoutRef<"section"> & {
  title: string;
  /** The title is a name (a machine, provider or project), never translated. */
  literal?: boolean;
  hideTitle?: boolean;
  reach?: SettingsReach;
  icon?: ReactNode;
  headerAction?: ReactNode;
  variant?: "grouped" | "plain";
  children: ReactNode;
}) {
  const targetRef = useSettingsSearchTarget<HTMLElement>(sectionProps.id);
  const tx = useTx();
  const shownTitle = literal ? title : tx(title);

  return (
    <section
      {...sectionProps}
      ref={targetRef}
      tabIndex={sectionProps.id ? -1 : sectionProps.tabIndex}
      className={cn(!hideTitle && "space-y-2.5", className)}
    >
      {hideTitle ? (
        <h2 className="sr-only">{shownTitle}</h2>
      ) : (
        <div
          data-settings-scroll-target
          className="flex min-h-7 items-start justify-between gap-4 px-3 sm:px-4"
        >
          <div className="min-w-0">
            <h2 className="flex min-h-7 items-center gap-2 text-sm font-semibold text-foreground">
              {icon}
              {shownTitle}
            </h2>
            {reach ? <SettingsReachLabel reach={reach} /> : null}
          </div>
          <div className="flex min-h-7 min-w-7 items-center justify-end">{headerAction}</div>
        </div>
      )}
      <SettingsGroup data-settings-scroll-target={hideTitle ? "" : undefined} variant={variant}>
        {children}
      </SettingsGroup>
    </section>
  );
}

/** A collapsible section that settings search can reveal and focus. */
export function SettingsCollapsibleSection(
  props: Omit<ComponentPropsWithoutRef<typeof CollapsibleSection>, "ref">,
) {
  const targetRef = useSettingsSearchTarget<HTMLDetailsElement>(props.id);
  return <CollapsibleSection {...props} ref={targetRef} />;
}

export function SettingsUnavailableGroup({
  children,
  message,
}: {
  children: ReactNode;
  message?: ReactNode;
}) {
  if (message === undefined) return children;

  return (
    <div className="border-border/60 bg-muted/20 py-1.5">
      <div className="flex items-start gap-2 px-3 py-2 text-xs leading-relaxed text-muted-foreground sm:px-4">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" />
        <p>{message}</p>
      </div>
      <div className="[&_h3]:opacity-(--disabled-opacity) [&_p]:opacity-(--disabled-opacity)">
        {children}
      </div>
    </div>
  );
}

/**
 * One setting. `serverScoped` marks rows whose value lives in the primary
 * environment's settings.json; where there is no primary (the hosted app)
 * the control goes inert with a tooltip instead of showing an editable
 * default that would never save.
 *
 * Keep descriptions short enough for one line where possible. Allow wrapping
 * for clarity or narrow screens instead of truncating or forcing no-wrap.
 *
 * Control sizing across settings follows three tiers so rows share a baseline:
 * - `control` slot: `size="sm"` (Button, Select, Input, NumberField) or `icon-sm`.
 * - Section `headerAction`s and buttons inside list items, cards, toolbars: `xs` / `icon-xs`.
 * - Inline affordances (reset arrows, info tooltips, table-cell buttons): `icon-micro`.
 * Dialog footers keep the app-wide default button size.
 */
export function SettingsRow({
  title,
  description,
  status,
  resetAction,
  reach,
  onResetOverride,
  control,
  serverScoped = false,
  settingKeys = EMPTY_SETTING_KEYS,
  settingField,
  mixed: mixedOverride,
  titleInfo,
  children,
  className,
  literal = false,
  ...rowProps
}: Omit<ComponentPropsWithoutRef<"div">, "title"> & {
  title: ReactNode;
  /** The title is a name or value, never translated. A string description is still looked up. */
  literal?: boolean;
  description?: ReactNode;
  status?: ReactNode;
  resetAction?: ReactNode;
  reach?: SettingsReach;
  /** Replaces the default override clear for rows with side effects beyond the settings key. */
  onResetOverride?: () => void;
  control?: ReactNode;
  serverScoped?: boolean;
  settingKeys?: readonly (keyof ServerSettings)[];
  /**
   * One field of a key a project overrides field by field (the advisor): the
   * row reads "Overridden for this project" only when the project's override
   * holds this field. Pass `onResetOverride` that removes just the field.
   */
  settingField?: string;
  mixed?: boolean;
  /** An info button beside the title, such as a note on what turning it on costs. */
  titleInfo?: ReactNode;
  children?: ReactNode;
}) {
  const tx = useTx();
  const shownTitle = typeof title === "string" && !literal ? tx(title) : title;
  const shownDescription = typeof description === "string" ? tx(description) : description;
  const descriptionBehindInfo = descriptionGoesBehindInfo(
    shownDescription,
    useContext(SettingsCompactDescriptionsContext),
  );
  const targetRef = useSettingsSearchTarget<HTMLDivElement>(rowProps.id);
  const navigate = useNavigate();
  const primarySettingsAvailable = usePrimarySettingsAvailable();
  const context = useOptionalSettingsScope();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primaryCanWrite = useEnvironmentScope(primaryEnvironmentId, AuthSettingsWriteScope);
  const writableIds = useEnvironmentsWithScope(
    context?.connectedEnvironments ?? [],
    AuthSettingsWriteScope,
  );
  const canWriteSettings = context
    ? context.connectedEnvironments.length > 0 &&
      context.connectedEnvironments.every((target) => writableIds.has(target.environmentId))
    : primaryCanWrite;
  const clearOverrides = useClearScopedSettings();
  const clearProjectOverrides = useClearProjectOverrides();
  const isProjectScope =
    context !== null && (context.scope.kind === "project" || context.scope.kind === "checkout");
  const scopedKeys = settingKeys.filter(isProjectScopedSettingKey);
  // A project scope can only edit keys that support overrides; the rest stay
  // visible so the user sees the inherited value, but cannot change it here.
  const environmentWide = isProjectScope && serverScoped && scopedKeys.length === 0;
  const fieldKey =
    settingField !== undefined &&
    scopedKeys.length === 1 &&
    isProjectFieldSettingKey(scopedKeys[0]!)
      ? scopedKeys[0]
      : undefined;
  // Inside a project's model part the part names its source and resets as a whole.
  const projectPart = useProjectPartMode() !== null;
  const mixed =
    !projectPart &&
    (mixedOverride ??
      (context !== null &&
        (fieldKey !== undefined && settingField !== undefined
          ? scopedSettingFieldMixed(context.targets, fieldKey, settingField)
          : scopedSettingsAreMixed(context.targets, settingKeys))));
  const source =
    context && isProjectScope
      ? fieldKey !== undefined && settingField !== undefined
        ? scopedSettingFieldSource(context.targets, fieldKey, settingField)
        : scopedSettingsSource(context.targets, scopedKeys)
      : null;
  const unavailable =
    serverScoped &&
    (!canWriteSettings ||
      !(context ? context.connectedEnvironments.length > 0 : primarySettingsAvailable));
  const inheritedFrom =
    source === "environment" && context?.scope.environmentIds.length === 1
      ? (context.environments.find(
          (environment) => environment.environmentId === context.scope.environmentIds[0],
        )?.label ?? tx("the environment"))
      : tx("the environment");
  const environmentSettingsById = useMemo(
    () =>
      new Map(
        (context?.connectedEnvironments ?? []).flatMap((environment) =>
          environment.serverConfig
            ? [[environment.environmentId, environment.serverConfig.settings] as const]
            : [],
        ),
      ),
    [context?.connectedEnvironments],
  );
  // At environment scope, projects with their own value keep it when the
  // environment default changes; the chain names them and can reset them.
  const overridingProjects = useMemo((): SettingOverridingProject[] => {
    if (context === null || isProjectScope || scopedKeys.length === 0) return [];
    return listProjectOverrides(context.connectedEnvironments, scopedKeys).flatMap((entry) => {
      const group = context.groups.find((candidate) =>
        candidate.memberProjects.some(
          (member) => member.environmentId === entry.environmentId && member.id === entry.projectId,
        ),
      );
      if (!group) return [];
      const member = group.memberProjects.find(
        (candidate) =>
          candidate.environmentId === entry.environmentId && candidate.id === entry.projectId,
      );
      return [
        {
          ...entry,
          label: group.displayName,
          archived: member !== undefined && isArchivedMember(member),
          // Project overrides are edited on the project's own page.
          open: () =>
            void navigate({
              to: "/settings/projects",
              search: { project: group.projectKey, machine: undefined, checkout: undefined },
              hash: "",
            }),
        },
      ];
    });
  }, [context, isProjectScope, navigate, scopedKeys]);
  const renderedReset =
    unavailable || projectPart ? null : isProjectScope && scopedKeys.length > 0 ? (
      source === "project" || source === "mixed" ? (
        <SettingResetButton
          label={typeof shownTitle === "string" ? shownTitle : tx("override")}
          tooltip={tx("Reset to inherited value")}
          onClick={() => (onResetOverride ? onResetOverride() : clearOverrides(scopedKeys))}
        />
      ) : null
    ) : (
      resetAction
    );
  const inertControl = (message: string) => (
    <Tooltip>
      <TooltipTrigger
        render={
          // Focusable so keyboard users can still reach the explanation.
          <span
            tabIndex={0}
            className="flex w-full items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[32rem]/settings-row:w-auto"
          />
        }
      >
        <div
          inert
          className="flex w-full items-center gap-2 opacity-50 @min-[32rem]/settings-row:w-auto"
        >
          {control}
        </div>
      </TooltipTrigger>
      <TooltipPopup side="top">{message}</TooltipPopup>
    </Tooltip>
  );
  // A mixed selection keeps the real control with "Mixed" as its placeholder
  // (the multi-selection inspector convention): the popover shows who has
  // what, and picking a value applies it to every target.
  const renderedControl =
    unavailable && control
      ? inertControl(
          !canWriteSettings
            ? tx("This connection does not have permission to change environment settings.")
            : context
              ? tx("Reconnect the selected environment to change this setting.")
              : PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE,
        )
      : environmentWide && control
        ? inertControl(tx("Environment-wide setting. Select an environment to change it."))
        : control;
  // Server rows get an indicator beside the title that opens the resolution
  // chain per target at every scope; client rows keep a plain status only.
  const customized =
    context !== null &&
    settingKeys.some((key) =>
      context.targets.some((candidate) => {
        const environmentSettings = environmentSettingsById.get(candidate.environmentId);
        if (environmentSettings === undefined) return false;
        if (key === fieldKey && settingField !== undefined) {
          const value: unknown = environmentSettings[key];
          const builtIn: unknown = DEFAULT_SERVER_SETTINGS[key];
          return !Equal.equals(
            (value as Record<string, unknown> | null)?.[settingField],
            (builtIn as Record<string, unknown> | null)?.[settingField],
          );
        }
        return !Equal.equals(environmentSettings[key], DEFAULT_SERVER_SETTINGS[key]);
      }),
    );
  const inheritance: { state: SettingInheritanceState; summary: string } = mixed
    ? { state: "mixed", summary: tx("Mixed across selected environments") }
    : source === "project"
      ? { state: "overridden", summary: tx("Overridden for this project") }
      : source === "specweave-studio.json"
        ? {
            state: "inherited",
            summary: tx("Inherited from the repository's specweave-studio.json"),
          }
        : source === "environment" && scopedKeys.length > 0
          ? {
              state: "inherited",
              summary: tx("Inherited from {source}", { source: inheritedFrom }),
            }
          : customized
            ? { state: "environment", summary: tx("Set on the environment") }
            : { state: "default", summary: tx("Built-in default") };
  const renderedInheritance =
    context && serverScoped && settingKeys.length > 0 && !projectPart ? (
      <SettingInheritance
        state={inheritance.state}
        summary={inheritance.summary}
        targets={context.targets}
        environments={context.connectedEnvironments}
        keys={settingKeys}
        overridingProjects={overridingProjects}
        {...(canWriteSettings
          ? {
              onClearOverrides: (entries: readonly ProjectOverrideEntry[]) =>
                void clearProjectOverrides(
                  entries,
                  scopedKeys,
                  typeof shownTitle === "string" ? shownTitle : tx("This setting"),
                ),
            }
          : {})}
      />
    ) : null;
  const renderedStatus = status;

  return (
    <div
      {...rowProps}
      ref={targetRef}
      tabIndex={rowProps.id ? -1 : rowProps.tabIndex}
      data-slot="settings-row"
      data-setting-keys={settingKeys.length > 0 ? settingKeys.join(" ") : undefined}
      className={cn(
        "@container/settings-row min-w-0 [overflow-wrap:anywhere] rounded-xl px-3 sm:px-4 aria-disabled:opacity-(--disabled-opacity) aria-disabled:[&_*]:text-muted-foreground",
        children ? "pt-3 pb-1" : "py-3",
        className,
      )}
    >
      <div className="flex flex-col gap-3 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_minmax(10rem,40%)] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="min-w-0 text-sm font-medium text-foreground">{shownTitle}</h3>
            {titleInfo ? (
              <span className="inline-flex h-5 shrink-0 items-center">{titleInfo}</span>
            ) : null}
            {descriptionBehindInfo ? (
              <DescriptionTooltip
                label={
                  typeof shownTitle === "string"
                    ? tx("About {setting}", { setting: shownTitle })
                    : tx("About this setting")
                }
              >
                {shownDescription}
              </DescriptionTooltip>
            ) : null}
            {renderedInheritance ? (
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                {renderedInheritance}
              </span>
            ) : null}
            {reach ? <SettingsReachLabel reach={reach} /> : null}
            {renderedReset ? (
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                {renderedReset}
              </span>
            ) : null}
          </div>
          {description && !descriptionBehindInfo ? (
            <div className="max-w-xl text-xs leading-normal text-muted-foreground">
              {shownDescription}
            </div>
          ) : null}
          {renderedStatus ? (
            <div className="pt-0.5 text-xs text-muted-foreground">{renderedStatus}</div>
          ) : null}
        </div>
        {renderedControl ? (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 [&>*]:max-w-full @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:justify-end">
            {renderedControl}
          </div>
        ) : null}
      </div>
      {unavailable && children ? (
        // Only the controls dim; the words under an unavailable row stay readable.
        <div
          inert
          className="[&_[role=combobox]]:opacity-50 [&_[role=switch]]:opacity-50 [&_button]:opacity-50 [&_input]:opacity-50"
        >
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

export function SettingResetButton({
  label,
  tooltip = "Reset to default",
  disabled = false,
  onClick,
}: {
  label: string;
  tooltip?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={`Reset ${label} to default`}
            disabled={disabled}
            onClick={(event) => {
              event.stopPropagation();
              onClick();
            }}
          >
            <Undo2Icon className="size-3" />
          </Button>
        }
      />
      <TooltipPopup side="top">{tooltip}</TooltipPopup>
    </Tooltip>
  );
}

export function SettingsPageContainer({
  children,
  className,
  width = "readable",
  header,
}: {
  children: ReactNode;
  className?: string;
  width?: WorkspacePageWidth;
  /** Shown above the scope line, such as a page's tabs. */
  header?: ReactNode;
}) {
  const navigate = useNavigate();
  const hash = useLocation({ select: (location) => location.hash });
  const highlightTarget = useLocation({
    select: (location) => location.state.settingsTargetHighlight !== false,
  });
  const targetId = hash.replace(/^#/, "") || null;
  const clearTargetHash = useCallback(() => {
    void navigate({
      hash: "",
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  }, [navigate]);

  return (
    <SettingsSearchTargetProvider
      targetId={targetId}
      highlightTarget={highlightTarget}
      onTargetHandled={clearTargetHash}
    >
      <div
        className="topbar-scroll-fade scrollbar-gutter-both min-w-0 flex-1 overflow-y-auto"
        data-settings-page-scroll
      >
        <WorkspacePageContainer width={width} className={cn("gap-8", className)}>
          {header ? (
            // Tabs and the scope line read as one block above the rows.
            <div className="flex min-w-0 flex-col gap-3">
              {header}
              <SettingsScopeSentence />
            </div>
          ) : (
            <SettingsScopeSentence />
          )}
          {children}
        </WorkspacePageContainer>
      </div>
    </SettingsSearchTargetProvider>
  );
}

export function scrollToSettingsTarget(
  targetId: string,
  { highlight = true }: { readonly highlight?: boolean } = {},
): boolean {
  const target = document.getElementById(targetId);
  if (!target) return false;
  scrollAndFocusSettingsTarget(target, highlight);
  return true;
}
