import { assert, describe, it } from "vite-plus/test";

import { MOD_PERMISSIONS } from "@specweave-studio/contracts";

import {
  decideModRequest,
  MAX_MOD_STATS,
  MAX_SPARKLINE_VALUES,
  MAX_TABLE_COLUMNS,
  MAX_TEXT_LENGTH,
  MAX_TREE_DEPTH,
  MAX_TREE_NODES,
  MOD_BADGE_LENGTH,
  MOD_EVENT_PERMISSIONS,
  MOD_LABEL_LENGTH,
  MOD_REQUEST_PERMISSIONS,
  MOD_STAT_DETAIL_LENGTH,
  MOD_STAT_LABEL_LENGTH,
  parseFrameMessage,
  parseModStats,
  parseModTree,
  ToastBudget,
  USER_ACTION_WINDOW_MS,
} from "./protocol";
import { buildModScript, buildModSrcdoc, escapeInlineScript, MOD_FRAME_POLICY } from "./sandbox";

describe("parseFrameMessage", () => {
  it("drops shapes the host does not know", () => {
    assert.isNull(parseFrameMessage(null));
    assert.isNull(parseFrameMessage("loaded"));
    assert.isNull(parseFrameMessage({ type: "settings.write", key: "x" }));
    assert.isNull(parseFrameMessage({ type: "command.register", name: "Bad Name" }));
    assert.isNull(parseFrameMessage({ type: "request", requestId: 1, method: "approvals.answer" }));
    assert.isNull(parseFrameMessage({ type: "request", requestId: 1, method: "threads.open" }));
  });

  it("bounds text a mod shows", () => {
    const toast = parseFrameMessage({ type: "ui.toast", text: `  ${"a".repeat(500)}  ` });
    assert.equal(toast?.type, "ui.toast");
    assert.equal(toast?.type === "ui.toast" ? toast.text.length : 0, 200);
    assert.deepEqual(parseFrameMessage({ type: "ui.status", text: "" }), {
      type: "ui.status",
      text: null,
      stats: null,
    });
  });

  it("carries a mod's stats on its status message", () => {
    assert.deepEqual(
      parseFrameMessage({
        type: "ui.status",
        text: null,
        stats: [{ glyph: "blocked", count: 8, label: "Blocked", onPress: 4 }],
      }),
      {
        type: "ui.status",
        text: null,
        stats: [{ glyph: "blocked", count: 8, label: "Blocked", detail: null, handler: 4 }],
      },
    );
  });
});

describe("parseModStats", () => {
  it("drops anything it cannot show", () => {
    assert.deepEqual(
      parseModStats([
        null,
        { glyph: "<svg>", count: 1, label: "Art" },
        { glyph: "gap", count: 0, label: "Zero" },
        { glyph: "gap", count: -1, label: "Negative" },
        { glyph: "gap", count: 1.5, label: "Fraction" },
        { glyph: "gap", count: "3", label: "Text" },
        { glyph: "gap", count: 3 },
        { glyph: "gap", count: 3, label: "Kept", onPress: "x", style: "position:fixed" },
      ]),
      [{ glyph: "gap", count: 3, label: "Kept", detail: null, handler: null }],
    );
  });

  it("drops the retired stale claims glyph an older mod copy still sends", () => {
    assert.isNull(parseModStats([{ glyph: "stale", count: 17, label: "Stale claims" }]));
  });

  it("clears the status when every count is zero", () => {
    assert.isNull(parseModStats([{ glyph: "blocked", count: 0, label: "Blocked" }]));
    assert.isNull(parseModStats([]));
    assert.isNull(parseModStats("8 blocked"));
  });

  it("bounds the text and the list", () => {
    const stats = parseModStats(
      Array.from({ length: 40 }, () => ({
        glyph: "gap",
        count: 1,
        label: "l".repeat(200),
        detail: "d".repeat(400),
      })),
    );
    assert.equal(stats?.length, MAX_MOD_STATS);
    assert.equal(stats?.[0]?.label.length, MOD_STAT_LABEL_LENGTH);
    assert.equal(stats?.[0]?.detail?.length, MOD_STAT_DETAIL_LENGTH);
  });
});

