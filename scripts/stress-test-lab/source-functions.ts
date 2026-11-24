import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContext, Script } from 'node:vm';
import ts from 'typescript';

const sourcePath = fileURLToPath(new URL('../../src/context/pos-context.tsx', import.meta.url));
const sourceText = readFileSync(sourcePath, 'utf8');
const sourceFile = ts.createSourceFile(sourcePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

/** Identifies the complete production source used by this process, not a copied fixture. */
export const productionSourceHash = createHash('sha256').update(sourceText).digest('hex');
export type CallbackName = 'fetchFullProducts' | 'saleTransaction';
export type ExpressionPredicate = (node: ts.Expression, source: ts.SourceFile) => boolean;

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, child => { walk(child, visit); });
}

function isAsyncCallback(node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression {
  return (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    !!node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword);
}

function namedPredicate(name: CallbackName): ExpressionPredicate {
  return node => {
    if (!isAsyncCallback(node)) return false;
    const call = node.parent;
    if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return false;
    if (name === 'fetchFullProducts') {
      const declaration = call.parent;
      return call.expression.text === 'useCallback' && call.arguments[0] === node &&
        ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) &&
        declaration.name.text === name;
    }
    if (name !== 'saleTransaction') throw new Error(`Unknown production callback: ${name}`);
    if (call.expression.text !== 'runTransaction' || call.arguments[1] !== node) return false;
    const declarations = new Set<string>();
    walk(node.body, child => {
      if (ts.isVariableDeclaration(child) && ts.isIdentifier(child.name)) declarations.add(child.name.text);
    });
    return declarations.has('seenReceipts') && declarations.has('liveActions');
  };
}

/** Extract exactly one expression inside POSProvider. A predicate receives AST nodes, not source regexes. */
export function extractExpression(selector: CallbackName | ExpressionPredicate): string {
  const providers: ts.FunctionDeclaration[] = [];
  walk(sourceFile, node => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'POSProvider') providers.push(node);
  });
  if (providers.length !== 1 || !providers[0].body) {
    throw new Error(`Expected exactly one POSProvider body in ${sourcePath}; found ${providers.length}`);
  }
  const predicate = typeof selector === 'string' ? namedPredicate(selector) : selector;
  const matches: ts.Expression[] = [];
  walk(providers[0].body, node => {
    if (ts.isExpression(node) && predicate(node, sourceFile)) matches.push(node);
  });
  if (matches.length !== 1) {
    const lines = matches.map(node => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1);
    throw new Error(`Expected exactly one ${typeof selector === 'string' ? selector : 'predicate'} expression in POSProvider; found ${matches.length} (lines: ${lines.join(', ') || 'none'}). Update the lab explicitly for production drift.`);
  }
  return matches[0].getText(sourceFile);
}

const blockedGlobals = [
  'require', 'process', 'module', 'exports', 'global', 'fetch', 'XMLHttpRequest',
  'WebSocket', 'Worker', 'SharedWorker', 'importScripts', 'Buffer',
];

// Only trusted repository expressions execute here; node:vm is not an adversarial sandbox.
export function loadCallback(name: CallbackName, bindings: Record<string, unknown>): any {
  for (const key of blockedGlobals) {
    if (Object.prototype.hasOwnProperty.call(bindings, key)) throw new Error(`Forbidden VM binding: ${key}`);
  }
  const compiled = ts.transpileModule(`(${extractExpression(name)})`, {
    fileName: `${name}.ts`,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true },
    reportDiagnostics: true,
  });
  const errors = compiled.diagnostics?.filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error) || [];
  if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: file => file, getCurrentDirectory: () => '', getNewLine: () => '\n',
  }));
  const globals = Object.assign(Object.create(null), bindings);
  for (const key of blockedGlobals) {
    Object.defineProperty(globals, key, { value: undefined, writable: false, configurable: false });
  }
  const sandbox = createContext(globals, {
    name: `zeneva-lab:${name}`,
    codeGeneration: { strings: false, wasm: false },
  });
  // No importModuleDynamically hook: dynamic imports fail instead of loading host modules.
  const callback = new Script(compiled.outputText, { filename: `${sourcePath}#${name}` })
    .runInContext(sandbox, { timeout: 1_000 });
  if (typeof callback !== 'function') throw new Error(`${name} did not evaluate to a function`);
  return callback;
}
