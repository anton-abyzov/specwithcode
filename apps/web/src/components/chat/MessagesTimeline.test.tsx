// @vitest-environment jsdom

import {
  ApprovalRequestId,
  CheckpointRef,
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import {
  act,
  createRef,
  useLayoutEffect,
  type ReactNode,
  type Ref,
  type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as DateTime from "effect/DateTime";
import { createRoot } from "react-dom/client";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { shouldUseRestingComposerLayout } from "../composerFooterLayout";
import { useComposerFocusState } from "./useComposerFocusState";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { LegendListRef } from "@legendapp/list/react";
import { MessagesTimeline } from "./MessagesTimeline";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { setConversationFindState } from "../find/conversationFindStore";

const activityTestState = vi.hoisted(() => ({
  expanded: false,
  expandedRuns: false,
  subagentTooltips: false,
}));

// Expose tooltip contents in the renderer without requiring a browser portal.
vi.mock("../ui/tooltip", async (importOriginal) => {
  const original = await importOriginal<typeof import("../ui/tooltip")>();
  return {
    ...original,
    Tooltip: (props: { children?: ReactNode }) =>
      activityTestState.subagentTooltips ? props.children : <original.Tooltip {...props} />,
    TooltipTrigger: (props: { children?: ReactNode; render?: ReactElement }) =>
      activityTestState.subagentTooltips ? (
        <>
          {props.render}
          {props.children}
        </>
      ) : (
        <original.TooltipTrigger {...props} />
      ),
    TooltipPopup: (props: { children?: ReactNode }) =>
      activityTestState.subagentTooltips ? props.children : <original.TooltipPopup {...props} />,
  };
});

vi.mock("../DiffWorkerPoolProvider", () => ({
  DiffWorkerPoolProvider: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock("./MessagesTimeline.logic", async (importOriginal) => {
  const logic = await importOriginal<typeof import("./MessagesTimeline.logic")>();
  return {
    ...logic,
    deriveMessagesTimelineRowsWithState(
      input: Parameters<typeof logic.deriveMessagesTimelineRowsWithState>[0],
      previous: Parameters<typeof logic.deriveMessagesTimelineRowsWithState>[1],
    ) {
      if (activityTestState.expandedRuns) {
        input = {
          ...input,
          expandedRunIds: new Set([RunId.make("run-1"), RunId.make("run-live")]),
        };
      }
      const projection = logic.deriveMessagesTimelineRowsWithState(input, previous);
      if (!activityTestState.expanded) return projection;
      return logic.deriveMessagesTimelineRowsWithState({
        ...input,
        expandedWorkGroupIds: new Set(
          projection.rows.flatMap((row) =>
            row.kind === "work-toggle" || row.kind === "work-live" ? [row.groupId] : [],
          ),
        ),
      });
    },
  };
});

beforeEach(() => {
  activityTestState.subagentTooltips = false;
  activityTestState.expanded = false;
  activityTestState.expandedRuns = false;
});

vi.mock("@legendapp/list/react", async () => {
  const legendListTestId = "legend-list";

  const LegendList = (props: {
    data: Array<{ id: string }>;
    keyExtractor: (item: { id: string }) => string;
    renderItem: (args: { item: { id: string } }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    anchoredEndSpace?: {
      anchorIndex: number;
      anchorMaxSize?: number;
      anchorOffset?: number;
      onReady?: (info: { anchorIndex: number }) => void;
      onSizeChanged?: (size: number) => void;
    };
    maintainScrollAtEnd?:
      | boolean
      | {
          animated?: boolean;
          on?: {
            dataChange?: boolean;
            itemLayout?: boolean;
            layout?: boolean;
          };
        };
    maintainVisibleContentPosition?:
      | boolean
      | {
          data?: boolean;
          size?: boolean;
          shouldRestorePosition?: boolean;
        };
    className?: string;
    contentInsetEndAdjustment?: number;
    maintainScrollAtEndThreshold?: number;
    ref?: Ref<LegendListRef>;
  }) => {
    if (props.anchoredEndSpace) {
      props.anchoredEndSpace.onSizeChanged?.(240);
      props.anchoredEndSpace.onReady?.({ anchorIndex: props.anchoredEndSpace.anchorIndex });
    }
    return (
      <div
        data-testid={legendListTestId}
        data-class-name={props.className}
        data-anchor-index={props.anchoredEndSpace?.anchorIndex}
        data-anchor-max-size={props.anchoredEndSpace?.anchorMaxSize}
        data-anchor-offset={props.anchoredEndSpace?.anchorOffset}
        data-anchor-on-ready={Boolean(props.anchoredEndSpace?.onReady)}
        data-content-inset-end={props.contentInsetEndAdjustment}
        data-maintain-scroll-at-end-threshold={props.maintainScrollAtEndThreshold}
        data-maintain-visible-content-position={
          typeof props.maintainVisibleContentPosition === "object"
            ? "object"
            : props.maintainVisibleContentPosition
        }
        data-maintain-visible-content-position-data={
          typeof props.maintainVisibleContentPosition === "object"
            ? props.maintainVisibleContentPosition.data
            : undefined
        }
        data-maintain-visible-content-position-size={
          typeof props.maintainVisibleContentPosition === "object"
            ? props.maintainVisibleContentPosition.size
            : undefined
        }
        data-maintain-visible-content-position-restore={
          typeof props.maintainVisibleContentPosition === "object"
            ? Boolean(props.maintainVisibleContentPosition.shouldRestorePosition)
            : undefined
        }
        data-maintain-scroll-at-end={props.maintainScrollAtEnd ? "enabled" : undefined}
        data-maintain-scroll-at-end-animated={
          typeof props.maintainScrollAtEnd === "object"
            ? props.maintainScrollAtEnd.animated
            : undefined
        }
        data-maintain-scroll-at-end-data-change={
          typeof props.maintainScrollAtEnd === "object"
            ? props.maintainScrollAtEnd.on?.dataChange
            : undefined
        }
        data-maintain-scroll-at-end-item-layout={
          typeof props.maintainScrollAtEnd === "object"
            ? props.maintainScrollAtEnd.on?.itemLayout
            : undefined
        }
        data-maintain-scroll-at-end-layout={
          typeof props.maintainScrollAtEnd === "object"
            ? props.maintainScrollAtEnd.on?.layout
            : undefined
        }
      >
        {props.ListHeaderComponent}
        {props.data.map((item) => (
          <div key={props.keyExtractor(item)}>{props.renderItem({ item })}</div>
        ))}
        {props.ListFooterComponent}
      </div>
    );
  };

  return { LegendList };
});

function MockFileDiff(props: {
  fileDiff: { name?: string | null; prevName?: string | null };
  renderCustomHeader?: (fileDiff: {
    name?: string | null;
    prevName?: string | null;
  }) => React.ReactNode;
}) {
  return (
    <div data-testid="file-diff">
      {props.renderCustomHeader?.(props.fileDiff)}
      {props.fileDiff.name ?? props.fileDiff.prevName ?? "diff"}
    </div>
  );
}

vi.mock("@pierre/diffs/react", () => {
  return { FileDiff: MockFileDiff };
});

// Installed before the static imports run: timeline modules read
// window.matchMedia while loading. Loading the timeline at collection time
// keeps its large module graph out of any hook's time budget.
const matchMedia = vi.hoisted(() => {
  const matchMedia = () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  Object.defineProperty(window, "matchMedia", { value: matchMedia, configurable: true });
  return matchMedia;
});

const ElementStub = class ElementStub {};
function stubDomGlobals() {
  const classList = {
    add: () => {},
    remove: () => {},
    toggle: () => {},
    contains: () => false,
  };

  vi.stubGlobal("Element", ElementStub);
  vi.stubGlobal("getComputedStyle", undefined);
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
  });
  vi.stubGlobal("window", {
    Element: ElementStub,
    localStorage: globalThis.localStorage,
    matchMedia,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    },
    cancelAnimationFrame: () => {},
    desktopBridge: undefined,
  });
  vi.stubGlobal("document", {
    documentElement: {
      classList,
      offsetHeight: 0,
    },
  });
}

beforeEach(stubDomGlobals);

const ACTIVE_THREAD_ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const MESSAGE_CREATED_AT = "2026-03-17T19:12:28.000Z";

describe("timeline tooltip scroll dismissal", () => {
  it.each([
    "hover",
    "delayed hover",
    "focus",
    "hover then focus",
    "outside timeline",
    "wheel without scroll",
    "pr hover",
    "pr delayed hover",
    "pr focus",
    "pr hover then focus",
  ])("handles %s through the real tooltip interactions", async (scenario) => {
    const isPullRequest = scenario.startsWith("pr ");
    const interaction = isPullRequest ? scenario.slice(3) : scenario;
    vi.unstubAllGlobals();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const { Tooltip, TooltipTrigger, TooltipPopup, TooltipScrollDismissArea } =
      await vi.importActual<typeof import("../ui/tooltip")>("../ui/tooltip");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const onMouseEnter = vi.fn();
    const query = await import("~/state/query");
    const querySpy = isPullRequest
      ? vi.spyOn(query, "useEnvironmentQuery").mockReturnValue({
          data: null,
          dataUpdatedAt: 0,
          error: "Pull request not found",
          failure: null,
          isPending: false,
          isSuccess: false,
          refresh: vi.fn(),
        })
      : null;
    const { PullRequestLinkPreview } = await import("../pullRequest/PullRequestLinkPreview");
    const tooltip = isPullRequest ? (
      <PullRequestLinkPreview
        link={<button onMouseEnter={onMouseEnter}>message link</button>}
        originalUrl="https://example.com"
        target={{
          environmentId: ACTIVE_THREAD_ENVIRONMENT_ID,
          input: {
            projectId: ProjectId.make("project-1"),
            repository: "anton-abyzov/specwithcode",
            number: 1,
          },
        }}
      />
    ) : (
      <Tooltip>
        <TooltipTrigger delay={50} onMouseEnter={onMouseEnter}>
          message link
        </TooltipTrigger>
        <TooltipPopup>https://example.com</TooltipPopup>
      </Tooltip>
    );
    try {
      await act(async () => {
        root.render(
          <>
            <TooltipScrollDismissArea>
              <div data-testid="scrollable">
                {interaction === "outside timeline" ? null : tooltip}
              </div>
            </TooltipScrollDismissArea>
            {interaction === "outside timeline" ? tooltip : null}
          </>,
        );
      });
      const trigger = container.querySelector<HTMLButtonElement>("button")!;
      const scrollable = container.querySelector<HTMLElement>('[data-testid="scrollable"]')!;
      await act(async () => {
        if (interaction !== "focus") {
          trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
          trigger.dispatchEvent(new MouseEvent("mouseenter"));
          trigger.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
        }
        if (interaction === "focus" || interaction === "hover then focus") {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
          trigger.focus();
        }
        if (interaction !== "delayed hover") {
          await vi.advanceTimersByTimeAsync(isPullRequest ? 400 : 60);
        }
      });
      expect(onMouseEnter).toHaveBeenCalledTimes(interaction === "focus" ? 0 : 1);
      expect(
        document.querySelector('[data-slot="tooltip-popup"][data-open]')?.textContent ?? null,
      ).toBe(interaction === "delayed hover" ? null : "https://example.com");

      await act(async () => {
        scrollable.dispatchEvent(
          interaction === "wheel without scroll"
            ? new WheelEvent("wheel", { bubbles: true, deltaY: 100 })
            : new Event("scroll"),
        );
        await vi.advanceTimersByTimeAsync(isPullRequest ? 1000 : 100);
      });
      expect(
        document.querySelector('[data-slot="tooltip-popup"][data-open]')?.textContent ?? null,
      ).toBe(
        interaction === "hover" || interaction === "delayed hover" ? null : "https://example.com",
      );
      if (interaction === "focus" || interaction === "hover then focus") {
        expect(document.activeElement).toBe(trigger);
      }
    } finally {
      await act(async () => root.unmount());
      querySpy?.mockRestore();
      container.remove();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

function buildProps() {
  return {
    isWorking: false,
    activeTurnInProgress: false,
    listRef: createRef<LegendListRef | null>(),
    latestRun: null,
    turnDiffSummaries: [],
    providerStatuses: [],
    runs: [],
    routeThreadKey: "environment-local:thread-1",
    onOpenTurnDiff: () => {},
    onOpenThread: () => {},
    onForkFromRun: async () => {},
    onRollbackCheckpoint: () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    openingVideoAttachmentId: null,
    onImageExpand: () => {},
    activeThreadEnvironmentId: ACTIVE_THREAD_ENVIRONMENT_ID,
    markdownCwd: undefined,
    resolvedTheme: "light" as const,
    timestampFormat: "locale" as const,
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
    onManualNavigation: () => {},
  };
}

function buildLongUserMessageText(tail = "deep hidden detail only after expand") {
  return Array.from({ length: 9 }, (_, index) =>
    index === 8 ? tail : `Line ${index + 1}: ${"verbose prompt content ".repeat(8).trim()}`,
  ).join("\n");
}

function buildUserTimelineEntry(text: string) {
  return {
    id: "entry-1",
    kind: "message" as const,
    createdAt: MESSAGE_CREATED_AT,
    message: {
      id: MessageId.make("message-1"),
      role: "user" as const,
      text,
      runId: null,
      createdAt: MESSAGE_CREATED_AT,
      updatedAt: MESSAGE_CREATED_AT,
      streaming: false,
    },
  };
}

function buildAssistantTimelineEntry(text: string) {
  const entry = buildUserTimelineEntry(text);
  return {
    ...entry,
    message: {
      ...entry.message,
      role: "assistant" as const,
    },
  };
}

function buildSnapShotTimelineEntry(previewUrl?: string) {
  const entry = buildUserTimelineEntry("First prompt.");
  return {
    ...entry,
    message: {
      ...entry.message,
      attachments: [
        {
          type: "image" as const,
          id: "attachment-1",
          name: "screenshot.png",
          mimeType: "image/png",
          sizeBytes: 1,
          ...(previewUrl ? { previewUrl } : {}),
          source: {
            kind: "snap-shot" as const,
            capturedAt: "2026-03-17T19:12:28.000Z",
            appName: "Terminal",
            windowTitle: "studio — Tests",
            appIconDataUrl: "data:image/png;base64,aWNvbg==",
          },
        },
      ],
    },
  };
}

describe("MessagesTimeline", () => {
  it("shows dynamic tool input without cached output when the row is expanded", async () => {
    activityTestState.expanded = true;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(
          <MessagesTimeline
            {...buildProps()}
            timelineEntries={[
              {
                id: "tool-with-cached-output",
                kind: "work",
                createdAt: MESSAGE_CREATED_AT,
                entry: {
                  id: "tool-with-cached-output",
                  createdAt: MESSAGE_CREATED_AT,
                  label: "Example tool",
                  toolTitle: "Example tool",
                  tone: "tool",
                  itemType: "dynamic_tool",
                  toolLifecycleStatus: "completed",
                  toolData: {
                    input: { query: "KEEP_TOOL_INPUT" },
                    output: { text: "RAW_CACHED_TOOL_OUTPUT" },
                  },
                },
              },
            ]}
          />,
        );
      });
      const row = renderer!.root.findByProps({ "aria-label": "Example tool" });
      await act(() => row.props.onClick());
      const visible = JSON.stringify(renderer!.toJSON());
      expect(visible).toContain("KEEP_TOOL_INPUT");
      expect(visible).not.toContain("RAW_CACHED_TOOL_OUTPUT");
      await act(() => row.props.onClick());
      expect(JSON.stringify(renderer!.toJSON())).not.toContain("KEEP_TOOL_INPUT");
    } finally {
      await act(() => renderer?.unmount());
    }
  });

  it("leads an unanswered question row with the question text", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(
          <MessagesTimeline
            {...buildProps()}
            timelineEntries={[
              {
                id: "question-entry",
                kind: "work",
                createdAt: MESSAGE_CREATED_AT,
                entry: {
                  id: "question-work",
                  createdAt: MESSAGE_CREATED_AT,
                  label: "User input requested",
                  tone: "tool",
                  questionAnswer: {
                    requestId: ApprovalRequestId.make("question-request"),
                    answers: {},
                    questionTextById: { scope: "Which repository?" },
                    attachmentsByQuestionId: {},
                  },
                },
              },
            ]}
          />,
        );
      });
      const questionToggle = renderer!.root.find(
        (node) =>
          node.props["aria-label"] === "Which repository?" && node.props["aria-expanded"] === false,
      );
      const markup = JSON.stringify(renderer!.toJSON());
      // Heading + accessible label.
      expect(markup.match(/Which repository\?/g)).toHaveLength(2);
      await act(() => questionToggle.props.onClick());
      // Expanded history adds a third occurrence alongside heading and label.
      expect(JSON.stringify(renderer!.toJSON()).match(/Which repository\?/g)).toHaveLength(3);
    } finally {
      await act(() => renderer?.unmount());
    }
  });

  it.each([
    { toolLifecycleStatus: "inProgress", isAtEnd: true },
    { toolLifecycleStatus: "inProgress", isAtEnd: false },
    { toolLifecycleStatus: "completed", isAtEnd: true },
    { toolLifecycleStatus: "completed", isAtEnd: false },
  ] as const)(
    "restores the composer after closing $toolLifecycleStatus tool output only at the end: $isAtEnd",
    async ({ toolLifecycleStatus, isAtEnd }) => {
      const frames = new Map<number, FrameRequestCallback>();
      let nextFrame = 0;
      vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
        frames.set(++nextFrame, callback);
        return nextFrame;
      });
      vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame));
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      const flushFrame = () =>
        act(() => {
          const callbacks = [...frames.values()];
          frames.clear();
          callbacks.forEach((callback) => callback(0));
        });
      const props = buildProps();
      const runId = RunId.make("tool-output-run");
      let timelineIsAtEnd = isAtEnd;
      props.listRef.current = {
        getState: () => ({ isAtEnd: timelineIsAtEnd }),
        getScrollableNode: () => null,
      } as unknown as LegendListRef;
      let isResting = false;
      let composerState: ReturnType<typeof useComposerFocusState> | undefined;
      function ThreadProbe() {
        const composer = useComposerFocusState();
        useLayoutEffect(() => {
          composerState = composer;
          isResting = shouldUseRestingComposerLayout({
            isExistingThread: true,
            isMobileViewport: false,
            isScrollCollapsed: composer.isComposerScrollCollapsed,
            hasExpandedChrome: false,
            hasMultilinePrompt: false,
            timelineOverflows: true,
          });
        });
        return (
          <MessagesTimeline
            {...props}
            isWorking={toolLifecycleStatus === "inProgress"}
            runningRunId={toolLifecycleStatus === "inProgress" ? runId : null}
            onToolOutputCollapsedAtEnd={composer.restoreAfterTimelineReachedEnd}
            timelineEntries={[
              {
                id: "running-tool",
                kind: "work",
                createdAt: MESSAGE_CREATED_AT,
                entry: {
                  id: "running-tool",
                  ...(toolLifecycleStatus === "inProgress" ? { runId } : {}),
                  createdAt: MESSAGE_CREATED_AT,
                  label: "Run command",
                  tone: "tool",
                  toolLifecycleStatus,
                  detail: "Command output",
                },
              },
            ]}
          />
        );
      }
      let renderer: ReactTestRenderer | undefined;
      try {
        await act(() => {
          renderer = create(<ThreadProbe />);
        });
        // The user scrolled up to read, so the composer is resting.
        await act(() => composerState!.setIsComposerScrollCollapsed(true));
        const toggle = renderer!.root.findByProps({ "aria-expanded": false });
        await act(() => toggle.props.onClick());
        await flushFrame();
        await flushFrame();
        expect(isResting).toBe(true);

        timelineIsAtEnd = false;
        await act(() => toggle.props.onClick());
        await flushFrame();
        timelineIsAtEnd = isAtEnd;
        await flushFrame();
        expect(isResting).toBe(!isAtEnd);
      } finally {
        await act(() => renderer?.unmount());
      }
    },
  );

  it("preserves arbitrary XML-like tags and comparisons in rendered user messages", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildUserTimelineEntry(
            [
              'Without reading a file, do you have <global-agent-instructions scope="workspace">',
              'Before <nested data-value="a&b">inside</nested> after',
              "</global-agent-instructions> in your context?",
              "Comparison: 2 < 3 and 5 > 4.",
            ].join("\n"),
          ),
        ]}
      />,
    );

    expect(markup).toContain("&lt;global-agent-instructions scope=&quot;workspace&quot;&gt;");
    expect(markup).toContain(
      "Before &lt;nested data-value=&quot;a&amp;b&quot;&gt;inside&lt;/nested&gt; after",
    );
    expect(markup).toContain("&lt;/global-agent-instructions&gt; in your context?");
    expect(markup).toContain("Comparison: 2 &lt; 3 and 5 &gt; 4.");
  });

  it("preserves XML-like source inside user code spans and fences", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildUserTimelineEntry(
            [
              'Inline `<tag attr="x">`',
              "",
              "```xml",
              '<root><child enabled="true" /></root>',
              "```",
            ].join("\n"),
          ),
        ]}
      />,
    );

    expect(markup).toContain('<code data-inline-code="">&lt;tag attr=&quot;x&quot;&gt;</code>');
    expect(markup).toContain("&lt;root&gt;&lt;child enabled=&quot;true&quot; /&gt;&lt;/root&gt;");
  });

  it("does not render markdown title attributes in user messages", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildUserTimelineEntry(
            '[link](https://example.com "link tip") ![image](https://example.com/image.png "image tip")',
          ),
        ]}
      />,
    );

    expect(markup).toContain('href="https://example.com"');
    expect(markup).toContain('src="https://example.com/image.png"');
    expect(markup).not.toContain('title="link tip"');
    expect(markup).not.toContain('title="image tip"');
  });

  it("renders unsafe user HTML as inert source text", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildUserTimelineEntry(
            '<script>globalThis.__studioXss = 1</script><img src="x" onerror="globalThis.__studioXss = 2">',
          ),
        ]}
      />,
    );

    expect(markup).toContain("&lt;script&gt;globalThis.__studioXss = 1&lt;/script&gt;");
    expect(markup).toContain(
      "&lt;img src=&quot;x&quot; onerror=&quot;globalThis.__studioXss = 2&quot;&gt;",
    );
    expect(markup).not.toMatch(/<script(?:\s|>)/i);
    expect(markup).not.toMatch(/<img(?:\s|>)/i);
  });

  it("continues to render sanitized raw HTML in assistant messages", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildAssistantTimelineEntry("<details><summary>More</summary>Details</details>"),
        ]}
      />,
    );

    expect(markup).toContain('data-markdown-details=""');
    expect(markup).toContain("More");
    expect(markup).not.toContain("&lt;details&gt;");
  });

  it("sanitizes executable HTML while preserving supported assistant markup", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildAssistantTimelineEntry(
            [
              '<details open onclick="globalThis.__studioXss = 1">',
              "<summary>Safe details</summary>",
              "<script>globalThis.__studioXss = 2</script>",
              '<img src="x" onerror="globalThis.__studioXss = 3">',
              '<a href="javascript:globalThis.__studioXss = 4">Unsafe link</a>',
              "</details>",
            ].join(""),
          ),
        ]}
      />,
    );

    expect(markup).toContain('data-markdown-details=""');
    expect(markup).toContain("Safe details");
    expect(markup).not.toMatch(/<script(?:\s|>)/i);
    expect(markup).not.toContain("onclick=");
    expect(markup).not.toContain("onerror=");
    expect(markup).not.toContain("javascript:");
    expect(markup).not.toContain("globalThis.__studioXss");
  });
  it("renders progressive history controls ahead of the bounded timeline", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[buildUserTimelineEntry("Recent activity")]}
        historyControls={{
          hasMoreHistory: true,
          loading: false,
          error: "Earlier activity could not be loaded.",
          onLoadEarlier: () => {},
        }}
      />,
    );

    expect(markup).toContain('aria-label="Load earlier turns"');
    expect(markup).toContain("Load earlier turns");
    expect(markup).toContain("Earlier activity could not be loaded.");
    expect(markup.indexOf("Load earlier turns")).toBeLessThan(markup.indexOf("Recent activity"));
  });

  it("loads a long turn's earlier steps from below its prompt", () => {
    const prompt = buildUserTimelineEntry("Audit every package");
    const promptEntry = {
      ...prompt,
      projectedItem: {
        position: 0,
        visibility: "local",
        sourceThreadId: "thread-1",
        sourceItemId: "item-prompt",
        item: {
          id: "item-prompt",
          type: "user_message",
          threadId: "thread-1",
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: null,
          startedAt: null,
          completedAt: null,
          updatedAt: MESSAGE_CREATED_AT,
          messageId: prompt.message.id,
          inputIntent: "turn_start",
          createdBy: "user",
          creationSource: "web",
          text: "Audit every package",
          attachments: [],
        },
      },
    } as unknown as ReturnType<typeof buildUserTimelineEntry>;
    const step = {
      ...buildAssistantTimelineEntry("Latest step"),
      id: "entry-2",
      message: { ...buildAssistantTimelineEntry("Latest step").message, id: MessageId.make("m-2") },
    };
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[promptEntry, step]}
        historyControls={{
          hasMoreHistory: true,
          loading: false,
          error: null,
          onLoadEarlier: () => {},
          windowTurnStartKey: "thread-1:item-prompt",
        }}
      />,
    );

    expect(markup).toContain('aria-label="Load earlier steps"');
    expect(markup).not.toContain("Load earlier turns");
    expect(markup.indexOf("Audit every package")).toBeLessThan(
      markup.indexOf("Load earlier steps"),
    );
    expect(markup.indexOf("Load earlier steps")).toBeLessThan(markup.indexOf("Latest step"));

    // A late page from a busy machine: the steps stay and the row says so (1582).
    const slowMarkup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[promptEntry, step]}
        historyControls={{
          hasMoreHistory: true,
          loading: true,
          slow: true,
          error: null,
          onLoadEarlier: () => {},
          windowTurnStartKey: "thread-1:item-prompt",
        }}
      />,
    );
    expect(slowMarkup).toContain("Loading earlier steps…");
    expect(slowMarkup).toContain("The machine is slow to answer. Still loading…");
    expect(slowMarkup).toContain("Latest step");
    expect(slowMarkup).not.toContain("timed out");
  });

  it("keeps an empty bounded timeline actionable while earlier history loads", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[]}
        historyControls={{
          hasMoreHistory: true,
          loading: true,
          error: null,
          onLoadEarlier: () => {},
        }}
      />,
    );

    expect(markup).toContain("Loading earlier turns…");
    expect(markup).toContain("disabled");
    expect(markup).not.toContain("Send a message to start the conversation.");
  });

  it("uses the larger leading inset only when the top fade is enabled", () => {
    const timelineEntries = [buildUserTimelineEntry("Hello")];

    const compactMarkup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={timelineEntries} />,
    );
    const fadedMarkup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={timelineEntries} topFadeEnabled />,
    );

    expect(compactMarkup).toContain('class="h-3 sm:h-4"');
    expect(compactMarkup).not.toContain("topbar-scroll-fade");
    expect(fadedMarkup).toContain('class="h-[var(--workspace-titlebar-scroll-fade-height)]"');
    expect(fadedMarkup).toContain("topbar-scroll-fade");
  });

  it("reserves the banner overlay height above the first message", () => {
    const timelineEntries = [buildUserTimelineEntry("Reply with OK")];

    const plainMarkup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={timelineEntries} />,
    );
    const insetMarkup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={timelineEntries}
        contentInsetStart={68}
      />,
    );

    expect(plainMarkup).not.toContain("data-timeline-banner-inset");
    expect(insetMarkup).toContain('data-timeline-banner-inset="true" style="height:68px"');
    // The spacer sits ahead of the first message, so the banner covers empty space.
    expect(insetMarkup.indexOf("data-timeline-banner-inset")).toBeLessThan(
      insetMarkup.indexOf("Reply with OK"),
    );
  });

  it("keeps assistant changed-files headers sticky below the thread header", () => {
    const assistantMessageId = MessageId.make("message-assistant-with-files");
    const runId = RunId.make("run-with-files");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        latestRun={{
          runId,
          status: "completed",
          startedAt: MESSAGE_CREATED_AT,
          completedAt: MESSAGE_CREATED_AT,
        }}
        timelineEntries={[
          {
            id: "entry-assistant-with-files",
            kind: "message",
            createdAt: MESSAGE_CREATED_AT,
            message: {
              id: assistantMessageId,
              role: "assistant",
              text: "Updated the fixture.",
              runId,
              createdAt: MESSAGE_CREATED_AT,
              updatedAt: MESSAGE_CREATED_AT,
              streaming: false,
            },
          },
        ]}
        turnDiffSummaries={[
          {
            runId,
            checkpointTurnCount: 1,
            checkpointRef: CheckpointRef.make("checkpoint-with-files"),
            status: "ready",
            files: [{ path: "README.md", kind: "modified", additions: 2, deletions: 1 }],
            assistantMessageId,
            completedAt: MESSAGE_CREATED_AT,
          },
        ]}
      />,
    );

    expect(markup).toContain("sticky top-2 z-10");
    expect(markup).not.toContain("self-start");
    expect(markup).toContain("whitespace-nowrap");
    expect(markup).toContain("size-3");
    expect(markup).not.toContain('aria-label="Collapse all folders"');
    expect(markup).toContain('aria-label="Open diff"');
    expect(markup).toContain("1 changed file");
  });

  it("treats the follow re-arm band above the content bottom as the live edge", async () => {
    const {
      resolveTimelineIsAtEnd,
      resolveTimelineMinimapHasPersistentGutter,
      resolveTimelineMinimapHeightStyle,
      resolveTimelineMinimapHitStripWidth,
      resolveTimelineMinimapIndexFromPointer,
      resolveTimelineMinimapInteractiveWidth,
      resolveTimelineMinimapNavigationInteractive,
      resolveTimelineMinimapTopPercent,
    } = await import("./MessagesTimeline.logic");

    expect(resolveTimelineIsAtEnd({ isAtEnd: true })).toBe(true);
    expect(resolveTimelineIsAtEnd(undefined)).toBeUndefined();
    // Within the pixel band above the content bottom counts as the end...
    expect(
      resolveTimelineIsAtEnd({
        isAtEnd: false,
        contentLength: 2000,
        scroll: 1170,
        scrollLength: 800,
      }),
    ).toBe(true);
    // ...but half a viewport up (LegendList's isNearEnd territory) does not.
    expect(
      resolveTimelineIsAtEnd({
        isAtEnd: false,
        contentLength: 2000,
        scroll: 900,
        scrollLength: 800,
      }),
    ).toBe(false);
    // LegendList can report at-end while the composer still covers the last row.
    expect(
      resolveTimelineIsAtEnd({
        isAtEnd: true,
        contentLength: 2100,
        scroll: 1170,
        scrollLength: 800,
      }),
    ).toBe(false);
    // Geometry missing (older state shape): fall back to the nearEnd/strict flags.
    expect(resolveTimelineIsAtEnd({ isNearEnd: true, isAtEnd: false })).toBe(false);
    expect(resolveTimelineIsAtEnd({ isAtEnd: false })).toBe(false);

    expect(resolveTimelineMinimapHeightStyle(5)).toBe("min(32px, calc(100vh - 18rem))");
    expect(resolveTimelineMinimapTopPercent(2, 5)).toBe(50);
    expect(
      resolveTimelineMinimapIndexFromPointer({
        itemCount: 101,
        railTop: 100,
        railHeight: 500,
        pointerY: 350,
      }),
    ).toBe(50);
    expect(
      resolveTimelineMinimapIndexFromPointer({
        itemCount: 101,
        railTop: 100,
        railHeight: 500,
        pointerY: 999,
      }),
    ).toBe(100);
    // Comfortable width: the column is capped at 768px.
    expect(resolveTimelineMinimapHasPersistentGutter(832, 768)).toBe(false);
    expect(resolveTimelineMinimapHasPersistentGutter(863, 768)).toBe(false);
    expect(resolveTimelineMinimapHasPersistentGutter(864, 768)).toBe(true);
    // Wider Chat width settings consume the gutter the minimap relies on.
    expect(resolveTimelineMinimapHasPersistentGutter(1400, 1152)).toBe(true);
    expect(resolveTimelineMinimapHasPersistentGutter(1200, 1152)).toBe(false);
    expect(resolveTimelineMinimapHasPersistentGutter(2560, 2560)).toBe(false);

    // No usable gutter (zoomed in / narrow pane): the strip must go inert
    // instead of overlaying the centered content column.
    expect(resolveTimelineMinimapHitStripWidth(768, 768)).toBe(0);
    expect(resolveTimelineMinimapHitStripWidth(792, 768)).toBe(0);
    // Partial gutter: strip shrinks to what fits between the viewport edge
    // and the content column.
    expect(resolveTimelineMinimapHitStripWidth(820, 768)).toBe(14);
    // Full gutter: unchanged 40px-wide strip.
    expect(resolveTimelineMinimapHitStripWidth(872, 768)).toBe(40);
    expect(resolveTimelineMinimapHitStripWidth(1400, 768)).toBe(40);
    // Full Chat width: the column spans the viewport, so the strip is inert
    // however wide the window gets.
    expect(resolveTimelineMinimapHitStripWidth(2560, 2560)).toBe(0);
    // Wide Chat width on a window just wider than the column: partial strip.
    expect(resolveTimelineMinimapHitStripWidth(1204, 1152)).toBe(14);
    expect(resolveTimelineMinimapHitStripWidth(0, 0)).toBe(0);
    expect(resolveTimelineMinimapHitStripWidth(Number.NaN, 768)).toBe(0);

    // Prev/next buttons reach 14px past the strip's left edge; a narrower
    // strip means they would sit on the content column.
    expect(resolveTimelineMinimapNavigationInteractive(40)).toBe(true);
    expect(resolveTimelineMinimapNavigationInteractive(14)).toBe(true);
    expect(resolveTimelineMinimapNavigationInteractive(8)).toBe(false);
    expect(resolveTimelineMinimapNavigationInteractive(0)).toBe(false);

    // The collapsed target stays narrow, but an open preview keeps its full
    // 20rem width plus the 2rem offset from the minimap rail interactive.
    expect(resolveTimelineMinimapInteractiveWidth(0, false)).toBe(0);
    expect(resolveTimelineMinimapInteractiveWidth(14, false)).toBe(14);
    expect(resolveTimelineMinimapInteractiveWidth(40, false)).toBe(40);
    expect(resolveTimelineMinimapInteractiveWidth(0, true)).toBe("22rem");
    expect(resolveTimelineMinimapInteractiveWidth(14, true)).toBe("22rem");
    expect(resolveTimelineMinimapInteractiveWidth(40, true)).toBe("22rem");
  });

  it("anchors a sent attachment message using its measured height", () => {
    const onAnchorReady = vi.fn();
    const onAnchorSizeChanged = vi.fn();
    // Since #7897 only the first user row after the live edge may anchor, so
    // the preceding row is an assistant reply rather than an older prompt.
    const firstEntry = buildAssistantTimelineEntry("Earlier reply.");
    const secondEntry = {
      ...buildUserTimelineEntry("Newest prompt."),
      id: "entry-2",
      message: {
        ...buildUserTimelineEntry("Newest prompt.").message,
        id: MessageId.make("message-2"),
        attachments: [
          {
            type: "image" as const,
            id: "attachment-1",
            name: "screenshot.png",
            mimeType: "image/png",
            sizeBytes: 1,
            previewUrl: "data:image/png;base64,iVBORw0KGgo=",
          },
        ],
      },
    };
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        anchorMessageId={secondEntry.message.id}
        onAnchorReady={onAnchorReady}
        onAnchorSizeChanged={onAnchorSizeChanged}
        contentInsetEndAdjustment={144}
        timelineEntries={[firstEntry, secondEntry]}
      />,
    );

    expect(markup).toContain('data-anchor-index="1"');
    expect(markup).toContain('data-anchor-offset="24"');
    expect(markup).toContain('data-anchor-on-ready="true"');
    expect(markup).not.toContain("data-anchor-max-size=");
    expect(markup).toContain('data-content-inset-end="144"');
    expect(markup).toContain("[overflow-anchor:none]");
    expect(markup).not.toContain('data-maintain-scroll-at-end="enabled"');
    expect(markup).toContain('data-maintain-visible-content-position="object"');
    expect(markup).toContain('data-maintain-visible-content-position-data="true"');
    expect(markup).toContain('data-maintain-visible-content-position-size="true"');
    expect(markup).toContain('data-maintain-visible-content-position-restore="true"');
    expect(onAnchorReady).toHaveBeenCalledOnce();
    expect(onAnchorReady).toHaveBeenCalledWith(secondEntry.message.id, 1);
    expect(onAnchorSizeChanged).toHaveBeenCalledWith(secondEntry.message.id, 240);
  });

  it("renders SnapShot window details after the preview resolves", () => {
    const onAnchorReady = vi.fn();
    const firstEntry = buildSnapShotTimelineEntry("data:image/png;base64,iVBORw0KGgo=");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        anchorMessageId={firstEntry.message.id}
        onAnchorReady={onAnchorReady}
        contentInsetEndAdjustment={144}
        timelineEntries={[firstEntry]}
      />,
    );

    expect(markup).toContain("Terminal");
    expect(markup).toContain("studio — Tests");
    expect(markup).toContain('src="data:image/png;base64,aWNvbg=="');
    expect(onAnchorReady).toHaveBeenCalledOnce();
    expect(onAnchorReady).toHaveBeenCalledWith(firstEntry.message.id, 0);
  });

  it("does not render SnapShot window details before the preview resolves", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[buildSnapShotTimelineEntry()]} />,
    );

    expect(markup).toContain("screenshot.png");
    expect(markup).not.toContain("Terminal");
    expect(markup).not.toContain("studio — Tests");
    expect(markup).not.toContain('src="data:image/png;base64,aWNvbg=="');
    expect(markup).not.toContain("h-28 w-52 max-w-full");
  });

  it("does not reserve end space for a follow-up user message", () => {
    const onAnchorReady = vi.fn();
    const firstEntry = buildUserTimelineEntry("First prompt.");
    const secondEntry = {
      ...buildUserTimelineEntry("Newest prompt."),
      id: "entry-2",
      message: {
        ...buildUserTimelineEntry("Newest prompt.").message,
        id: MessageId.make("message-2"),
      },
    };
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        anchorMessageId={secondEntry.message.id}
        onAnchorReady={onAnchorReady}
        timelineEntries={[firstEntry, secondEntry]}
      />,
    );

    expect(markup).not.toContain("data-anchor-index=");
    expect(markup).toContain('data-maintain-scroll-at-end="enabled"');
    expect(onAnchorReady).not.toHaveBeenCalled();
  });

  it("offers preview and download actions for PDF attachments", () => {
    const entry = {
      ...buildUserTimelineEntry("Read the report."),
      message: {
        ...buildUserTimelineEntry("Read the report.").message,
        attachments: [
          {
            type: "file" as const,
            id: "attachment-report-pdf",
            name: "report.pdf",
            mimeType: "application/pdf",
            sizeBytes: 42,
            previewUrl: "https://environment.test/api/assets/report.pdf",
          },
        ],
      },
    };

    const markup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[entry]} />,
    );

    expect(markup).toContain('aria-label="Preview report.pdf"');
    expect(markup).toContain('aria-label="Download report.pdf"');
    expect(markup).not.toContain('alt="report.pdf"');
  });

  it("renders a file download button without creating its URL in advance", () => {
    const entry = {
      ...buildUserTimelineEntry("Read the report."),
      message: {
        ...buildUserTimelineEntry("Read the report.").message,
        attachments: [
          {
            type: "file" as const,
            id: "attachment-report-pdf",
            name: "report.pdf",
            mimeType: "application/pdf",
            sizeBytes: 42,
          },
        ],
      },
    };

    const markup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[entry]} />,
    );

    expect(markup).toContain('aria-label="Preview report.pdf"');
    expect(markup).toContain('aria-label="Download report.pdf"');
    expect(markup).not.toContain("<a ");
  });

  it("does not download an optimistic file before the server supplies its attachment ID", () => {
    const entry = {
      ...buildUserTimelineEntry("Read the report."),
      message: {
        ...buildUserTimelineEntry("Read the report.").message,
        attachments: [
          {
            type: "file" as const,
            id: "composer-local-report",
            name: "report.pdf",
            mimeType: "application/pdf",
            sizeBytes: 42,
            downloadable: false,
          },
        ],
      },
    };

    const markup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[entry]} />,
    );

    expect(markup).toContain("report.pdf");
    expect(markup).not.toContain('aria-label="Download report.pdf"');
  });

  it("renders unknown attachment types as inert rows instead of crashing", () => {
    const entry = {
      ...buildUserTimelineEntry("Play the recording."),
      message: {
        ...buildUserTimelineEntry("Play the recording.").message,
        attachments: [
          {
            // A newer server can introduce attachment types this build does
            // not know. They ride the open contract member.
            type: "recording",
            id: "attachment-voice-memo",
            name: "voice-memo.ogg",
            mimeType: "audio/ogg",
            sizeBytes: 42,
          },
        ],
      },
    };

    const markup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[entry]} />,
    );

    expect(markup).toContain("voice-memo.ogg");
    expect(markup).not.toContain('aria-label="Download voice-memo.ogg"');
    expect(markup).not.toContain('alt="voice-memo.ogg"');
    expect(markup).not.toContain("<a ");
  });

  it("keeps reserved end space when tool work starts while reading history", () => {
    const runId = RunId.make("run-with-active-tool");
    const firstEntry = buildUserTimelineEntry("Run the command.");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        isWorking
        activeTurnInProgress
        latestRun={{
          runId,
          status: "running",
          startedAt: MESSAGE_CREATED_AT,
          completedAt: null,
        }}
        anchorMessageId={firstEntry.message.id}
        liveFollowEnabled={false}
        timelineEntries={[
          firstEntry,
          {
            id: "entry-active-tool",
            kind: "work",
            createdAt: MESSAGE_CREATED_AT,
            entry: {
              id: "work-active-tool",
              createdAt: MESSAGE_CREATED_AT,
              runId,
              label: "Run command",
              tone: "tool",
              itemType: "command_execution",
              command: "git status",
              toolLifecycleStatus: "inProgress",
            },
          },
        ]}
      />,
    );

    expect(markup).toContain('data-anchor-index="0"');
    expect(markup).not.toContain('data-maintain-scroll-at-end="enabled"');
    // A taller composer must not nudge a reader who scrolled up toward the end.
    expect(markup).toContain('data-maintain-scroll-at-end-threshold="0"');
  });

  it("wraps a system notice row instead of cutting its cause and Fix: line", () => {
    const notice =
      "Could not open a pull request: GitHub login abycrash cannot write to acme/web\nFix: run gh auth login";
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-notice",
            kind: "work",
            createdAt: MESSAGE_CREATED_AT,
            entry: {
              id: "work-notice",
              createdAt: MESSAGE_CREATED_AT,
              label: notice,
              tone: "info",
              itemType: "system_notice",
            },
          },
        ]}
      />,
    );
    expect(markup).toContain("cannot write to acme/web");
    // WorkLogLine's nowrap would override the label's pre-line and clip the second line.
    expect(markup).not.toContain("[&amp;_*]:whitespace-nowrap");
    expect(markup).toContain("whitespace-pre-line");
  });

  it("keeps the end band one viewport tall while following the live edge", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[buildUserTimelineEntry("Status?")]} />,
    );
    expect(markup).toContain('data-maintain-scroll-at-end-threshold="1"');
  });

  it("hands end-following back to the list once the send anchor is released", () => {
    const firstEntry = buildUserTimelineEntry("First prompt.");
    const secondEntry = {
      ...buildUserTimelineEntry("Newest prompt."),
      id: "entry-2",
      message: {
        ...buildUserTimelineEntry("Newest prompt.").message,
        id: MessageId.make("message-2"),
      },
    };
    const timelineEntries = [firstEntry, secondEntry];

    // While the send anchor holds the end space open, ChatView owns streaming
    // scrolls and LegendList must not re-pin behind it.
    expect(
      renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          anchorMessageId={firstEntry.message.id}
          timelineEntries={timelineEntries}
        />,
      ),
    ).not.toContain('data-maintain-scroll-at-end="enabled"');

    // Dropping the anchor is what actually gives end-following back, so
    // returning to the live edge has to release it — re-enabling live follow
    // alone leaves nothing pinned to the stream.
    expect(
      renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          anchorMessageId={null}
          timelineEntries={timelineEntries}
        />,
      ),
    ).toContain('data-maintain-scroll-at-end="enabled"');

    // Reading history still wins over both.
    expect(
      renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          anchorMessageId={null}
          liveFollowEnabled={false}
          timelineEntries={timelineEntries}
        />,
      ),
    ).not.toContain('data-maintain-scroll-at-end="enabled"');
  });

  it("renders collapse controls for long user messages", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[buildUserTimelineEntry(buildLongUserMessageText())]}
      />,
    );

    expect(markup).toContain("Show full message");
    // LegendList owns ordinary end-follow (#5449): with live follow on and no
    // anchored end space, its maintainScrollAtEnd is enabled.
    expect(markup).toContain('data-maintain-scroll-at-end="enabled"');
    expect(markup).toContain('data-maintain-scroll-at-end-animated="false"');
    expect(markup).toContain('data-maintain-scroll-at-end-data-change="true"');
    expect(markup).toContain('data-maintain-scroll-at-end-item-layout="true"');
    expect(markup).toContain('data-maintain-scroll-at-end-layout="true"');
    expect(markup).toContain('data-user-message-collapsed="true"');
    expect(markup).toContain('data-user-message-fade="true"');
    expect(markup).toContain('data-user-message-footer="true"');
  });

  it("does not render collapse controls for short user messages", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[buildUserTimelineEntry("Short prompt.")]}
      />,
    );

    expect(markup).not.toContain("Show full message");
    expect(markup).toContain('data-user-message-collapsible="false"');
    expect(markup).toContain("rounded-2xl bg-message p-3");
  });

  it("shows a long assistant report in a delegated thread as a report card", () => {
    const report = Array.from({ length: 100 }, (_, i) => `- Finding ${i + 1}`).join("\n");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        collapseLongReports
        reportFallbackTitle="Review cycle 2 of 0973"
        timelineEntries={[buildAssistantTimelineEntry(report)]}
      />,
    );

    expect(markup).toContain('data-report-artifact="true"');
    expect(markup).toContain("Review cycle 2 of 0973");
    expect(markup).toContain("Open report");
    expect(markup).toContain("Report · 200 words");
    // The card replaces the clamped wall of text.
    expect(markup).not.toContain("Show full report");
    expect(markup).not.toContain("- Finding 20");
  });

  it("keeps a direct answer inline in a delegated thread", () => {
    const sentence =
      "The relay token expired, so both machines dropped and the list waited on them.";
    const answer = [
      "Yes, both are back online.",
      "",
      Array.from({ length: 12 }, () => sentence).join(" "),
      "",
      "- Reconnected M1 and M3.",
      "- Restarted the relay.",
      "",
      Array.from({ length: 12 }, () => sentence).join(" "),
    ].join("\n");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        collapseLongReports
        timelineEntries={[
          buildUserTimelineEntry("Why did the machines disconnect?"),
          { ...buildAssistantTimelineEntry(answer), id: "entry-2" },
        ]}
      />,
    );

    expect(markup).not.toContain('data-report-artifact="true"');
    expect(markup).not.toContain("Open report");
    expect(markup).toContain("Restarted the relay.");
  });

  it("shows a reply to a request for a report as a report card", () => {
    const report = `## Outage\n\n${Array.from(
      { length: 40 },
      (_, i) => `Finding ${i + 1} holds up well.`,
    ).join(" ")}`;
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        collapseLongReports
        timelineEntries={[
          buildUserTimelineEntry("Write a short report on the outage"),
          { ...buildAssistantTimelineEntry(report), id: "entry-2" },
        ]}
      />,
    );

    expect(markup).toContain('data-report-artifact="true"');
    expect(markup).toContain("Open report");
  });

  it("keeps an answer inline when the question only mentions a report", () => {
    const answer = `**No. A link alone doesn't control a coordinator.** ${Array.from(
      { length: 40 },
      (_, i) => `Finding ${i + 1} holds up well.`,
    ).join(" ")}`;
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        collapseLongReports
        reportFallbackTitle="How MCP and Connect work"
        timelineEntries={[
          buildUserTimelineEntry("Another question for the same report: does a link do this?"),
          { ...buildAssistantTimelineEntry(answer), id: "entry-2" },
        ]}
      />,
    );

    expect(markup).not.toContain('data-report-artifact="true"');
    expect(markup).not.toContain("How MCP and Connect work");
    expect(markup).toContain("Finding 40 holds up well.");
  });

  it("keeps long assistant messages whole in ordinary chats", () => {
    const report = Array.from({ length: 20 }, (_, i) => `- Finding ${i + 1}`).join("\n");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[buildAssistantTimelineEntry(report)]}
      />,
    );

    expect(markup).not.toContain("Show full report");
    expect(markup).not.toContain("data-report-collapsed");
  });

  it("identifies user-role messages sent by another agent", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const entry = buildUserTimelineEntry("Review this area");
    const agentMarkup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            ...entry,
            message: { ...entry.message, createdBy: "agent", creationSource: "provider" },
          },
        ]}
      />,
    );
    const userMarkup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[entry]} />,
    );

    // Another agent's message is a quiet relayed note, not the person's bubble.
    expect(agentMarkup).toContain('data-relayed-message="agent"');
    expect(agentMarkup).toContain("Message from another agent");
    expect(agentMarkup).not.toContain("data-message-bubble");
    expect(userMarkup).not.toContain("data-relayed-message");
    expect(userMarkup).toContain("data-message-bubble");
  });

  it("shows the coordinator's message as a relayed note that links back to it", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const { ProjectMessageRoutingContext } = await import("../../studio/projectMessageRouting");
    const entry = buildUserTimelineEntry("Reminder: the release thread owns 1.0.89.");
    const relayed = (senderThreadId: string) => ({
      ...entry,
      message: {
        ...entry.message,
        createdBy: "agent" as const,
        creationSource: "mcp" as const,
        senderThreadId: ThreadId.make(senderThreadId),
      },
    });
    const render = (senderThreadId: string) =>
      renderToStaticMarkup(
        <ProjectMessageRoutingContext
          value={{
            coordinatorThreadId: ThreadId.make("thread-coordinator"),
            send: async () => {},
            openCoordinator: () => {},
            openThread: () => false,
          }}
        >
          <MessagesTimeline {...buildProps()} timelineEntries={[relayed(senderThreadId)]} />
        </ProjectMessageRoutingContext>,
      );

    const fromCoordinator = render("thread-coordinator");
    expect(fromCoordinator).toContain('data-relayed-message="coordinator"');
    expect(fromCoordinator).toContain("Message from coordinator");
    expect(fromCoordinator).toContain("View coordinator");
    expect(fromCoordinator).not.toContain("Reminder: the release thread owns 1.0.89.");
    expect(fromCoordinator).toContain("<time");
    expect(fromCoordinator).not.toContain("data-message-bubble");
    expect(fromCoordinator).not.toContain("Show full message");

    const fromThread = render("thread-other");
    expect(fromThread).toContain('data-relayed-message="thread"');
    expect(fromThread).toContain("Message from another thread");
    expect(fromThread).toContain("View thread");
  });

  it("shows the user's own words routed from another thread as theirs", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const entry = buildUserTimelineEntry("rlease and push all!");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            ...entry,
            message: {
              ...entry.message,
              createdBy: "user",
              creationSource: "mcp",
              senderThreadId: ThreadId.make("thread-coordinator"),
            },
          },
        ]}
      />,
    );

    expect(markup).toContain('data-user-message-attribution="routed"');
    expect(markup).toContain("via another thread");
    expect(markup).not.toContain("Sent by another agent");
    // Who routed it and where it ran are on hover, not printed above the bubble.
    expect(markup).not.toContain("Execution environment:");
  });

  it("shows the user's words the coordinator passed back here as typed here, with no marker", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const { ProjectMessageRoutingContext } = await import("../../studio/projectMessageRouting");
    const entry = buildUserTimelineEntry("marquee promo?");
    const markup = renderToStaticMarkup(
      <ProjectMessageRoutingContext
        value={{
          coordinatorThreadId: ThreadId.make("thread-coordinator"),
          send: async () => {},
          openCoordinator: () => {},
          openThread: () => false,
        }}
      >
        <MessagesTimeline
          {...buildProps()}
          timelineEntries={[
            {
              ...entry,
              message: {
                ...entry.message,
                createdBy: "user",
                creationSource: "mcp",
                senderThreadId: ThreadId.make("thread-coordinator"),
              },
            },
          ]}
        />
      </ProjectMessageRoutingContext>,
    );

    expect(markup).toContain("marquee promo?");
    expect(markup).not.toContain("via coordinator");
    expect(markup).not.toContain('data-user-message-attribution="routed"');
  });

  it("shows a message typed here and sent elsewhere as the user's, with where it went", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const entry = buildUserTimelineEntry("Also cover the away fixtures.");
    const routed = (kind: "sent" | "pending") => ({
      ...entry,
      id: `entry-${kind}`,
      message: {
        ...entry.message,
        id: MessageId.make(`message-${kind}`),
        createdBy: "user" as const,
        routedNote: {
          kind,
          targetThreadId: kind === "sent" ? ThreadId.make("thread-other") : null,
        },
      },
    });
    const markup = renderToStaticMarkup(
      <MessagesTimeline {...buildProps()} timelineEntries={[routed("sent"), routed("pending")]} />,
    );
    expect(markup).toContain('data-routed-note="sent"');
    expect(markup).toContain("Moved to another thread");
    expect(markup).toContain("Sending via coordinator…");
    expect(markup).not.toContain("via coordinator<");
    // The note is the provenance: no execution line or marker above the bubble.
    expect(markup).not.toContain("data-request-execution-origin");
  });

  it("keeps steer intent visible on committed user messages", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const entry = buildUserTimelineEntry("Adjust the current turn");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          { ...entry, message: { ...entry.message, inputIntent: "steer" as const } },
        ]}
      />,
    );

    expect(markup).toContain("data-base-ui-tooltip-trigger");
    expect(markup).toContain("lucide-redo-2");
    expect(markup).toContain('data-user-message-intent="steer"');
    expect(markup).toContain("items-center justify-end gap-1");
    expect(markup).toContain("gap-1 text-xs leading-none text-muted-foreground");
    expect(markup.indexOf("Steer")).toBeLessThan(markup.indexOf("Adjust the current turn"));
  });

  it("keeps compact spacing below a collapsed turn divider", () => {
    const runId = RunId.make("run-collapsed-spacing");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildUserTimelineEntry("Investigate spacing"),
          {
            id: "assistant-commentary-spacing",
            kind: "message",
            createdAt: "2026-03-17T19:12:30.000Z",
            message: {
              id: MessageId.make("assistant-commentary-spacing"),
              role: "assistant",
              text: "Checking the layout.",
              runId,
              createdAt: "2026-03-17T19:12:30.000Z",
              updatedAt: "2026-03-17T19:12:31.000Z",
              streaming: false,
            },
          },
          {
            id: "assistant-final-spacing",
            kind: "message",
            createdAt: "2026-03-17T19:12:32.000Z",
            message: {
              id: MessageId.make("assistant-final-spacing"),
              role: "assistant",
              text: "Spacing fixed.",
              runId,
              createdAt: "2026-03-17T19:12:32.000Z",
              updatedAt: "2026-03-17T19:12:33.000Z",
              streaming: false,
            },
          },
        ]}
      />,
    );

    expect(markup).toContain('class="pb-1.5" data-timeline-row-id="turn-fold:');
    expect(markup).toContain('data-timeline-row-kind="turn-fold"');
  });

  it("shows a collapsed disclosure for superseded attempt output", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const runId = RunId.make("run-steered");
    const supersededAttempt = {
      id: "attempt-1" as never,
      runId,
      attemptOrdinal: 1,
      rootNodeId: "node-attempt-1" as never,
      status: "superseded" as const,
    };
    const activeAttempt = {
      id: "attempt-2" as never,
      runId,
      attemptOrdinal: 2,
      rootNodeId: "node-attempt-2" as never,
      status: "running" as const,
    };
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        latestRun={{
          runId,
          status: "running",
          startedAt: MESSAGE_CREATED_AT,
          completedAt: null,
        }}
        timelineEntries={[
          {
            id: "superseded-response-entry",
            kind: "message",
            createdAt: MESSAGE_CREATED_AT,
            attempt: supersededAttempt,
            message: {
              id: MessageId.make("superseded-response"),
              role: "assistant",
              text: "Partial response from the old attempt",
              runId,
              createdAt: MESSAGE_CREATED_AT,
              updatedAt: MESSAGE_CREATED_AT,
              streaming: false,
            },
          },
          {
            id: "active-response-entry",
            kind: "message",
            createdAt: "2026-03-17T19:12:29.000Z",
            attempt: activeAttempt,
            message: {
              id: MessageId.make("active-response"),
              role: "assistant",
              text: "Current response remains visible",
              runId,
              createdAt: "2026-03-17T19:12:29.000Z",
              updatedAt: "2026-03-17T19:12:29.000Z",
              streaming: true,
            },
          },
        ]}
      />,
    );

    expect(markup).toContain('data-superseded-attempt-id="attempt-1"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("Superseded attempt");
    expect(markup).toContain("Partial output retained");
    expect(markup).toContain("Current response remains visible");
    expect(markup).not.toContain("Partial response from the old attempt");
  });

  it("exposes a per-response fork action for completed assistant items", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const projectedItem = {
      position: 0,
      visibility: "local",
      sourceThreadId: "thread-1",
      sourceItemId: "assistant-item-1",
      item: {
        id: "assistant-item-1",
        threadId: "thread-1",
        runId: "run-1",
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 0,
        status: "completed",
        title: null,
        startedAt: null,
        completedAt: null,
        updatedAt: {},
        type: "assistant_message",
        messageId: "assistant-message-1",
        text: "Done",
        streaming: false,
      },
    } as never;
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "assistant-message-1",
            kind: "message",
            createdAt: MESSAGE_CREATED_AT,
            projectedItem,
            message: {
              id: MessageId.make("assistant-message-1"),
              role: "assistant",
              text: "Done",
              runId: RunId.make("run-1"),
              createdAt: MESSAGE_CREATED_AT,
              updatedAt: MESSAGE_CREATED_AT,
              streaming: false,
            },
          },
        ]}
      />,
    );

    expect(markup).toContain('aria-label="Fork from this response"');
  });

  it("renders inline terminal labels with the composer chip UI", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildUserTimelineEntry(
            [
              buildLongUserMessageText("yoo what's @terminal-1:1-5 mean"),
              "",
              "<terminal_context>",
              "- Terminal 1 lines 1-5:",
              "  1 | dev@mac effect-http-ws-cli % bun i",
              "  2 | bun install v1.3.9 (cf6cdbbb)",
              "</terminal_context>",
            ].join("\n"),
          ),
        ]}
      />,
    );

    expect(markup).toContain("Terminal 1 lines 1-5");
    expect(markup).toContain("lucide-terminal");
    expect(markup).toContain("yoo what&#x27;s");
    expect(markup).not.toContain("terminal_context");
    expect(markup).toContain("Show full message");
  }, 20_000);

  it("renders chips for standalone element-pick context messages", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          buildUserTimelineEntry(
            [
              "<element_context>",
              "- <SubmitButton> (Button.tsx:12):",
              "  url: https://example.com/dashboard",
              "  selector: button.submit",
              "  source: /repo/src/Button.tsx:12:5",
              "  html:",
              '  <button class="submit">Save</button>',
              "</element_context>",
            ].join("\n"),
          ),
        ]}
      />,
    );

    expect(markup).toContain("SubmitButton");
    expect(markup).not.toContain("&lt;element_context");
    expect(markup).not.toContain("<element_context");
  });

  it("keeps the copy button for collapsed long user messages", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[buildUserTimelineEntry(buildLongUserMessageText())]}
      />,
    );

    expect(markup).toContain('aria-label="Copy message"');
    expect(markup).toContain('data-user-message-collapsed="true"');
    expect(markup).toContain('data-user-message-footer="true"');
  });

  it("renders context compaction entries in the normal work log", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-1",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "work-1",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Context compacted",
              tone: "info",
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("Context compacted");
  });

  it("does not render the transient V2 interruption request", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "interrupt-request",
            kind: "event",
            createdAt: MESSAGE_CREATED_AT,
            projectedItem: {
              position: 0,
              visibility: "local",
              sourceThreadId: "thread-1",
              sourceItemId: "interrupt-request",
              item: {
                id: "interrupt-request",
                threadId: "thread-1",
                runId: "run-1",
                nodeId: null,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 0,
                status: "completed",
                title: null,
                startedAt: null,
                completedAt: null,
                updatedAt: {},
                type: "run_interrupt_request",
                message: "Waiting for the provider to stop.",
              },
            } as never,
          },
        ]}
      />,
    );

    expect(markup).not.toContain('data-v2-item-type="run_interrupt_request"');
    expect(markup).not.toContain("Interrupt requested");
    expect(markup).not.toContain("Waiting for the provider to stop.");
    expect(markup).not.toContain("Structured details");
  });

  it("renders context handoffs as from → to model endpoints instead of the summary", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const providerStatuses = [
      {
        instanceId: "codex_personal",
        driver: "codex",
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: {},
        checkedAt: MESSAGE_CREATED_AT,
        models: [{ slug: "gpt-5.6-sol", name: "GPT 5.6 Sol", isCustom: false, capabilities: null }],
        slashCommands: [],
        skills: [],
      },
      {
        instanceId: "claudeAgent",
        driver: "claudeAgent",
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: {},
        checkedAt: MESSAGE_CREATED_AT,
        models: [
          { slug: "claude-fable-5", name: "Claude Fable 5", isCustom: false, capabilities: null },
        ],
        slashCommands: [],
        skills: [],
      },
    ] as never;
    const buildHandoffEntry = (item: Record<string, unknown>) => ({
      id: "handoff-1",
      kind: "event" as const,
      createdAt: MESSAGE_CREATED_AT,
      projectedItem: {
        position: 0,
        visibility: "local",
        sourceThreadId: "thread-1",
        sourceItemId: "handoff-1",
        item: {
          id: "handoff-1",
          threadId: "thread-1",
          runId: "run-2",
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 0,
          status: "completed",
          title: "Provider handoff",
          startedAt: null,
          completedAt: null,
          updatedAt: {},
          type: "handoff",
          contextHandoffId: "handoff-1",
          fromProviderThreadIds: ["provider-thread-1"],
          toProviderThreadId: "provider-thread-2",
          strategy: "full_thread_summary",
          summary: "Full conversation context for provider handoff.",
          ...item,
        },
      } as never,
    });

    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        providerStatuses={providerStatuses}
        timelineEntries={[
          buildHandoffEntry({
            fromProviderInstanceIds: ["codex_personal"],
            toProviderInstanceId: "claudeAgent",
            fromModelSelections: [{ instanceId: "codex_personal", model: "gpt-5.6-sol" }],
            toModel: "claude-fable-5",
          }),
        ]}
      />,
    );

    expect(markup).toContain("Switched model");
    expect(markup).toContain("GPT 5.6 Sol");
    expect(markup).toContain("Claude Fable 5");
    expect(markup).not.toContain("Full conversation context");
    expect(markup).not.toContain("·");

    // Items persisted before models were stamped recover them from the
    // projection runs: the handoff's run is the target, the newest earlier
    // run per source instance is the origin.
    const legacyRuns = [
      {
        id: "run-1",
        ordinal: 1,
        providerInstanceId: "codex_personal",
        modelSelection: { instanceId: "codex_personal", model: "gpt-5.6-sol" },
      },
      {
        id: "run-2",
        ordinal: 2,
        providerInstanceId: "claudeAgent",
        modelSelection: { instanceId: "claudeAgent", model: "claude-fable-5" },
      },
    ] as never;
    const legacyMarkup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        providerStatuses={providerStatuses}
        runs={legacyRuns}
        timelineEntries={[
          buildHandoffEntry({
            fromProviderInstanceIds: ["codex_personal"],
            toProviderInstanceId: "claudeAgent",
          }),
        ]}
      />,
    );

    expect(legacyMarkup).toContain("GPT 5.6 Sol");
    expect(legacyMarkup).toContain("Claude Fable 5");
    expect(legacyMarkup).not.toContain("Full conversation context");

    // Without run data either (e.g. cross-thread items) it falls back to
    // provider names.
    const bareMarkup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        providerStatuses={providerStatuses}
        timelineEntries={[
          buildHandoffEntry({
            fromProviderInstanceIds: ["codex_personal"],
            toProviderInstanceId: "claudeAgent",
          }),
        ]}
      />,
    );

    expect(bareMarkup).toContain("Codex Personal");
    expect(bareMarkup).not.toContain("Full conversation context");
  });

  it("renders created threads as lean rows with inline chat links", async () => {
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "thread-created",
            kind: "event",
            createdAt: MESSAGE_CREATED_AT,
            projectedItem: {
              position: 0,
              visibility: "local",
              sourceThreadId: "thread-1",
              sourceItemId: "thread-created",
              item: {
                id: "thread-created",
                threadId: "thread-1",
                runId: "run-1",
                nodeId: "node-1",
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status: "completed",
                title: "Claude research thread",
                startedAt: null,
                completedAt: null,
                updatedAt: {},
                type: "thread_created",
                targetThreadId: "thread-2",
                targetRunId: "run-2",
                targetProviderInstanceId: "claude-default",
                targetModel: "claude-sonnet-4-6",
              },
            } as never,
          },
        ]}
      />,
    );

    expect(markup).toContain('data-v2-item-type="thread_created"');
    expect(markup).toContain('aria-label="Open Claude research thread"');
    expect(markup).toContain("Claude research thread");
    expect(markup).toContain("Open chat");
    expect(markup).not.toContain("Work Log");
  });

  it("keeps the collapsed summary icon neutral when the group ends in a failure", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-completed",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "work-completed",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Run tests",
              tone: "tool",
              itemType: "command_execution",
              toolLifecycleStatus: "completed",
            },
          },
          {
            id: "entry-failed",
            kind: "work",
            createdAt: "2026-03-17T19:12:29.000Z",
            entry: {
              id: "work-failed",
              createdAt: "2026-03-17T19:12:29.000Z",
              label: "Run lint",
              tone: "tool",
              itemType: "command_execution",
              toolLifecycleStatus: "failed",
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("Ran 2 commands");
    expect(markup).toContain("lucide-terminal");
    expect(markup).not.toContain("lucide-x");
    expect(markup).not.toContain("text-destructive-foreground");
    // The failure stays discoverable for screen readers.
    expect(markup).toContain("tool call failed");
  });

  it("keeps mixed work logs neutral after a later tool call succeeds", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-failed",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "work-failed",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Run search",
              tone: "tool",
              itemType: "command_execution",
              toolLifecycleStatus: "failed",
            },
          },
          {
            id: "entry-info",
            kind: "work",
            createdAt: "2026-03-17T19:12:29.000Z",
            entry: {
              id: "work-info",
              createdAt: "2026-03-17T19:12:29.000Z",
              label: "Status updated",
              tone: "info",
            },
          },
          {
            id: "entry-completed",
            kind: "work",
            createdAt: "2026-03-17T19:12:30.000Z",
            entry: {
              id: "work-completed",
              createdAt: "2026-03-17T19:12:30.000Z",
              label: "Run tests",
              tone: "tool",
              itemType: "command_execution",
              toolLifecycleStatus: "completed",
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("Ran 2 commands and received 1 update");
    expect(markup).not.toContain('aria-label="Hidden work includes a failure"');
  });

  it.each(
    (
      [
        {
          status: "running",
          progress: "Reading src/index.ts",
          result: null,
          preview: "Reading src/index.ts",
        },
        {
          status: "completed",
          progress: "Reading src/index.ts",
          result: "Tests should be isolated.",
          preview: "Tests should be isolated.",
        },
        {
          status: "running",
          progress: "Reading src/index.ts",
          result: "Partial streamed answer",
          preview: "Reading src/index.ts",
        },
        {
          status: "running",
          progress: undefined,
          result: "Streaming answer so far",
          preview: "Streaming answer so far",
        },
        {
          status: "cancelled",
          progress: "Reading src/index.ts",
          result: "Partial output before cancel",
          preview: "Partial output before cancel",
        },
        {
          status: "completed",
          progress: "Audited 12 packages",
          result: "  \n\t  ",
          preview: "Audited 12 packages",
        },
      ] as const
    ).flatMap((scenario) => [1, 2].map((count) => ({ ...scenario, count }))),
  )(
    "shows $count $status subagents with '$preview', grouping only multiple agents",
    async ({ status, progress, result, preview, count }) => {
      activityTestState.expandedRuns = true;
      activityTestState.subagentTooltips = true;
      vi.stubGlobal("HTMLElement", ElementStub);
      window.HTMLElement = ElementStub as typeof HTMLElement;
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.stubGlobal("requestAnimationFrame", () => 0);
      vi.stubGlobal("cancelAnimationFrame", () => {});
      const onOpenThread = vi.fn();
      let renderer: ReactTestRenderer | undefined;
      try {
        await act(() => {
          renderer = create(
            <MessagesTimeline
              {...buildProps()}
              onOpenThread={onOpenThread}
              timelineEntries={Array.from({ length: count }, (_, index) => ({
                id: `subagent-progress-${index}`,
                kind: "event",
                createdAt: MESSAGE_CREATED_AT,
                projectedItem: {
                  position: 0,
                  visibility: "local",
                  sourceThreadId: "thread-1",
                  sourceItemId: "subagent-progress",
                  item: {
                    id: `subagent-progress-${index}`,
                    threadId: "thread-1",
                    runId: "run-1",
                    nodeId: `node-subagent-${index}`,
                    providerThreadId: "provider-thread-1",
                    providerTurnId: "provider-turn-1",
                    nativeItemRef: null,
                    parentItemId: null,
                    ordinal: 1,
                    status,
                    title: "Package audit",
                    startedAt: null,
                    completedAt: null,
                    updatedAt: {},
                    type: "subagent",
                    subagentId: `node-subagent-${index}`,
                    origin: "provider_native",
                    driver: "claudeAgent",
                    providerInstanceId: "claudeAgent",
                    childThreadId: "thread-subagent-1",
                    prompt: "Inspect the package",
                    progress,
                    result,
                  },
                } as never,
              }))}
            />,
          );
        });
        const groupLabel = `${count} subagents`;
        const group = () =>
          renderer!.root.findAll(
            (node) => node.type === "button" && node.props["aria-label"] === groupLabel,
          )[0]!;
        const child = () =>
          renderer!.root.findAll(
            (node) => node.type === "button" && node.props["aria-label"] === "Open Package audit",
          );
        if (count > 1) {
          expect(child()).toHaveLength(0);
          await act(() => group().props.onClick({ nativeEvent: new Event("click") }));
        } else {
          expect(group()).toBeUndefined();
        }
        expect(child()).toHaveLength(count);
        const content = renderer!.root
          .findAll((node) => typeof node.type === "string")
          .flatMap((node) => node.children.filter((child) => typeof child === "string"))
          .join("");
        expect(content).toContain(preview);
        expect(content).not.toContain("Inspect the package");
        if (result?.trim() && result !== preview) expect(content).not.toContain(result);
        if (progress && progress !== preview) expect(content).not.toContain(progress);
        await act(() => child()[0]!.props.onClick());
        expect(onOpenThread).toHaveBeenCalledWith("thread-subagent-1");
        if (count > 1) {
          await act(() => group().props.onClick({ nativeEvent: new Event("click") }));
          expect(child()).toHaveLength(0);
        }
      } finally {
        await act(() => renderer?.unmount());
        vi.stubGlobal("HTMLElement", undefined);
      }
    },
  );

  describe("failed turns", () => {
    const failedRunId = RunId.make("run-failed");
    const failureEntries = (
      createdAt: string,
      message: string,
      failure: {
        readonly class: string;
        readonly code: string;
        readonly retryable: boolean | null;
      } = { class: "validation_error", code: "workspace_preparation_failed", retryable: false },
    ) => {
      const item = {
        id: "workspace-failure",
        threadId: "thread-1",
        runId: failedRunId,
        nodeId: null,
        providerThreadId: "provider-thread-1",
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 3,
        status: "failed",
        title: "Workspace preparation failed",
        startedAt: {},
        completedAt: {},
        updatedAt: {},
        type: "error",
        failure: { ...failure, message },
      } as const;
      return [
        {
          id: item.id,
          kind: "work",
          createdAt,
          entry: {
            id: item.id,
            createdAt,
            runId: failedRunId,
            label: "Workspace preparation failed",
            detail: message,
            tone: "error",
            itemType: "error",
            toolLifecycleStatus: "failed",
            structuredPayload: item,
            projectedItem: {
              position: 0,
              visibility: "local",
              sourceThreadId: "thread-1",
              sourceItemId: item.id,
              item,
            },
          },
        },
      ] as never;
    };
    const failedRun = (createdAt: string) => ({
      runId: failedRunId,
      status: "failed" as const,
      startedAt: createdAt,
      completedAt: createdAt,
    });

    it("keeps the current turn's failure prominent with its retry", () => {
      activityTestState.expanded = false;
      const createdAt = new Date().toISOString();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={failedRun(createdAt)}
          retryableWorkspacePreparationRunIds={new Set([failedRunId])}
          onRetryWorkspacePreparation={() => {}}
          timelineEntries={failureEntries(createdAt, "git worktree add failed: invalid reference")}
        />,
      );
      expect(markup).not.toContain('data-v2-error-history="true"');
      expect(markup).toContain("git worktree add failed: invalid reference");
      expect(markup).toContain("Retry");
    });

    it("shows a resolved thread's failure as a collapsed note without retry", () => {
      activityTestState.expanded = false;
      const createdAt = new Date().toISOString();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          threadSettled
          latestRun={failedRun(createdAt)}
          retryableWorkspacePreparationRunIds={new Set([failedRunId])}
          onRetryWorkspacePreparation={() => {}}
          timelineEntries={failureEntries(createdAt, "git worktree add failed: invalid reference")}
        />,
      );
      expect(markup).toContain('data-v2-error-history="true"');
      expect(markup).toContain("earlier turn");
      expect(markup).toContain('aria-expanded="false"');
      expect(markup).not.toContain("git worktree add failed");
      expect(markup).not.toContain("Retry");
    });

    // October 24, 2026: a Codex relogin failed the latest run, and five hours
    // later the row was a quiet "earlier turn" with no way to continue.
    const codexAuthChanged =
      "Your access token could not be refreshed because you have since logged out or signed in to another account. Please sign in again.";
    const codexAuthFailure = { class: "provider_error", code: "unauthorized", retryable: null };
    const fiveHoursAgo = () => new Date(Date.now() - 5 * 60 * 60_000).toISOString();
    const recovery = (overrides: Record<string, unknown> = {}) => ({
      failureItemId: "workspace-failure",
      continueRunId: failedRunId,
      onContinue: () => {},
      onSwitchModel: () => {},
      ...overrides,
    });

    it("keeps the latest run's old failure current with Continue and Switch model", () => {
      activityTestState.expanded = false;
      const createdAt = fiveHoursAgo();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={failedRun(createdAt)}
          failureRecovery={recovery()}
          timelineEntries={failureEntries(createdAt, codexAuthChanged, codexAuthFailure)}
        />,
      );
      expect(markup).not.toContain('data-v2-error-history="true"');
      expect(markup).not.toContain("earlier turn");
      expect(markup).toContain("signed in to another account");
      expect(markup).toContain("data-failure-recovery");
      expect(markup).toContain(">Continue<");
      expect(markup).toContain("Switch model");
    });

    it("offers only stop-and-continue for a start background work refused", () => {
      activityTestState.expanded = false;
      const createdAt = fiveHoursAgo();
      const refused = {
        class: "provider_error",
        code: "background_work_blocks_change",
        retryable: null,
      };
      const render = (overrides: Record<string, unknown>) =>
        renderToStaticMarkup(
          <MessagesTimeline
            {...buildProps()}
            latestRun={failedRun(createdAt)}
            failureRecovery={recovery({ failureCode: refused.code, ...overrides })}
            timelineEntries={failureEntries(
              createdAt,
              'Claude is still running subagent "Review", and this folder or permission change would end that work.',
              refused,
            )}
          />,
        );
      const running = render({
        backgroundWorkBlock: { onStopAndContinue: () => {}, busy: false },
      });
      expect(running).toContain("Stop background work and continue");
      expect(running).not.toContain(">Continue<");
      expect(running).not.toContain("Switch model");
      // The work ended by itself: Continue is enough, another model never was.
      const ended = render({});
      expect(ended).toContain(">Continue<");
      expect(ended).not.toContain("Stop background work");
      expect(ended).not.toContain("Switch model");
    });

    it("offers Switch model without Continue when the run cannot continue", () => {
      activityTestState.expanded = false;
      const createdAt = fiveHoursAgo();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={failedRun(createdAt)}
          failureRecovery={recovery({ continueRunId: null })}
          timelineEntries={failureEntries(createdAt, codexAuthChanged, codexAuthFailure)}
        />,
      );
      expect(markup).not.toContain(">Continue<");
      expect(markup).toContain("Switch model");
    });

    it("shows a superseded failure as quiet history without recovery", () => {
      activityTestState.expanded = false;
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={{ ...failedRun(MESSAGE_CREATED_AT), runId: RunId.make("run-newer") }}
          failureRecovery={recovery()}
          timelineEntries={failureEntries(MESSAGE_CREATED_AT, "Provider turn failed.")}
        />,
      );
      expect(markup).toContain('data-v2-error-history="true"');
      expect(markup).not.toContain("Provider turn failed.");
      expect(markup).not.toContain("data-failure-recovery");
    });

    it("offers recovery only on the run's root failure", () => {
      activityTestState.expanded = false;
      const createdAt = fiveHoursAgo();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={failedRun(createdAt)}
          failureRecovery={recovery({ failureItemId: "another-root-failure" })}
          timelineEntries={failureEntries(createdAt, codexAuthChanged, codexAuthFailure)}
        />,
      );
      expect(markup).toContain("signed in to another account");
      expect(markup).not.toContain("data-failure-recovery");
    });

    it("ages out a failed item of a run that went on", () => {
      activityTestState.expanded = false;
      const createdAt = fiveHoursAgo();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={{ ...failedRun(createdAt), status: "completed" as const }}
          failureRecovery={recovery()}
          timelineEntries={failureEntries(createdAt, codexAuthChanged, codexAuthFailure)}
        />,
      );
      expect(markup).toContain('data-v2-error-history="true"');
      expect(markup).not.toContain("data-failure-recovery");
    });

    it("keeps a worktree failure on Retry without Switch model", () => {
      activityTestState.expanded = false;
      const createdAt = new Date().toISOString();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={failedRun(createdAt)}
          retryableWorkspacePreparationRunIds={new Set([failedRunId])}
          onRetryWorkspacePreparation={() => {}}
          failureRecovery={recovery()}
          timelineEntries={failureEntries(createdAt, "git worktree add failed: invalid reference")}
        />,
      );
      expect(markup).toContain("Retry");
      expect(markup).not.toContain("Switch model");
      expect(markup).not.toContain(">Continue<");
    });

    it("replaces Switch model with folder repairs when the thread folder is missing", () => {
      activityTestState.expanded = false;
      const createdAt = new Date().toISOString();
      const outcome = async () => ({ ok: true, message: null });
      const workspaceMissing = (code: string) => ({
        threadId: "thread-1",
        failureItemId: "workspace-failure",
        code,
        branch: "fix/design",
        projectFolder: "/repos/specweave",
        onRecreate: outcome,
        onUseProjectFolder: outcome,
        onResolve: outcome,
      });
      const render = (code: string) =>
        renderToStaticMarkup(
          <MessagesTimeline
            {...buildProps()}
            latestRun={failedRun(createdAt)}
            failureRecovery={recovery({ workspaceMissing: workspaceMissing(code) })}
            timelineEntries={failureEntries(
              createdAt,
              "This thread's workspace folder no longer exists or is not a directory: /w/fix-design.",
              { class: "validation_error", code, retryable: false },
            )}
          />,
        );
      const missing = render("workspace_missing");
      expect(missing).toContain("data-workspace-missing-recovery");
      expect(missing).toContain(">Recreate folder from fix/design</button>");
      expect(missing).toContain(">Use the project folder</button>");
      expect(missing).toContain(">Resolve thread</button>");
      expect(missing).not.toContain("Switch model");
      expect(missing).not.toContain(">Continue<");
      const branchMissing = render("workspace_branch_missing");
      expect(branchMissing).not.toContain("Recreate folder");
      expect(branchMissing).toContain(">Use the project folder</button>");
      expect(branchMissing).not.toContain("Switch model");
    });

    it("offers Switch model but not Continue for a full context", () => {
      activityTestState.expanded = false;
      const createdAt = new Date().toISOString();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={failedRun(createdAt)}
          failureRecovery={recovery()}
          timelineEntries={failureEntries(
            createdAt,
            "prompt is too long: 210000 tokens > 200000 maximum",
            codexAuthFailure,
          )}
        />,
      );
      expect(markup).toContain("Switch model");
      expect(markup).not.toContain(">Continue<");
    });

    it("explains a legacy generic failure by its class", () => {
      activityTestState.expanded = false;
      const createdAt = new Date().toISOString();
      const markup = renderToStaticMarkup(
        <MessagesTimeline
          {...buildProps()}
          latestRun={failedRun(createdAt)}
          timelineEntries={failureEntries(createdAt, "Provider turn failed.")}
        />,
      );
      expect(markup).not.toContain("Provider turn failed.");
      expect(markup).toContain("rejected the request for this turn");
    });
  });

  it("renders V2 provider retries in the normal work log", () => {
    activityTestState.expanded = true;
    const retryItem = {
      id: "provider-error",
      threadId: "thread-1",
      runId: "run-1",
      nodeId: null,
      providerThreadId: "provider-thread-1",
      providerTurnId: "provider-turn-1",
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 99,
      status: "running",
      title: "Provider retry",
      startedAt: {},
      completedAt: null,
      updatedAt: {},
      type: "error",
      failure: {
        class: "transport_error",
        message: "The response stream disconnected.",
        code: "responseStreamDisconnected",
        retryable: true,
      },
      retry: {
        attempt: 2,
        maxAttempts: 5,
        retryDelayMs: null,
      },
    } as const;
    const projectedItem = {
      position: 0,
      visibility: "local",
      sourceThreadId: "thread-1",
      sourceItemId: retryItem.id,
      item: retryItem,
    } as const;
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        isWorking
        activeTurnInProgress
        latestRun={{
          runId: RunId.make("run-1"),
          status: "running",
          startedAt: MESSAGE_CREATED_AT,
          completedAt: null,
        }}
        timelineEntries={
          [
            {
              id: "provider-error",
              kind: "work",
              createdAt: MESSAGE_CREATED_AT,
              entry: {
                id: retryItem.id,
                createdAt: MESSAGE_CREATED_AT,
                runId: "run-1",
                label: "Retrying provider (2/5)",
                detail: retryItem.failure.message,
                tone: "info",
                itemType: "error",
                toolLifecycleStatus: "inProgress",
                structuredPayload: retryItem,
                projectedItem,
              },
            },
          ] as never
        }
      />,
    );

    expect(markup).toContain('data-v2-item-type="error"');
    expect(markup).toContain("Retrying provider (2/5)");
    // The failure message stays behind the row's expander.
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('data-v2-event-disclosure="true"');
  });

  it("keeps inherited V2 work provenance on the rendered row", async () => {
    activityTestState.expanded = true;
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const item = {
      id: "command-inherited",
      threadId: "thread-source",
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: {},
      type: "command_execution",
      input: "pwd",
      output: "/workspace",
      exitCode: 0,
    } as const;
    const projectedItem = {
      position: 0,
      visibility: "inherited",
      sourceThreadId: "thread-source",
      sourceItemId: item.id,
      item,
    } as const;
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={
          [
            {
              id: "context-info-entry",
              kind: "work",
              createdAt: MESSAGE_CREATED_AT,
              entry: {
                id: "context-info",
                createdAt: MESSAGE_CREATED_AT,
                label: "Session started",
                tone: "info",
              },
            },
            {
              id: item.id,
              kind: "work",
              createdAt: MESSAGE_CREATED_AT,
              entry: {
                id: item.id,
                createdAt: MESSAGE_CREATED_AT,
                runId: null,
                label: "Ran command",
                command: item.input,
                tone: "tool",
                itemType: item.type,
                toolLifecycleStatus: "completed",
                structuredPayload: item,
                projectedItem,
              },
            },
          ] as never
        }
      />,
    );

    expect(markup).toContain('data-v2-item-type="command_execution"');
    expect(markup).toContain('data-v2-item-visibility="inherited"');
    expect(markup).toContain("Received 1 update and ran 1 command");
  });

  it("renders SpecWithCode MCP dynamic tools with the product logo and pretty name", async () => {
    activityTestState.expanded = true;
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const item = {
      id: "tool-studio-thread-read",
      threadId: "thread-source",
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: {},
      type: "dynamic_tool",
      toolName: "mcp__studio-code__studio_thread_read",
      input: { threadId: "thread-child" },
      output: { messages: [] },
    } as const;
    const projectedItem = {
      position: 0,
      visibility: "local",
      sourceThreadId: "thread-source",
      sourceItemId: item.id,
      item,
    } as const;
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={
          [
            {
              id: "context-info-entry",
              kind: "work",
              createdAt: MESSAGE_CREATED_AT,
              entry: {
                id: "context-info",
                createdAt: MESSAGE_CREATED_AT,
                label: "Session started",
                tone: "info",
              },
            },
            {
              id: item.id,
              kind: "work",
              createdAt: MESSAGE_CREATED_AT,
              entry: {
                id: item.id,
                createdAt: MESSAGE_CREATED_AT,
                runId: null,
                label: item.toolName,
                tone: "tool",
                itemType: item.type,
                toolTitle: item.toolName,
                toolLifecycleStatus: "completed",
                toolData: { input: item.input, output: item.output },
                structuredPayload: item,
                projectedItem,
              },
            },
          ] as never
        }
      />,
    );

    // The Studio wordmark replaces the generic tool icon for Studio MCP calls.
    expect(markup).toContain('aria-label="SpecWithCode"');
    expect(markup).toContain('viewBox="0 0 1024 1024"');
    expect(markup).toContain("Read a SpecWithCode thread");
    expect(markup).not.toContain("mcp__studio-code__studio_thread_read");
  });

  it("formats changed file paths from the workspace root", async () => {
    activityTestState.expanded = true;
    const { MessagesTimeline } = await import("./MessagesTimeline");
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "context-info-entry",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "context-info",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Session started",
              tone: "info",
            },
          },
          {
            id: "entry-1",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "work-1",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Updated files",
              tone: "tool",
              itemType: "file_change",
              toolLifecycleStatus: "completed",
              changedFiles: ["C:/Users/mike/dev-stuff/studio/apps/web/src/session-logic.ts"],
            },
          },
        ]}
        workspaceRoot="C:/Users/mike/dev-stuff/studio"
      />,
    );

    expect(markup).toContain("studio/apps/web/src/session-logic.ts");
    // The exact full path is the row's tooltip, never its visible label.
    expect(markup).toContain(
      'title="C:/Users/mike/dev-stuff/studio/apps/web/src/session-logic.ts"',
    );
    expect(markup.replace(/ title="[^"]*"/g, "")).not.toContain(
      "C:/Users/mike/dev-stuff/studio/apps/web/src/session-logic.ts",
    );
  });

  it("renders review comment contexts as structured cards instead of raw tags", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-1",
            kind: "message",
            createdAt: "2026-03-17T19:12:28.000Z",
            message: {
              id: MessageId.make("message-2"),
              role: "user",
              text: [
                '<review_comment sectionId="turn:2" sectionTitle="Turn 2" filePath="apps/web/src/lib/contextWindow.test.ts" startIndex="3" endIndex="14" rangeLabel="+47 to +58">',
                "Wadduo",
                "```diff",
                "@@ -0,0 +47,2 @@",
                '+  it("keeps valid zero-usage snapshots", () => {',
                "+    expect(snapshot).not.toBeNull();",
                "```",
                "</review_comment>",
              ].join("\n"),
              runId: null,
              createdAt: "2026-03-17T19:12:28.000Z",
              updatedAt: "2026-03-17T19:12:28.000Z",
              streaming: false,
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("contextWindow.test.ts +47 to +58");
    expect(markup).toContain("lucide-message-circle");
    expect(markup).not.toContain(">Review comment<");
    expect(markup).not.toContain("&lt;review_comment");
    expect(markup).not.toContain("&lt;/review_comment&gt;");
  });

  it("renders file review comments as source code instead of diffs", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-1",
            kind: "message",
            createdAt: "2026-03-17T19:12:28.000Z",
            message: {
              id: MessageId.make("message-source-comment"),
              role: "user",
              text: [
                '<review_comment sectionId="file:docs/plan.md" sectionTitle="File comment" filePath="docs/plan.md" startIndex="0" endIndex="1" rangeLabel="L1 to L2">',
                "Clarify this.",
                "```md",
                "# Plan",
                "- Step one",
                "```",
                "</review_comment>",
              ].join("\n"),
              runId: null,
              createdAt: "2026-03-17T19:12:28.000Z",
              updatedAt: "2026-03-17T19:12:28.000Z",
              streaming: false,
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("plan.md L1 to L2");
    expect(markup).not.toContain("review_comment");
    expect(markup).not.toContain('data-testid="file-diff"');
  });

  it("collapses settled tool runs behind a generated summary toggle", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-1",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "work-1",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Ran command",
              command: "vp lint",
              tone: "tool",
              itemType: "command_execution",
              toolLifecycleStatus: "completed",
            },
          },
          {
            id: "entry-2",
            kind: "work",
            createdAt: "2026-03-17T19:12:29.000Z",
            entry: {
              id: "work-2",
              createdAt: "2026-03-17T19:12:29.000Z",
              label: "Ran command",
              command: "vp test run",
              tone: "tool",
              itemType: "command_execution",
              toolLifecycleStatus: "completed",
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("Ran 2 commands");
    expect(markup).toContain('aria-expanded="false"');
    // Entries stay hidden until the toggle expands the group.
    expect(markup).not.toContain("vp lint");
  });

  it("renders a muted failure marker for failed tool lifecycle entries", () => {
    activityTestState.expanded = true;
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-info",
            kind: "work",
            createdAt: "2026-03-17T19:12:27.000Z",
            entry: {
              id: "work-info",
              createdAt: "2026-03-17T19:12:27.000Z",
              label: "Status updated",
              tone: "info",
            },
          },
          {
            id: "entry-1",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "work-1",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Glob",
              tone: "tool",
              toolLifecycleStatus: "failed",
              detail: "No files found",
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("lucide-zap");
    expect(markup).toContain('aria-label="Tool call failed"');
    // Ordinary tool failures render muted, not red.
    expect(markup).not.toContain("text-destructive-foreground");
  });

  it("keeps the red treatment for severe orchestration failures", () => {
    const markup = renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        timelineEntries={[
          {
            id: "entry-info",
            kind: "work",
            createdAt: "2026-03-17T19:12:27.000Z",
            entry: {
              id: "work-info",
              createdAt: "2026-03-17T19:12:27.000Z",
              label: "Status updated",
              tone: "info",
            },
          },
          {
            id: "entry-turn-failed",
            kind: "work",
            createdAt: "2026-03-17T19:12:28.000Z",
            entry: {
              id: "work-turn-failed",
              createdAt: "2026-03-17T19:12:28.000Z",
              label: "Provider turn start failed",
              tone: "error",
              itemType: "error",
              toolLifecycleStatus: "failed",
            },
          },
        ]}
      />,
    );

    expect(markup).toContain("lucide-circle-alert");
    expect(markup).toContain("text-destructive-foreground");
  });

  it.each([
    [
      "**Viewing image first** with *care*, ~~old~~ `code` and [context](https://example.com)",
      "Viewing image first with care, old code and context",
      1,
    ],
    ["first paragraph\n\nsecond paragraph", "first paragraph second paragraph", 0],
    ["- first\n- second", "first second", 0],
    ["first  \nsecond", "first second", 0],
    ["![image description](image.png)", "image description", 0],
    ["![](image.png)", "Thought", 0],
    ["---", "Thought", 0],
  ] as const)(
    "shows plain text for a V2 reasoning preview: %s",
    async (markdown, expected, strongCount) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.stubGlobal("requestAnimationFrame", () => 0);
      vi.stubGlobal("cancelAnimationFrame", () => {});
      activityTestState.expanded = true;
      let renderer: ReactTestRenderer | undefined;
      try {
        await act(() => {
          renderer = create(
            <MessagesTimeline
              {...buildProps()}
              timelineEntries={[
                {
                  id: "reasoning-preview",
                  kind: "work",
                  createdAt: MESSAGE_CREATED_AT,
                  entry: {
                    id: "reasoning-preview",
                    createdAt: MESSAGE_CREATED_AT,
                    label: markdown,
                    detail: markdown,
                    tone: "thinking",
                    itemType: "reasoning",
                    toolLifecycleStatus: "completed",
                  },
                },
              ]}
            />,
          );
        });
        const previewText = () =>
          renderer!.root
            .findAllByType("span")
            .flatMap((node) => node.findAll(() => true))
            .flatMap((node) => node.children)
            .filter((child) => typeof child === "string")
            .join(" ");
        expect(previewText()).toContain(expected);
        expect(renderer!.root.findAllByType("strong")).toHaveLength(0);
        const row = () =>
          renderer!.root.findAll(
            (node) =>
              node.type === "div" &&
              node.props.role === "button" &&
              typeof node.props["aria-expanded"] === "boolean",
          )[0]!;
        await act(() => row().props.onClick());
        expect(renderer!.root.findAllByType("strong")).toHaveLength(strongCount);
        await act(() => row().props.onClick());
        expect(previewText()).toContain(expected);
        expect(renderer!.root.findAllByType("strong")).toHaveLength(0);
      } finally {
        await act(() => renderer?.unmount());
      }
    },
  );

  it("expands and collapses a tool call through its header", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(
          <MessagesTimeline
            {...buildProps()}
            timelineEntries={[
              {
                id: "entry-standalone",
                kind: "work",
                createdAt: MESSAGE_CREATED_AT,
                entry: {
                  id: "work-standalone",
                  createdAt: MESSAGE_CREATED_AT,
                  toolCallId: "call-standalone",
                  label: "Run lint",
                  tone: "tool",
                  itemType: "command_execution",
                  command: "pnpm lint",
                  toolLifecycleStatus: "completed",
                },
              },
            ]}
          />,
        );
      });
      await act(() => renderer!.root.findByProps({ "aria-expanded": false }).props.onClick());
      const expanded = renderer!.root.findAll(
        (node) => node.type === "div" && node.props["aria-expanded"] === true,
      )[0]!;
      expect(expanded).toBeDefined();
      await act(() => expanded.props.onClick());
      expect(
        renderer!.root.findAll(
          (node) => node.type === "div" && node.props["aria-expanded"] === true,
        ),
      ).toHaveLength(0);
    } finally {
      await act(() => renderer?.unmount());
    }
  });
});