describe("parseModTree", () => {
  it("keeps allowed elements and drops unknown props", () => {
    const tree = parseModTree({
      type: "Box",
      props: { direction: "row", gap: 99, style: "position:fixed", dangerouslySetInnerHTML: "x" },
      children: [
        { type: "Text", props: { tone: "danger", className: "x" }, children: ["<b>hi</b>"] },
        { type: "Button", props: { onPress: 3, href: "javascript:alert(1)" }, children: ["Go"] },
      ],
    });
    assert.deepEqual(tree, {
      type: "Box",
      direction: "row",
      gap: 6,
      children: [
        { type: "Text", tone: "danger", mono: false, children: ["<b>hi</b>"] },
        { type: "Button", variant: "outline", disabled: false, handler: 3, children: ["Go"] },
      ],
    });
  });

  it("rejects trees with unknown elements or too many nodes", () => {
    assert.isNull(parseModTree({ type: "iframe", props: { src: "https://example.com" } }));
    assert.isNull(
      parseModTree({
        type: "Box",
        children: Array.from({ length: MAX_TREE_NODES + 1 }, () => "x"),
      }),
    );
  });
});

describe("parseModTree: Table, Badge, Progress and Sparkline", () => {
  const el = (type: string, props: Record<string, unknown> = {}, ...children: unknown[]) => ({
    type,
    props,
    children,
  });

  it("rebuilds each element from its allowlist and drops every other prop", () => {
    const tree = parseModTree(
      el(
        "Box",
        { style: "x" },
        el("Badge", { tone: "warning", href: "https://example.test", className: "x" }, "82", "%"),
        el("Progress", {
          value: 0.42,
          label: "Session",
          tone: "success",
          style: { width: "900%" },
        }),
        el("Sparkline", { values: [1, 2, 3], tone: "danger", label: "Trend", points: "0,0" }),
        el("Table", {
          columns: ["Provider", "Used"],
          rows: [
            { cells: ["Claude", el("Badge", { tone: "success" }, "ok")], onPress: 3, href: "x" },
            ["Codex", 7],
          ],
          dangerouslySetInnerHTML: { __html: "<b>x</b>" },
        }),
      ),
    );
    assert.deepEqual(tree, {
      type: "Box",
      direction: "column",
      gap: 1,
      children: [
        { type: "Badge", tone: "warning", text: "82%" },
        { type: "Progress", value: 0.42, label: "Session", tone: "success" },
        { type: "Sparkline", values: [1, 2, 3], label: "Trend", tone: "danger" },
        {
          type: "Table",
          columns: ["Provider", "Used"],
          rows: [
            { cells: ["Claude", { type: "Badge", tone: "success", text: "ok" }], handler: 3 },
            { cells: ["Codex", "7"], handler: null },
          ],
        },
      ],
    });
  });

  it("keeps markup as text and never as an element", () => {
    const markup = '<img src=x onerror="alert(1)">';
    const tree = parseModTree(
      el(
        "Box",
        {},
        el("Badge", {}, markup, el("Text", {}, "nested")),
        el("Table", {
          columns: [markup],
          rows: [[markup, el("Button", { onPress: 1 }, "x"), { html: markup }, null]],
        }),
        el("Progress", { label: markup }),
      ),
    );
    assert.deepEqual(tree, {
      type: "Box",
      direction: "column",
      gap: 1,
      children: [
        { type: "Badge", tone: "default", text: markup },
        // A cell is text or a badge: anything else is an empty cell.
        {
          type: "Table",
          columns: [markup],
          rows: [{ cells: [markup, "", "", ""], handler: null }],
        },
        { type: "Progress", value: 0, label: markup, tone: "default" },
      ],
    });
  });

  it("clamps numbers and keeps only finite points, the newest ones", () => {
    const values = Array.from({ length: 300 }, (_, index) => index);
    const tree = parseModTree(
      el(
        "Box",
        {},
        el("Progress", { value: 7, tone: "loud" }),
        el("Progress", { value: Number.NaN }),
        el("Progress", { value: "0.5" }),
        el("Progress", { value: -3 }),
        el("Sparkline", { values: [1, "2", Number.NaN, Infinity, null, 4, { x: 1 }] }),
        el("Sparkline", { values }),
        el("Sparkline", { values: "1,2,3" }),
      ),
    );
    assert.isNotNull(tree);
    const children = typeof tree === "object" && tree?.type === "Box" ? tree.children : [];
    assert.deepEqual(
      children
        .slice(0, 4)
        .map((node) =>
          typeof node === "object" && node.type === "Progress" ? [node.value, node.tone] : null,
        ),
      [
        [1, "default"],
        [0, "default"],
        [0, "default"],
        [0, "default"],
      ],
    );
    const lines = children
      .slice(4)
      .map((node) => (typeof node === "object" && node.type === "Sparkline" ? node.values : null));
    assert.deepEqual(lines[0], [1, 4]);
    assert.equal(lines[1]?.length, MAX_SPARKLINE_VALUES);
    assert.equal(lines[1]?.at(-1), 299);
    assert.deepEqual(lines[2], []);
    // Only the newest 120 entries are looked at, whatever they are.
    const mixed = parseModTree(
      el("Sparkline", { values: [...values, ...Array.from({ length: 119 }, () => "x"), 5] }),
    );
    assert.deepEqual(
      typeof mixed === "object" && mixed?.type === "Sparkline" ? mixed.values : null,
      [5],
    );
  });

  it("keeps Sparkline points where their distance is still a number", () => {
    const tree = parseModTree(
      el("Sparkline", { values: [-1e308, 1e308, Number.MAX_VALUE, -Number.MAX_VALUE, 3] }),
    );
    const values = typeof tree === "object" && tree?.type === "Sparkline" ? tree.values : [];
    assert.deepEqual(values, [-1e15, 1e15, 1e15, -1e15, 3]);
    assert.isTrue(Number.isFinite(Math.max(...values) - Math.min(...values)));
  });

  it("counts a Badge's children as nodes and joins no more than the badge holds", () => {
    // One node for the badge, then one per child, as under any other element.
    const parts = (count: number) => Array.from({ length: count }, () => "ab");
    assert.isNotNull(parseModTree(el("Badge", {}, ...parts(399))));
    assert.isNull(parseModTree(el("Badge", {}, ...parts(400))));
    assert.isNull(parseModTree(el("Badge", {}, ...Array.from({ length: 50_000 }, () => 7))));
    // Junk children are counted too, so they cannot be walked for free.
    assert.isNull(parseModTree(el("Badge", {}, ...Array.from({ length: 400 }, () => ({})))));
    // In a table cell as well.
    assert.isNull(parseModTree(el("Table", { rows: [[el("Badge", {}, ...parts(398))]] })));
    const long = parseModTree(el("Badge", {}, ...parts(300)));
    assert.equal(
      typeof long === "object" && long?.type === "Badge" ? long.text : null,
      "ab".repeat(MOD_BADGE_LENGTH / 2),
    );
    // Many long children spend the badge's length, not the tree's text budget.
    const big = "x".repeat(MAX_TEXT_LENGTH);
    assert.isNotNull(
      parseModTree(el("Box", {}, el("Badge", {}, big, big, big, big, big), "after")),
    );
  });

  it("counts every row and cell toward the node limit", () => {
    const rows = (count: number) => Array.from({ length: count }, () => ["a", "b", "c"]);
    // One table node, then four nodes per row.
    assert.isNotNull(parseModTree(el("Table", { rows: rows(99) })));
    assert.isNull(parseModTree(el("Table", { rows: rows(100) })));
    assert.isNull(
      parseModTree(el("Table", { columns: Array.from({ length: 12 }, () => "c"), rows: rows(97) })),
    );
    // Rows that are not rows are dropped, and still counted: junk cannot be walked for free.
    const junk = Array.from({ length: 5_000 }, () => 7);
    assert.isNull(parseModTree(el("Table", { rows: junk })));
    const some = parseModTree(el("Table", { rows: [7, null, "x", { cells: "no" }, ["kept"]] }));
    assert.deepEqual(typeof some === "object" && some?.type === "Table" ? some.rows : null, [
      { cells: ["kept"], handler: null },
    ]);
    // Columns past the twelfth are cut, not counted.
    const wide = parseModTree(
      el("Table", {
        columns: Array.from({ length: 40 }, () => "c"),
        rows: [Array.from({ length: 40 }, () => "x")],
      }),
    );
    assert.equal(typeof wide === "object" && wide?.type === "Table" ? wide.columns.length : 0, 12);
    assert.equal(
      typeof wide === "object" && wide?.type === "Table" ? wide.rows[0]?.cells.length : 0,
      MAX_TABLE_COLUMNS,
    );
  });

  it("counts cell, header, badge and label text toward the text limit", () => {
    const big = "x".repeat(MAX_TEXT_LENGTH);
    assert.isNotNull(parseModTree(el("Table", { rows: [[big, big, big, big]] })));
    assert.isNull(parseModTree(el("Table", { rows: [[big, big, big, big, "y"]] })));
    assert.isNull(parseModTree(el("Table", { columns: [big, big, big, big, "y"] })));
    assert.isNull(parseModTree(el("Box", {}, big, big, big, big, el("Badge", {}, "y"))));
    assert.isNull(parseModTree(el("Box", {}, big, big, big, big, el("Progress", { label: "y" }))));
    assert.isNull(parseModTree(el("Box", {}, big, big, big, big, el("Sparkline", { label: "y" }))));
    const cut = parseModTree(el("Box", {}, el("Badge", {}, big), el("Progress", { label: big })));
    const children = typeof cut === "object" && cut?.type === "Box" ? cut.children : [];
    assert.deepEqual(
      children.map((node) =>
        typeof node === "object" && node.type === "Badge"
          ? node.text.length
          : typeof node === "object" && node.type === "Progress"
            ? node.label?.length
            : null,
      ),
      [MOD_BADGE_LENGTH, MOD_LABEL_LENGTH],
    );
  });

  it("refuses a table too deep in the tree", () => {
    let tree: unknown = el("Table", { rows: [["a"]] });
    for (let depth = 0; depth < MAX_TREE_DEPTH - 2; depth++) tree = el("Box", {}, tree);
    assert.isNotNull(parseModTree(tree));
    assert.isNull(parseModTree(el("Box", {}, tree)));
  });
});

