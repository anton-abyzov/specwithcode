import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { RunId, ThreadId } from "@specweave-studio/contracts";

interface HostProps {
  readonly children?: ReactNode;
  readonly accessibilityLabel?: string;
  readonly className?: string;
}

function host(tag: "div" | "button" | "span") {
  return function Host(props: HostProps) {
    const Tag = tag;
    return (
      <Tag aria-label={props.accessibilityLabel} className={props.className}>
        {props.children}
      </Tag>
    );
  };
}

vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
  Pressable: host("button"),
  Text: host("span"),
  View: host("div"),
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock("../../components/AppText", () => ({ AppText: host("span") }));
vi.mock("../../components/AppSymbol", () => ({
  SymbolView: (props: { readonly name: unknown }) => <i data-symbol={String(props.name)} />,
}));
vi.mock("../../components/ControlPill", () => ({ ControlPillMenu: host("div") }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => <i data-machine="true" />,
}));
vi.mock("../../components/ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  ProviderInstanceIcon: () => null,
}));
vi.mock("../../components/RowPressable", () => ({ RowPressable: host("button") }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("../../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => ({ colorScheme: "light", theme: "light" }),
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { set: vi.fn() } }));
vi.mock("../../state/thread-order", () => ({ threadArrangementOpenAtom: {} }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: () => null }));
vi.mock("../home/swipe-row-activation", () => ({ useSwipeRowDormant: () => false }));
vi.mock("../home/thread-swipe-actions", () => ({
  ThreadSwipeable: (props: {
    readonly children?: ReactNode | ((close: () => void) => ReactNode);
  }) => (
    <div>{typeof props.children === "function" ? props.children(() => {}) : props.children}</div>
  ),
}));
vi.mock("./CustomSnoozeSheet", () => ({ CustomSnoozeSheet: () => null }));
vi.mock("./queued-message-icon", () => ({ QueuedMessageIcon: () => null }));
vi.mock("./thread-search-match", () => ({ ThreadSearchMatchExcerpt: () => null }));
vi.mock("./thread-list-v2-row-appearance", () => ({
  THREAD_LIST_V2_MONO_FONT: "monospace",
  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME: "row",
  THREAD_LIST_V2_ROW_DIVIDERS: {},
  selectedThreadRowColors: {
    foregroundClassName: "fg",
    mutedForegroundClassName: "muted",
    mutedIconTintClassName: "icon",
  },
  getThreadListV2NewBranchMenuTitle: () => "New branch",
  getThreadListV2RowAppearance: () => ({
    className: "row",
    interactionClassName: "row-hover",
    interactionOpacity: 0.7,
    cardStyle: undefined,
    foregroundClassName: "fg",
    mutedForegroundClassName: "muted",
    tertiaryForegroundClassName: "tertiary",
    mutedIconTintClassName: "icon",
    tertiaryIconTintClassName: "icon",
    providerIconSurfaceColor: "#fff",
  }),
}));

import { makeThreadShellFixture } from "../../test-fixtures";
import { ThreadListV2Row } from "./thread-list-v2-items";
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  threadListV2ListItemsAreEqual,
  type ThreadListV2ThreadListItem,
} from "./threadListV2";

const NOW = "2026-12-18T12:00:00.000Z";
const noop = () => {};
const noopAsync = async () => true;

function renderRow(
  thread: ReturnType<typeof makeThreadShellFixture>,
  extra?: { readonly hasActiveDelegatedWork?: boolean },
): string {
  return renderToStaticMarkup(
    <ThreadListV2Row
      thread={thread}
      variant="card"
      hasActiveDelegatedWork={extra?.hasActiveDelegatedWork}
      timeLabel=""
      snoozePresetMinute=""
      project={null}
      providers={undefined}
      providerInstance={null}
      environmentLabel={null}
      onSelectThread={noop}
      onDeleteThread={noop}
      onNewThreadOnBranch={noop}
      onRenameThread={noop}
      onRegenerateThreadTitle={noop}
      onSettleThread={noopAsync}
      onSnoozeThread={noop}
      onUnsnoozeThread={noop}
      onUnsettleThread={noop}
      onArchiveThread={noop}
      onPinThread={noop}
      onUnpinThread={noop}
      onSetThreadAutoSettle={noop}
      settlementSupported
      snoozeSupported
      pinningSupported
      autoSettleOptOutSupported
      titleRegenerationSupported
      onSwipeableWillOpen={noop}
      onSwipeableClose={noop}
    />,
  );
}

