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
});
