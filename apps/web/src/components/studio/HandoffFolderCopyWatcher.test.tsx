// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { currentCopyActivities, resetCopyActivityForTests } from "../../studio/folderCopyActivity";
import { resetSealedRoutes } from "../../studio/copySecretsRoute";
import { replaceAllBasis } from "./handoffCopyAuto";
import { HandoffFolderCopyWatcher } from "./HandoffFolderCopyWatcher";
import {
  publishLocalProjectMembership,
  setNotificationProjectScope,
} from "../../notificationProjectScope";
import { sendRepositoryDecision } from "./useRepositoryReplan";
import { closeCopyReviewToast } from "./folderCopyToasts";

const state = vi.hoisted(() => ({
  handlers: {} as Record<string, (input: unknown) => unknown>,
  toasts: [] as unknown[],
  /** This window's access:write on the source, as the session reports it. */
  sourceAccess: "unknown" as "granted" | "denied" | "unknown",
  /** The link a finished copy-only copy gets; a test replaces it to watch or refuse it. */
  link: null as unknown as (...args: unknown[]) => Promise<unknown>,
}));
vi.mock("../../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/session")>()),
  useEnvironmentScopeAccess: () => state.sourceAccess,
  readEnvironmentScopeAccess: () => state.sourceAccess,
}));
vi.mock("../../studio/machineHandoff", () => ({
  machineHandoff: new Proxy({}, { get: (_target, name) => name }),
}));
vi.mock("../../studio/projectLink", () => ({
  projectLink: new Proxy({}, { get: (_target, name) => `link:${String(name)}` }),
  linkCopyAsWorkers: (...args: unknown[]) => state.link(...args),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (name: string) => async (request: unknown) => {
    try {
      return { _tag: "Success", value: await state.handlers[name]!(request) };
    } catch (error) {
      return { _tag: "Failure", error };
    }
  },
}));
vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  squashAtomCommandFailure: (failure: { error: unknown }) => failure.error,
}));
vi.mock("../ui/toast", () => ({
  toastManager: { add: (toast: unknown) => state.toasts.push(toast), close: () => {} },
}));

const total = (files: number, bytes: number) => ({ files, bytes });
const summary = {
  totals: {
    repository: total(1, 10),
    tracked: total(1, 10),
    untracked: total(1, 10),
    ignoredData: total(1, 10),
    rebuildable: total(1, 10),
    secret: total(0, 0),
  },
  repositories: [],
  secretFiles: [],
  linksOutside: 0,
  warnings: [],
};
const notFound = () => {
  throw Object.assign(new Error("gone"), { _tag: "FolderCopyError", code: "not_found" });
};
const scanning = () => ({ state: "scanning", summary: null, progress: null, error: null });
const copyStatus = (state: string, mode = "copy-only") => ({
  state,
  mode,
  committed: state === "applied",
  projectId: state === "applied" ? "copied" : null,
  rows: [],
  checks: [],
  unstable: [],
});