describe("MessagesTimeline timeline detail", () => {
  const runId = RunId.make("run-detail-levels");
  const entries = [
    buildUserTimelineEntry("Check the build"),
    {
      id: "assistant-commentary-detail",
      kind: "message" as const,
      createdAt: "2026-03-17T19:12:30.000Z",
      message: {
        id: MessageId.make("assistant-commentary-detail"),
        role: "assistant" as const,
        text: "Running the build first.",
        runId,
        createdAt: "2026-03-17T19:12:30.000Z",
        updatedAt: "2026-03-17T19:12:31.000Z",
        streaming: false,
      },
    },
    {
      id: "build-command-detail",
      kind: "work" as const,
      createdAt: "2026-03-17T19:12:31.500Z",
      entry: {
        id: "build-command-detail",
        createdAt: "2026-03-17T19:12:31.500Z",
        runId,
        label: "Ran command",
        tone: "tool" as const,
        itemType: "command_execution" as const,
        command: "npm run build",
        toolLifecycleStatus: "completed" as const,
      },
    },
    {
      id: "assistant-final-detail",
      kind: "message" as const,
      createdAt: "2026-03-17T19:12:32.000Z",
      message: {
        id: MessageId.make("assistant-final-detail"),
        role: "assistant" as const,
        text: "The build passes.",
        runId,
        createdAt: "2026-03-17T19:12:32.000Z",
        updatedAt: "2026-03-17T19:12:33.000Z",
        streaming: false,
      },
    },
  ];
  // Static markup reads the server snapshot, so mount for the client setting.
  const render = async (
    timelineDetail: "concise" | "normal" | "verbose",
    timelineEntries: Parameters<typeof MessagesTimeline>[0]["timelineEntries"] = entries,
    collapseLongReports = false,
  ) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, timelineDetail });
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(
          <MessagesTimeline
            {...buildProps()}
            collapseLongReports={collapseLongReports}
            timelineEntries={timelineEntries}
          />,
        );
      });
      return JSON.stringify(renderer!.toJSON());
    } finally {
      await act(() => renderer?.unmount());
      __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    }
  };

  it("folds the finished turn in normal and opens it in verbose", async () => {
    const normal = await render("normal");
    expect(normal).toContain("The build passes.");
    expect(normal).not.toContain("Running the build first.");
    const verbose = await render("verbose");
    expect(verbose).toContain("Running the build first.");
    expect(verbose).toContain('"aria-expanded":true');
  });

  it("adds what the turn did to the concise fold label", async () => {
    const concise = await render("concise");
    expect(concise).toContain("Ran 1 command");
    expect(concise).not.toContain("Running the build first.");
    expect(await render("normal")).not.toContain("Ran 1 command");
  });

  it("keeps a finished turn the user closed in verbose closed when the next turn starts", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, timelineDetail: "verbose" });
    const nextRunId = RunId.make("run-detail-next");
    const nextEntries = [
      ...entries,
      {
        id: "next-prompt-detail",
        kind: "message" as const,
        createdAt: "2026-03-17T19:12:59.000Z",
        message: {
          id: MessageId.make("next-prompt-detail"),
          role: "user" as const,
          text: "Now run the tests",
          runId: null,
          createdAt: "2026-03-17T19:12:59.000Z",
          updatedAt: "2026-03-17T19:12:59.000Z",
          streaming: false,
        },
      },
      {
        id: "next-command-detail",
        kind: "work" as const,
        createdAt: "2026-03-17T19:13:00.000Z",
        entry: {
          id: "next-command-detail",
          createdAt: "2026-03-17T19:13:00.000Z",
          runId: nextRunId,
          label: "Ran command",
          tone: "tool" as const,
          itemType: "command_execution" as const,
          command: "npm test",
          toolLifecycleStatus: "inProgress" as const,
        },
      },
    ];
    const props = { ...buildProps(), routeThreadKey: "environment-local:thread-verbose-closed" };
    const finished = {
      runId,
      status: "completed" as const,
      startedAt: "2026-03-17T19:12:29.000Z",
      completedAt: "2026-03-17T19:12:34.000Z",
    };
    const text = () => JSON.stringify(renderer!.toJSON());
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(
          <MessagesTimeline {...props} latestRun={finished} timelineEntries={entries} />,
        );
      });
      expect(text()).toContain("Running the build first.");
      const fold = renderer!.root.find(
        (node) =>
          node.type === "button" &&
          node.props["aria-expanded"] === true &&
          node.findAll((child) =>
            child.children.some((c) => typeof c === "string" && c.startsWith("Worked")),
          ).length > 0,
      );
      await act(() => fold.props.onClick());
      expect(text()).not.toContain("Running the build first.");
      await act(() => {
        renderer!.update(
          <MessagesTimeline
            {...props}
            isWorking
            activeTurnInProgress
            latestRun={{
              runId: nextRunId,
              status: "running",
              startedAt: "2026-03-17T19:12:59.000Z",
              completedAt: null,
            }}
            timelineEntries={nextEntries}
          />,
        );
      });
      expect(text()).not.toContain("Running the build first.");
    } finally {
      await act(() => renderer?.unmount());
      __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    }
  });

  it("opens a group of subagents in verbose", async () => {
    activityTestState.subagentTooltips = true;
    vi.stubGlobal("HTMLElement", ElementStub);
    window.HTMLElement = ElementStub as typeof HTMLElement;
    const subagent = (index: number) => ({
      id: `verbose-subagent-${index}`,
      kind: "event" as const,
      createdAt: MESSAGE_CREATED_AT,
      projectedItem: {
        position: 0,
        visibility: "local",
        sourceThreadId: "thread-1",
        sourceItemId: "verbose-subagent",
        item: {
          id: `verbose-subagent-${index}`,
          threadId: "thread-1",
          runId: "run-1",
          nodeId: `node-verbose-${index}`,
          providerThreadId: "provider-thread-1",
          providerTurnId: "provider-turn-1",
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: "Package audit",
          startedAt: null,
          completedAt: null,
          updatedAt: {},
          type: "subagent",
          subagentId: `node-verbose-${index}`,
          origin: "provider_native",
          driver: "claudeAgent",
          providerInstanceId: "claudeAgent",
          childThreadId: "thread-subagent-1",
          prompt: "Inspect the package",
          progress: "Audited 12 packages",
          result: "Audited 12 packages",
        },
      } as never,
    });
    try {
      const subagents = [subagent(0), subagent(1)];
      expect(await render("normal", subagents)).not.toContain("Open Package audit");
      const verbose = await render("verbose", subagents);
      expect(verbose.match(/Open Package audit/g)).toHaveLength(2);
    } finally {
      vi.stubGlobal("HTMLElement", undefined);
    }
  });

  it("keeps long delegated reports whole in verbose", async () => {
    const report = Array.from({ length: 100 }, (_, i) => `- Finding ${i + 1}`).join("\n");
    const reportEntries = [buildAssistantTimelineEntry(report)];
    expect(await render("normal", reportEntries, true)).toContain('"data-report-artifact":"true"');
    const verbose = await render("verbose", reportEntries, true);
    expect(verbose).toContain("Finding 20");
    expect(verbose).not.toContain('"data-report-artifact"');
    expect(verbose).not.toContain("Show full report");
  });
});

