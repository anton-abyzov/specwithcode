// @vitest-environment jsdom

import vectors from "../../../../packages/shared/test-fixtures/markdown-charts.json?raw";
import { EnvironmentId, type AuthEnvironmentScope } from "@specweave-studio/contracts";
import { type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../hooks/useTheme", () => ({ useTheme: () => ({ resolvedTheme: "dark" }) }));
vi.mock("../hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../hooks/useSettings")>();
  const settings = { ...actual.getClientSettings(), timestampFormat: "24-hour" as const };
  return {
    ...actual,
    useClientSettings: (select?: (value: typeof settings) => unknown) =>
      select ? select(settings) : settings,
  };
});
vi.mock("./ui/tooltip", async () => {
  const { cloneElement, isValidElement } = await import("react");
  return {
    Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
    TooltipTrigger({
      render,
      children,
    }: ComponentProps<typeof import("./ui/tooltip").TooltipTrigger>) {
      if (!isValidElement(render)) return <>{children}</>;
      return children === undefined ? render : cloneElement(render, undefined, children);
    },
    TooltipPopup: () => null,
  };
});
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => vi.fn() }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../state/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/session")>();
  const { AuthStandardClientScopes } = await import("@specweave-studio/contracts");
  const grantedScopes = new Set<AuthEnvironmentScope>(AuthStandardClientScopes);
  const hasScope = (environmentId: EnvironmentId | null, scope: AuthEnvironmentScope) =>
    environmentId !== null && grantedScopes.has(scope);
  return {
    ...actual,
    useEnvironmentScope: hasScope,
    readEnvironmentScope: hasScope,
    usePreparedConnection: () => ({ _tag: "Loading" }),
  };
});
vi.mock("../state/entities", () => ({
  readThreadShell: () => null,
  useProjects: () => [],
  useServerConfigs: () => new Map(),
}));
vi.mock("./StudioThreadLink", () => ({
  StudioThreadLink: (props: {
    environmentId: string | null;
    candidates: readonly string[];
    label: string;
  }) => (
    <button
      data-thread-target={props.candidates[0]}
      data-thread-candidates={props.candidates.join(" ")}
      data-environment={props.environmentId ?? ""}
    >
      {props.label}
    </button>
  ),
}));
vi.mock("../remoteOpen", () => ({
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }),
}));
vi.mock("../editorPreferences", () => ({
  useOpenInPreferredEditor: () => vi.fn(),
  usePreferredEditor: () => [null, vi.fn()],
}));
vi.mock("~/lib/openPullRequestLink", () => ({
  findProjectOnChangeRequestHost: () => undefined,
  parseChangeRequestUrl: () => null,
  resolvePullRequestPreviewTarget: () => null,
  useOpenChangeRequestLink: () => vi.fn(),
}));

import ChatMarkdown from "./ChatMarkdown";
import { markdownTableCopyText } from "./MarkdownTable";
import { serializeRenderedMarkdownFragment } from "../markdown-clipboard";
import { formatDisplayDate } from "../lib/displayDates";
import { findTextRanges } from "./chat/reportOutline";
import { collectFindRanges } from "./find/conversationFind.logic";

function renderOutput(text: string, formatDates = true) {
  return new DOMParser().parseFromString(
    renderToStaticMarkup(<ChatMarkdown cwd="/tmp/project" text={text} formatDates={formatDates} />),
    "text/html",
  );
}

describe("human-readable structured chat output", () => {
  it("formats dates in prose, lists and aligned table cells without changing their source", () => {
    const value = "2026-10-18T03:58:37.000Z";
    const document = renderOutput(
      `Reset: ${value}.\n\n98. ${value}\n99. **2026-10-13**\n\n| Date | Count |\n| :--- | ---: |\n| ${value} | 12,345 |`,
    );
    expect(document.querySelectorAll("time")).toHaveLength(4);
    expect(document.querySelector("time")?.textContent).toBe(formatDisplayDate(value, "24-hour"));
    expect(document.querySelector("time")?.getAttribute("datetime")).toBe(value);
    expect(document.querySelector("ol")?.getAttribute("start")).toBe("98");
    expect(document.querySelectorAll("li")).toHaveLength(2);
    const time = document.querySelector("time")!;
    const copied = document.createElement("div");
    copied.append(time.cloneNode(true));
    expect(serializeRenderedMarkdownFragment(copied)).toBe(value);
    const table = document.querySelector("table")!;
    expect(markdownTableCopyText(table, "markdown")).toContain(`| ${value} | 12,345 |`);
    expect(markdownTableCopyText(table, "csv")).toContain(`${value},"12,345"`);
    expect(table.querySelector("time")?.textContent).toBe(formatDisplayDate(value, "24-hour"));
  });

  it("boxes each word of a table's inline code, still finds and copies it as written", () => {
    const command = "node node_modules/vite-plus/bin/vp test run";
    const document = renderOutput(
      `\`sw-grill-me\` outside\n\n| Check | Command |\n| --- | --- |\n| Tests | \`${command}\` |`,
    );
    const words = [...document.querySelectorAll("td code .chat-markdown-code-word")];
    expect(words.map((word) => word.textContent)).toEqual([
      "node",
      "node_modules/vite-plus/bin/vp",
      "test",
      "run",
    ]);
    expect(document.querySelector("td code")?.textContent).toBe(command);
    expect(document.querySelector("p code")?.innerHTML).toBe("sw-grill-me");
    // The cell's box is inline markup, so a selection across cells copies as before.
    const row = document.querySelector<HTMLTableRowElement>("tbody tr")!;
    expect([...row.cells].map((cell) => cell.firstElementChild?.tagName)).toEqual(["SPAN", "SPAN"]);
    const selected = document.createElement("div");
    selected.append(...[...row.cells].map((cell) => cell.cloneNode(true)));
    expect(serializeRenderedMarkdownFragment(selected)).toBe(`Tests\`${command}\``);
    const table = document.querySelector("table")!;
    expect(markdownTableCopyText(table, "markdown")).toContain(`| Tests | \`${command}\` |`);
    expect(markdownTableCopyText(table, "csv")).toContain(`Tests,${command}`);
    // A phrase across the boxes is one match, in the report reader and in chat.
    expect(findTextRanges(document.body, "vp test").map((range) => range.toString())).toEqual([
      "vp test",
    ]);
    expect(collectFindRanges(document.body, "bin/vp test run").ranges).toHaveLength(1);
  });

  it("preserves an authored row header scope", () => {
    const document = renderOutput(
      '<table><tbody><tr><th scope="row">Date</th><td>Value</td></tr></tbody></table>',
    );
    expect(document.querySelector("th")?.scope).toBe("row");
  });

  it("keeps default user-authored and file-preview text exact", () => {
    const document = renderOutput("The identifier is 2026-10-13.", false);
    expect(document.querySelector("time")).toBeNull();
    expect(document.body.textContent).toContain("The identifier is 2026-10-13.");
  });

  it("preserves link labels, code, HTML, URLs and file paths", () => {
    const document = renderOutput(
      "`2026-10-13` [2026-10-13](https://example.com/2026-10-13)\n\n<span>2026-10-13</span>\n\n/tmp/2026-10-13.csv https://example.com/2026-10-13",
    );
    expect(document.querySelector("time")).toBeNull();
    expect(document.querySelector("code")?.textContent).toBe("2026-10-13");
    expect(document.querySelector("a")?.getAttribute("href")).toBe(
      "https://example.com/2026-10-13",
    );
  });
});