function renderListItem(entry: ThreadListV2ThreadListItem): string {
  return renderToStaticMarkup(
    <ThreadListV2Row
      thread={entry.item.thread}
      variant={entry.item.variant}
      snoozed={entry.item.snoozed}
      pinned={entry.item.pinned}
      hasActiveDelegatedWork={entry.item.hasActiveDelegatedWork}
      snoozeWakeLabelText={entry.snoozeWakeLabelText}
      timeLabel={entry.timeLabel}
      status={entry.status}
      statusDetail={entry.statusDetail}
      snoozePresetMinute={entry.snoozePresetMinute ?? ""}
      project={null}
      providers={undefined}
      providerInstance={null}
      environmentLabel={null}
      onSelectThread={noop}
      onDeleteThread={noop}
      onNewThreadOnBranch={noop}
      onRenameThread={noop}
      onRegenerateThreadTitle={noop}
      onSettleThread={noopAsync}
      onSnoozeThread={noop}
      onUnsnoozeThread={noop}
      onUnsettleThread={noop}
      onArchiveThread={noop}
      onPinThread={noop}
      onUnpinThread={noop}
      onSetThreadAutoSettle={noop}
      settlementSupported
      snoozeSupported
      pinningSupported
      autoSettleOptOutSupported
      titleRegenerationSupported
      onSwipeableWillOpen={noop}
      onSwipeableClose={noop}
    />,
  );
}

