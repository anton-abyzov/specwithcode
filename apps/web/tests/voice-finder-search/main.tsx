/**
 * Headless fixture for 1702: the sidebar's thread search and a command
 * palette-style finder, both with composer dictation, over synthetic threads
 * and projects at a frozen date. `?mode=browser` has no desktop bridge.
 */
import { createRoot } from "react-dom/client";
import { useMemo, useRef, useState } from "react";
import type { DesktopBridge, EnvironmentId, ThreadId } from "@specweave-studio/contracts";

import {
  FinderDictationButton,
  FinderDictationStatus,
  useFinderDictation,
} from "../../src/components/FinderDictation";
import {
  applyMeaningRanks,
  type FinderContentMatch,
  rankProjectsByMeaning,
  rankThreadsByMeaning,
} from "../../src/components/finderSearch";
import { filterCommandPaletteGroups } from "../../src/components/CommandPalette.logic";
import { searchSidebarThreads } from "../../src/components/Sidebar.logic";
import { SidebarThreadHeader } from "../../src/components/sidebar/SidebarThreadHeader";
import { SidebarProvider } from "../../src/components/ui/sidebar";
import { TooltipProvider } from "../../src/components/ui/tooltip";
import { CommandPaletteContent } from "../../src/components/CommandPaletteContent";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../../src/components/ui/combobox";
import { ImplementFrameDialog } from "../../src/components/design/editor/ImplementFrameDialog";
import { mode } from "./mocks";
import "./fixture.css";

const params = new URLSearchParams(location.search);
const spoken = params.get("say") ?? "the thread where we fixed the iPhone notifications last week";
const ready = { supported: true, microphone: "granted", reason: null } as const;
if (mode !== "browser")
  window.desktopBridge = {
    getClientPlatform: () => "darwin",
    getSystemLocale: () => "en-US",
    getVoiceStatus: async () => ({ ...ready, setupBytes: 0 }),
    requestVoiceAccess: async () => ready,
    setVoiceCallActive: async ({ active }: { active: boolean }) => {
      document.body.dataset.voiceActive = String(active);
    },
    transcribeVoice: async () => spoken,
    openMicrophoneSettings: async () => {},
  } as unknown as DesktopBridge;

// Frozen clock: Monday, December 7, 2026, noon.
const NOW = new Date(2026, 11, 7, 12);
const day = (month: number, date: number) => new Date(2026, month - 1, date, 10).toISOString();
const env = "env-m5" as EnvironmentId;
const thread = (id: string, title: string, project: string, created: string) => ({
  environmentId: env,
  id: id as ThreadId,
  title,
  project,
  createdAt: created,
  updatedAt: created,
});
const THREADS = [
  thread("t-android", "Android build cache", "SpecWithCode app", day(12, 3)),
  thread("t-old", "iPhone notification design", "SpecWithCode app", day(9, 10)),
  thread("t-cleanup", "Old cleanup", "specweave-umb", day(8, 4)),
  thread("t-fix", "Fix iPhone notification badge", "SpecWithCode app", day(12, 2)),
  thread("t-triage", "Morning triage", "specweave-umb", day(12, 1)),
  thread("t-goal", "Goal celebration physics", "Football sim", day(12, 4)),
];
const PROJECTS = [
  { id: "p-umb", name: "specweave-umb" },
  { id: "p-app", name: "SpecWithCode app" },
  { id: "p-football", name: "Football sim" },
];
/** What the server returns for the query (synthetic): message matches, ranked server-side. */
function serverMatches(query: string): FinderContentMatch[] {
  const text = query.toLowerCase();
  const matches: FinderContentMatch[] = [];
  if (/notification|alert|push|iphone|ios/.test(text)) {
    matches.push({
      environmentId: env,
      threadId: "t-cleanup",
      projectId: "p-umb",
      messageCreatedAt: day(8, 4),
    });
    matches.push({
      environmentId: env,
      threadId: "t-triage",
      projectId: "p-umb",
      messageCreatedAt: day(12, 1),
    });
  }
  if (/goal|celebrat/.test(text)) {
    matches.push({
      environmentId: env,
      threadId: "t-goal",
      projectId: "p-football",
      messageCreatedAt: day(12, 4),
    });
  }
  return matches;
}