describe("live activity", () => {
  const runId = RunId.make("run-live");
  const turnStart = "2026-10-19T20:11:46.000Z";
  const liveRun = { runId, status: "running" as const, startedAt: turnStart, completedAt: null };
  const workEntry = (
    id: string,
    command: string,
    status: "inProgress" | "completed",
    createdAt: string,
  ) => ({
    id,
    kind: "work" as const,
    createdAt,
    entry: {
      id,
      createdAt,
      runId,
      label: "Run command",
      tone: "tool" as const,
      itemType: "command_execution" as const,
      command,
      toolLifecycleStatus: status,
    },
  });
  const turnItem = (updatedAt: string) =>
    ({
      runId,
      type: "assistant_message",
      status: "completed",
      updatedAt: DateTime.makeUnsafe(updatedAt),
    }) as unknown as NonNullable<Parameters<typeof MessagesTimeline>[0]["recoveryItems"]>[number];
  const render = (overrides: Partial<Parameters<typeof MessagesTimeline>[0]>) =>
    renderToStaticMarkup(
      <MessagesTimeline
        {...buildProps()}
        isWorking
        activeTurnInProgress
        activeTurnStartedAt={turnStart}
        latestRun={liveRun}
        runningRunId={runId}
        timelineEntries={[buildUserTimelineEntry("Check the canonical tags.")]}
        {...overrides}
      />,
    );
  const commands = [
    workEntry("w1", "ls src", "completed", "2026-10-19T20:12:00.000Z"),
    workEntry("w2", "cat page.tsx", "completed", "2026-10-19T20:12:10.000Z"),
    workEntry("w3", "for i in 1 2 3; do curl -s x; done", "inProgress", "2026-10-19T20:12:20.000Z"),
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-19T20:12:50.000Z"));
    return () => vi.useRealTimers();
  });

  it("names the running step, times it, and offers its group with a count", () => {
    const markup = render({
      timelineEntries: [buildUserTimelineEntry("Check the canonical tags."), ...commands],
      recoveryItems: [turnItem("2026-10-19T20:12:45.000Z")],
    });
    expect(markup).toContain('data-tool-group-header="live"');
    expect(markup).toContain("3 calls");
    expect(markup).toContain("show these 3 tool calls");
    expect(markup).toContain('aria-expanded="false"');
    // Timed from the running call's own start (20:12:20), not the turn's.
    expect(markup).toMatch(/data-live-elapsed[^>]*><span class="tabular-nums">30s</);
    expect(markup).not.toContain("data-work-group-content");
  });

  it("opens the group as a bounded list of sibling calls", () => {
    activityTestState.expanded = true;
    const markup = render({
      timelineEntries: [buildUserTimelineEntry("Check the canonical tags."), ...commands],
      recoveryItems: [turnItem("2026-10-19T20:12:45.000Z")],
    });
    expect(markup).toContain("hide these 3 tool calls");
    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toContain("data-work-group-content");
    expect(markup).toContain("ls src");
    expect(markup).toContain("cat page.tsx");
  });

  it("says Thinking only while events keep arriving", () => {
    const fresh = render({ recoveryItems: [turnItem("2026-10-19T20:12:41.000Z")] });
    expect(fresh).toContain("Thinking");
    expect(fresh).not.toContain("No new events");
    expect(fresh).toMatch(/data-live-elapsed[^>]*><span class="tabular-nums">9s</);
    expect(fresh).toContain('data-live-state="fresh"');

    const quiet = render({
      activeTurnStartedAt: "2026-10-19T20:05:00.000Z",
      recoveryItems: [turnItem("2026-10-19T20:09:40.000Z")],
    });
    expect(quiet).toContain("No new events");
    expect(quiet).toContain("for 3m");
    expect(quiet).not.toContain("Thinking");
    expect(quiet).toContain('data-live-state="quiet"');
  });

  it("marks Thinking with the thinking provider's logo, never a brain", () => {
    const withProvider = render({
      recoveryItems: [turnItem("2026-10-19T20:12:41.000Z")],
      runs: [
        {
          id: runId,
          ordinal: 1,
          providerInstanceId: "claude_main",
          modelSelection: { instanceId: "claude_main", model: "claude-opus-5.5" },
        },
      ] as unknown as Parameters<typeof MessagesTimeline>[0]["runs"],
      providerStatuses: [
        { instanceId: "claude_main", driver: "claudeAgent", displayName: "Claude" },
      ] as unknown as Parameters<typeof MessagesTimeline>[0]["providerStatuses"],
    });
    expect(withProvider).toContain("Thinking");
    expect(withProvider).toContain('data-thinking-mark="claudeAgent"');
    expect(withProvider).toContain("thinking-mark-pulse");
    expect(withProvider).not.toContain("lucide-brain");

    const unknown = render({ recoveryItems: [turnItem("2026-10-19T20:12:41.000Z")] });
    expect(unknown).toContain("data-thinking-dots-glyph");
    expect(unknown).not.toContain("lucide-brain");
  });

  it("claims no quiet state from other runs' items", () => {
    const markup = render({
      recoveryItems: [
        {
          ...turnItem("2026-10-19T20:12:49.000Z"),
          runId: RunId.make("older-run"),
        },
      ],
    });
    // This run's items are not loaded: nothing is known, so nothing is claimed.
    expect(markup).not.toContain("No new events");
    expect(markup).not.toContain("data-live-elapsed");
  });

  it("between calls keeps the last call and says the model has the turn, or that it went quiet", () => {
    const finished = [buildUserTimelineEntry("Check the canonical tags."), ...commands.slice(0, 2)];
    const fresh = render({
      timelineEntries: finished,
      recoveryItems: [turnItem("2026-10-19T20:12:44.000Z")],
    });
    expect(fresh).toContain("cat page.tsx");
    expect(fresh).toMatch(/data-live-elapsed[^>]*>Thinking <span class="tabular-nums">6s</);

    const quiet = render({
      activeTurnStartedAt: "2026-10-19T20:05:00.000Z",
      timelineEntries: finished,
      recoveryItems: [turnItem("2026-10-19T20:10:20.000Z")],
    });
    expect(quiet).toContain("No new events for 2m");
    expect(quiet).not.toContain("live-tool-shine");
  });

  it("freezes the live rows while the host is unreachable", () => {
    const markup = render({
      timelineEntries: [buildUserTimelineEntry("Check the canonical tags."), ...commands],
      recoveryItems: [turnItem("2026-10-19T20:12:45.000Z")],
      activeHost: { label: "MacBook M4MAX", connected: false },
    });
    expect(markup).not.toContain("data-live-elapsed");
    expect(markup).not.toContain("live-tool-shine");
    expect(markup).toContain("3 calls");
  });

  it("names the machine and says when its status may be stale", () => {
    const recoveryItems = [turnItem("2026-10-19T20:12:45.000Z")];
    const online = render({
      recoveryItems,
      activeHost: { label: "MacBook M4MAX", connected: true },
    });
    expect(online).toContain("· MacBook M4MAX");
    expect(online).toContain('data-live-dot="fresh"');
    expect(online).not.toContain("status may be stale");

    const offline = render({
      recoveryItems,
      activeHost: { label: "MacBook M4MAX", connected: false },
    });
    expect(offline).toContain("offline, status may be stale");
    expect(offline).toContain('data-live-dot="offline"');
    // A ticking count next to "offline" would still imply progress.
    expect(offline).toContain('data-working-timer="frozen"');
    expect(online).toContain('data-working-timer="live"');
  });

  it("does not pulse before any event of the run has arrived", () => {
    const markup = render({ recoveryItems: [] });
    expect(markup).toContain('data-live-dot="pending"');
    expect(markup).not.toContain("live-dot-pulse");
  });

  it("names a settled group's count and what clicking it does", () => {
    activityTestState.expandedRuns = true;
    const settled = commands.map((entry) => ({
      ...entry,
      entry: { ...entry.entry, toolLifecycleStatus: "completed" as const },
    }));
    const markup = render({
      isWorking: false,
      activeTurnInProgress: false,
      latestRun: { ...liveRun, status: "completed", completedAt: "2026-10-19T20:12:40.000Z" },
      runningRunId: null,
      timelineEntries: [buildUserTimelineEntry("Check the canonical tags."), ...settled],
    });
    expect(markup).toContain('data-tool-group-header="settled"');
    expect(markup).toMatch(/aria-label="[^"]*, show these 3 tool calls"/);
    expect(markup).toContain("3 calls");
  });
});

