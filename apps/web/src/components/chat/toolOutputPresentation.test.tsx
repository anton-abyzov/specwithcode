// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkLogPresentationEntry } from "@specweave-studio/client-runtime/work-log/presentation";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem } from "@specweave-studio/contracts";
import { withVisibleControlCharacters } from "@specweave-studio/client-runtime/work-log/command-label";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  ToolCodePanel,
  toolActivitySummary,
  toolExecutionInput,
  toolPresentationBlocks,
} from "./toolOutputPresentation";
import { V2ItemInspector } from "./V2ItemInspector";

vi.mock("../../hooks/useTheme", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("./HighlightedTokens", () => ({
  HighlightedTokens: ({ code, language }: { code: string; language: string }) => (
    <span data-highlight-language={language}>{code}</span>
  ),
}));
vi.mock("../../state/queries", () => ({
  useTurnItemDetail: () => ({ data: undefined, isPending: false, error: null }),
  fetchTurnItemDetail: vi.fn(),
}));
vi.mock("../DiffWorkerPoolProvider", () => ({
  DiffWorkerPoolProvider: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("@pierre/diffs/react", () => ({ FileDiff: () => null }));
vi.mock("../../state/v2ItemSupport", () => ({ useV2ItemSupport: () => ({}) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = (overrides: Partial<WorkLogPresentationEntry> = {}): WorkLogPresentationEntry => ({
  id: "tool-1",
  createdAt: "2026-10-08T15:00:00Z",
  label: "Exec",
  tone: "tool",
  ...overrides,
});

let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function mount(children: ReactNode) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(children);
  });
  return container;
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.restoreAllMocks();
});

describe("execution summaries and structured output", () => {
  it("names a shell action and counts lines without flattening its body into the row", () => {
    const shell = "python3 - <<'PY'\nimport pathlib\n    print('result')\nPY\n";
    const work = entry({ command: shell });
    expect(toolActivitySummary(work, "Exec")).toBe("Ran · python3 - <<'PY' · 4 lines");
    expect(toolExecutionInput(work)).toEqual({
      label: "Command",
      text: shell,
      language: "shellscript",
    });
  });
  it("recognizes Codex exec cmd and code inputs and retains metadata separately", () => {
    const work = entry({
      toolTitle: "functions.exec_command",
      toolData: { input: { cmd: "git status\nrg files", workdir: "/scratch" } },
    });
    expect(toolActivitySummary(work, "Exec")).toBe("Ran · git status · 2 lines");
    expect(toolPresentationBlocks(work, undefined, "Exec", null)).toEqual([
      { label: "Command", text: "git status\nrg files", language: "shellscript" },
      { label: "Input", text: '{\n  "workdir": "/scratch"\n}', language: "json" },
    ]);
    const code = entry({
      toolTitle: "functions.exec",
      toolData: {
        input: { code: "const result = await tools.read();\ntext(result);", title: "Read quota" },
      },
    });
    expect(toolActivitySummary(code, "Exec")).toBe("Ran script · Read quota · 2 lines");
    expect(toolExecutionInput(code)?.language).toBe("javascript");
  });
  it.each(["Get-Content package.json | Select-String version"])(
    "preserves PowerShell highlighting for native and dynamic commands: %s",
    (command) => {
      for (const work of [
        entry({ command }),
        entry({ toolTitle: "functions.exec_command", toolData: { input: { cmd: command } } }),
      ]) {
        expect(toolExecutionInput(work)).toEqual({
          label: "Command",
          text: command,
          language: "powershell",
        });
      }
    },
  );
  it("does not treat arbitrary tools' code fields as executable scripts", () => {
    const work = entry({
      toolTitle: "http.get",
      toolData: { input: { code: "200", cmd: "example" } },
    });
    expect(toolExecutionInput(work)).toBeNull();
    expect(toolActivitySummary(work, "Fetch result")).toBe("Fetch result");
  });
  it("renders provider HTML as selectable text, never live markup", () => {
    const html = renderToStaticMarkup(
      <ToolCodePanel label="Output" text={'<img src=x onerror="alert(1)">\n  indented'} />,
    );
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
    expect(html).toContain("<pre");
    expect(html).toContain("<code");
    expect(html).toContain('aria-label="Copy output"');
  });
});

describe("tool output controls", () => {
  it.each([undefined, "powershell"] as const)(
    "shows control characters with %s highlighting while copying original bytes",
    async (language) => {
      const value = '\n\tWrite-Output "\u001b[31mred\u001b[0m\u0007\u007f"\r\n';
      const copy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: copy },
      });
      const element = await mount(
        <ToolCodePanel label="Command" text={value} {...(language ? { language } : {})} />,
      );
      expect(element.querySelector("code")?.textContent).toBe(
        '\n\tWrite-Output "␛[31mred␛[0m␇␡"\r\n',
      );
      await act(async () => {
        element.querySelector<HTMLButtonElement>('[aria-label="Copy command"]')!.click();
      });
      expect(copy).toHaveBeenCalledWith(value);
    },
  );
});