function SidebarFinder() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const dictation = useFinderDictation({
    inputRef,
    onChange: setQuery,
    open: true,
    scope: "sidebar-thread-search",
  });
  const results = useMemo(() => {
    const matches = serverMatches(query);
    const keys = new Set(
      matches.map((match) => JSON.stringify([match.environmentId, match.threadId])),
    );
    return searchSidebarThreads(THREADS, query, keys, { now: NOW, contentMatches: matches });
  }, [query]);
  return (
    <section data-pane="sidebar" className="w-80 rounded-lg border border-border bg-sidebar p-2">
      <SidebarThreadHeader
        hasProjects={false}
        projectScope={null}
        onNewProject={() => {}}
        onNewThread={() => {}}
        newThreadDisabled
        newThreadShortcutLabel={null}
        newThreadInProjectShortcutLabel={null}
        showNewThreadInProjectHint={false}
        searchInputRef={inputRef}
        searchQuery={query}
        onSearchQueryChange={setQuery}
        onSearchKeyDown={() => {}}
        isSearching={query.trim().length > 0}
        searchResultCount={results.length}
        activeSearchResultIndex={0}
        onClearSearch={() => {
          dictation.cancel();
          setQuery("");
        }}
        searchAccessory={<FinderDictationButton dictation={dictation} label="threads" />}
        searchStatus={<FinderDictationStatus dictation={dictation} />}
      />
      <ol data-results="sidebar" className="mt-2 space-y-1 text-sm">
        {results.map((entry) => (
          <li key={entry.id} data-thread={entry.id} className="rounded px-2 py-1 hover:bg-accent">
            {entry.title}
            <span className="ms-2 text-muted-foreground text-xs">{entry.project}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function PaletteFinder() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const dictation = useFinderDictation({ inputRef, onChange: setQuery, open, scope: "palette" });
  const groups = useMemo(() => {
    const matches = serverMatches(query);
    const threadItems = THREADS.map((entry) => ({
      kind: "action" as const,
      value: `thread:${entry.id}`,
      title: entry.title,
      searchTerms: [entry.title, entry.project],
      icon: null,
      run: async () => undefined,
    }));
    const projectItems = PROJECTS.map((project) => ({
      kind: "action" as const,
      value: `project:${project.id}`,
      title: project.name,
      searchTerms: [project.name],
      icon: null,
      run: async () => undefined,
    }));
    const rankedThreads = rankThreadsByMeaning({
      threads: THREADS,
      query,
      now: NOW,
      contentMatches: matches,
    });
    const rankedProjects = rankProjectsByMeaning({
      projects: PROJECTS,
      query,
      now: NOW,
      name: (project) => project.name,
      memberKeys: (project) => [`${env}:${project.id}`],
      contentMatches: matches,
    });
    return filterCommandPaletteGroups({
      activeGroups: [],
      query,
      isInSubmenu: false,
      projectSearchItems: applyMeaningRanks(
        projectItems,
        rankedProjects.map((p) => `project:${p.id}`),
      ),
      threadSearchItems: applyMeaningRanks(
        threadItems,
        rankedThreads.map((t) => `thread:${t.id}`),
      ),
    });
  }, [query]);
  return (
    <section data-pane="palette" className="w-96 rounded-lg border border-border p-3">
      {open ? (
        <>
          <div className="relative flex items-center gap-1 border-b border-border pb-1">
            <input
              ref={inputRef}
              aria-label="Search"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
              placeholder="Search threads, projects and commands"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setOpen(false);
              }}
            />
            <FinderDictationButton dictation={dictation} label="threads, projects and commands" />
          </div>
          <FinderDictationStatus dictation={dictation} />
          {groups.map((group) => (
            <div key={group.value} data-group={group.value} className="mt-2">
              <div className="text-muted-foreground text-xs">{group.label}</div>
              <ol className="text-sm">
                {group.items.map((item) => (
                  <li key={item.value} data-item={item.value} className="px-2 py-0.5">
                    {item.title}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </>
      ) : (
        <button type="button" data-reopen onClick={() => setOpen(true)}>
          Palette closed
        </button>
      )}
    </section>
  );
}

/** The real palette chrome (CommandPaletteContent) wired the way CommandPalette wires it. */
function RealPalette() {
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const dictation = useFinderDictation({
    inputRef: fieldRef,
    onChange: setQuery,
    open,
    scope: "real-palette",
  });
  const items = useMemo(() => {
    const matches = serverMatches(query);
    const ranked = rankThreadsByMeaning({
      threads: THREADS,
      query,
      now: NOW,
      contentMatches: matches,
    });
    const groups = filterCommandPaletteGroups({
      activeGroups: [],
      query,
      isInSubmenu: false,
      projectSearchItems: [],
      threadSearchItems: applyMeaningRanks(
        THREADS.map((entry) => ({
          kind: "action" as const,
          value: `thread:${entry.id}`,
          title: entry.title,
          searchTerms: [entry.title],
          icon: null,
          run: async () => undefined,
        })),
        ranked.map((entry) => `thread:${entry.id}`),
      ),
    });
    return groups.flatMap((group) => group.items);
  }, [query]);
  if (!open)
    return (
      <button type="button" data-real-palette-closed onClick={() => setOpen(true)}>
        Palette closed
      </button>
    );
  return (
    <section data-pane="real-palette" className="w-96 rounded-lg border border-border">
      <CommandPaletteContent
        aria-label="Command palette"
        mode="none"
        items={items.map((item) => item.value)}
        value={query}
        onValueChange={(value) => setQuery(String(value))}
        fieldRef={fieldRef}
        inputAccessory={
          <FinderDictationButton
            dictation={dictation}
            label="threads, projects and commands"
            className="absolute inset-e-2.5 top-1/2 -translate-y-1/2"
          />
        }
        inputStatus={<FinderDictationStatus dictation={dictation} className="px-4" />}
        inputProps={{
          placeholder: "Search threads, projects and commands",
          className: "*:data-[slot=autocomplete-input]:pe-10!",
          onKeyDown: (event) => {
            if (event.key === "Escape") setOpen(false);
          },
        }}
      >
        <ol data-results="real-palette" className="p-2 text-sm">
          {items.map((item) => (
            <li key={item.value} data-item={item.value}>
              {item.title}
            </li>
          ))}
        </ol>
      </CommandPaletteContent>
    </section>
  );
}

type ScopeItem = { readonly value: string; readonly label: string };
const SCOPE_ITEMS: ScopeItem[] = PROJECTS.map((project) => ({
  value: project.id,
  label: project.name,
}));

/** The real combobox search field with its accessory, as the sidebar's project scope menu uses it. */
function RealProjectCombobox() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const dictation = useFinderDictation({ inputRef, onChange: setQuery, open, scope: "real-scope" });
  const filtered = useMemo(() => {
    const exact = SCOPE_ITEMS.filter((item) =>
      item.label.toLowerCase().includes(query.trim().toLowerCase()),
    );
    if (query.trim() === "") return SCOPE_ITEMS;
    const listed = new Set(exact);
    return [
      ...exact,
      ...rankProjectsByMeaning({
        projects: SCOPE_ITEMS,
        query,
        now: NOW,
        name: (item) => item.label,
        memberKeys: (item) => [`${env}:${item.value}`],
        contentMatches: serverMatches(query),
        exclude: (item) => listed.has(item),
      }),
    ];
  }, [query]);
  return (
    <section data-pane="real-combobox" className="w-72 rounded-lg border border-border p-2">
      <Combobox
        items={SCOPE_ITEMS}
        filteredItems={filtered}
        autoHighlight
        itemToStringLabel={(item: ScopeItem) => item.label}
        isItemEqualToValue={(a: ScopeItem, b: ScopeItem) => a.value === b.value}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setQuery("");
        }}
        onValueChange={() => undefined}
      >
        <ComboboxTrigger render={<button type="button" aria-label="Filter threads by project" />}>
          Projects
        </ComboboxTrigger>
        <ComboboxPopup align="start">
          <ComboboxSearchInput
            ref={inputRef}
            accessory={<FinderDictationButton dictation={dictation} label="projects" />}
            aria-label="Search projects"
            placeholder="Search projects..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <FinderDictationStatus dictation={dictation} />
          <ComboboxEmpty>No matching projects.</ComboboxEmpty>
          <ComboboxList>
            {(item: ScopeItem) => (
              <ComboboxItem key={item.value} value={item} data-project={item.value}>
                {item.label}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
    </section>
  );
}

const CODING_THREADS = [
  ...THREADS,
  thread("t-x1", "Release notes", "specweave-umb", day(11, 1)),
  thread("t-x2", "Docs cleanup", "specweave-umb", day(11, 2)),
  thread("t-x3", "Pricing page", "SpecWithCode app", day(11, 3)),
].map((entry) => ({ binding: { environmentId: env, threadId: entry.id }, title: entry.title }));

// The shells ImplementFrameDialog reads its threads' activity dates from.
(window as unknown as { fixtureShells: unknown[] }).fixtureShells = [
  ...THREADS,
  thread("t-x1", "Release notes", "specweave-umb", day(11, 1)),
  thread("t-x2", "Docs cleanup", "specweave-umb", day(11, 2)),
  thread("t-x3", "Pricing page", "SpecWithCode app", day(11, 3)),
].map((entry) => ({ ...entry, latestUserMessageAt: null }));

/** The real ImplementFrameDialog (its "Find a thread" finder shows past six threads). */
function RealImplementFrame() {
  const [open, setOpen] = useState(false);
  return (
    <section data-pane="real-implement">
      <button type="button" onClick={() => setOpen(true)}>
        Implement frame
      </button>
      <ImplementFrameDialog
        open={open}
        onOpenChange={setOpen}
        frameName="Hero"
        threads={CODING_THREADS as never}
        canStartNew
        onSend={async () => undefined}
      />
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <SidebarProvider>
    <TooltipProvider>
      <div id="ready" className="flex gap-4 bg-background p-4 text-foreground">
        <SidebarFinder />
        <PaletteFinder />
        <div className="flex flex-col gap-4">
          <RealPalette />
          <RealProjectCombobox />
          <RealImplementFrame />
        </div>
      </div>
    </TooltipProvider>
  </SidebarProvider>,
);
