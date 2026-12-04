import * as NodeVM from "node:vm";
import { ModArtifactsResult } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { assert, describe, it } from "vite-plus/test";

import quotaAndPrs from "../../../../examples/mods/quota-and-prs/register.js?raw";
import { collectThreadArtifacts } from "../threadArtifacts";
import {
  buildModArtifacts,
  buildOpenThreadArtifacts,
  MOD_OPEN_SESSION_LABEL,
  modArtifactSource,
  ModFeed,
  safeModLabel,
} from "./ModDataFeeds";
import { sparklinePoints } from "./ModPanes";
import { type ModNode, parseFrameMessage } from "./protocol";
import { buildModScript } from "./sandbox";

describe("ModFeed", () => {
  const feed = () => {
    const posted: unknown[] = [];
    return { posted, feed: new ModFeed<{ n: number }>("usage.changed", (m) => posted.push(m)) };
  };

  it("holds a request made before the first read and answers it once", () => {
    const { posted, feed: usage } = feed();
    usage.request(1);
    usage.request(2);
    assert.deepEqual(posted, []);
    usage.update({ n: 1 }, null);
    assert.deepEqual(posted, [
      { type: "response", requestId: 1, ok: true, value: { n: 1 } },
      { type: "response", requestId: 2, ok: true, value: { n: 1 } },
    ]);
    usage.request(3);
    assert.deepEqual(posted.at(-1), { type: "response", requestId: 3, ok: true, value: { n: 1 } });
  });

  it("answers with the reason when the read failed, so a call never hangs", () => {
    const { posted, feed: usage } = feed();
    usage.request(1);
    usage.update(null, "Could not read usage on this host.");
    usage.request(2);
    assert.deepEqual(posted, [
      { type: "response", requestId: 1, ok: false, error: "Could not read usage on this host." },
      { type: "response", requestId: 2, ok: false, error: "Could not read usage on this host." },
    ]);
  });

  it("sends its event only after the mod started, once per change", () => {
    const { posted, feed: usage } = feed();
    usage.update({ n: 1 }, null);
    assert.deepEqual(posted, []);
    usage.start();
    usage.update({ n: 1 }, null);
    usage.update({ n: 2 }, null);
    usage.update(null, "failed");
    assert.deepEqual(posted, [
      { type: "event", event: "usage.changed", e: { n: 1 } },
      { type: "event", event: "usage.changed", e: { n: 2 } },
    ]);
  });
});

