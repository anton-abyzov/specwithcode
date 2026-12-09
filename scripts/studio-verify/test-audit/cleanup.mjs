// Removes imports, helpers and locals that deleting test cases left unused. A one-file
// TypeScript program with `noUnusedLocals` names them; only names that were in use before the
// deletion are touched, and a declaration whose initializer may have a side effect stays and
// is reported instead.
import { applyEdits, parse, scriptKindOf, statementRange, ts } from "./lib.mjs";

// 6133 declared but never read, 6192 all imports unused, 6196 declared but never used,
// 6198 all destructured elements unused, 6199 all variables unused.
const UNUSED_CODES = new Set([6133, 6192, 6196, 6198, 6199]);

const OPTIONS = {
  noResolve: true,
  noLib: true,
  noEmit: true,
  noUnusedLocals: true,
  allowJs: true,
  checkJs: true,
  types: [],
  jsx: ts.JsxEmit.Preserve,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
};

export function unusedDiagnostics(fileName, text) {
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.ESNext,
    true,
    scriptKindOf(fileName),
  );
  const host = {
    getSourceFile: (name) => (name === fileName ? sf : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (name) => name === fileName,
    readFile: (name) => (name === fileName ? text : undefined),
    directoryExists: () => true,
    getDirectories: () => [],
  };
  const program = ts.createProgram([fileName], OPTIONS, host);
  const diagnostics = program
    .getSemanticDiagnostics(sf)
    .filter((d) => UNUSED_CODES.has(d.code) && d.file === sf)
    .map((d) => ({ start: d.start, end: d.start + d.length, code: d.code }));
  return { sf, diagnostics };
}

function nodeAt(sf, start, end) {
  let best = sf;
  const visit = (node) => {
    if (node.getStart(sf) <= start && node.getEnd() >= end) {
      best = node;
      ts.forEachChild(node, visit);
    }
  };
  ts.forEachChild(sf, visit);
  return best;
}

const PURE_NEW = new Set(["Map", "Set", "WeakMap", "WeakSet", "Array", "Date", "URL", "Error"]);
const PURE_CALLS = new Set(["vi.fn", "Object.freeze", "Symbol", "String", "Number", "Boolean"]);
const PURE_METHODS = new Set(["repeat", "join", "slice", "concat", "split", "trim", "padStart"]);
const ASSIGNMENT_FIRST = ts.SyntaxKind.FirstAssignment;
const ASSIGNMENT_LAST = ts.SyntaxKind.LastAssignment;

/** True when evaluating the expression cannot do anything a test could depend on. */
export function isPure(node) {
  if (!node) return true;
  switch (node.kind) {
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NumericLiteral:
    case ts.SyntaxKind.BigIntLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
    case ts.SyntaxKind.RegularExpressionLiteral:
    case ts.SyntaxKind.TrueKeyword:
    case ts.SyntaxKind.FalseKeyword:
    case ts.SyntaxKind.NullKeyword:
    case ts.SyntaxKind.Identifier:
    case ts.SyntaxKind.ArrowFunction:
    case ts.SyntaxKind.FunctionExpression:
    case ts.SyntaxKind.OmittedExpression:
      return true;
    default:
  }
  if (ts.isPropertyAccessExpression(node)) return isPure(node.expression);
  if (ts.isElementAccessExpression(node)) {
    return isPure(node.expression) && isPure(node.argumentExpression);
  }
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSpreadElement(node)
  ) {
    return isPure(node.expression);
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(isPure);
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every((p) => {
      if (ts.isPropertyAssignment(p)) {
        const nameIsPure = !ts.isComputedPropertyName(p.name) || isPure(p.name.expression);
        return nameIsPure && isPure(p.initializer);
      }
      if (ts.isSpreadAssignment(p)) return isPure(p.expression);
      return true;
    });
  }
  if (ts.isTemplateExpression(node)) return node.templateSpans.every((s) => isPure(s.expression));
  if (ts.isPrefixUnaryExpression(node)) {
    const mutates =
      node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken;
    return !mutates && isPure(node.operand);
  }
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op >= ASSIGNMENT_FIRST && op <= ASSIGNMENT_LAST) return false;
    return isPure(node.left) && isPure(node.right);
  }
  if (ts.isConditionalExpression(node)) {
    return isPure(node.condition) && isPure(node.whenTrue) && isPure(node.whenFalse);
  }
  if (ts.isNewExpression(node)) {
    return (
      ts.isIdentifier(node.expression) &&
      PURE_NEW.has(node.expression.text) &&
      (node.arguments ?? []).every(isPure)
    );
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const known =
      PURE_CALLS.has(callee.getText()) ||
      (ts.isPropertyAccessExpression(callee) &&
        PURE_METHODS.has(callee.name.text) &&
        isPure(callee.expression));
    return known && node.arguments.every(isPure);
  }
  return false;
}

function isTopLevelOrBlock(stmt) {
  return ts.isSourceFile(stmt.parent) || ts.isBlock(stmt.parent) || ts.isModuleBlock(stmt.parent);
}

