// The skills a thread used (increment 1781), on synthetic data: the header's
// Skills menu, its empty state, a timeline skill row with its version tag and
// the board's skills line. Query:
//   ?scene=activity|imported|menu|empty|timeline|board&theme=light|dark
// verify.mjs opens the menu, asserts the text and screenshots each scene.
import { ThreadId, type ThreadActivity, type ThreadSkillUse } from "@specweave-studio/contracts";
import { FileTextIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { SkillsUsedMenuView, type SkillsUsedState } from "../../src/components/chat/SkillsUsedMenu";
import { SkillUseVersionTag } from "../../src/components/chat/SkillUseVersionTag";
import { WorkLogRow } from "../../src/components/chat/WorkLog";
import { BoardIncrementSkillsView } from "../../src/components/studio/board/BoardIncrementSkills";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const scene = params.get("scene") ?? "menu";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const PROVIDERS: Record<string, string> = {
  claudeAgent: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  acpRegistry_gemini_cli: "Gemini CLI",
};
const providerName = (provider: string) => PROVIDERS[provider] ?? provider;

function use(overrides: Partial<ThreadSkillUse>): ThreadSkillUse {
  return {
    name: "sw-review",
    key: "sw-review",
    kind: "skill_tool",
    certain: true,
    version: "3.1.1",
    digest: "a1b2c3d4e5f6a7b8c9d0",
    path: null,
    versionRecorded: true,
    count: 1,
    lastUsedAt: ago(30),
    provider: "claudeAgent",
    usedBy: "thread",
    sourceThreadId: ThreadId.make("thread-root"),
    sourceTitle: null,
    ...overrides,
  } as ThreadSkillUse;
}

const USES: ReadonlyArray<ThreadSkillUse> = [
  use({ count: 3, lastUsedAt: ago(120) }),
  use({
    version: "3.2.0",
    digest: "4f9c2e7a10b3d5e6",
    count: 2,
    lastUsedAt: ago(20),
    usedBy: "worker",
    sourceThreadId: ThreadId.make("thread-review"),
    sourceTitle: "Review the settings change",
  }),
  use({
    name: "notes-helper",
    key: "notes-helper",
    version: null,
    digest: null,
    versionRecorded: false,
    lastUsedAt: ago(26 * 60),
    provider: "codex",
    usedBy: "subagent",
    sourceThreadId: ThreadId.make("thread-explore"),
    sourceTitle: "Explore the tests",
  }),
  use({
    name: "plan-writer",
    key: "plan-writer",
    kind: "activate_skill",
    version: null,
    digest: "77e01d9c3a2b",
    lastUsedAt: ago(5 * 60),
    provider: "acpRegistry_gemini_cli",
    usedBy: "worker",
    sourceThreadId: ThreadId.make("thread-plan"),
    sourceTitle: "Draft the plan",
  }),
  use({
    name: "docs-style",
    key: "docs-style",
    kind: "skill_file_read",
    certain: false,
    version: "1.4.0",
    digest: "0c4d5e6f7a8b",
    lastUsedAt: ago(3 * 60),
    provider: "codex",
    path: "/work/project/.agents/skills/docs-style/SKILL.md",
  }),
];

const activity: ThreadActivity = {
  complete: true,
  sources: [
    {
      threadId: ThreadId.make("thread-root"),
      role: "implementation",
      history: "complete",
      models: [
        {
          model: "gpt-6.3-astra",
          provider: "codex",
          family: "openai",
          runs: 8,
          fallbackRuns: 0,
          nativeTasks: 0,
        },
        {
          model: "claude-fable-5-2",
          provider: "claudeAgent",
          family: "claude",
          runs: 1,
          fallbackRuns: 1,
          nativeTasks: 0,
        },
      ],
    },
    {
      threadId: ThreadId.make("thread-review"),
      role: "review",
      history: "complete",
      models: [
        {
          model: "gemini-4-neon",
          provider: "antigravity",
          family: "google",
          runs: 2,
          fallbackRuns: 0,
          nativeTasks: 0,
        },
      ],
    },
  ],
};

function HeaderMenu(props: { readonly state: SkillsUsedState }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex h-12 items-center gap-2 border-border border-b px-4">
      <h2 className="min-w-0 flex-1 truncate font-medium text-foreground text-sm">
        Add a settings page
      </h2>
      <SkillsUsedMenuView
        state={props.state}
        open={open}
        onOpenChange={setOpen}
        onRetry={() => {}}
        now={NOW}
        providerName={providerName}
      />
    </div>
  );
}