describe("messages another agent sent (1068)", () => {
  // The shape of the October 25, 2026 screenshot: run-together words, long paths, a disk error.
  const REPORT = `Exactspec /Users/fixture/Projects/atlas/.worktrees/format-clarity-20261023/console-ui/e2e/control-desk-0611.spec.ts:74. OnlyWebKit1440/light retry0failed fullpagescreenshot with exactError: ENOSPC: no space left on device, write; precedingbehavior/overflow/errors assertionsPASS.35passed/1failed. NoE2Especeditjustified. Needownercheck instead for /Users/fixture/Projects/atlas/.worktrees/format-clarity-20261023/console-ui/scripts/ci/e2e-runtime.mjs (postverifiedrestore redundant same-runarchivecleanup+freebytes/inodes evidence). Exactstorageconsumerunproven; don't claimarchivecausedit. RetainedJSON /Volumes/Work/atlas-code/1018-runtime/followup489/layout-diagnosis/playwright-report/control-desk/results.json andoriginalartifactzip. Nosourceedit, no newworkerlaunch, nofreshCI.`;
  const agentEntry = (text: string) => {
    const entry = buildUserTimelineEntry(text);
    return {
      ...entry,
      message: {
        ...entry.message,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
      },
    };
  };
  const render = async (
    timelineDetail: "concise" | "normal" | "verbose",
    timelineEntries: Parameters<typeof MessagesTimeline>[0]["timelineEntries"],
  ) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, timelineDetail });
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(<MessagesTimeline {...buildProps()} timelineEntries={timelineEntries} />);
      });
      return JSON.stringify(renderer!.toJSON());
    } finally {
      await act(() => renderer?.unmount());
      __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    }
  };

  it("folds a long relay without a visible preview in Results only, under its provenance", async () => {
    const markup = await render("concise", [agentEntry(REPORT)]);
    expect(markup).toContain("Message from another agent");
    expect(markup).toContain('"data-worker-message":"folded"');
    expect(markup).not.toContain("control-desk-0611.spec.ts:74.");
    expect(markup).toContain('"hidden":true');
    expect(markup).not.toContain("ENOSPC");
    // The disclosure is the only fold control: no button row under the text.
    expect(markup).toContain("Message from another agent. Show full message, ");
    expect(markup).toContain("Copy original");
    // Not the person's clamp with its fade.
    expect(markup).not.toContain('"data-user-message-collapsed":"true"');
  });

  it("folds a long one as 1043 does in Normal and opens it in Verbose", async () => {
    // Its prose paths are file chips (1583); their icons need the sprite, already in the page here.
    vi.stubGlobal("document", { ...document, getElementById: () => ({}) });
    const normal = await render("normal", [agentEntry(REPORT)]);
    expect(normal).toContain('"data-worker-message":"folded"');
    expect(normal).not.toContain("ENOSPC");
    const verbose = await render("verbose", [agentEntry(REPORT)]);
    expect(verbose).toContain('"data-worker-message":"open"');
    expect(verbose).toContain("ENOSPC: no space left on device");
    expect(verbose).toContain("Show less");
  });

  it("folds a short relay in Results only", async () => {
    const markup = await render("concise", [agentEntry("Done. The PR is green.")]);
    expect(markup).not.toContain("Done. The PR is green.");
    expect(markup).toContain('"data-relayed-message-state":"folded"');
    expect(markup).not.toContain("Show full message");
    expect(markup).not.toContain("data-worker-message");
  });

  it("hides a long code-only preview in Results only", async () => {
    const log = ["```text", ...Array.from({ length: 30 }, (_, i) => `ok gate-${i} 0.${i}s`), "```"];
    const markup = await render("concise", [agentEntry(log.join("\n"))]);
    expect(markup).toContain('"data-worker-message":"folded"');
    expect(markup).toContain('"data-worker-message-clamp":"true"');
    expect(markup).toContain('"hidden":true');
    expect(markup).toContain("Show full message");
    expect(markup).not.toContain('"data-user-message-collapsed":"true"');
  });

  it("opens a folded or clipped one when Find matches its hidden text", async () => {
    // Find scopes by DOM containment, so this one renders into the real jsdom document.
    vi.unstubAllGlobals();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, timelineDetail: "concise" });
    const log = ["```text", ...Array.from({ length: 30 }, (_, i) => `ok gate-${i} 0.${i}s`), "```"];
    log.splice(28, 0, "write failed: ENOSPC");
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(() =>
        root.render(
          <MessagesTimeline
            {...buildProps()}
            timelineEntries={[agentEntry(REPORT), agentEntry(log.join("\n"))]}
          />,
        ),
      );
      const scope = container.querySelector<HTMLElement>("[data-conversation-find-scope]")!;
      const messages = () => [...scope.querySelectorAll("[data-worker-message]")];
      expect(messages().map((m) => m.getAttribute("data-worker-message"))).toEqual([
        "folded",
        "folded",
      ]);
      expect(messages()[1]!.getAttribute("data-worker-message-clamp")).toBe("true");
      await act(async () => setConversationFindState({ query: "ENOSPC", scope }));
      expect(messages().map((m) => m.getAttribute("data-worker-message"))).toEqual([
        "open",
        "open",
      ]);
      expect(messages()[0]!.textContent).toContain("ENOSPC: no space left on device");
    } finally {
      await act(async () => setConversationFindState({ query: "", scope: null }));
      await act(() => root.unmount());
      container.remove();
      __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
      vi.unstubAllGlobals();
    }
  });

  it("keeps the person's own long prompt in its clamp at every level", async () => {
    for (const detail of ["concise", "normal", "verbose"] as const) {
      const markup = await render(detail, [buildUserTimelineEntry(buildLongUserMessageText())]);
      expect(markup).toContain('"data-user-message-collapsed":"true"');
      expect(markup).not.toContain("data-worker-message");
    }
  });
});