describe("buildModArtifacts", () => {
  const decode = Schema.decodeUnknownSync(ModArtifactsResult);

  it("keeps titles and kinds, and nothing of where an artifact is or who named it", () => {
    const cwd = "/Users/someone/work/widgets";
    const artifacts = collectThreadArtifacts(
      [
        {
          id: "message-secret-id",
          text: [
            "Saved the chart to `/Users/someone/Downloads/secret-folder/chart.png`.",
            "The report is [here](reports/private-dir/summary.md).",
            "See [the pull request](https://github.example.test/acme/widgets/pull/41?token=abc).",
            "And https://docs.example.test/private/path/page for more.",
            "Also https://bare-host.example.test and [docs.example.test](https://docs.example.test/x).",
            "Or [https://labelled.example.test/as/url](https://labelled.example.test/as/url).",
          ].join("\n"),
        },
      ],
      cwd,
      [{ path: "/Users/someone/Desktop/hidden/listing.pdf", itemId: "item-secret-id" }],
    );
    assert.isAbove(artifacts.length, 3);
    const result = buildModArtifacts([
      { title: "Ship the widgets", artifacts: artifacts.map(modArtifactSource) },
    ]);
    assert.deepEqual(decode(result), result);
    assert.equal(result.threads[0]?.thread, "Ship the widgets");
    assert.sameMembers(
      result.threads[0]?.artifacts.map((artifact) => `${artifact.kind}:${artifact.title}`) ?? [],
      [
        "image:chart.png",
        "markdown:summary.md",
        "link:the pull request",
        // Links the reply gave no label, or labelled with their own address.
        "link:Link",
        "link:Link",
        "link:Link",
        "link:Link",
        "link:Link",
        "pdf:listing.pdf",
      ],
    );
    const text = JSON.stringify(result);
    for (const secret of [
      "/Users/",
      "Downloads",
      "secret-folder",
      "private-dir",
      "hidden",
      "https://",
      "example.test",
      "token=",
      "bare-host",
      "labelled",
      "path/page",
      "/",
      "message-secret-id",
      "item-secret-id",
      "Saved the chart",
    ]) {
      assert.notInclude(text, secret);
    }
    // Only the two named fields exist on a row.
    for (const artifact of result.threads[0]?.artifacts ?? []) {
      assert.deepEqual(Object.keys(artifact).toSorted(), ["kind", "title"]);
    }
  });

  const titlesOf = (text: string) =>
    buildModArtifacts([
      {
        title: "t",
        artifacts: collectThreadArtifacts([{ id: "m", text }], undefined).map(modArtifactSource),
      },
    ]).threads[0]!.artifacts.map((artifact) => artifact.title);

  it("never names a link after a piece of its address", () => {
    const text = [
      "Menu: https://example.test/caf\u00e9 and https://example.test/docs/caf%C3%A9.",
      "[caf%C3%A9](https://example.test/caf%C3%A9) [caf\u00e9](https://example.test/caf\u00e9)",
      "[see api?token=secret123](https://example.test/api?token=secret123)",
      "[the page at example.test/hidden](https://example.test/hidden)",
      "[jump to #section-private](https://example.test/a#section-private)",
      "[widgets](https://example.test/acme/widgets)",
      "[/Users/someone/secret/notes](https://example.test/b)",
      "[owner@example.test](https://example.test/c)",
      "[acme/widgets/pull/41](https://example.test/d)",
      "[admin on 10.0.0.5:8080](https://example.test/e)",
      "[localhost:3000](https://example.test/f)",
    ].join("\n");
    const titles = titlesOf(text);
    assert.isAbove(titles.length, 8);
    assert.deepEqual([...new Set(titles)], ["Link"]);
    assert.notMatch(
      JSON.stringify(titles),
      /caf|token|secret|example|hidden|section|widgets|Users|10\.0|localhost/u,
    );
  });

  it("keeps a label that is only words, slash and all", () => {
    assert.sameMembers(
      titlesOf(
        "[Q1/Q2 Revenue](https://example.test/r/1) and [50% faster builds](https://example.test/r/2)",
      ),
      ["Q1/Q2 Revenue", "50% faster builds"],
    );
    assert.equal(safeModLabel("  The   release notes "), "The release notes");
    // Numbers and a colon that are no address stay.
    for (const kept of [
      "Version 1.2.3 notes",
      "Ratio 16:9",
      "Standup at 10:30",
      "Part 2: results",
    ]) {
      assert.equal(safeModLabel(kept), kept);
    }
    for (const refused of [
      "https://example.test",
      "example.test",
      "www.example",
      "a?b",
      "a#b",
      "~/notes",
      "../up",
      "/abs",
      "C:\\Users",
      "a/b/c",
      "me@host",
      "caf%C3%A9",
      "   ",
      "the box at 10.0.0.5",
      "10.0.0.5:8080 admin",
      "192.168.1.20",
      "localhost:3000",
      "dev on localhost",
      "intranet:8443 dashboard",
      "[::1]:9000",
    ]) {
      assert.isNull(safeModLabel(refused), refused);
    }
  });

  it("cuts a name that is itself a path down to its last part", () => {
    const result = buildModArtifacts([
      {
        title: "",
        artifacts: [
          { name: "/Users/someone/secret/report.html", kind: "html" },
          { name: "C:\\Users\\someone\\secret\\sheet.xlsx", kind: "sheet" },
          { name: "~/secret/notes.md", kind: "markdown" },
          { name: "../secret/up.txt", kind: "code" },
          { name: "secret-dir/inner/plain.txt", kind: "code" },
          { name: "trailing/slash/", kind: "file" },
          { name: "   ", kind: "file" },
        ],
      },
    ]);
    assert.deepEqual(result.threads, [
      {
        thread: "Untitled session",
        artifacts: [
          { title: "report.html", kind: "html" },
          { title: "sheet.xlsx", kind: "sheet" },
          { title: "notes.md", kind: "markdown" },
          { title: "up.txt", kind: "code" },
          { title: "plain.txt", kind: "code" },
          { title: "slash", kind: "file" },
          { title: "Untitled", kind: "file" },
        ],
      },
    ]);
  });

  it("bounds every string and list", () => {
    const long = "x".repeat(5_000);
    const artifacts = Array.from({ length: 500 }, () => ({ name: long, kind: long }));
    const result = buildModArtifacts(
      Array.from({ length: 90 }, () => ({ title: long, artifacts })),
    );
    assert.deepEqual(decode(result), result);
    assert.equal(result.threads.length, 20);
    assert.equal(result.threads[0]?.artifacts.length, 40);
    assert.equal(result.threads[0]?.thread.length, 120);
    assert.deepEqual(
      [result.threads[0]?.artifacts[0]?.title.length, result.threads[0]?.artifacts[0]?.kind.length],
      [120, 24],
    );
    assert.isTrue(result.truncated);
    assert.isFalse(buildModArtifacts([]).truncated);
  });
});