function Timeline() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-0.5 p-6">
      <WorkLogRow
        icon={<SparklesIcon aria-hidden className="size-4 text-icon-muted" />}
        label={<span className="truncate text-secondary-label text-sm">Skill sw-review</span>}
        trailing={
          <>
            <SkillUseVersionTag
              item={{
                type: "dynamic_tool",
                skillUse: {
                  name: "sw-review",
                  kind: "skill_tool",
                  path: null,
                  version: "3.1.1",
                  digest: "a1b2c3d4e5f6",
                },
              }}
            />
            <span className="text-muted-foreground text-xs">11:58</span>
          </>
        }
      />
      <WorkLogRow
        icon={<SparklesIcon aria-hidden className="size-4 text-icon-muted" />}
        label={<span className="truncate text-secondary-label text-sm">Activated plan-writer</span>}
        trailing={
          <>
            <SkillUseVersionTag
              item={{
                type: "dynamic_tool",
                skillUse: {
                  name: "plan-writer",
                  kind: "activate_skill",
                  path: null,
                  version: null,
                  digest: "77e01d9c3a2b",
                },
              }}
            />
            <span className="text-muted-foreground text-xs">11:59</span>
          </>
        }
      />
      <WorkLogRow
        icon={<FileTextIcon aria-hidden className="size-4 text-icon-muted" />}
        label={<span className="truncate text-secondary-label text-sm">Read src/settings.ts</span>}
        trailing={<span className="text-muted-foreground text-xs">12:00</span>}
      />
    </div>
  );
}

function Board() {
  // Two board threads: the review worker is also on the board, so its uses repeat.
  const boardUses = [
    ...USES,
    use({
      version: "3.2.0",
      digest: "4f9c2e7a10b3d5e6",
      sourceThreadId: ThreadId.make("thread-review"),
    }),
  ];
  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex max-w-xl flex-col gap-1">
        <p className="font-semibold text-foreground text-sm">0042 Settings page</p>
        <BoardIncrementSkillsView state={{ status: "ready", uses: boardUses }} />
      </div>
      <div className="flex max-w-xl flex-col gap-1">
        <p className="font-semibold text-foreground text-sm">0043 Empty increment</p>
        <BoardIncrementSkillsView state={{ status: "ready", uses: [] }} />
      </div>
    </div>
  );
}

function App() {
  if (scene === "timeline") return <Timeline />;
  if (scene === "board") return <Board />;
  if (scene === "activity")
    return (
      <HeaderMenu
        state={{
          status: "ready",
          uses: [
            { ...USES[0]!, name: "sw-do", key: "sw-do", count: 1, provider: "codex" },
            { ...USES[1]!, name: "check-diff", key: "check-diff", provider: "antigravity" },
          ],
          complete: true,
          activity,
        }}
      />
    );
  if (scene === "imported" || scene === "empty") {
    return (
      <HeaderMenu
        state={{
          status: "ready",
          uses: [],
          complete: true,
          activity: {
            complete: true,
            sources: [
              {
                threadId: ThreadId.make("thread-root"),
                role: "implementation",
                history: scene === "empty" ? "complete" : "unrecorded",
                models: [],
              },
            ],
          },
        }}
      />
    );
  }
  return <HeaderMenu state={{ status: "ready", uses: USES, complete: false }} />;
}

createRoot(document.getElementById("root")!).render(<App />);