describe("empty assistant output", () => {
  it.each(["", "  \n\t"])(
    "does not render message chrome for a settled empty completion: %j",
    async (text) => {
      let renderer!: ReactTestRenderer;
      await act(() => {
        renderer = create(
          <MessagesTimeline
            {...buildProps()}
            timelineEntries={[buildAssistantTimelineEntry(text)]}
          />,
        );
      });
      const markup = JSON.stringify(renderer.toJSON());
      expect(markup).not.toContain('"data-message-role":"assistant"');
      expect(markup).not.toContain("(empty response)");
      await act(() => renderer.unmount());
    },
  );
});

describe("resolved approval rows (1550 AC-09)", () => {
  const runId = RunId.make("run-approval");
  // Verbose opens the finished turn, so the approval row itself renders.
  const approvalRow = async (answeredBy?: { readonly presence: "person" | "code" | "system" }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, timelineDetail: "verbose" });
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(
          <MessagesTimeline
            {...buildProps()}
            timelineEntries={[
              buildUserTimelineEntry("Run it."),
              {
                id: "entry-approval",
                kind: "work",
                createdAt: MESSAGE_CREATED_AT,
                entry: {
                  id: "work-approval",
                  createdAt: MESSAGE_CREATED_AT,
                  runId,
                  label: "Approval requested",
                  tone: "tool",
                  itemType: "approval_request",
                  requestKind: "command",
                  detail: "rm -rf build",
                  structuredPayload: {
                    type: "approval_request",
                    status: "completed",
                    requestKind: "command",
                    ...(answeredBy === undefined ? {} : { answeredBy }),
                  } as never,
                },
              },
            ]}
          />,
        );
      });
      return JSON.stringify(renderer!.toJSON());
    } finally {
      await act(() => renderer?.unmount());
      __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    }
  };

  it("says who answered", async () => {
    const markup = await approvalRow({ presence: "system" });
    expect(markup).toContain("rm -rf build");
    expect(markup).toContain("Accepted automatically (Full access)");
  });

  it("shows no line when the card records no one", async () => {
    const markup = await approvalRow();
    expect(markup).toContain("rm -rf build");
    expect(markup).not.toContain("data-card-answer-line");
  });

  // A dismissed question has no questionAnswer, so no decision card: its work row says who.
  const dismissedQuestionRow = async (answeredBy?: {
    readonly presence: "person" | "code" | "system";
    readonly machineLabel?: string;
  }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, timelineDetail: "verbose" });
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(() => {
        renderer = create(
          <MessagesTimeline
            {...buildProps()}
            timelineEntries={[
              buildUserTimelineEntry("Ask me."),
              {
                id: "entry-question",
                kind: "work",
                createdAt: MESSAGE_CREATED_AT,
                entry: {
                  id: "work-question",
                  createdAt: MESSAGE_CREATED_AT,
                  runId,
                  label: "Input requested",
                  tone: "info",
                  itemType: "user_input_request",
                  structuredPayload: {
                    type: "user_input_request",
                    status: "cancelled",
                    questions: [],
                    ...(answeredBy === undefined ? {} : { answeredBy }),
                  } as never,
                },
              },
            ]}
          />,
        );
      });
      return JSON.stringify(renderer!.toJSON());
    } finally {
      await act(() => renderer?.unmount());
      __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    }
  };

  it("says who dismissed a question", async () => {
    const markup = await dismissedQuestionRow({ presence: "person", machineLabel: "Desk" });
    expect(markup).toContain("Input requested");
    expect(markup).toContain("Answered by you on Desk");
  });

  it("shows no line on a dismissed question that records no one", async () => {
    const markup = await dismissedQuestionRow();
    expect(markup).toContain("Input requested");
    expect(markup).not.toContain("data-card-answer-line");
  });
});