describe("terminal output and paging", () => {
  const stubClipboard = () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    return copy;
  };
  it("shows output as the terminal drew it, Raw shows every byte, and Copy keeps the bytes", async () => {
    const value = "\u001b[32mPASS\u001b[0m src/app.test.ts\r\nprogress 10%\rprogress 100%\n";
    const copy = stubClipboard();
    const element = await mount(<ToolCodePanel label="Output" text={value} terminal />);
    const code = () => element.querySelector("code")!.textContent;
    expect(code()).toBe("PASS src/app.test.ts\nprogress 100%\n");
    const raw = element.querySelector<HTMLButtonElement>('[aria-label="Show raw output"]')!;
    await act(async () => raw.click());
    expect(raw.getAttribute("aria-pressed")).toBe("true");
    expect(code()).toBe(withVisibleControlCharacters(value));
    await act(async () => {
      element.querySelector<HTMLButtonElement>('[aria-label="Copy output"]')!.click();
    });
    expect(copy).toHaveBeenCalledWith(value);
  });
  it("strips escapes from a read file but keeps its line endings, with Raw for the bytes", async () => {
    const value = "\u001b[32mexport const a = 1;\u001b[0m\r\nexport const b = 2;\r\n";
    const copy = stubClipboard();
    const element = await mount(
      <ToolCodePanel label="Output" text={value} context={{ filePath: "src/a.ts" }} terminal />,
    );
    const code = () => element.querySelector("code")!.textContent;
    expect(code()).toBe("export const a = 1;\r\nexport const b = 2;\r\n");
    const raw = element.querySelector<HTMLButtonElement>('[aria-label="Show raw output"]')!;
    await act(async () => raw.click());
    expect(code()).toBe(withVisibleControlCharacters(value));
    await act(async () => {
      element.querySelector<HTMLButtonElement>('[aria-label="Copy output"]')!.click();
    });
    expect(copy).toHaveBeenCalledWith(value);
    await act(async () =>
      root!.render(
        <ToolCodePanel label="Output" text={value} context={{ language: "ts" }} terminal />,
      ),
    );
    expect(element.querySelector('[aria-label="Show raw output"]')).not.toBeNull();
    await act(async () =>
      root!.render(
        <ToolCodePanel
          label="Output"
          text={"a\r\nb\r\n"}
          context={{ filePath: "src/a.txt" }}
          terminal
        />,
      ),
    );
    expect(element.querySelector('[aria-label="Show raw output"]')).toBeNull();
    expect(code()).toBe("a\r\nb\r\n");
  });
});

describe("projected tool inspector", () => {
  const inspect = (item: unknown) =>
    renderToStaticMarkup(
      <V2ItemInspector
        environmentId={"fixture" as EnvironmentId}
        projectedItem={
          {
            item,
            sourceThreadId: "thread-1",
            sourceItemId: "item-1",
          } as OrchestrationV2ProjectedTurnItem
        }
        onOpenThread={() => undefined}
        onOpenTurnDiff={() => undefined}
      />,
    );
  it.each(["command_execution", "dynamic_tool"])(
    "uses PowerShell highlighting in a projected %s inspector",
    (type) => {
      const command = "Get-Content package.json | Select-String version";
      const markup = inspect({
        type,
        status: "completed",
        ...(type === "command_execution"
          ? { input: command, output: "ready" }
          : { toolName: "functions.exec_command", input: { cmd: command }, output: "ready" }),
      });
      expect(markup).toContain('data-highlight-language="powershell"');
      expect(markup).toContain(command);
    },
  );
});

describe("source output context", () => {
  it("plumbs projected source metadata and preserves raw JSON copy", async () => {
    const value = '{\r\n\t"ready":true\r\n}\r\n';
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    const element = await mount(
      <V2ItemInspector
        environmentId={"fixture" as EnvironmentId}
        projectedItem={
          {
            item: {
              type: "dynamic_tool",
              status: "completed",
              toolName: "read_file",
              input: { path: "config.json" },
              output: [{ type: "text", text: value }],
            },
            sourceThreadId: "thread-1",
            sourceItemId: "item-1",
          } as unknown as OrchestrationV2ProjectedTurnItem
        }
        onOpenThread={() => undefined}
        onOpenTurnDiff={() => undefined}
      />,
    );
    expect(
      element.querySelector('[data-tool-code-panel="output"]')?.getAttribute("data-language"),
    ).toBe("json");
    expect(element.querySelector('[data-tool-code-panel="output"] code')?.textContent).toBe(value);
    await act(async () =>
      element.querySelector<HTMLButtonElement>('[aria-label="Copy output"]')!.click(),
    );
    expect(copy).toHaveBeenCalledWith(value);
  });

  it("colors trusted TSX and keeps search output plain even when it looks like JSON", async () => {
    const source = "export const View = () => <main>Hello</main>;\r\n";
    const element = await mount(
      <ToolCodePanel label="Output" text={source} context={{ command: "cat src/View.tsx" }} />,
    );
    expect(
      element.querySelector("[data-highlight-language]")?.getAttribute("data-highlight-language"),
    ).toBe("tsx");
    expect(element.querySelector("code")?.textContent).toBe(source);
    await act(async () =>
      root!.render(
        <ToolCodePanel label="Output" text="{}" context={{ command: "rg x file.json" }} />,
      ),
    );
    expect(element.querySelector("[data-highlight-language]")).toBeNull();
  });
  it("uses current streamed bytes and skips tokenization beyond the bound", async () => {
    const element = await mount(
      <ToolCodePanel
        label="Output"
        text="export const View ="
        context={{ filePath: "View.tsx", streaming: true }}
      />,
    );
    const current = "export const View = () => <div />;\r\n";
    await act(async () =>
      root!.render(
        <ToolCodePanel
          label="Output"
          text={current}
          context={{ filePath: "View.tsx", streaming: true }}
        />,
      ),
    );
    expect(element.querySelector("code")?.textContent).toBe(current);
    const large = "x".repeat(1024 * 1024);
    await act(async () =>
      root!.render(<ToolCodePanel label="Output" text={large} language="tsx" />),
    );
    expect(element.querySelector("[data-highlight-language]")).toBeNull();
    expect(element.querySelector("code")?.textContent).toBe(large);
  });
});
