// Shared parsing for the test audit tools: finds test cases and their describe scopes in a
// test file with the TypeScript AST. TypeScript 7 ships no JavaScript parser, so this uses the
// `typescript-legacy` (TypeScript 6) package that scripts/ already depends on.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import ts from "typescript-legacy";

export { ts };

export const TEST_FILE_RE = /\.test\.(?:[cm]?[jt]s|[jt]sx)$/;

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".repos",
  ".vite-plus",
  "dist",
  "dist-electron",
  "build",
  "coverage",
]);

const TEST_MODULES = new Set(["vitest", "@effect/vitest", "vite-plus/test", "node:test"]);
const CASE_NAMES = new Set(["it", "test"]);
const SCOPE_NAMES = new Set(["describe", "suite"]);
// Property names that may follow a test or describe root. Anything else (`test.provider`,
// `it.layer` without its second call) is not a test call.
const MODIFIERS = new Set([
  "effect",
  "live",
  "scoped",
  "scopedLive",
  "skip",
  "only",
  "todo",
  "concurrent",
  "sequential",
  "fails",
  "failing",
  "each",
  "for",
  "skipIf",
  "runIf",
  "prop",
  "flakyTest",
]);
// Modifiers called once with a table or a condition and then again with the title.
const WRAPPING = new Set(["each", "for", "skipIf", "runIf"]);
const LOOP_METHODS = new Set(["forEach", "map", "flatMap"]);
export const HOOKS = new Set([
  "beforeEach",
  "afterEach",
  "beforeAll",
  "afterAll",
  "before",
  "after",
]);

export function toPosix(p) {
  return p.split(NodePath.sep).join("/");
}

/** Every test file under the given paths, relative to root, sorted. */
export function listTestFiles(root, paths) {
  const found = new Set();
  const visit = (abs) => {
    let stat;
    try {
      stat = NodeFS.statSync(abs);
    } catch {
      throw new Error(`no such path: ${toPosix(NodePath.relative(root, abs)) || abs}`);
    }
    if (stat.isDirectory()) {
      for (const entry of NodeFS.readdirSync(abs, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) visit(NodePath.join(abs, entry.name));
        } else if (entry.isFile() && TEST_FILE_RE.test(entry.name)) {
          found.add(toPosix(NodePath.relative(root, NodePath.join(abs, entry.name))));
        }
      }
    } else if (TEST_FILE_RE.test(abs)) {
      found.add(toPosix(NodePath.relative(root, abs)));
    }
  };
  for (const p of paths) visit(NodePath.resolve(root, p));
  return [...found].sort();
}

export function scriptKindOf(fileName) {
  if (fileName.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (fileName.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function parse(fileName, text) {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.ESNext, true, scriptKindOf(fileName));
}

/** Titles and describe paths are stored on one line, in the ledger and in the inventory. */
export function normalizeTitle(s) {
  return s.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t");
}

function isFunctionLike(node) {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

function chainOf(expr) {
  const props = [];
  let e = expr;
  while (ts.isPropertyAccessExpression(e)) {
    props.unshift(e.name.text);
    e = e.expression;
  }
  return ts.isIdentifier(e) ? { root: e.text, props } : null;
}

function collectRoots(sf) {
  const roots = new Map();
  for (const name of CASE_NAMES) roots.set(name, { type: "case", canonical: name });
  for (const name of SCOPE_NAMES) roots.set(name, { type: "scope", canonical: name });
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (!TEST_MODULES.has(stmt.moduleSpecifier.text)) continue;
    const clause = stmt.importClause;
    if (!clause) continue;
    if (clause.name) roots.set(clause.name.text, { type: "case", canonical: "test" });
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      roots.set(bindings.name.text, { type: "namespace" });
    } else if (bindings) {
      for (const el of bindings.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (CASE_NAMES.has(imported)) {
          roots.set(el.name.text, { type: "case", canonical: imported });
        } else if (SCOPE_NAMES.has(imported)) {
          roots.set(el.name.text, { type: "scope", canonical: imported });
        } else if (imported === "layer") {
          roots.set(el.name.text, { type: "layer" });
        }
      }
    }
  }
  // `const layer = it.layer(L)` makes `layer("name", (it) => ...)` a scope.
  const findAliases = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer)
    ) {
      const chain = chainOf(node.initializer.expression);
      const root = chain && roots.get(chain.root);
      const isLayerCall =
        root &&
        ((root.type === "case" && chain.props.length === 1 && chain.props[0] === "layer") ||
          (root.type === "layer" && chain.props.length === 0));
      if (isLayerCall) roots.set(node.name.text, { type: "layerAlias" });
    }
    ts.forEachChild(node, findAliases);
  };
  findAliases(sf);
  return roots;
}