function countIdentifier(sf, name) {
  let count = 0;
  const visit = (node) => {
    if (ts.isIdentifier(node) && node.text === name) count += 1;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return count;
}

/** One pass: edits for the unused names that are new, and notes for the ones left alone. */
function planPass(fileName, text, baseline) {
  const { sf, diagnostics } = unusedDiagnostics(fileName, text);
  const edits = [];
  const left = [];
  const imports = new Map();
  const nameOf = (d) => text.slice(d.start, d.end);
  const leave = (d, why) => {
    const line = sf.getLineAndCharacterOfPosition(d.start).line + 1;
    left.push(`line ${line}: ${nameOf(d).split("\n")[0].slice(0, 60)} (${why})`);
  };
  const removeStatement = (stmt) => edits.push(statementRange(sf, text, stmt));

  const removeVariable = (d, decl) => {
    const list = decl.parent;
    const stmt = list.parent;
    if (!ts.isVariableDeclarationList(list) || !ts.isVariableStatement(stmt)) {
      return leave(d, "not a plain declaration");
    }
    if (!isTopLevelOrBlock(stmt)) return leave(d, "not a plain declaration");
    if (list.declarations.length !== 1) return leave(d, "declared with other variables");
    if (ts.isIdentifier(decl.name) && countIdentifier(sf, decl.name.text) > 1) {
      return leave(d, "still assigned somewhere");
    }
    if (!isPure(decl.initializer)) return leave(d, "initializer may have a side effect");
    return removeStatement(stmt);
  };

  for (const d of diagnostics) {
    if (baseline.has(nameOf(d))) continue;
    const node = nodeAt(sf, d.start, d.end);
    if (ts.isImportDeclaration(node)) {
      imports.set(node, "all");
      continue;
    }
    if (ts.isVariableDeclarationList(node) || ts.isVariableStatement(node)) {
      leave(d, "several unused variables in one statement");
      continue;
    }
    if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
      if (ts.isVariableDeclaration(node.parent)) removeVariable(d, node.parent);
      else leave(d, "destructured parameter");
      continue;
    }
    if (!ts.isIdentifier(node)) {
      leave(d, "unrecognized declaration");
      continue;
    }
    const parent = node.parent;
    const importDeclaration =
      ts.isImportSpecifier(parent) || ts.isNamespaceImport(parent) || ts.isImportClause(parent)
        ? ts.findAncestor(parent, ts.isImportDeclaration)
        : null;
    if (importDeclaration) {
      const names = imports.get(importDeclaration) ?? new Set();
      if (names !== "all") imports.set(importDeclaration, names.add(node.text));
    } else if (ts.isVariableDeclaration(parent) && parent.name === node) {
      removeVariable(d, parent);
    } else if (ts.isBindingElement(parent) && parent.name === node) {
      const pattern = parent.parent;
      const declared = ts.isVariableDeclaration(pattern.parent);
      const hasRest = pattern.elements.some((el) => ts.isBindingElement(el) && el.dotDotDotToken);
      if (!declared || !ts.isObjectBindingPattern(pattern) || hasRest) {
        leave(d, "destructuring that cannot be trimmed safely");
      } else {
        const next = pattern.elements[pattern.elements.indexOf(parent) + 1];
        edits.push({ start: parent.getStart(sf), end: next ? next.getStart(sf) : parent.getEnd() });
      }
    } else if (
      (ts.isFunctionDeclaration(parent) ||
        ts.isClassDeclaration(parent) ||
        ts.isTypeAliasDeclaration(parent) ||
        ts.isInterfaceDeclaration(parent) ||
        ts.isEnumDeclaration(parent)) &&
      parent.name === node &&
      isTopLevelOrBlock(parent)
    ) {
      removeStatement(parent);
    } else {
      leave(d, "unrecognized declaration");
    }
  }

  for (const [declaration, unused] of imports) {
    const clause = declaration.importClause;
    const named =
      clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
        ? clause.namedBindings
        : null;
    const namespace =
      clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)
        ? clause.namedBindings
        : null;
    const isUnused = (id) => unused === "all" || unused.has(id.text);
    const keepDefault = clause?.name && !isUnused(clause.name);
    const keepNamespace = namespace && !isUnused(namespace.name);
    const keptNamed = named ? named.elements.filter((el) => !isUnused(el.name)) : [];
    if (!keepDefault && !keepNamespace && keptNamed.length === 0) {
      removeStatement(declaration);
      continue;
    }
    const parts = [];
    if (keepDefault) parts.push(clause.name.text);
    if (keepNamespace) parts.push(namespace.getText(sf));
    if (keptNamed.length > 0) parts.push(`{ ${keptNamed.map((el) => el.getText(sf)).join(", ")} }`);
    const typeOnly = clause.isTypeOnly ? "type " : "";
    edits.push({
      start: clause.getStart(sf),
      end: clause.getEnd(),
      text: `${typeOnly}${parts.join(", ")}`,
    });
  }
  return { edits, left };
}

/**
 * Repeats until nothing new is unused. `before` is the file text before any test was removed:
 * names already unused there are never touched.
 */
export function removeNewlyUnused(fileName, before, after) {
  const baseline = new Set(
    unusedDiagnostics(fileName, before).diagnostics.map((d) => before.slice(d.start, d.end)),
  );
  let text = after;
  let left = [];
  for (let pass = 0; pass < 25; pass += 1) {
    const plan = planPass(fileName, text, baseline);
    left = plan.left;
    if (plan.edits.length === 0) break;
    text = applyEdits(text, plan.edits);
  }
  // A cleanup that breaks the syntax is never written.
  const broken = parse(fileName, text).parseDiagnostics.length > 0;
  if (broken)
    return { text: after, left: ["cleanup skipped: it would have produced invalid syntax"] };
  return { text, left };
}
