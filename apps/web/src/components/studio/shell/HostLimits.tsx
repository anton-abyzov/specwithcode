/**
 * Subscription limits per machine: one block per connected host with a row
 * for each provider signed in there. The project's own host comes first;
 * offline hosts show what they last reported and when. Opening it never asks
 * a provider for anything: it reads the snapshots each host already holds.
 */
import { maskedAccountText } from "@specweave-studio/shared/accountIdentity";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@specweave-studio/contracts";
import { formatDuration } from "@specweave-studio/shared/usageLimits";
import {
  CircleDashedIcon,
  CircleSlashIcon,
  ClockIcon,
  LinkIcon,
  MonitorIcon,
  TicketIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import { environmentPresentations } from "../../../state/presentation";
import {
  bindingWindowId,
  collectHostLimitBlocks,
  formatAgo,
  groupLimitsByAccount,
  savableReadings,
  usageToneOf,
  windowDisplayLabel,
  type AccountLimitGroup,
  type HostLimitBlock,
  type HostLimitWindow,
  type HostProviderRow,
} from "../../../studio/hostLimitsModel";
import { blockedLabel, leftPercent, usageLeftLabel } from "../../../studio/usageIndicatorModel";
import { loadSavedHostReadings, saveHostReadings } from "../../../studio/hostLimitsStorage";
import { useMachineNicknames } from "../../../studio/machineNickname";
import { useHostDownNotes } from "../../../studio/unreachableHosts";
import { ProviderInstanceIcon } from "../../chat/ProviderInstanceIcon";
import { AccountHeader, shortDuration } from "../../usage/AccountHeader";
import { RunOutNotice } from "../../usage/RunOutNotice";
import { Button } from "../../ui/button";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../ui/select";
import { keepsProviderSource } from "../../usage/usageProviderFilter";
import {
  providerDisplayLabel,
  UNNAMED_REGISTRY_AGENT,
} from "../../usage/subscriptions/providerGroups";
import { Tip } from "./Tip";
import "./host-limits.css";

// A registry agent reads as itself (GitHub Copilot, Gemini CLI), never "ACP Registry" (1571).
const driverLabel = (
  driver: HostProviderRow["driver"],
  provider?: {
    readonly displayName?: string | undefined;
    readonly iconUrl?: string | undefined;
    readonly openModelPreset?: string | undefined;
  },
) =>
  providerDisplayLabel({
    driver,
    displayName: provider?.displayName ?? null,
    iconUrl: provider?.iconUrl ?? null,
    openModelPreset: provider?.openModelPreset ?? null,
  });

/**
 * Every connected host's blocks as of `now`, or only the hosts in `only`;
 * online readings are saved for later.
 */
export function useHostLimitBlocks(
  projectEnvironmentId: EnvironmentId | null,
  now: number,
  only: ReadonlySet<EnvironmentId> | null = null,
) {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const nickname = useMachineNicknames();
  const notes = useHostDownNotes();
  // Read once: saving below must not feed back into the blocks it came from.
  const [saved] = useState(() => loadSavedHostReadings(Date.now()));
  const blocks = useMemo(
    () =>
      collectHostLimitBlocks(
        only === null ? presentations : new Map([...presentations].filter(([id]) => only.has(id))),
        { projectEnvironmentId, saved, driverLabel, machineName: nickname, now, notes },
      ),
    [presentations, projectEnvironmentId, saved, now, only, nickname, notes],
  );
  useEffect(() => {
    const at = Date.now();
    saveHostReadings(savableReadings(blocks, at), at);
  }, [blocks]);
  return blocks;
}

function statusText(block: HostLimitBlock, now: number): string {
  const read = block.readAt === null ? null : formatAgo(block.readAt, now);
  if (block.status === "online") return read ? `Online · read ${read}` : "Online";
  if (block.status === "connecting")
    return read ? `${block.statusWord} · last read ${read}` : block.statusWord;
  return read
    ? `${block.statusWord} · last read ${read}`
    : `${block.statusWord} · no saved reading`;
}

function ProviderIcon({ row, size }: { row: HostProviderRow; size: "sm" | "md" }) {
  const cls = size === "sm" ? "size-3.5" : "size-4";
  return (
    <ProviderInstanceIcon
      driverKind={row.driver}
      displayName={row.label}
      acpRegistryIconUrl={row.iconUrl}
      openModelPreset={row.openModelPreset ?? null}
      showBadge={false}
      className={cls}
      iconClassName={`${cls} text-foreground/80`}
    />
  );
}

function ProviderRow({ row, now, dim }: { row: HostProviderRow; now: number; dim: boolean }) {
  const binding = bindingWindowId(row.windows);
  const identity = maskedAccountText(row.identity, row.maskNumber);
  return (
    <li className="sws-hl-provider" data-dim={dim || undefined}>
      <div className="sws-hl-provider-name">
        <ProviderIcon row={row} size="md" />
        <div>
          <strong>{maskedAccountText(row.label)}</strong>
          {identity || row.plan ? (
            <span className="sws-hl-identity">
              {identity ? <span>{identity}</span> : null}
              {row.plan ? <span>{row.plan}</span> : null}
            </span>
          ) : null}
          {row.sharedWith.length > 0 ? (
            <span
              className="sws-hl-shared"
              title="The same account is signed in on these hosts; they share one quota."
            >
              <LinkIcon aria-hidden />
              <span>Same account on {row.sharedWith.join(", ")}</span>
            </span>
          ) : null}
        </div>
      </div>
      <div className="sws-hl-windows">
        {row.notice !== null ? (
          <span className="sws-hl-notice">{row.notice}</span>
        ) : (
          row.windows.map((window) => (
            <div
              key={`${window.kind}:${window.id}`}
              className="sws-hl-window"
              data-blocked={window.blockedBy ? "" : undefined}
              data-binding={
                row.windows.length > 1 && `${window.kind}:${window.id}` === binding ? "" : undefined
              }
            >
              <span className="sws-hl-window-label">
                {windowDisplayLabel(window)}
                {row.windows.length > 1 && `${window.kind}:${window.id}` === binding ? (
                  <span className="sr-only">, least left</span>
                ) : null}
              </span>
              <span
                className="sws-hl-bar"
                data-tone={
                  window.stale || window.blockedBy ? "stale" : usageToneOf(window.usedPercent)
                }
                aria-hidden
              >
                <span style={{ width: `${leftPercent(window.usedPercent)}%` }} />
              </span>
              {window.blockedBy ? (
                <span className="sws-hl-window-blocked">{blockedLabel(window.blockedBy, now)}</span>
              ) : (
                <>
                  <span
                    className="sws-hl-window-value"
                    data-tone={window.stale ? undefined : usageToneOf(window.usedPercent)}
                  >
                    {window.stale ? "reset since" : usageLeftLabel(window.usedPercent)}
                  </span>
                  <span className="sws-hl-window-reset">
                    {window.resetsAt === null
                      ? ""
                      : `resets in ${formatDuration(window.resetsAt - now)}`}
                  </span>
                </>
              )}
            </div>
          ))
        )}
        {row.notice === null ? (
          <RunOutNotice driver={row.driver} windows={row.windows} now={now} />
        ) : null}
        {row.bankedResets > 0 ? (
          <span className="sws-hl-banked">
            <TicketIcon aria-hidden />
            {row.bankedResets} {row.bankedResets === 1 ? "reset" : "resets"} banked
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** Which machine the viewer is on, and which one runs the open project. */
function HostBadges({ block }: { block: HostLimitBlock }) {
  return (
    <>
      {block.isThisMachine ? <span className="sws-hl-badge">This machine</span> : null}
      {block.isProjectHost ? (
        <Tip label="This project's coordinator runs on this machine." side="top">
          <span className="sws-hl-badge">This project</span>
        </Tip>
      ) : null}
    </>
  );
}

function HostBlock({ block, now }: { block: HostLimitBlock; now: number }) {
  return (
    <section
      className="sws-hl-block"
      data-status={block.status}
      aria-label={`${block.label} subscription limits`}
    >
      <header>
        <MonitorIcon aria-hidden className="sws-hl-icon" />
        <strong>{block.label}</strong>
        <HostBadges block={block} />
        <span className="sws-hl-status">
          <span className="sws-hl-dot" aria-hidden />
          {statusText(block, now)}
        </span>
      </header>
      {block.providers.length === 0 ? (
        <p className="sws-hl-empty">
          {block.status === "online"
            ? "No provider is signed in on this host."
            : "This host has not reported limits to this window yet."}
        </p>
      ) : (
        <ul>
          {block.providers.map((row) => (
            <ProviderRow key={row.key} row={row} now={now} dim={block.status !== "online"} />
          ))}
        </ul>
      )}
    </section>
  );
}

type View = "machines" | "pooled" | `host:${string}`;

/**
 * The settings section: a grouped dropdown picks all machines, one machine,
 * or the pooled view (rendered by `pooled`), and the blocks follow.
 */
export function HostLimits({
  projectEnvironmentId,
  pooled,
}: {
  projectEnvironmentId: EnvironmentId | null;
  pooled: React.ReactNode;
}) {
  const [now, setNow] = useState(Date.now);
  const [view, setView] = useState<View>("machines");
  const blocks = useHostLimitBlocks(projectEnvironmentId, now);
  const items = [
    { value: "machines", label: "All machines" },
    { value: "pooled", label: "Pooled across machines" },
    ...blocks.map((block) => ({ value: `host:${block.environmentId}`, label: block.label })),
  ];
  const shown =
    view === "machines" ? blocks : blocks.filter((block) => `host:${block.environmentId}` === view);
  return (
    <div className="sws-hl-limits">
      <div className="sws-hl-toolbar">
        <Select
          items={items}
          value={view}
          onValueChange={(value) => {
            if (value !== null) setView(value as View);
          }}
        >
          <SelectTrigger
            size="xs"
            className="h-auto min-h-7 w-52 max-w-full py-1 sm:h-auto"
            aria-label="Show limits for"
          >
            <SelectValue className="whitespace-normal wrap-anywhere" />
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectGroupLabel>Layout</SelectGroupLabel>
              <SelectItem value="machines">All machines</SelectItem>
              <SelectItem value="pooled">Pooled across machines</SelectItem>
            </SelectGroup>
            {blocks.length > 0 ? (
              <SelectGroup>
                <SelectGroupLabel>Machine</SelectGroupLabel>
                {blocks.map((block) => (
                  <SelectItem key={block.environmentId} value={`host:${block.environmentId}`}>
                    {block.label}
                    {block.isThisMachine ? " (this machine)" : ""}
                    {block.isProjectHost ? " (this project)" : ""}
                  </SelectItem>
                ))}
              </SelectGroup>
            ) : null}
          </SelectPopup>
        </Select>
        {view !== "pooled" ? (
          <Button
            variant="outline"
            size="sm-multiline"
            className="max-w-full"
            onClick={() => setNow(Date.now())}
          >
            Update reset countdowns
          </Button>
        ) : null}
      </div>
      {view === "pooled" ? (
        pooled
      ) : shown.length === 0 ? (
        <p className="project-muted">No host is connected yet.</p>
      ) : (
        shown.map((block) => <HostBlock key={block.environmentId} block={block} now={now} />)
      )}
    </div>
  );
}

/**
 * Usage → Limits by machine: one block per selected host with every provider
 * signed in there, its account and each window. `now` comes from the page,
 * which advances it on refresh.
 */
export function MachineLimitBlocks({
  only,
  now,
  drivers,
}: {
  only: ReadonlySet<EnvironmentId> | null;
  now: number;
  /** Provider keys to keep (Usage page provider filter); empty or absent keeps all. */
  drivers?: ReadonlySet<string>;
}) {
  const blocks = useHostLimitBlocks(null, now, only);
  const kept =
    drivers === undefined || drivers.size === 0
      ? blocks
      : blocks.map((block) => ({
          ...block,
          providers: block.providers.filter((row) =>
            keepsProviderSource(drivers, {
              driver: row.driver,
              openModelPreset: row.openModelPreset ?? null,
              displayName:
                row.displayName === undefined
                  ? row.label === UNNAMED_REGISTRY_AGENT
                    ? null
                    : row.label
                  : row.displayName,
              iconUrl: row.iconUrl ?? null,
            }),
          ),
        }));
  return <MachineLimitBlocksView blocks={kept} now={now} />;
}

export function MachineLimitBlocksView({
  blocks,
  now,
}: {
  blocks: readonly HostLimitBlock[];
  now: number;
}) {
  if (blocks.length === 0) {
    return <p className="text-sm text-muted-foreground">No host is connected yet.</p>;
  }
  return (
    <div className="sws-hl-limits">
      {blocks.map((block) => (
        <HostBlock key={block.environmentId} block={block} now={now} />
      ))}
    </div>
  );
}

function compactStatus(block: HostLimitBlock, now: number): string {
  if (block.status === "online") return "Online";
  if (block.status === "connecting") return block.statusWord;
  return block.readAt === null
    ? block.statusWord
    : `${block.statusWord} · ${formatAgo(block.readAt, now)}`;
}

const lowerFirstWord = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * A row with no bars says why in two words; the full reason is its tooltip.
 * "Not signed in" stays distinct, everything else reads as not reported.
 */
function noticeShort(notice: string): string {
  return /not signed in/i.test(notice) ? "Not signed in" : "Usage not reported";
}

/**
 * One window of a provider: its name, what is left and when it resets. With
 * several windows, the one that stops the provider first keeps full contrast
 * and the others recede; a warning or spent tone always shows. A blocked row
 * names its blocker, whose own row shows the reset.
 */
function CompactWindowRow({
  window,
  now,
  rank,
}: {
  window: HostLimitWindow;
  now: number;
  rank: "binding" | "other" | null;
}) {
  const tone = window.stale || window.blockedBy ? "stale" : usageToneOf(window.usedPercent);
  const label = windowDisplayLabel(window);
  const spent = !window.stale && !window.blockedBy && window.usedPercent >= 100;
  const blockerReset = window.blockedBy?.resetsAt ?? null;
  const resetIn = window.resetsAt === null || window.resetsAt <= now ? null : window.resetsAt - now;
  const sentence = window.blockedBy
    ? `${label}: ${lowerFirstWord(blockedLabel(window.blockedBy, now))}`
    : [
        `${label}: ${window.stale ? "reset since the last reading" : usageLeftLabel(window.usedPercent)}`,
        resetIn === null ? null : `resets in ${formatDuration(resetIn)}`,
      ]
        .filter(Boolean)
        .join(", ");
  // The window that stops the provider first says so, as the bright row shows.
  const spoken = rank === "binding" ? `${sentence}, least left` : sentence;
  return (
    <Tip label={sentence} side="left">
      <div
        className="sws-hl-compact-window"
        data-tone={tone}
        data-rank={rank ?? undefined}
        role="group"
        tabIndex={0}
        aria-label={spoken}
      >
        <span className="sws-hl-compact-window-label" aria-hidden>
          {label}
        </span>
        <span className="sws-hl-bar" data-tone={tone} aria-hidden>
          <span style={{ width: `${leftPercent(window.usedPercent)}%` }} />
        </span>
        <span className="sws-hl-compact-value" aria-hidden>
          {window.blockedBy ? (
            <CircleSlashIcon />
          ) : window.stale ? (
            "–"
          ) : spent ? (
            <>
              <CircleSlashIcon />
              0%
            </>
          ) : (
            `${leftPercent(window.usedPercent)}%`
          )}
        </span>
        <span className="sws-hl-compact-aside" aria-hidden>
          {blockerReset !== null && blockerReset > now ? (
            <>
              <ClockIcon />
              {shortDuration(blockerReset - now)}
            </>
          ) : resetIn !== null && !window.blockedBy ? (
            <>
              <ClockIcon />
              {shortDuration(resetIn)}
            </>
          ) : null}
        </span>
      </div>
    </Tip>
  );
}

/**
 * A provider on a host: its name and account on one line, then every window
 * it reports on aligned rows, so a 5-hour and a weekly limit read side by side
 * and the one that binds stands out. The coordinator's account adds its plan.
 */
function CompactProviderEntry({
  row,
  now,
  coordinator,
  rank = null,
  machine = null,
  tag,
}: {
  row: HostProviderRow;
  now: number;
  coordinator: boolean;
  /** A tag beside the name; `Coordinator` when the entry is the coordinator's. */
  tag?: string | null;
  /** Its place in the fallback order. */
  rank?: { position: number; label: string } | null;
  /** Where the reading comes from, for the machine mark. */
  machine?: { name: string; tip: string } | null;
}) {
  const binding = row.windows.length > 1 ? bindingWindowId(row.windows) : null;
  return (
    <li
      className="sws-hl-compact-entry"
      data-tone={usageToneOf(row.peak)}
      data-coordinator={coordinator || undefined}
    >
      <div className="sws-hl-compact-row">
        <AccountHeader
          driver={row.driver}
          openModelPreset={row.openModelPreset ?? null}
          label={row.label}
          iconUrl={row.iconUrl}
          plan={row.plan}
          email={row.identity}
          maskNumber={row.maskNumber}
          // Only a plan or reported windows mean a subscription with a usage page.
          subscription={row.plan !== null || row.windows.length > 0}
          rank={rank}
          tag={tag === undefined ? (coordinator ? "Coordinator" : null) : tag}
          machine={
            machine ??
            (row.sharedWith.length > 0
              ? {
                  name: row.sharedWith.join(", "),
                  tip: `Same account on ${row.sharedWith.join(", ")}; they share one quota`,
                }
              : null)
          }
        />
      </div>
      {row.windows.map((window) => {
        const key = `${window.kind}:${window.id}`;
        return (
          <CompactWindowRow
            key={key}
            window={window}
            now={now}
            rank={binding === null ? null : key === binding ? "binding" : "other"}
          />
        );
      })}
      {row.notice !== null ? (
        <Tip label={row.notice} side="left">
          <span className="sws-hl-compact-account sws-hl-compact-notice" tabIndex={0}>
            <CircleDashedIcon aria-hidden />
            {noticeShort(row.notice)}
            <span className="sr-only">: {row.notice}</span>
          </span>
        </Tip>
      ) : null}
      {row.bankedResets > 0 ? (
        <span className="sws-hl-compact-account sws-hl-banked">
          <TicketIcon aria-hidden />
          {row.bankedResets} {row.bankedResets === 1 ? "reset" : "resets"} banked
        </span>
      ) : null}
    </li>
  );
}

/**
 * All hosts at a glance for the usage chip's popover. One grid shared by
 * every host (subgrid), so icons, bars, values and resets line up across
 * machines: a header per host, then each provider with its account.
 */
export function HostLimitsCompact({
  projectEnvironmentId,
  coordinatorInstanceId = null,
  now,
}: {
  projectEnvironmentId: EnvironmentId | null;
  coordinatorInstanceId?: string | null;
  now: number;
}) {
  const blocks = useHostLimitBlocks(projectEnvironmentId, now);
  return (
    <HostLimitsCompactView
      blocks={blocks}
      now={now}
      coordinator={
        projectEnvironmentId && coordinatorInstanceId
          ? { environmentId: projectEnvironmentId, instanceId: coordinatorInstanceId }
          : null
      }
    />
  );
}

export function HostLimitsCompactView({
  blocks,
  now,
  coordinator = null,
}: {
  blocks: readonly HostLimitBlock[];
  now: number;
  /** The host and instance this project's coordinator runs on: shown in full. */
  coordinator?: { environmentId: EnvironmentId; instanceId: string } | null;
}) {
  if (blocks.length === 0) return null;
  const isCoordinator = (block: HostLimitBlock, row: HostProviderRow) =>
    coordinator !== null &&
    block.environmentId === coordinator.environmentId &&
    row.instanceId === coordinator.instanceId;
  return (
    <section className="sws-hl-compact" aria-label="Limits by machine">
      <ul className="sws-hl-compact-grid">
        {blocks.map((block) => {
          const rows = block.providers.filter(
            (row) => row.notice === null || isCoordinator(block, row),
          );
          return (
            <li
              key={block.environmentId}
              className="sws-hl-compact-host"
              data-status={block.status}
            >
              <div className="sws-hl-compact-head">
                <span className="sws-hl-dot" aria-hidden />
                <span className="sws-hl-compact-title">
                  <Tip label={block.label} side="top">
                    <strong>{block.label}</strong>
                  </Tip>
                  <HostBadges block={block} />
                  <span className="sws-hl-compact-status">{compactStatus(block, now)}</span>
                </span>
              </div>
              {rows.length === 0 ? (
                <p className="sws-hl-compact-empty">
                  {block.providers.length > 0
                    ? "Usage not reported"
                    : block.status === "online"
                      ? "No providers signed in"
                      : "No saved reading"}
                </p>
              ) : (
                <ul>
                  {rows.map((row) => (
                    <CompactProviderEntry
                      key={row.key}
                      row={row}
                      now={now}
                      coordinator={isCoordinator(block, row)}
                    />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The machine mark of an account: where it was read, when, and who else shares it. */
function groupMachine(group: AccountLimitGroup, now: number): { name: string; tip: string } {
  return {
    name: group.machine,
    tip: [
      `Read on ${group.machine}${group.readAt === null ? "" : ` ${formatAgo(group.readAt, now)}`}`,
      group.machines.length > 1 ? `also signed in on ${group.machines.slice(1).join(", ")}` : null,
    ]
      .filter(Boolean)
      .join(", "),
  };
}

/**
 * Limits by account, for the model picker's second view: what the chat runs on
 * now (read on its own machine, every window, the one with the least left
 * marked), the fallback order with each entry's state, then every other
 * account once with its freshest reading and the machines signed in to it.
 */
export function AccountLimits({
  projectEnvironmentId,
  currentInstanceId,
  fallbackOrder = [],
  surface = "coordinator",
  now,
}: {
  projectEnvironmentId: EnvironmentId | null;
  currentInstanceId: string | null;
  fallbackOrder?: ReadonlyArray<{ readonly instanceId: string; readonly label: string }>;
  surface?: "coordinator" | "thread";
  now: number;
}) {
  const blocks = useHostLimitBlocks(projectEnvironmentId, now);
  return (
    <AccountLimitsView
      blocks={blocks}
      now={now}
      current={
        projectEnvironmentId && currentInstanceId
          ? { environmentId: projectEnvironmentId, instanceId: currentInstanceId }
          : null
      }
      fallbackOrder={fallbackOrder}
      surface={surface}
    />
  );
}

export function AccountLimitsView({
  blocks,
  now,
  current,
  fallbackOrder,
  surface,
}: {
  blocks: readonly HostLimitBlock[];
  now: number;
  current: { environmentId: EnvironmentId; instanceId: string } | null;
  fallbackOrder: ReadonlyArray<{ readonly instanceId: string; readonly label: string }>;
  surface: "coordinator" | "thread";
}) {
  const groups = groupLimitsByAccount(blocks, { current, fallback: fallbackOrder });
  const sections: Array<{ id: string; title: string; entries: ReactNode }> = [];
  if (groups.current) {
    sections.push({
      id: "current",
      title: surface === "thread" ? "This thread now" : "Coordinator now",
      entries: (
        <CompactProviderEntry
          row={groups.current.row}
          now={now}
          coordinator={surface === "coordinator"}
          tag={null}
          machine={groupMachine(groups.current, now)}
        />
      ),
    });
  }
  if (groups.fallback.length > 0) {
    sections.push({
      id: "fallback",
      title: "Fallback order",
      entries: groups.fallback.map((entry, index) =>
        entry.group ? (
          <CompactProviderEntry
            key={`${entry.instanceId}:${index}`}
            row={entry.group.row}
            now={now}
            coordinator={false}
            rank={{ position: index + 1, label: entry.label }}
            machine={groupMachine(entry.group, now)}
          />
        ) : (
          <li key={`${entry.instanceId}:${index}`} className="sws-hl-compact-entry">
            <Tip label="Not signed in on a connected machine" side="left">
              <span className="sws-hl-compact-account sws-hl-compact-notice" tabIndex={0}>
                <span className="sws-account-rank" aria-hidden>
                  {index + 1}
                </span>
                {entry.label}
                <span className="sr-only">: not signed in on a connected machine</span>
              </span>
            </Tip>
          </li>
        ),
      ),
    });
  }
  if (groups.others.length > 0) {
    sections.push({
      id: "others",
      title: "Other accounts",
      entries: groups.others.map((group) => (
        <CompactProviderEntry
          key={group.key}
          row={group.row}
          now={now}
          coordinator={false}
          machine={groupMachine(group, now)}
        />
      )),
    });
  }
  if (sections.length === 0) return null;
  return (
    <section className="sws-hl-compact" aria-label="Limits by account" data-account-limits="">
      <ul className="sws-hl-compact-grid">
        {sections.map((section) => (
          <li
            key={section.id}
            className="sws-hl-compact-host"
            data-status="online"
            data-account-section={section.id}
          >
            <div className="sws-hl-compact-head">
              <span className="sws-hl-compact-title">
                <strong>{section.title}</strong>
              </span>
            </div>
            <ul>{section.entries}</ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
