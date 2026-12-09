#!/usr/bin/env node
// Applies the `delete` rows of audit ledgers to the test files.
//
//   node scripts/studio-verify/test-audit/apply.mjs <ledger.tsv>... [--dry-run] [--no-fmt]
//
// Every row is matched on the file's TypeScript AST by (describe path, title, occurrence)
// before anything is written. If one row cannot be matched exactly once, nothing is written
// and the exit code is 1. See README.md for the ledger format and the `each-row` rule.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { removeNewlyUnused } from "./cleanup.mjs";
import {
  HOOKS,
  TEST_FILE_RE,
  applyEdits,
  caseCount,
  collect,
  readLedgers,
  repoRoot,
  statementRange,
  tableOf,
  ts,
} from "./lib.mjs";

/** A statement that defines no test: declarations, hooks and `vi.*` setup calls. */
function isInert(stmt) {
  if (
    ts.isImportDeclaration(stmt) ||
    ts.isVariableStatement(stmt) ||
    ts.isFunctionDeclaration(stmt) ||
    ts.isClassDeclaration(stmt) ||
    ts.isTypeAliasDeclaration(stmt) ||
    ts.isInterfaceDeclaration(stmt) ||
    ts.isEnumDeclaration(stmt) ||
    ts.isEmptyStatement(stmt)
  ) {
    return true;
  }
  if (!ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression)) return false;
  const callee = stmt.expression.expression;
  if (ts.isIdentifier(callee)) return HOOKS.has(callee.text);
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "vi"
  );
}

/**
 * The shape of a table row, for the question "does another row already give the table this
 * type?". Literals reduce to their widened type; anything else must match as text.
 */
export function rowShape(node, nested = false) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return "string";
  if (ts.isNumericLiteral(node)) return "number";
  if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand)) return "number";
  if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
    return "boolean";
  }
  if (node.kind === ts.SyntaxKind.NullKeyword) return "null";
  if (ts.isIdentifier(node) && node.text === "undefined") return "undefined";
  if (ts.isArrayLiteralExpression(node) && !node.elements.some(ts.isSpreadElement)) {
    // A row is a tuple; an array inside a row is inferred as an array of its element types.
    const shapes = node.elements.map((element) => rowShape(element, true));
    return nested ? `Array<${[...new Set(shapes)].sort().join("|")}>` : `[${shapes.join(",")}]`;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const plain = node.properties.every(
      (p) => ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)),
    );
    if (plain) {
      const parts = node.properties.map((p) => `${p.name.text}:${rowShape(p.initializer, true)}`);
      return `{${parts.sort().join(",")}}`;
    }
  }
  return `text:${node.getText()}`;
}