describe("ThreadListV2Row canonical status and detail rendering", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(NOW));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders Planned for a never-run shell", () => {
    const html = renderRow(
      makeThreadShellFixture({
        id: ThreadId.make("planned-row"),
        title: "Prepare rollout checklist",
      }),
    );
    expect(html).toContain("Planned");
    expect(html).toContain("Prepare rollout checklist");
  });

  it("renders Paused for a future snooze without a native goal", () => {
    const html = renderRow(
      makeThreadShellFixture({
        id: ThreadId.make("snoozed-row"),
        title: "Deferred schema review",
        snoozedUntil: "2026-12-18T18:00:00.000Z",
      }),
    );
    expect(html).toContain("Paused");
    expect(html).toContain("Deferred schema review");
  });

  it("renders Waiting and pending deployment gate detail", () => {
    const html = renderRow(
      makeThreadShellFixture({
        id: ThreadId.make("deploy-gate-row"),
        title: "Ship API change",
        latestRun: {
          runId: RunId.make("run-deploy"),
          status: "completed",
          requestedAt: "2026-12-18T11:00:00.000Z",
          startedAt: "2026-12-18T11:00:00.000Z",
          completedAt: "2026-12-18T11:05:00.000Z",
          assistantMessageId: null,
        },
        lifecycleSummary: {
          threadLifecycleRevision: "rev-1",
          runId: "run-deploy",
          acceptanceRevision: "rev-1",
          requestedAt: "2026-12-18T11:00:00.000Z",
          recordedAt: "2026-12-18T11:05:00.000Z",
          validUntil: "2026-12-19T00:00:00.000Z",
          kind: "code",
          scope: "API change",
          reportedBy: "coordinator",
          obligationCount: 0,
          obligations: [],
          goalObligationCount: 0,
          goalObligations: [],
          gates: {
            push: "verified",
            merge: "verified",
            deployment: "pending",
            deliverable: "verified",
            verification: "verified",
          },
          pendingGates: [{ gate: "deployment", reason: "Verify staging rollout" }],
          scopedDeploymentExempt: false,
        },
      }),
    );
    expect(html).toContain("Waiting");
    expect(html).toContain("Deployment gate pending: Verify staging rollout");
  });

  it("renders recorded obligation reason, owner, and next event on the row", () => {
    const html = renderRow(
      makeThreadShellFixture({
        id: ThreadId.make("obligation-row"),
        title: "Release cutover",
        latestRun: {
          runId: RunId.make("run-ob"),
          status: "completed",
          requestedAt: "2026-12-18T11:00:00.000Z",
          startedAt: "2026-12-18T11:00:00.000Z",
          completedAt: "2026-12-18T11:05:00.000Z",
          assistantMessageId: null,
        },
        lifecycleSummary: {
          threadLifecycleRevision: "rev-2",
          runId: "run-ob",
          acceptanceRevision: "rev-2",
          requestedAt: "2026-12-18T11:00:00.000Z",
          recordedAt: "2026-12-18T11:05:00.000Z",
          validUntil: "2026-12-19T00:00:00.000Z",
          kind: "code",
          scope: "Cutover",
          reportedBy: "coordinator",
          obligationCount: 1,
          obligations: [
            {
              kind: "dependency",
              reason: "Await staging canary metrics",
              owner: "release-bot",
              nextEvent: "Canary check green",
              needsUserOutput: false,
            },
          ],
          goalObligationCount: 0,
          goalObligations: [],
          gates: {
            push: "verified",
            merge: "verified",
            deployment: "verified",
            deliverable: "verified",
            verification: "verified",
          },
          pendingGates: [],
          scopedDeploymentExempt: false,
        },
      }),
    );
    expect(html).toContain("Waiting");
    expect(html).toContain("Await staging canary metrics");
    expect(html).toContain("release-bot");
    expect(html).toContain("Canary check green");
  });

  it("renders a mid-minute user obligation as Input with its action, then transitions to Unknown on expiry through the full list pipeline", () => {
    const snoozeLabelNow = "2026-12-19T11:00:00.000Z";
    const arrivalMs = Date.parse("2026-12-19T11:00:24.000Z");
    const expiryMs = Date.parse("2026-12-19T11:00:41.000Z");
    vi.setSystemTime(arrivalMs);

    const thread = makeThreadShellFixture({
      id: ThreadId.make("mid-minute-pipeline"),
      title: "Approve production cutover",
      latestRun: {
        runId: RunId.make("run-mid"),
        status: "completed",
        requestedAt: "2026-12-19T10:59:00.000Z",
        startedAt: "2026-12-19T10:59:00.000Z",
        completedAt: "2026-12-19T11:00:20.000Z",
        assistantMessageId: null,
      },
      lifecycleSummary: {
        threadLifecycleRevision: "rev-mid",
        runId: "run-mid",
        acceptanceRevision: "rev-mid",
        requestedAt: "2026-12-19T10:59:00.000Z",
        recordedAt: "2026-12-19T11:00:23.000Z",
        validUntil: "2026-12-19T11:00:40.000Z",
        kind: "code",
        scope: "Cutover approval",
        reportedBy: "coordinator",
        obligationCount: 1,
        obligations: [
          {
            kind: "user_action",
            reason: "Approve cutover",
            owner: "owner",
            nextEvent: "Approval",
            needsUserOutput: true,
          },
        ],
        goalObligationCount: 0,
        goalObligations: [],
        gates: {
          push: "verified",
          merge: "verified",
          deployment: "verified",
          deliverable: "verified",
          verification: "verified",
        },
        pendingGates: [],
        scopedDeploymentExempt: false,
      },
    });

    const buildEntry = (lifecycleNowMs: number): ThreadListV2ThreadListItem => {
      const layout = buildThreadListV2Items({
        threads: [thread],
        allThreads: [thread],
        environmentId: null,
        searchQuery: "",
        now: new Date(lifecycleNowMs).toISOString(),
      });
      const list = buildThreadListV2ListItems({
        items: layout.items,
        pendingTasks: [],
        snoozeLabelNow,
        lifecycleNowMs,
      });
      return list.find((entry): entry is ThreadListV2ThreadListItem => entry.type === "v2-thread")!;
    };

    const liveEntry = buildEntry(arrivalMs);
    const liveHtml = renderListItem(liveEntry);
    expect(liveHtml).toContain("Input");
    expect(liveHtml).toContain("Approve cutover");
    expect(liveHtml).toContain("owner");
    expect(liveHtml).toContain("Approval");
    expect(liveHtml).not.toContain("Delivery evidence expired");

    vi.setSystemTime(expiryMs);
    const expiredEntry = buildEntry(expiryMs);
    expect(threadListV2ListItemsAreEqual(liveEntry, expiredEntry)).toBe(false);
    const expiredHtml = renderListItem(expiredEntry);
    expect(expiredHtml).toContain("Unknown");
    expect(expiredHtml).toContain("Recorded by coordinator. Delivery evidence expired.");
    expect(expiredHtml).not.toContain("Approve cutover");
  });

  it("renders Paused alongside the wake countdown for expanded snoozed-shelf slim rows", () => {
    const snoozeLabelNow = "2026-12-18T12:00:00.000Z";
    const thread = makeThreadShellFixture({
      id: ThreadId.make("snoozed-shelf-slim"),
      title: "Deferred schema review",
      snoozedUntil: "2026-12-18T19:00:00.000Z",
    });
    const layout = buildThreadListV2Items({
      threads: [thread],
      allThreads: [thread],
      environmentId: null,
      searchQuery: "",
      now: snoozeLabelNow,
      snoozedShelfExpanded: true,
    });
    const list = buildThreadListV2ListItems({
      items: layout.items,
      pendingTasks: [],
      snoozedCount: layout.snoozedCount,
      snoozedShelfExpanded: true,
      snoozedShelfHeaderIndex: layout.snoozedShelfHeaderIndex,
      snoozeLabelNow,
      lifecycleNowMs: Date.parse(snoozeLabelNow),
    });
    const snoozedEntry = list.find(
      (entry): entry is ThreadListV2ThreadListItem => entry.type === "v2-thread",
    )!;
    expect(snoozedEntry.item.variant).toBe("slim");
    expect(snoozedEntry.item.snoozed).toBe(true);
    expect(snoozedEntry.snoozeWakeLabelText).toBe("7h");

    const html = renderListItem(snoozedEntry);
    expect(html).toContain("Deferred schema review");
    expect(html).toContain("Paused · 7h");
  });
});