describe("decideModRequest", () => {
  it("refuses usage, Git and artifacts without their own permission", () => {
    const cases = [
      ["usage.summary", "usage:read"],
      ["git.summary", "git:read"],
      ["artifacts.list", "artifacts:read"],
    ] as const;
    for (const [method, permission] of cases) {
      const others = MOD_PERMISSIONS.filter((candidate) => candidate !== permission);
      const refused = decideModRequest({
        method,
        permissions: others,
        lastUserActionAt: 0,
        now: 0,
      });
      assert.isFalse(refused.allowed);
      assert.include(refused.reason ?? "", permission);
      assert.isTrue(
        decideModRequest({ method, permissions: [permission], lastUserActionAt: null, now: 0 })
          .allowed,
      );
      assert.deepEqual(parseFrameMessage({ type: "request", requestId: 4, method }), {
        type: "request",
        requestId: 4,
        method,
        threadId: null,
      });
      assert.equal(MOD_REQUEST_PERMISSIONS[method], permission);
    }
    assert.deepEqual(
      [MOD_EVENT_PERMISSIONS["usage.changed"], MOD_EVENT_PERMISSIONS["git.changed"]],
      ["usage:read", "git:read"],
    );
    assert.equal(MOD_EVENT_PERMISSIONS["artifacts.changed"], "artifacts:read");
    // Inherited names are not methods.
    for (const method of ["toString", "constructor", "__proto__", "usage.write"]) {
      assert.isNull(parseFrameMessage({ type: "request", requestId: 1, method }));
    }
  });

  it("needs the declared permission", () => {
    const decision = decideModRequest({
      method: "threads.list",
      permissions: [],
      lastUserActionAt: null,
      now: 0,
    });
    assert.isFalse(decision.allowed);
  });

  it("reads SpecWeave progress only with specweave:read, which threads:read does not grant", () => {
    const request = { method: "specweave.list" as const, lastUserActionAt: null, now: 0 };
    assert.isFalse(decideModRequest({ ...request, permissions: ["threads:read"] }).allowed);
    assert.isTrue(decideModRequest({ ...request, permissions: ["specweave:read"] }).allowed);
    assert.deepEqual(
      parseFrameMessage({ type: "request", requestId: 3, method: "specweave.list" }),
      { type: "request", requestId: 3, method: "specweave.list", threadId: null },
    );
    assert.isNull(parseFrameMessage({ type: "request", requestId: 3, method: "specweave.write" }));
  });

  it("opens threads only right after the user used the mod", () => {
    const base = { method: "threads.open" as const, permissions: ["threads:open" as const] };
    assert.isFalse(decideModRequest({ ...base, lastUserActionAt: null, now: 10 }).allowed);
    assert.isTrue(decideModRequest({ ...base, lastUserActionAt: 0, now: 1_000 }).allowed);
    assert.isFalse(
      decideModRequest({ ...base, lastUserActionAt: 0, now: USER_ACTION_WINDOW_MS + 1 }).allowed,
    );
  });
});