describe("buildOpenThreadArtifacts", () => {
  const thread = (overrides: Record<string, unknown> = {}) => ({
    title: "Rotate the billing keys for Acme",
    worktreePath: null,
    workspaceRoot: "/Users/someone/work/widgets",
    personal: false,
    replies: [{ id: "m-1", text: "Wrote `reports/summary.md` and `./out/chart.png`." }],
    pages: ["Cost report"],
    ...overrides,
  });

  it("gives the session's title only to a mod that may read sessions", () => {
    const withTitles = buildOpenThreadArtifacts(thread(), true);
    assert.equal(withTitles.threads[0]?.thread, "Rotate the billing keys for Acme");
    const without = buildOpenThreadArtifacts(thread(), false);
    assert.equal(without.threads[0]?.thread, MOD_OPEN_SESSION_LABEL);
    assert.notInclude(JSON.stringify(without), "Acme");
    assert.deepEqual(without.threads[0]?.artifacts, withTitles.threads[0]?.artifacts);
  });

  it("lists nothing of the personal assistant's sessions", () => {
    for (const canReadThreads of [true, false]) {
      assert.deepEqual(buildOpenThreadArtifacts(thread({ personal: true }), canReadThreads), {
        threads: [],
        truncated: false,
      });
    }
    assert.deepEqual(buildOpenThreadArtifacts(null, true), { threads: [], truncated: false });
  });

  it("finds a session's files from its project folder when it has no working copy", () => {
    const titles = (overrides: Record<string, unknown>) =>
      buildOpenThreadArtifacts(thread(overrides), true).threads[0]!.artifacts.map(
        (artifact) => artifact.title,
      );
    const fromProject = titles({});
    assert.includeMembers(fromProject, ["Cost report.html", "summary.md", "chart.png"]);
    // The working copy wins when there is one, and the list is the same.
    assert.deepEqual(titles({ worktreePath: "/Users/someone/trees/w-1" }), fromProject);
    // Without either folder the relative files cannot be placed.
    assert.notDeepEqual(titles({ workspaceRoot: null }), fromProject);
    assert.notInclude(JSON.stringify(fromProject), "/Users/");
  });
});

describe("sparklinePoints", () => {
  it("stays inside the box for the largest numbers there are", () => {
    for (const values of [
      [-1e308, 1e308],
      [-Number.MAX_VALUE, 0, Number.MAX_VALUE],
      [1e308, 1e308],
      [-1e15, 1e15, 3],
    ]) {
      const points = sparklinePoints(values);
      assert.match(points, /^[\d., ]+$/u, points);
      for (const point of points.split(" ")) {
        const y = Number(point.split(",")[1]);
        assert.isTrue(y >= 1 && y <= 23, points);
      }
    }
    assert.equal(sparklinePoints([-1e308, 1e308]), "0.0,23.0 120.0,1.0");
  });

  it("draws only numbers inside the box", () => {
    assert.equal(sparklinePoints([]), "");
    assert.equal(sparklinePoints([5]), "0,12.0 120,12.0");
    assert.equal(sparklinePoints([0, 10]), "0.0,23.0 120.0,1.0");
    assert.match(sparklinePoints([3, 3, 3]), /^[\d., ]+$/u);
  });
});