/** What a call expression is: a test case, a describe-like scope, or neither (null). */
function classify(call, roots) {
  let callee = call.expression;
  let wrapper = null;
  if (ts.isCallExpression(callee)) {
    wrapper = callee;
    callee = wrapper.expression;
  } else if (ts.isTaggedTemplateExpression(callee)) {
    wrapper = callee;
    callee = wrapper.tag;
  }
  const chain = chainOf(callee);
  if (!chain) return null;
  let root = roots.get(chain.root);
  if (!root) return null;
  let props = chain.props;
  if (root.type === "namespace") {
    if (CASE_NAMES.has(props[0])) root = { type: "case", canonical: props[0] };
    else if (SCOPE_NAMES.has(props[0])) root = { type: "scope", canonical: props[0] };
    else return null;
    props = props.slice(1);
  }
  if (root.type === "layerAlias") {
    return !wrapper && props.length === 0 ? { type: "scope", kind: "it.layer", wrapper } : null;
  }
  if (root.type === "layer") {
    return wrapper && props.length === 0 ? { type: "scope", kind: "layer", wrapper } : null;
  }
  const last = props.at(-1);
  if (last === "layer") {
    return wrapper && props.length === 1 && root.type === "case"
      ? { type: "scope", kind: `${root.canonical}.layer`, wrapper }
      : null;
  }
  if (props.some((p) => !MODIFIERS.has(p))) return null;
  if (WRAPPING.has(last) !== Boolean(wrapper)) return null;
  const kind = [root.canonical, ...props].join(".");
  if (root.type === "scope") return { type: "scope", kind, wrapper };
  if (call.arguments.length === 0) return null;
  return { type: "case", kind, wrapper };
}

function titleOf(arg, sf) {
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
    return { title: normalizeTitle(arg.text), isStatic: true };
  }
  return { title: normalizeTitle(arg.getText(sf)), isStatic: false };
}

/** The statement a call can be removed as, or null when the call is part of something larger. */
function statementOf(call) {
  const p = call.parent;
  if (ts.isExpressionStatement(p) && (ts.isSourceFile(p.parent) || ts.isBlock(p.parent))) return p;
  return null;
}

/** Rows of an `.each` or `.for` table when it is an inline array literal, else null. */
export function tableOf(wrapper) {
  if (!wrapper || !ts.isCallExpression(wrapper)) return null;
  const name = ts.isPropertyAccessExpression(wrapper.expression)
    ? wrapper.expression.name.text
    : "";
  if (name !== "each" && name !== "for") return null;
  const table = wrapper.arguments[0];
  return table && ts.isArrayLiteralExpression(table) ? table : null;
}

/** Row count of a table, also through `as const` and `satisfies`; null when it is not inline. */
function rowCountOf(wrapper) {
  if (!wrapper || !ts.isCallExpression(wrapper)) return null;
  let table = wrapper.arguments[0];
  while (table && (ts.isAsExpression(table) || ts.isSatisfiesExpression(table))) {
    table = table.expression;
  }
  return table && ts.isArrayLiteralExpression(table) ? table.elements.length : null;
}

function isEachWrapper(wrapper) {
  if (!wrapper) return false;
  const callee = ts.isCallExpression(wrapper) ? wrapper.expression : wrapper.tag;
  return ts.isPropertyAccessExpression(callee) && ["each", "for"].includes(callee.name.text);
}