describe("ToastBudget", () => {
  it("allows a few toasts per window", () => {
    const budget = new ToastBudget(2, 1_000);
    assert.isTrue(budget.take(0));
    assert.isTrue(budget.take(10));
    assert.isFalse(budget.take(20));
    assert.isTrue(budget.take(1_100));
  });
});

describe("buildModSrcdoc", () => {
  it("locks the frame down and keeps the mod inside its script", () => {
    const html = buildModSrcdoc(
      'export function register(on) { const s = "</script><img src=x>"; }',
    );
    assert.include(html, MOD_FRAME_POLICY);
    assert.include(MOD_FRAME_POLICY, "connect-src 'none'");
    assert.notInclude(html, "</script><img");
    assert.equal(escapeInlineScript("a</SCRIPT>b<!--c"), "a<\\/SCRIPT>b<\\!--c");
  });

  it("runs the mod in a worker, never in the frame that could navigate", () => {
    const html = buildModSrcdoc('export function register(on) { location.href = "x"; }');
    assert.include(MOD_FRAME_POLICY, "worker-src blob:");
    assert.include(html, "new Worker(");
    // The mod's code exists in the frame only as the worker's source string.
    assert.notMatch(html, /<script[^>]*>\s*export function register/u);
    assert.notInclude(html, 'location.href = "x"; }</script>');
  });
});

describe("the worker runtime", () => {
  it("offers the usage, Git and artifacts calls on $", () => {
    const script = buildModScript("export function register(on) {}");
    for (const call of [
      'request("usage.summary")',
      'request("git.summary")',
      'request("artifacts.list")',
    ]) {
      assert.include(script, call);
    }
  });
});

describe("buildModScript", () => {
  it("drops top-level exports and hands register to the runtime", () => {
    const script = buildModScript(
      [
        "export function register(on) {}",
        "export const helper = 1;",
        "  export async function later() {}",
        "export { helper };",
        'const text = "export const kept";',
      ].join("\n"),
    );
    assert.include(script, "\nfunction register(on) {}");
    assert.include(script, "\nconst helper = 1;");
    assert.include(script, "\n  async function later() {}");
    assert.notInclude(script, "export { helper }");
    assert.include(script, 'const text = "export const kept";');
    assert.include(script, '__studioModStart(typeof register === "function" ? register : null)');
  });
});