/** Why rows of this table cannot be removed safely, or null when they can. */
function eachRowObstacle(item, rowNumbers) {
  const table = tableOf(item.wrapper);
  if (!table) return "the table is not an inline array literal";
  if (table.elements.some(ts.isSpreadElement)) return "the table has a spread element";
  const missing = rowNumbers.find((n) => n < 1 || n > table.elements.length);
  if (missing !== undefined) return `row ${missing} is not in the table`;
  const kept = table.elements.filter((_, i) => !rowNumbers.includes(i + 1));
  if (kept.length === 0) return "every row would go: delete the case instead";
  // With explicit type arguments, or a callback whose parameters are all annotated, the rows
  // that stay are still assignable whatever the table's inferred type becomes.
  const callback = item.node.arguments.at(-1);
  const annotated =
    callback &&
    (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
    callback.parameters.length > 0 &&
    callback.parameters.every((parameter) => parameter.type);
  if ((item.wrapper.typeArguments?.length ?? 0) > 0 || annotated) return null;
  const keptShapes = new Set(kept.map((row) => rowShape(row)));
  const narrowing = rowNumbers.find((n) => !keptShapes.has(rowShape(table.elements[n - 1])));
  if (narrowing !== undefined) {
    return `no kept row has the shape of row ${narrowing}, so the inferred row type could change`;
  }
  return null;
}

/** Plans one file. Returns the new text (null to delete the file), or refusals. */
export function planFile(file, text, rows) {
  const result = { file, refused: [], skipped: [], removed: 0, rowsRemoved: 0, warnings: [] };
  const { sf, cases, scopes } = collect(file, text);
  const removing = new Set();
  const rowCuts = new Map();
  const claimed = new Set();

  for (const row of rows) {
    const where = `${row.ledger}:${row.line}`;
    const refuse = (why) => result.refused.push(`${where} ${file} "${row.title}": ${why}`);
    const occurrence = /^(\d+)(?:\/row(\d+))?$/.exec(row.occurrence.trim() || "1");
    if (!occurrence) {
      refuse(`occurrence "${row.occurrence}" is not N or N/rowM`);
      continue;
    }
    const sameTitle = cases.filter(
      (c) => c.describe_path === row.describe_path && c.title === row.title,
    );
    const item = sameTitle.find((c) => c.occurrence === Number(occurrence[1]));
    if (!item) {
      refuse(
        sameTitle.length === 0
          ? "no case with this describe path and title"
          : `occurrence ${occurrence[1]} not found (${sameTitle.length} with this title)`,
      );
      continue;
    }
    const key = `${row.describe_path}\t${row.title}\t${row.occurrence.trim() || "1"}`;
    if (claimed.has(key)) {
      refuse("listed twice");
      continue;
    }
    claimed.add(key);
    if (!item.stmt) {
      refuse("the call is not a statement of its own (loop body, ternary or arrow body)");
      continue;
    }
    if (row.category === "each-row" || occurrence[2]) {
      if (!occurrence[2]) {
        result.skipped.push(`${where} ${file} "${row.title}": each-row without N/rowM occurrence`);
        continue;
      }
      const list = rowCuts.get(item) ?? [];
      list.push({ number: Number(occurrence[2]), where, row });
      rowCuts.set(item, list);
      continue;
    }
    removing.add(item);
  }

  const edits = [];
  for (const [item, cuts] of rowCuts) {
    if (removing.has(item)) continue;
    const numbers = cuts.map((c) => c.number);
    const obstacle = eachRowObstacle(item, numbers);
    if (obstacle) {
      for (const cut of cuts) {
        result.skipped.push(
          `${cut.where} ${file} "${cut.row.title}" row ${cut.number}: ${obstacle}`,
        );
      }
      continue;
    }
    const elements = tableOf(item.wrapper).elements;
    const gone = new Set(numbers.map((n) => n - 1));
    const lastKept = elements.findLastIndex((_, i) => !gone.has(i));
    // A removed row goes with the comma after it; the rows after the last kept one go as one
    // range that starts at that row's end, so no two ranges overlap.
    for (const index of gone) {
      if (index < lastKept) {
        edits.push({ start: elements[index].getStart(sf), end: elements[index + 1].getStart(sf) });
      }
    }
    if (lastKept < elements.length - 1) {
      edits.push({ start: elements[lastKept].getEnd(), end: elements.at(-1).getEnd() });
    }
    result.rowsRemoved += gone.size;
  }
  if (result.refused.length > 0) return result;

  // A scope is empty when every case under it goes and nothing else in it could define a test.
  const byStatement = new Map();
  for (const item of cases) if (item.stmt) byStatement.set(item.stmt, { item });
  for (const scope of scopes) if (scope.stmt) byStatement.set(scope.stmt, { scope });
  const emptied = new Map();
  const bodyIsEmpty = (statements) =>
    statements.every((stmt) => {
      const known = byStatement.get(stmt);
      if (known?.item) return removing.has(known.item);
      if (known?.scope) return caseCount(known.scope) === 0 || isEmptied(known.scope);
      return isInert(stmt);
    });
  const isEmptied = (scope) => {
    if (!emptied.has(scope)) {
      const body = scope.callback?.body;
      const emptiedNow =
        Boolean(scope.stmt) &&
        caseCount(scope) > 0 &&
        Boolean(body) &&
        ts.isBlock(body) &&
        bodyIsEmpty(body.statements);
      emptied.set(scope, emptiedNow);
    }
    return emptied.get(scope);
  };
  for (const scope of scopes)
    if (isEmptied(scope)) edits.push(statementRange(sf, text, scope.stmt));
  for (const item of removing) edits.push(statementRange(sf, text, item.stmt));
  result.removed = removing.size;

  if (cases.length > 0 && removing.size === cases.length) {
    if (bodyIsEmpty(sf.statements)) {
      result.text = null;
      return result;
    }
    result.warnings.push(`${file}: no test case is left but other statements remain; review it`);
  }
  if (edits.length === 0) {
    result.text = text;
    return result;
  }
  const cut = applyEdits(text, edits);
  const cleaned = removeNewlyUnused(file, text, cut);
  result.text = cleaned.text;
  for (const note of cleaned.left) result.warnings.push(`${file}: left unused, ${note}`);
  return result;
}

export function run(root, ledgers, { dryRun = false, format = true, log = console.log } = {}) {
  const rows = readLedgers(ledgers);
  const deletes = rows.filter((r) => r.verdict === "delete");
  const other = rows.length - deletes.length;
  const refused = [];
  const byFile = new Map();
  for (const row of deletes) {
    const where = `${row.ledger}:${row.line}`;
    const abs = NodePath.resolve(root, row.file);
    if (NodePath.isAbsolute(row.file) || NodePath.relative(root, abs).startsWith("..")) {
      refused.push(`${where} ${row.file}: not a path inside the repository`);
    } else if (!TEST_FILE_RE.test(row.file)) {
      refused.push(`${where} ${row.file}: not a test file`);
    } else if (!NodeFS.existsSync(abs)) {
      refused.push(`${where} ${row.file}: file not found`);
    } else {
      byFile.set(row.file, [...(byFile.get(row.file) ?? []), row]);
    }
  }

  const plans = [];
  for (const [file, fileRows] of byFile) {
    const text = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
    if (fileRows.some((r) => r.title.trim() === "*")) {
      plans.push({
        file,
        text: null,
        removed: collect(file, text).cases.length,
        rowsRemoved: 0,
        refused: [],
        skipped: [],
        warnings: [],
        before: text,
      });
    } else {
      plans.push({ ...planFile(file, text, fileRows), before: text });
    }
  }
  for (const plan of plans) refused.push(...plan.refused);
  const skipped = plans.flatMap((p) => p.skipped);
  const warnings = plans.flatMap((p) => p.warnings);

  if (refused.length > 0) {
    log(`REFUSED ${refused.length} row(s); nothing was written:`);
    for (const line of refused) log(`  ${line}`);
    return { exitCode: 1, refused, skipped, warnings, plans };
  }

  const deleted = plans.filter((p) => p.text === null).map((p) => p.file);
  const edited = plans.filter((p) => p.text !== null && p.text !== p.before).map((p) => p.file);
  if (!dryRun) {
    for (const plan of plans) {
      const abs = NodePath.join(root, plan.file);
      if (plan.text === null) NodeFS.rmSync(abs);
      else if (plan.text !== plan.before) NodeFS.writeFileSync(abs, plan.text);
    }
    const vp = NodePath.join(root, "node_modules/vite-plus/bin/vp");
    if (format && edited.length > 0) {
      if (!NodeFS.existsSync(vp)) {
        warnings.push("vp not found: run `vp fmt` on the edited files yourself");
      } else {
        for (let i = 0; i < edited.length; i += 200) {
          const fmt = NodeChildProcess.spawnSync(
            process.execPath,
            [vp, "fmt", ...edited.slice(i, i + 200)],
            {
              cwd: root,
              encoding: "utf8",
            },
          );
          if (fmt.status !== 0)
            warnings.push(`vp fmt failed: ${(fmt.stderr || fmt.stdout).trim()}`);
        }
      }
    }
  }

  const cases = plans.reduce((n, p) => n + p.removed, 0);
  const tableRows = plans.reduce((n, p) => n + p.rowsRemoved, 0);
  log(dryRun ? "DRY RUN, nothing written" : "APPLIED");
  log(`cases removed: ${cases}`);
  log(`table rows removed: ${tableRows}`);
  log(`files edited: ${edited.length}`);
  log(`files deleted: ${deleted.length}`);
  for (const file of deleted) log(`  deleted ${file}`);
  log(`rows skipped: ${skipped.length}`);
  for (const line of skipped) log(`  ${line}`);
  if (other > 0) log(`rows with another verdict (not applied): ${other}`);
  if (warnings.length > 0) {
    log(`warnings: ${warnings.length}`);
    for (const line of warnings) log(`  ${line}`);
  }
  return { exitCode: 0, refused, skipped, warnings, plans, cases, deleted, edited };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const ledgers = argv.filter((a) => !a.startsWith("--"));
  if (ledgers.length === 0 || argv.includes("--help")) {
    console.error("usage: apply.mjs <ledger.tsv>... [--dry-run] [--no-fmt]");
    process.exitCode = 2;
  } else {
    try {
      const result = run(repoRoot(), ledgers, {
        dryRun: argv.includes("--dry-run"),
        format: !argv.includes("--no-fmt"),
      });
      process.exitCode = result.exitCode;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
