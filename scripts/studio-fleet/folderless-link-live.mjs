#!/usr/bin/env node
// Link a project with no folder between two real server processes on this Mac (1647).
//
// A ("M4") keeps the project; B ("Minis") joins. Each server has its own temp
// home, state folder and loopback port (the add-to-machine harness). The steps are
// the ones the app takes, over each server's own RPC:
//   a. both servers advertise optionalProjectFolder
//   b. a folderless project on A with a goal, instructions and a memory note; a new
//      folderless copy on B; preview, prepare (optionalProjectFolder), accept with the
//      kept goal and instructions, commit
//   c. both records: no folder, one logical project, equal coordinators with A keeping
//      the routines; B's goal and instructions are A's
//   d. the memory note crosses with the app's memory sync (export on A, merge on B)
//      and reads back on B through projects.memoryRead
//   e. a prepare without optionalProjectFolder (an older peer's client) is refused
//      with needs_update before anything is written
//   f. a folderless copy and a copy with a folder never link (repository_mismatch)
//   g. OLDER_CLI=<path to an older specwithcode CLI>: that server's environment
//      descriptor has no optionalProjectFolder, so the app refuses before creating
//      anything there (the gate is the web client's folderlessLinkProblem)
// Never touches the live app stores, a real Tailscale or another machine.
//
// Usage: node scripts/studio-fleet/folderless-link-live.mjs /absolute/report/dir
// Needs `apps/server` built from the checked-out commit.
import * as NodeChildProcess from "node:child_process";
import { randomUUID } from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  createProject,
  freePort,
  http,
  log,
  makeHost,
  receipt,
  rpcFails,
  save,
  scenario,
  scratch,
  sleep,
  startServer,
  state,
  stopServer,
} from "./add-to-machine-live/harness.mjs";

const { existsSync, mkdirSync, rmSync } = NodeFS;
const { join } = NodePath;

receipt.evidenceKind = "two-real-isolated-servers-folderless-link";
receipt.increment = "1647-folderless-fleet-ssh";

const GOAL = "Compare vector stores for the support bot";
const INSTRUCTIONS = "Cite every benchmark you use.";
const NOTE = { name: "decision_vector_store.md", content: "# Vector store\n\npgvector first.\n" };

const capabilitiesOf = async (host) =>
  (await host.rpc.call("server.getConfig", {})).environment.capabilities;

const createFolderless = async (host, name) => {
  const created = await host.rpc.call("projects.createNew", { name, noFolder: true });
  return created.projectId;
};

const projectOf = (host, projectId) => host.rpc.call("projects.workspaceRead", { projectId });

async function link(kept, keptId, joining, joiningId) {
  const [keptView, joiningView] = await Promise.all([
    kept.rpc.call("projectLink.preview", { projectId: keptId }),
    joining.rpc.call("projectLink.preview", { projectId: joiningId }),
  ]);
  const operationId = randomUUID();
  // The web client's folderlessPrepareFields and folderlessAcceptFields.
  const prepared = await kept.rpc.call("projectLink.prepare", {
    operationId,
    projectId: keptId,
    joining: joiningView.member,
    equalCoordinators: true,
    optionalProjectFolder: true,
  });
  const accepted = await joining.rpc.call("projectLink.accept", {
    operationId,
    projectId: joiningId,
    equalCoordinators: true,
    kept: prepared.kept,
    logicalProject: prepared.logicalProject,
    coordinatorBinding: prepared.coordinatorBinding,
    keptFingerprint: prepared.fingerprint,
    ...(prepared.folderless ? { keptFolderless: true } : {}),
    ...(prepared.keptContent ? { keptContent: prepared.keptContent } : {}),
  });
  await kept.rpc.call("projectLink.commit", {
    operationId,
    projectId: keptId,
    joining: accepted.member,
    notes: [],
  });
  return { keptView, joiningView, prepared };
}

/** The app's memory pass for one direction: export every page from `from`, merge into `to`. */
async function syncMemory(from, fromId, to, toId) {
  let cursor;
  const merged = [];
  do {
    const page = await from.rpc.call("projectLink.memoryExport", {
      projectId: fromId,
      ...(cursor ? { cursor } : {}),
    });
    merged.push(
      await to.rpc.call("projectLink.memoryMerge", {
        projectId: toId,
        peer: { environmentId: from.environmentId, projectId: fromId, label: from.label },
        export: page,
      }),
    );
    cursor = page.nextCursor;
  } while (cursor);
  return merged;
}