/** Runs a mod's real worker script with a stand-in worker scope. */
function startMod(source: string) {
  const sent: Array<Record<string, unknown>> = [];
  const listeners: Array<(event: { data: unknown }) => void> = [];
  const scope: Record<string, unknown> = {
    // A real worker's postMessage refuses functions; so does this one.
    postMessage: (message: unknown) =>
      sent.push(structuredClone(message) as Record<string, unknown>),
    setInterval: () => 0,
    addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
      if (type === "message") listeners.push(listener);
    },
  };
  scope.self = scope;
  NodeVM.runInNewContext(buildModScript(source), scope);
  const deliver = async (data: unknown) => {
    for (const listener of listeners) listener({ data });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { sent, deliver };
}

const lastTree = (sent: ReadonlyArray<Record<string, unknown>>): ModNode | null => {
  const parsed = sent.map(parseFrameMessage).findLast((message) => message?.type === "ui.tree");
  return parsed?.type === "ui.tree" ? parsed.tree : null;
};

const flatten = (node: ModNode): ModNode[] =>
  typeof node === "object" && "children" in node
    ? [node, ...node.children.flatMap(flatten)]
    : [node];

describe("the quota-and-prs example", () => {
  const usage = {
    providers: [
      {
        name: "Claude",
        signedIn: true,
        usedPercent: 82,
        resetsAt: null,
        windows: [{ kind: "weekly", label: "Weekly", usedPercent: 82, resetsAt: null }],
      },
      { name: "Codex", signedIn: false, usedPercent: 12, resetsAt: null, windows: [] },
    ],
    truncated: false,
  };
  const git = {
    projects: [
      {
        project: "Widgets",
        branch: "1626-mods",
        ahead: 1,
        behind: 0,
        changedFiles: 2,
        pullRequests: [
          { number: 41, title: "Add the panel", state: "open", draft: false, checks: "failing" },
        ],
      },
    ],
    truncated: false,
  };

  it("draws a Table, Badge, Progress and Sparkline the host accepts, and a row press works", async () => {
    const { sent, deliver } = startMod(quotaAndPrs);
    await deliver({
      type: "init",
      name: "quota-and-prs",
      surface: "web",
      permissions: ["usage:read", "git:read"],
    });
    assert.deepEqual(
      sent.map(parseFrameMessage).find((message) => message?.type === "error"),
      undefined,
    );
    await deliver({ type: "event", event: "command.run", e: { name: "quota-and-prs" } });
    await deliver({ type: "event", event: "usage.changed", e: usage });
    await deliver({ type: "event", event: "usage.changed", e: usage });
    await deliver({ type: "event", event: "git.changed", e: git });
    const tree = lastTree(sent);
    assert.isNotNull(tree);
    const nodes = flatten(tree!);
    const types = new Set(nodes.map((node) => (typeof node === "object" ? node.type : "text")));
    // Badges sit in table cells, asserted below.
    assert.includeMembers([...types], ["Table", "Progress", "Sparkline", "Button"]);
    const tables = nodes.filter(
      (node): node is Extract<ModNode, { type: "Table" }> =>
        typeof node === "object" && node.type === "Table",
    );
    assert.equal(tables.length, 2);
    assert.deepEqual(tables[0]?.rows[0]?.cells, [
      "Claude",
      { type: "Badge", tone: "warning", text: "82%" },
      "-",
      { type: "Badge", tone: "muted", text: "Signed in" },
    ]);
    assert.deepEqual(tables[1]?.rows[0]?.cells.slice(2), [
      "#41 Add the panel",
      { type: "Badge", tone: "success", text: "open" },
      { type: "Badge", tone: "danger", text: "failing" },
    ]);
    const progress = nodes.find((node) => typeof node === "object" && node.type === "Progress");
    assert.deepInclude(progress as object, { value: 0.82, tone: "warning" });

    // Pressing the second provider's row shows its name below the table.
    const handler = tables[0]?.rows[1]?.handler;
    assert.isNumber(handler);
    await deliver({ type: "press", id: "quota", handler });
    assert.include(flatten(lastTree(sent)!), "Codex");
  });
});