/** The done toast's finished three-phase track. */
const finishedTrack = {
  progress: 1,
  progressSegments: 3,
  progressTone: "success",
  progressLabel: "Copy progress",
};

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  state.toasts = [];
  state.handlers = {};
  state.sourceAccess = "unknown";
  state.link = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ status: "linked" }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("tells a person who closed the dialog when measuring or the copy is ready", async () => {
  vi.useFakeTimers();
  try {
    const key = "specwithcode:folder-copy:m4:source";
    localStorage.setItem(
      key,
      JSON.stringify({
        operationId: "00000000-0000-4000-8000-000000000009",
        environmentId: "m3",
        mode: "copy-only",
        targetFolder: "/target",
        projectId: null,
      }),
    );
    state.handlers.copyStatus = notFound;
    let measured = false;
    state.handlers.copySourceStatus = () =>
      measured ? { state: "scanned", summary, progress: null, error: null } : scanning();
    const watcher = (
      <HandoffFolderCopyWatcher
        environmentId={"m4" as never}
        projectId="source"
        projectName="Project"
        machineLabel={(id) => (id === "m3" ? "M3" : "Machine")}
      />
    );
    await act(async () => root.render(watcher));
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([]);
    measured = true;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([
      {
        type: "success",
        title: "Folder measured. Open Move Project to choose what to copy.",
      },
    ]);
    // It stops after telling once.
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(state.toasts).toHaveLength(1);

    await act(async () => root.render(<></>));
    state.toasts = [];
    let copied = false;
    state.handlers.copyStatus = () => (copied ? copyStatus("previewed") : copyStatus("scanning"));
    await act(async () => root.render(watcher));
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([]);
    copied = true;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([
      { type: "success", title: "Copy to M3 is ready to review.", timeout: 0 },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

const pointer = (extra: Record<string, unknown> = {}) =>
  localStorage.setItem(
    "specwithcode:folder-copy:m4:source",
    JSON.stringify({
      operationId: "00000000-0000-4000-8000-000000000009",
      environmentId: "m3",
      mode: "copy-only",
      targetFolder: "/target",
      projectId: null,
      // What the dialog saves with every copy; an older version's pointer had no choice.
      secrets: { included: false, out: [] },
      ...extra,
    }),
  );
const row = (overrides: Record<string, unknown> = {}) => ({
  id: "repo:app",
  kind: "repository",
  path: "app",
  status: "new",
  choices: [],
  decision: null,
  needsDecision: false,
  conflicts: [],
  moreConflicts: 0,
  cloneAvailable: false,
  clone: false,
  ...overrides,
});
const previewed = (rows: unknown[], decisionsNeeded = 0) => ({
  ...copyStatus("previewed"),
  destinationRevision: "seen",
  selection: [],
  rows,
  disk: null,
  totals: { filesToMove: 1, bytesToMove: 1, bytesPresent: 0, decisionsNeeded },
});
const reviewedReplacement = () => ({
  replaceAll: true,
  replaceAllBasis: replaceAllBasis(
    previewed(
      [row({ status: "diverged", choices: ["take-theirs"], needsDecision: true })],
      1,
    ) as never,
  ),
});
const renderWatcher = () =>
  act(async () =>
    root.render(
      <HandoffFolderCopyWatcher
        environmentId={"m4" as never}
        projectId="source"
        projectName="Project"
        machineLabel={() => "M3"}
      />,
    ),
  );

it.each([
  [
    "files changed while copying",
    { unstable: ["src/a.ts"], checks: [] },
    "Copy to M3 finished, but some files changed on M4 while copying.",
  ],
  [
    "a failed check",
    { unstable: [], checks: [{ repo: "app", ok: false, problems: ["HEAD does not match."] }] },
    "Copy to M3 finished, but the check of app failed.",
  ],
])("warns, not congratulates, after %s and opens the dialog", async (_case, found, title) => {
  vi.useFakeTimers();
  try {
    pointer();
    state.handlers.copyStatus = () => ({ ...copyStatus("applied"), ...found });
    const onOpenDialog = vi.fn();
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          sourceLabel="M4"
          onOpenDialog={onOpenDialog}
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toHaveLength(1);
    const toast = state.toasts[0] as {
      type: string;
      title: string;
      description: string;
      actionProps: { children: string; onClick: () => void };
    };
    expect(toast).toMatchObject({
      type: "warning",
      title,
      description: "Open it to see what differs and copy again.",
    });
    expect(toast.actionProps.children).toBe("Open");
    toast.actionProps.onClick();
    expect(onOpenDialog).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("carries a one-click copy from measured through approval while the dialog is closed", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true, selection: ["repository", "tracked"] });
    const calls: Array<[string, any]> = [];
    let destination: "missing" | "previewed" | "applied" = "missing";
    state.handlers.copyStatus = () => {
      if (destination === "missing") return notFound();
      return destination === "previewed" ? previewed([row()]) : copyStatus("applied");
    };
    state.handlers.copySourceStatus = () => ({
      state: "scanned",
      summary,
      progress: null,
      error: null,
    });
    state.handlers.copyOffer = (request) => {
      calls.push(["copyOffer", request]);
      return {
        operationId: "00000000-0000-4000-8000-000000000009",
        sourceEnvironmentId: "m4",
        sourceProjectId: "source",
        sourceUrl: "https://m4",
        sourceMachine: "M4",
        token: "fresh",
        title: "Project",
        mode: "copy-only",
        status: { state: "scanned", summary, error: null },
      };
    };
    state.handlers.copyStart = (request) => {
      calls.push(["copyStart", request]);
      destination = "previewed";
      return copyStatus("scanning");
    };
    state.handlers.copyApprove = (request) => {
      calls.push(["copyApprove", request]);
      destination = "applied";
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(calls.map(([name]) => name)).toEqual(["copyOffer", "copyStart"]);
    expect(calls[1]![1]).toMatchObject({
      environmentId: "m3",
      input: { token: "fresh", targetFolder: "/target", selection: ["repository", "tracked"] },
    });
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(calls.map(([name]) => name)).toEqual(["copyOffer", "copyStart", "copyApprove"]);
    expect(state.toasts).toEqual([]);
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([
      {
        type: "success",
        title: "Copy to M3 is done. Open Move Project to finish setting it up.",
        data: finishedTrack,
      },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("never approves a one-click copy that would replace files; it asks for review", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true });
    const conflict = row({
      status: "conflict",
      needsDecision: true,
      conflicts: [
        { id: "c", path: "a.txt", reason: "differs", choices: ["take-theirs"], decision: null },
      ],
    });
    state.handlers.copyStatus = () => previewed([conflict], 1);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary,
      progress: null,
      error: null,
    });
    state.handlers.copyApprove = () => {
      throw new Error("must not approve");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toMatchObject([
      {
        type: "success",
        title: "Copy to M3 would replace 1 file. Open Move Project to review.",
        timeout: 0,
      },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

const readPointer = () =>
  JSON.parse(localStorage.getItem("specwithcode:folder-copy:m4:source") ?? "null");
const renderWatcherFrom = (sourceLabel: string) =>
  act(async () =>
    root.render(
      <HandoffFolderCopyWatcher
        environmentId={"m4" as never}
        projectId="source"
        projectName="Project"
        machineLabel={() => "M3"}
        sourceLabel={sourceLabel}
      />,
    ),
  );

it("approves a Replace all left running once the re-compare has nothing open, and says what stayed", async () => {
  vi.useFakeTimers();
  try {
    state.sourceAccess = "granted";
    pointer(reviewedReplacement());
    const calls: string[] = [];
    let destination: "comparing" | "previewed" | "applied" = "comparing";
    state.handlers.copyStatus = () =>
      destination === "comparing"
        ? copyStatus("scanning")
        : destination === "previewed"
          ? previewed([
              row({ status: "diverged", choices: ["take-theirs"], decision: "take-theirs" }),
            ])
          : copyStatus("applied");
    state.handlers.copySourceStatus = () => ({
      state: "committed",
      summary: {
        ...summary,
        secretFiles: [{ path: ".env", size: 1 }],
        skipped: {
          rebuildableFolders: 0,
          worktrees: ["wt/a", "wt/b"],
          dirtyWorktrees: ["wt/a", "wt/b"],
        },
      },
      progress: null,
      error: null,
    });
    state.handlers.copyApprove = () => {
      calls.push("copyApprove");
      destination = "applied";
      return copyStatus("approved");
    };
    // The choice left secrets on the source: the watcher says so to the source first.
    state.handlers.copySecrets = () => ({ state: "ready" });
    await renderWatcherFrom("M4");
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(calls).toEqual([]);
    destination = "previewed";
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(calls).toEqual(["copyApprove"]);
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([
      {
        type: "success",
        title: "Copy to M3 is done. Open Move Project to finish setting it up.",
        data: finishedTrack,
        description:
          "2 worktrees with uncommitted changes stayed on M4. 1 secret-like file (.env and similar) stayed on M4. To send them, copy again with Secrets ticked.",
      },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("requests review for a settled replacement saved without its original comparison", async () => {
  vi.useFakeTimers();
  try {
    state.sourceAccess = "granted";
    pointer({ replaceAll: true, auto: true });
    state.handlers.copyStatus = () =>
      previewed([row({ status: "diverged", choices: ["take-theirs"], decision: "take-theirs" })]);
    const approve = vi.fn();
    state.handlers.copyApprove = approve;
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(4000));
    expect(approve).not.toHaveBeenCalled();
    expect(readPointer()).not.toHaveProperty("replaceAll");
    expect(state.toasts).toMatchObject([{ title: expect.stringContaining("review") }]);
  } finally {
    vi.useRealTimers();
  }
});

it("drops a pending Replace all whose re-compare still needs a choice and asks for review", async () => {
  vi.useFakeTimers();
  try {
    pointer({ replaceAll: true });
    state.handlers.copyStatus = () =>
      previewed([row({ status: "diverged", choices: ["take-theirs"], needsDecision: true })], 1);
    state.handlers.copyApprove = () => {
      throw new Error("must not approve");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(readPointer()).not.toHaveProperty("replaceAll");
    expect(state.toasts).toMatchObject([
      {
        type: "success",
        title: "Copy to M3 would replace 1 repository. Open Move Project to review.",
        timeout: 0,
      },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("approves a one-click copy with secret-like files and keeps watching an approval whose answer was lost", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true, secrets: { included: true, out: [] } });
    let destination: "previewed" | "approved" | "applied" = "previewed";
    state.handlers.copyStatus = () =>
      destination === "previewed" ? previewed([row()]) : copyStatus(destination);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
    });
    const sent: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      sent.push((request as { input: { paths: string[] } }).input.paths);
      expect(approvals).toBe(0);
      return { state: "ready" };
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      destination = "approved";
      throw new Error("The connection dropped.");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(approvals).toBe(1);
    // What comes along showed the secrets included: they go first, to the source.
    expect(sent).toEqual([[".env"]]);
    expect(state.toasts).toEqual([]);
    destination = "applied";
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(approvals).toBe(1);
    expect(state.toasts).toHaveLength(1);
    expect((state.toasts[0] as { title: string }).title).toBe(
      "Copy to M3 is done. Open Move Project to finish setting it up.",
    );
  } finally {
    vi.useRealTimers();
  }
});

// The secret files a real copy detected and left behind (an umbrella with nested repositories).
const REAL_RUN = [
  ".env",
  ".env.bak-20260715",
  ".env.cloudflare",
  "repositories/anton-abyzov/specwithcode/.env",
  "repositories/anton-abyzov/vskill-platform/.dev.vars",
  "repositories/anton-abyzov/vskill-platform/.env",
  "repositories/anton-abyzov/vskill-platform/.env.local",
  "repositories/anton-abyzov/vskill-platform/crawl-worker/.env",
  "repositories/anton-abyzov/vskill-platform/scanner-worker/.env",
  "scripts/.cf-monitor.env",
];
const detected = (paths: ReadonlyArray<string>) => ({
  state: "ready",
  summary: { ...summary, secretFiles: paths.map((path) => ({ path, size: 1 })) },
  progress: null,
  error: null,
});
/** Records what the watcher sends to the source and how it approves. */
const recordSecrets = () => {
  const seen = { sent: [] as string[][], approvals: [] as unknown[] };
  state.handlers.copySecrets = (request) => {
    expect(seen.approvals).toEqual([]);
    seen.sent.push((request as { input: { paths: string[] } }).input.paths);
    return { state: "ready" };
  };
  state.handlers.copyApprove = (request) => {
    seen.approvals.push((request as { input: unknown }).input);
    return copyStatus("approved");
  };
  return seen;
};

it.each([
  { how: "a one-click copy", saved: { auto: true } },
  { how: "a Replace all left running", saved: reviewedReplacement() },
])(
  "with the dialog closed, sends every detected secret file of $how and approves with all of them",
  async ({ saved }) => {
    vi.useFakeTimers();
    try {
      state.sourceAccess = "granted";
      // The default choice: Secrets included, nothing unticked.
      pointer({ ...saved, secrets: { included: true, out: [] } });
      state.handlers.copyStatus = () =>
        previewed([
          "replaceAll" in saved
            ? row({ status: "diverged", choices: ["take-theirs"], decision: "take-theirs" })
            : row(),
        ]);
      state.handlers.copySourceStatus = () => detected(REAL_RUN);
      const seen = recordSecrets();
      await renderWatcher();
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      expect(seen.sent).toEqual([REAL_RUN]);
      // The destination finishes only once every one of them is in place.
      expect(seen.approvals).toEqual([
        { operationId: "00000000-0000-4000-8000-000000000009", expectedSecrets: REAL_RUN },
      ]);
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each([
  { takes: true as const, does: "sends a secret file under ~/ when that machine takes them" },
  { takes: false as const, does: "leaves a secret file under ~/ when that machine cannot take it" },
  { takes: null, does: "waits for the person while it is unknown whether ~/ files can go" },
])("with the dialog closed, $does", async ({ takes }) => {
  vi.useFakeTimers();
  try {
    state.sourceAccess = "granted";
    pointer({ auto: true, secrets: { included: true, out: [] } });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => detected([".env", "~/.npmrc"]);
    const seen = recordSecrets();
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          homeSecrets={() => takes}
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    if (takes === null) {
      // Never approved on a guess that would leave the file behind unseen.
      expect(seen.sent).toEqual([]);
      expect(seen.approvals).toEqual([]);
      expect(state.toasts).toMatchObject([{ title: "Copy to M3 is ready to review." }]);
      return;
    }
    const sent = takes ? [".env", "~/.npmrc"] : [".env"];
    expect(seen.sent).toEqual([sent]);
    expect(seen.approvals).toMatchObject([{ expectedSecrets: sent }]);
  } finally {
    vi.useRealTimers();
  }
});

it("stops at the review for a one-click copy saved before the secrets choice existed", async () => {
  vi.useFakeTimers();
  try {
    // Saved by an older version: nothing says whether the person wanted the secrets, so
    // the copy is not approved without them unseen.
    pointer({ auto: true, secrets: undefined });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
    });
    const sent: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      sent.push((request as { input: { paths: string[] } }).input.paths);
      return { state: "ready" };
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(sent).toEqual([]);
    expect(approvals).toBe(0);
    expect(state.toasts).toMatchObject([{ title: "Copy to M3 is ready to review." }]);
  } finally {
    vi.useRealTimers();
  }
});

it("sends an empty secrets list before a one-click approval that left secrets on the source", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true, secrets: { included: false, out: [] } });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
    });
    const sent: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      sent.push((request as { input: { paths: string[] } }).input.paths);
      return { state: "ready" };
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(sent).toEqual([[]]);
    expect(approvals).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it("puts the current choice back and does not approve when another tab unticks secrets mid-send", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true, secrets: { included: true, out: [] } });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
    });
    const sent: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      sent.push((request as { input: { paths: string[] } }).input.paths);
      pointer({ auto: true, secrets: { included: false, out: [] } });
      return { state: "ready" };
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(approvals).toBe(0);
    // The other tab may already have approved: its empty list goes back on the source.
    expect(sent).toEqual([[".env"], []]);
  } finally {
    vi.useRealTimers();
  }
});

it("does not approve a Replace all after another tab changes the secrets choice", async () => {
  vi.useFakeTimers();
  try {
    pointer({ replaceAll: true });
    let answer: (value: unknown) => void = () => {};
    state.handlers.copyStatus = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    // The other tab's review unticks secrets: its choice drops the old click's Replace all.
    pointer({ secrets: { included: false, out: [] } });
    await act(async () => {
      answer(
        previewed([row({ status: "diverged", choices: ["take-theirs"], decision: "take-theirs" })]),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(approvals).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("waits for the person when the secrets choice cannot be sent", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
    });
    state.handlers.copySecrets = () => {
      throw new Error("The source is offline.");
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(approvals).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("sends the secrets sealed before a one-click approval from a window without access:write", async () => {
  vi.useFakeTimers();
  try {
    resetSealedRoutes();
    state.sourceAccess = "denied";
    pointer({ auto: true, secrets: { included: true, out: [] } });
    let destination: "previewed" | "approved" = "previewed";
    state.handlers.copyStatus = () =>
      destination === "previewed" ? previewed([row()]) : copyStatus(destination);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: REAL_RUN.map((path) => ({ path, size: 1 })) },
      progress: null,
      error: null,
    });
    const asked: unknown[] = [];
    state.handlers.copySecretsRoute = (request) => {
      asked.push(request);
      return { sealed: true };
    };
    const plain: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      plain.push(request);
      throw new Error("This connection requires access:write.");
    };
    const sealed: unknown[] = [];
    state.handlers.copySealedSecrets = (request) => {
      sealed.push((request as { input: { paths: string[] } }).input.paths);
      expect(approved).toEqual([]);
      return { state: "ready" };
    };
    const approved: unknown[] = [];
    state.handlers.copyApprove = (request) => {
      approved.push((request as { input: unknown }).input);
      destination = "approved";
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    // The source was asked about this copy's machine, sealed every file, and nothing went plain.
    expect(asked[0]).toEqual({ environmentId: "m4", input: { destinationEnvironmentId: "m3" } });
    expect(sealed).toEqual([REAL_RUN]);
    expect(plain).toEqual([]);
    expect(approved).toEqual([{ operationId: expect.any(String), expectedSecrets: REAL_RUN }]);
    expect(state.toasts).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("stops at the review when a one-click copy promised secrets and the source has no sealed way", async () => {
  vi.useFakeTimers();
  try {
    resetSealedRoutes();
    state.sourceAccess = "denied";
    pointer({ auto: true, secrets: { included: true, out: [] } });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
    });
    state.handlers.copySecretsRoute = () => ({ sealed: false, reason: "not_allowed" });
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(approvals).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  { staged: true, does: "takes staged ones off" },
  { staged: false, does: "sends nothing" },
])("from a window that may not send secrets, $does before approving", async ({ staged }) => {
  vi.useFakeTimers();
  try {
    state.sourceAccess = "denied";
    pointer({ auto: true });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
      secrets: staged
        ? { files: [{ path: ".env", size: 1 }], approvedAt: 1, destinationLabel: "M3" }
        : null,
    });
    const sent: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      sent.push((request as { input: { paths: string[] } }).input.paths);
      return { state: "ready" };
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(sent).toEqual(staged ? [[]] : []);
    expect(approvals).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  { access: "granted" as const, how: "with the secrets choice" },
  { access: "denied" as const, how: "without secrets from a window that may not send them" },
])("approves a Replace all left running $how", async ({ access }) => {
  vi.useFakeTimers();
  try {
    state.sourceAccess = access;
    // The review showed the denied window's warning when Replace all was clicked.
    pointer({
      ...reviewedReplacement(),
      secrets: { included: true, out: [] },
      ...(access === "denied" ? { secretsStay: true } : {}),
    });
    state.handlers.copyStatus = () =>
      previewed([row({ status: "diverged", choices: ["take-theirs"], decision: "take-theirs" })]);
    // The click staged .env on the source while a permitted window had the dialog.
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
      secrets: { files: [{ path: ".env", size: 1 }], approvedAt: 1, destinationLabel: "M3" },
    });
    const sent: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      sent.push((request as { input: { paths: string[] } }).input.paths);
      return { state: "ready" };
    };
    const inputs: unknown[] = [];
    state.handlers.copyApprove = (request) => {
      inputs.push((request as { input: unknown }).input);
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    // A blocked window takes them off first: an older destination ignores withoutSecrets.
    // A permitted one sends the choice again, so the approval can name every file.
    expect(sent).toEqual(access === "denied" ? [[]] : [[".env"]]);
    expect(inputs[0]).toEqual(
      access === "denied"
        ? { operationId: expect.any(String), withoutSecrets: true }
        : { operationId: expect.any(String), expectedSecrets: [".env"] },
    );
  } finally {
    vi.useRealTimers();
  }
});

it("waits for the person when staged secrets cannot be taken off from that window", async () => {
  vi.useFakeTimers();
  try {
    state.sourceAccess = "denied";
    pointer({ auto: true });
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
      progress: null,
      error: null,
      secrets: { files: [{ path: ".env", size: 1 }], approvedAt: 1, destinationLabel: "M3" },
    });
    state.handlers.copySecrets = () => {
      throw new Error("This connection requires access:write.");
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(approvals).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("leaves secrets and the approval to a reopened dialog while the source summary is in flight", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true });
    state.handlers.copyStatus = () => previewed([row()]);
    let answer: (value: unknown) => void = () => {};
    state.handlers.copySourceStatus = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const sent: unknown[] = [];
    state.handlers.copySecrets = (request) => {
      sent.push((request as { input: { paths: string[] } }).input.paths);
      return { state: "ready" };
    };
    let approvals = 0;
    state.handlers.copyApprove = () => {
      approvals += 1;
      return copyStatus("approved");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    // The dialog reopens (the watcher unmounts) and the person leaves the secrets on the source.
    await act(async () => root.render(<></>));
    pointer({ auto: true, secrets: { included: false, out: [] } });
    await act(async () => {
      answer({
        state: "ready",
        summary: { ...summary, secretFiles: [{ path: ".env", size: 1 }] },
        progress: null,
        error: null,
      });
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(sent).toEqual([]);
    expect(approvals).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("never approves a one-click copy whose unchanged folder would overwrite files", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true });
    state.handlers.copyStatus = () => ({
      ...previewed([row({ replacing: 0 }), row({ id: "repo:b", status: "same", replacing: 2 })]),
      totals: { filesToMove: 1, bytesToMove: 1, bytesPresent: 0, decisionsNeeded: 0, replacing: 2 },
    });
    state.handlers.copySourceStatus = () => ({
      state: "ready",
      summary,
      progress: null,
      error: null,
    });
    state.handlers.copyApprove = () => {
      throw new Error("must not approve");
    };
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toMatchObject([
      {
        type: "success",
        title: "Copy to M3 would replace 2 files. Open Move Project to review.",
        timeout: 0,
      },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a reopened dialog's secrets choice when the clone choice answers after unmount", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true, method: "clone" });
    state.handlers.copyStatus = () => previewed([row({ cloneAvailable: true })]);
    let answer: (value: unknown) => void = () => {};
    state.handlers.copyDecide = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    await act(async () => root.render(<></>));
    pointer({ auto: true, method: "clone", secrets: { included: false, out: [] } });
    await act(async () => {
      answer(previewed([row({ cloneAvailable: true, clone: true })]));
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(readPointer()).toMatchObject({ secrets: { included: false, out: [] } });
    expect(readPointer()).not.toHaveProperty("cloneDecided");
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the remembered steps when it records the clone choice or drops a Replace all", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true, method: "clone", seen: "review", viewed: "what" });
    const decided: unknown[] = [];
    state.handlers.copyStatus = () => previewed([row({ cloneAvailable: true })]);
    state.handlers.copyDecide = (request) => {
      decided.push(request);
      return previewed([row({ cloneAvailable: true, clone: true })]);
    };
    state.handlers.copyApprove = () => new Promise(() => {});
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(decided).toHaveLength(1);
    expect(readPointer()).toMatchObject({ cloneDecided: true, seen: "review", viewed: "what" });

    await act(async () => root.unmount());
    root = createRoot(container);
    pointer({ replaceAll: true, seen: "review", viewed: "where" });
    state.handlers.copyStatus = () =>
      previewed([row({ status: "diverged", choices: ["take-theirs"], needsDecision: true })], 1);
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(readPointer()).not.toHaveProperty("replaceAll");
    expect(readPointer()).toMatchObject({ seen: "review", viewed: "where" });
  } finally {
    vi.useRealTimers();
  }
});

it("shows a background copy's progress app wide and clears it once the copy is done", async () => {
  vi.useFakeTimers();
  try {
    resetCopyActivityForTests();
    pointer();
    let phase: "copying" | "done" = "copying";
    state.handlers.copyStatus = () =>
      phase === "copying"
        ? {
            ...copyStatus("transferring"),
            progress: {
              phase: "files",
              filesDone: 5,
              filesTotal: 10,
              bytesDone: 250,
              bytesTotal: 1000,
              bytesLocal: 0,
            },
          }
        : copyStatus("applied");
    state.handlers.copySourceStatus = () => ({ state: "committed", summary, error: null });
    let done = 0;
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "ministorm"}
          onDone={() => (done += 1)}
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(currentCopyActivities().get("m4:source")).toMatchObject({
      machine: "ministorm",
      label: "Copying files",
      fraction: 0.25,
      waiting: false,
      // The same phase view the dialog shows, for the banner's track and numbers.
      progress: { phase: "send", step: "Sending files to ministorm", fraction: 0.25 },
    });
    phase = "done";
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(currentCopyActivities().has("m4:source")).toBe(false);
    expect(done).toBe(1);
    expect(state.toasts).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it("never announces again a copy that finished before a reload", async () => {
  vi.useFakeTimers();
  try {
    resetCopyActivityForTests();
    pointer();
    state.handlers.copyStatus = () => copyStatus("applied");
    let done = 0;
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          restored
          onDone={() => (done += 1)}
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([]);
    expect(done).toBe(1);
    expect(currentCopyActivities().size).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("offers a copy closed at its review once, with Review, and never approves it", async () => {
  vi.useFakeTimers();
  try {
    resetCopyActivityForTests();
    closeCopyReviewToast("m4:source");
    // A one-click copy that replaces nothing would be approved by a running watch.
    pointer({ auto: true });
    const calls: string[] = [];
    state.handlers.copyStatus = () => previewed([row()]);
    state.handlers.copyApprove = () => {
      calls.push("copyApprove");
      return copyStatus("approved");
    };
    let done = 0;
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          reviewOnly
          onDone={() => (done += 1)}
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    expect(calls).toEqual([]);
    // The toast offers Review as the sidebar, banner and Needs you do (1332 AC-09).
    expect(state.toasts).toHaveLength(1);
    expect(state.toasts[0]).toMatchObject({
      title:
        "Copy Project to M3 is waiting for your review. Nothing is copied until you approve it.",
      actionProps: { children: "Review" },
    });
    expect(done).toBe(1);
    expect(currentCopyActivities().get("m4:source")).toMatchObject({ waiting: true });
    // Closing at the review again while that toast is up adds no second one.
    await act(async () => root.render(<></>));
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          reviewOnly
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    expect(state.toasts).toHaveLength(1);
    // Opening the dialog again closes it; the next close at review offers it again.
    closeCopyReviewToast("m4:source");
  } finally {
    vi.useRealTimers();
  }
});

it("announces a copy closed at its review that finished elsewhere", async () => {
  vi.useFakeTimers();
  try {
    pointer();
    state.handlers.copyStatus = () => copyStatus("applied");
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          reviewOnly
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it("never starts a new comparison for a copy closed at its review", async () => {
  vi.useFakeTimers();
  try {
    pointer({ auto: true });
    const calls: string[] = [];
    state.handlers.copyStatus = notFound;
    state.handlers.copySourceStatus = () => ({
      state: "scanned",
      summary,
      progress: null,
      error: null,
    });
    state.handlers.copyOffer = () => {
      calls.push("copyOffer");
      return {
        operationId: "00000000-0000-4000-8000-000000000009",
        sourceEnvironmentId: "m4",
        sourceProjectId: "source",
        sourceUrl: "https://m4",
        sourceMachine: "M4",
        token: "fresh",
        title: "Project",
        mode: "copy-only",
        status: { state: "scanned", summary, error: null },
      };
    };
    state.handlers.copyStart = () => {
      calls.push("copyStart");
      return copyStatus("scanning");
    };
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          reviewOnly
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    expect(calls).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a newer copy another tab saved while a closed copy's status was in flight", async () => {
  vi.useFakeTimers();
  try {
    pointer();
    let answer: (value: unknown) => void = () => {};
    state.handlers.copyStatus = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    pointer({ operationId: "00000000-0000-4000-8000-000000000010" });
    await act(async () => {
      answer(copyStatus("cancelled"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(readPointer()).toMatchObject({ operationId: "00000000-0000-4000-8000-000000000010" });
  } finally {
    vi.useRealTimers();
  }
});

it("drops a stale Replace all without undoing a secrets choice another tab saved meanwhile", async () => {
  vi.useFakeTimers();
  try {
    pointer({ replaceAll: true });
    let answer: (value: unknown) => void = () => {};
    state.handlers.copyStatus = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await renderWatcher();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    pointer({ replaceAll: true, secrets: { included: false, out: [] } });
    await act(async () => {
      answer(
        previewed([row({ status: "diverged", choices: ["take-theirs"], needsDecision: true })], 1),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(readPointer()).toMatchObject({ secrets: { included: false, out: [] } });
    expect(readPointer()).not.toHaveProperty("replaceAll");
  } finally {
    vi.useRealTimers();
  }
});

it("forgets a copy closed on the machine, so its banner stays gone after a restart", async () => {
  const key = "specwithcode:folder-copy:m4:source";
  localStorage.setItem(
    key,
    JSON.stringify({
      operationId: "op-closed",
      environmentId: "m3",
      mode: "copy-only",
      targetFolder: "/home/anton/umb",
      projectId: null,
    }),
  );
  state.handlers.copyStatus = () => copyStatus("cancelled");
  vi.useFakeTimers();
  try {
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          machineLabel={() => "M3"}
          restored
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(localStorage.getItem(key)).toBeNull();
    expect(state.toasts).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a failed copy's toast until closed, with the reason and a Retry", async () => {
  vi.useFakeTimers();
  try {
    pointer();
    state.handlers.copyStatus = () => ({
      ...copyStatus("failed"),
      error: { code: "source_unreachable", message: "m4 did not answer for 2 minutes" },
    });
    const opened = vi.fn();
    await act(async () =>
      root.render(
        <HandoffFolderCopyWatcher
          environmentId={"m4" as never}
          projectId="source"
          projectName="Project"
          machineLabel={() => "M3"}
          onOpenDialog={opened}
        />,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(state.toasts).toEqual([
      expect.objectContaining({
        type: "error",
        title: "Copy to M3 stopped",
        description:
          "m4 did not answer for 2 minutes. Open it to retry; files already copied are kept.",
        timeout: 0,
        actionProps: expect.objectContaining({ children: "Retry" }),
      }),
    ]);
    (state.toasts[0] as { actionProps: { onClick: () => void } }).actionProps.onClick();
    expect(opened).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])(
  "keeps muted projects quiet with reviewOnly=%s and keeps the banner (1701)",
  async (reviewOnly) => {
    vi.useFakeTimers();
    // The source project lives only on another machine; this device takes local alerts only.
    setNotificationProjectScope("local");
    publishLocalProjectMembership(() => false);
    try {
      pointer();
      let copied = reviewOnly;
      state.handlers.copyStatus = () => (copied ? copyStatus("previewed") : copyStatus("scanning"));
      await act(async () =>
        root.render(
          <HandoffFolderCopyWatcher
            environmentId={"m4" as never}
            projectId="source"
            projectName="Project"
            reviewOnly={reviewOnly}
            machineLabel={(id) => (id === "m3" ? "M3" : "Machine")}
          />,
        ),
      );
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      copied = true;
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      expect(state.toasts).toEqual([]);
      // The sidebar, banner and Needs you still offer Review.
      expect(currentCopyActivities().get("m4:source")).toMatchObject({ waiting: true });
    } finally {
      publishLocalProjectMembership(null);
      setNotificationProjectScope("all");
      vi.useRealTimers();
    }
  },
);

it("waits for the final repository choices before announcing a review", async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const pending = sendRepositoryDecision(
    "00000000-0000-4000-8000-000000000009",
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  try {
    pointer();
    const read = vi.fn(() => copyStatus("scanning"));
    state.handlers.copyStatus = read;
    await renderWatcherFrom("M4");
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(read).not.toHaveBeenCalled();
    release();
    await pending;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(read).toHaveBeenCalled();
  } finally {
    release();
    await pending;
    vi.useRealTimers();
  }
});

it("follows the source reading files while the destination compares (1332 AC-03)", async () => {
  vi.useFakeTimers();
  try {
    resetCopyActivityForTests();
    pointer();
    state.handlers.copyStatus = () => copyStatus("scanning");
    let building = true;
    state.handlers.copySourceStatus = () => ({
      state: building ? "building" : "ready",
      summary,
      error: null,
      progress: {
        step: "hashing",
        files: 469,
        bytes: 21_100_000,
        totalFiles: 121_868,
        totalBytes: 7_500_000_000,
      },
    });
    await renderWatcherFrom("M4");
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(currentCopyActivities().get("m4:source")?.progress).toMatchObject({
      phase: "measure",
      step: "Reading files on M4",
      files: { done: 469, total: 121_868 },
    });
    building = false;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(currentCopyActivities().get("m4:source")?.progress?.step).toBe("Comparing with M3");
  } finally {
    vi.useRealTimers();
  }
});