const SIGNAL_PATTERNS = {
  timers:
    /\b(?:setTimeout|setInterval|sleep|Effect\.sleep|Effect\.delay|useFakeTimers|advanceTimersByTime(?:Async)?|runAllTimers(?:Async)?|TestClock\.adjust)\s*\(/g,
  wall_clock: /\b(?:Date\.now|performance\.now)\s*\(/g,
  called_with: /\.toHaveBeen(?:Last|Nth)?CalledWith\s*\(/g,
  expects: /\b(?:expect|assert(?:\.\w+)?)\s*\(/g,
};
const READ_FILE_RE = /\b(?:readFileSync|readFile|readFileString)\s*\(([^)]*)/g;
const SOURCE_PATH_RE = /\.(?:[cm]?[jt]sx?|css|ya?ml|sh|py)["'`]|import\.meta|__dirname|__filename/;

function signalsOf(text) {
  const signals = {};
  for (const [name, re] of Object.entries(SIGNAL_PATTERNS)) {
    signals[name] = (text.match(re) ?? []).length;
  }
  let reads = 0;
  for (const m of text.matchAll(READ_FILE_RE)) if (SOURCE_PATH_RE.test(m[1])) reads += 1;
  signals.reads_source = reads;
  return signals;
}

/**
 * Parses one test file. Returns the source file, the cases in document order and the scopes
 * (describe blocks and `it.layer` blocks). Records carry `node`, `stmt`, `scope` and `wrapper`
 * for apply; `toRecord` strips them for output.
 */
export function collect(file, text) {
  const sf = parse(file, text);
  const roots = collectRoots(sf);
  const cases = [];
  const scopes = [];
  const seen = new Map();
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

  const walk = (node, ctx) => {
    if (ts.isCallExpression(node)) {
      const found = classify(node, roots);
      if (found?.type === "scope") {
        const args = node.arguments;
        const callback = args.findLast(isFunctionLike);
        const titled = args[0] && !isFunctionLike(args[0]) ? titleOf(args[0], sf) : null;
        const each = isEachWrapper(found.wrapper);
        const scope = {
          kind: found.kind,
          title: titled?.title ?? null,
          path: titled ? [...ctx.path, titled.title] : ctx.path,
          node,
          stmt: statementOf(node),
          callback,
          parent: ctx.scope,
          cases: [],
          children: [],
          rows: each ? rowCountOf(found.wrapper) : 1,
        };
        scopes.push(scope);
        ctx.scope?.children.push(scope);
        if (callback) {
          if (found.kind.endsWith("layer") && callback.parameters[0]) {
            const param = callback.parameters[0].name;
            if (ts.isIdentifier(param)) roots.set(param.text, { type: "case", canonical: "it" });
          }
          const flags = new Set(ctx.flags);
          if (each) flags.add("describe-each");
          if (titled && !titled.isStatic) flags.add("describe-title");
          if (found.wrapper && !each) flags.add("conditional");
          walk(callback.body, { path: scope.path, scope, flags });
        }
        return;
      }
      if (found?.type === "case") {
        const { title, isStatic } = titleOf(node.arguments[0], sf);
        const describePath = ctx.path.join(" > ");
        const key = `${describePath}\t${title}`;
        const occurrence = (seen.get(key) ?? 0) + 1;
        seen.set(key, occurrence);
        const stmt = statementOf(node);
        const each = isEachWrapper(found.wrapper);
        const flags = new Set(ctx.flags);
        if (each) flags.add("each");
        if (!isStatic) flags.add("title");
        if (found.wrapper && !each) flags.add("conditional");
        if (!stmt) flags.add("not-a-statement");
        const start = (stmt ?? node).getStart(sf);
        const end = (stmt ?? node).getEnd();
        const item = {
          file,
          describe_path: describePath,
          title,
          occurrence,
          kind: found.kind,
          start_line: lineOf(start),
          end_line: lineOf(end),
          lines: lineOf(end) - lineOf(start) + 1,
          rows: each ? rowCountOf(found.wrapper) : 1,
          dynamic: [...flags].sort(),
          skipped: /\b(?:skip|todo|skipIf|runIf|fails|failing)\b/.test(found.kind),
          ...signalsOf(text.slice(start, end)),
          node,
          stmt,
          scope: ctx.scope,
          wrapper: found.wrapper,
        };
        cases.push(item);
        ctx.scope?.cases.push(item);
        return;
      }
    }
    let next = ctx;
    if (
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      next = { ...ctx, flags: new Set(ctx.flags).add("loop") };
    } else if (ts.isFunctionLike(node)) {
      const p = node.parent;
      const isLoopCallback =
        ts.isCallExpression(p) &&
        p.arguments.includes(node) &&
        ts.isPropertyAccessExpression(p.expression) &&
        LOOP_METHODS.has(p.expression.name.text);
      next = { ...ctx, flags: new Set(ctx.flags).add(isLoopCallback ? "loop" : "helper") };
    }
    ts.forEachChild(node, (child) => walk(child, next));
  };
  walk(sf, { path: [], scope: null, flags: new Set() });
  return { sf, cases, scopes };
}

/** How many tests a case runs as: table rows times the rows of every enclosing `.each`. */
export function executedEstimate(item) {
  let count = item.rows ?? 1;
  for (let scope = item.scope; scope; scope = scope.parent) count *= scope.rows ?? 1;
  return count;
}

export function toRecord(item) {
  const { node: _node, stmt: _stmt, scope: _scope, wrapper: _wrapper, ...record } = item;
  return { ...record, executed_estimate: executedEstimate(item) };
}

export function caseCount(scope) {
  return scope.cases.length + scope.children.reduce((n, child) => n + caseCount(child), 0);
}

const DIRECTIVE_RE =
  /@vitest-environment|@jest-environment|@ts-|@jsx|eslint-|oxlint-|biome-|prettier-|istanbul|v8 ignore|c8 ignore|quarantine:|[Cc]opyright|SPDX/;

const NEXT_LINE_RE = /-next-line|@ts-expect-error|@ts-ignore/;

/**
 * The text range that removes a statement: its line, the comment block directly above it and
 * the blank lines that would be left doubled. A file's first statement keeps the comments above
 * it, because they are the file header.
 */
export function statementRange(sf, text, stmt) {
  let start = stmt.getStart(sf);
  const isFirstInFile = ts.isSourceFile(stmt.parent) && stmt.parent.statements[0] === stmt;
  const comments = ts.getLeadingCommentRanges(text, stmt.getFullStart()) ?? [];
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const comment = comments[i];
    const gap = text.slice(comment.end, start);
    if (/\S/.test(gap) || (gap.match(/\n/g) ?? []).length > 1) break;
    const body = text.slice(comment.pos, comment.end);
    // A next-line directive belongs to the statement and goes with it, or it would be reported
    // as having no effect. Other directives and a file header stay.
    if (!NEXT_LINE_RE.test(body) && (isFirstInFile || DIRECTIVE_RE.test(body))) break;
    const lineStart = text.lastIndexOf("\n", comment.pos - 1) + 1;
    if (/\S/.test(text.slice(lineStart, comment.pos))) break;
    start = comment.pos;
  }
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  if (!/\S/.test(text.slice(lineStart, start))) start = lineStart;
  let end = stmt.getEnd();
  const rest = /^[ \t]*(?:\/\/[^\n]*)?\r?\n/.exec(text.slice(end));
  if (rest) end += rest[0].length;
  if (start === 0 || /\n[ \t]*\n$/.test(text.slice(0, start))) {
    let blank;
    while ((blank = /^[ \t]*\r?\n/.exec(text.slice(end)))) end += blank[0].length;
  }
  return { start, end };
}

/** Applies `{start, end, text?}` edits to a string. Ranges inside another range are dropped. */
export function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const edit of sorted) {
    const last = kept.at(-1);
    if (last && edit.start < last.end) {
      if (edit.end > last.end) throw new Error("overlapping edits");
      continue;
    }
    kept.push(edit);
  }
  let out = text;
  for (const edit of kept.toReversed()) {
    out = out.slice(0, edit.start) + (edit.text ?? "") + out.slice(edit.end);
  }
  return out;
}

export const LEDGER_COLUMNS = [
  "file",
  "describe_path",
  "title",
  "occurrence",
  "verdict",
  "category",
  "reason",
  "twin_or_target",
];

/** Reads ledger files into rows. The header line, blank lines and `#` lines are skipped. */
export function readLedgers(files) {
  const rows = [];
  for (const ledger of files) {
    const lines = NodeFS.readFileSync(ledger, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      if (line.trim() === "" || line.startsWith("#")) return;
      const cells = line.split("\t");
      if (cells[0] === "file" && cells[1] === "describe_path") return;
      const row = { ledger, line: index + 1 };
      LEDGER_COLUMNS.forEach((name, i) => {
        row[name] = cells[i] ?? "";
      });
      row.file = toPosix(row.file.trim());
      row.verdict = row.verdict.trim();
      row.category = row.category.trim();
      rows.push(row);
    });
  }
  return rows;
}

export function repoRoot(start = process.cwd()) {
  let dir = NodePath.resolve(start);
  for (;;) {
    if (NodeFS.existsSync(NodePath.join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = NodePath.dirname(dir);
    if (parent === dir)
      throw new Error("run this inside the repository (no pnpm-workspace.yaml found)");
    dir = parent;
  }
}