describe("portable chart fences", () => {
  it("renders the prompt example with amounts, percentages and the original source controls", () => {
    const doc = renderOutput("```chart\nstack | Storage | GB\nUsed | 80\nFree | 20\n```");
    const chart = doc.querySelector("figure");
    expect(chart?.textContent).toContain("Storage");
    expect(chart?.textContent).toContain("100 GB");
    expect(chart?.textContent).toContain("80 GB");
    expect(chart?.textContent).toContain("20%");
    expect(doc.querySelector('[aria-label="Show raw"]')).not.toBeNull();
    expect(doc.querySelector('[aria-label*="Copy"]')).not.toBeNull();
  });

  it("preserves a saved report's chart and apportions rounding without changing the values", async () => {
    const { MarkdownDocumentView } = await import("./chat/ReportReader");
    const text = "# Space\n\n" + "```chart\nstack | Pool | GB\nA | 1\nB | 1\nC | 1\n```";
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(
        <MarkdownDocumentView
          text={text}
          renderMarkdown={(body) => <ChatMarkdown cwd="/example" text={body} />}
        />,
      ),
      "text/html",
    );
    const chart = doc.querySelector("[data-markdown-body] figure");
    expect(chart?.textContent).toContain("3 GB");
    const format = new Intl.NumberFormat();
    expect(chart?.textContent).toContain(format.format(33.4) + "%");
    expect(chart?.textContent?.split(format.format(33.3) + "%")).toHaveLength(3);
  });

  it("recognizes mixed-case chart fences only once closed, like both phone readers", () => {
    const open =
      "```Chart\nstack | Traffic | requests/sec (p99)\nProduction gateway | 12500\nStaging gateway | 2500";
    expect(renderOutput(open).querySelector("figure")).toBeNull();
    expect(renderOutput(open + "\n```").querySelector("figure")?.textContent).toContain(
      "Production gateway",
    );
  });

  it("keeps unfinished, malformed, and ordinary data as written", () => {
    for (const text of [
      "```chart\nstack | A | GB\nx | 1\ny | 2",
      "```chart\nstack | A | GB\nx | 1\ny | oops\n```",
      "| Name | Size |\n| --- | --- |\n| A | 1 |\n| B | 2 |",
    ])
      expect(renderOutput(text).querySelector("figure")).toBeNull();
  });

  it("keeps labels inert, accounts for tiny slices and distinguishes independent rates", () => {
    const doc = renderOutput(
      "```chart\nstack | <img src=x> | GB\nTiny | 0.001\nData | 99.999\n```",
    );
    expect(doc.querySelector("img")).toBeNull();
    const format = new Intl.NumberFormat();
    expect(doc.querySelector("figure")?.textContent).toContain("<" + format.format(0.1) + "%");
    expect(doc.querySelector("figure")?.textContent).toContain(">" + format.format(99.9) + "%");
    const rates = renderOutput("```chart\nbars | Coverage | %\nA | 36\nB | 9\n```");
    expect(rates.querySelector("figure")?.textContent).toContain("36%");
    expect(rates.querySelector("figure")?.textContent).not.toContain("80%");
  });

  it("uses the same geometry and fallback as both native readers", () => {
    const cases = JSON.parse(vectors) as Array<{ source: string; widths: number[] }>;
    for (const { source, widths } of cases) {
      const doc = renderOutput("```chart\n" + source + "\n```");
      const segments = doc.querySelectorAll<HTMLElement>("[data-chart-segment]");
      expect(segments.length, source).toBe(widths.length);
      widths.forEach((width, i) =>
        expect(parseFloat(segments[i]!.style.width)).toBeCloseTo(width * 100, 6),
      );
    }
  });
});