async function olderPeer(cli) {
  const dir = join(scratch, "older");
  mkdirSync(join(dir, "data"), { recursive: true });
  const port = await freePort();
  const child = NodeChildProcess.spawn(
    cli,
    ["serve", "--host", "127.0.0.1", "--port", String(port), "--base-dir", join(dir, "data")],
    {
      cwd: dir,
      env: {
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        HOME: join(dir, "home"),
        STUDIO_DISABLE_AUTO_UPDATE: "true",
        SPECWITHCODE_DISABLE_AUTO_UPDATE: "true",
        STUDIO_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "false",
      },
      stdio: "ignore",
    },
  );
  receipt.pids.push({ label: "older", pid: child.pid });
  try {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const answer = await fetch(`http://127.0.0.1:${port}/.well-known/studio/environment`)
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null);
      if (answer) return answer;
      await sleep(500);
    }
    throw new Error("The older server never answered");
  } finally {
    child.kill("SIGTERM");
  }
}

const A = (state.A = await makeHost("M4", "m4.fixture.ts.net"));
const B = (state.B = await makeHost("Minis", "minis.fixture.ts.net"));
let exitCode = 1;
try {
  await Promise.all([startServer(A), startServer(B)]);
  log(`Servers up: A pid ${A.child.pid} ${A.origin}, B pid ${B.child.pid} ${B.origin}`);

  const [capsA, capsB] = await Promise.all([capabilitiesOf(A), capabilitiesOf(B)]);
  scenario(
    "a. both advertise optionalProjectFolder",
    capsA.optionalProjectFolder === true && capsB.optionalProjectFolder === true,
    {
      A: capsA.optionalProjectFolder,
      B: capsB.optionalProjectFolder,
    },
  );

  const keptId = await createFolderless(A, "Research");
  const revision = (await projectOf(A, keptId)).settings.revision ?? 0;
  await http(A, "/api/projects/mutate", {
    type: "project.update",
    commandId: randomUUID(),
    projectId: keptId,
    workspaceSettings: { expectedRevision: revision, goal: GOAL, instructions: INSTRUCTIONS },
  });
  await A.rpc.call("projects.memoryWrite", {
    projectId: keptId,
    name: NOTE.name,
    content: NOTE.content,
    expectedRevision: null,
  });
  const joiningId = await createFolderless(B, "Research");

  // e. first, while nothing is linked: a client that does not send optionalProjectFolder.
  const before = await projectOf(A, keptId);
  const probe = await B.rpc.call("projectLink.preview", { projectId: joiningId });
  const refused = await rpcFails(
    A.rpc.call("projectLink.prepare", {
      operationId: randomUUID(),
      projectId: keptId,
      joining: probe.member,
      equalCoordinators: true,
    }),
  );
  const after = await projectOf(A, keptId);
  scenario(
    "e. a prepare without optionalProjectFolder is refused with needs_update, nothing written",
    /needs_update/.test(JSON.stringify(refused)) &&
      /has no folder/.test(JSON.stringify(refused)) &&
      JSON.stringify(before.settings?.logicalProject ?? null) ===
        JSON.stringify(after.settings?.logicalProject ?? null),
    { refused: JSON.stringify(refused).slice(0, 600) },
  );

  const linked = await link(A, keptId, B, joiningId);
  const [keptAfter, joiningAfter] = await Promise.all([
    projectOf(A, keptId),
    projectOf(B, joiningId),
  ]);
  const keptPreview = await A.rpc.call("projectLink.preview", { projectId: keptId });
  const joinPreview = await B.rpc.call("projectLink.preview", { projectId: joiningId });
  scenario(
    "b. the link went through with no folder on either side",
    linked.prepared.folderless === true,
    {
      keptPreviewFolderless: linked.keptView.folderless ?? null,
      joiningPreviewFolderless: linked.joiningView.folderless ?? null,
      keptContent: linked.prepared.keptContent ?? null,
    },
  );
  const keptIdentity = keptAfter.settings?.logicalProject;
  const joinIdentity = joiningAfter.settings?.logicalProject;
  scenario(
    "c. one logical project, no folders, both equal coordinators (A keeps routines), B has A's goal and instructions",
    keptIdentity?.id !== undefined &&
      keptIdentity?.id === joinIdentity?.id &&
      keptPreview.workspaceRoot?.startsWith("/.specwithcode-no-folder/") &&
      joinPreview.workspaceRoot?.startsWith("/.specwithcode-no-folder/") &&
      joinPreview.goal === GOAL &&
      joinPreview.instructions === INSTRUCTIONS &&
      keptAfter.settings?.coordinatorBinding?.state === "active" &&
      // Equal coordinators: both copies are active; the kept one keeps the routines.
      joiningAfter.settings?.coordinatorBinding?.state === "active" &&
      joiningAfter.settings?.coordinatorBinding?.routineOwner === false,
    {
      logicalProject: keptIdentity?.id ?? null,
      members: keptIdentity?.members?.length ?? null,
      keptRoot: keptPreview.workspaceRoot,
      joiningRoot: joinPreview.workspaceRoot,
      joiningGoal: joinPreview.goal,
      joiningInstructions: joinPreview.instructions,
      keptBinding: keptAfter.settings?.coordinatorBinding ?? null,
      joiningBinding: joiningAfter.settings?.coordinatorBinding ?? null,
    },
  );

  const merged = await syncMemory(A, keptId, B, joiningId);
  const read = await B.rpc.call("projects.memoryRead", { projectId: joiningId, name: NOTE.name });
  scenario(
    "d. the memory note reads back on B after the app's memory sync",
    read?.content === NOTE.content,
    {
      merged: JSON.stringify(merged).slice(0, 600),
      read: read?.content ?? null,
    },
  );

  // f. a copy with a folder never links with a folderless one.
  const folder = join(B.home, "code", "research");
  mkdirSync(folder, { recursive: true });
  const withFolder = await createProject(B, "Research with a folder", folder);
  const withFolderView = await B.rpc.call("projectLink.preview", { projectId: withFolder });
  const mixed = await rpcFails(
    (async () => {
      const operationId = randomUUID();
      const prepared = await A.rpc.call("projectLink.prepare", {
        operationId,
        projectId: keptId,
        joining: withFolderView.member,
        equalCoordinators: true,
        optionalProjectFolder: true,
      });
      return B.rpc.call("projectLink.accept", {
        operationId,
        projectId: withFolder,
        equalCoordinators: true,
        kept: prepared.kept,
        logicalProject: prepared.logicalProject,
        coordinatorBinding: prepared.coordinatorBinding,
        keptFingerprint: prepared.fingerprint,
        keptFolderless: true,
        ...(prepared.keptContent ? { keptContent: prepared.keptContent } : {}),
      });
    })(),
  );
  scenario(
    "f. a folderless copy and a copy with a folder never link",
    /repository_mismatch|no folder/.test(JSON.stringify(mixed)),
    {
      refused: JSON.stringify(mixed).slice(0, 600),
    },
  );

  if (process.env.OLDER_CLI) {
    const descriptor = await olderPeer(process.env.OLDER_CLI);
    scenario(
      "g. an older server does not advertise optionalProjectFolder",
      descriptor?.capabilities?.optionalProjectFolder !== true,
      {
        serverVersion: descriptor?.serverVersion ?? null,
        optionalProjectFolder: descriptor?.capabilities?.optionalProjectFolder ?? null,
      },
    );
  }

  const allPassed = Object.values(receipt.scenarios).every((entry) => entry.passed);
  const tied = receipt.source.uncommittedPaths.length === 0 && receipt.source.builtAfterCommit;
  receipt.tiedToCommit = tied;
  exitCode = allPassed ? 0 : 1;
  receipt.success = allPassed;
  if (!tied) log(`NOT TIED TO ${receipt.source.commit}: ${JSON.stringify(receipt.source)}`);
} catch (error) {
  receipt.error = String(error?.stack ?? error);
  log(`ERROR ${receipt.error}`);
} finally {
  save();
  await Promise.all([A, B].map((host) => stopServer(host).catch(() => undefined)));
  if (process.env.KEEP_SCRATCH !== "1") rmSync(scratch, { recursive: true, force: true });
  receipt.scratchRemoved = !existsSync(scratch);
  save();
}
process.exit(exitCode);
