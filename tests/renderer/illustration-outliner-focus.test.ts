import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRowListFocus } from '../../src/renderer/use-layer-list-focus';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'IllustrationLayers')!;
let binding = ''; const rowBindings: string[] = [];
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'outlinerFocusProps') binding = node.initializer!.getText(parsed);
  if (ts.isJsxSpreadAttribute(node) && node.expression.getText(parsed).startsWith('outlinerFocusProps(')) rowBindings.push(node.expression.getText(parsed));
  ts.forEachChild(node, visit);
}; visit(panel);
const compiled = ts.transpileModule(`(${binding})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown }; vi.stubGlobal('document', dom);
  const node = (kind: 'layer' | 'object', id: string) => ({ dataset: { [`${kind}Id`]: id }, isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() });
  const nodes = [node('layer', 'layer'), node('object', 'a'), node('object', 'b'), node('object', 'c')]; let current = [...nodes];
  const context = { document: { id: 'document', objects: { a: {}, b: {}, c: {} }, layers: { layer: {} } }, selected: 'b' as string | undefined, renamingObjectId: undefined as string | undefined, objectListRef: { current: { querySelectorAll: () => current } }, useRowListFocus };
  const render = () => { hooks.cursor = 0; return runInNewContext(compiled, context); };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const first = render(); const old = nodes[2]; first('object:b').onFocusCapture({ target: old }); dom.activeElement = old; flush();
  const remove = () => { old.isConnected = false; dom.activeElement = body; current = current.filter((entry) => entry !== old); context.selected = undefined; };
  return { context, dom, nodes, old, first, remove, render, flush, node, rows(value: typeof nodes) { current = value; } };
}

describe('illustration outliner removed-row focus', () => {
  it('reads post-commit row order and restores adjacent focus without selecting', () => {
    const f = fixture(); const before = structuredClone(f.context.document); f.remove(); f.render(); f.rows([f.nodes[0], f.nodes[3], f.nodes[1]]); f.flush();
    expect(f.nodes[1].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.nodes[1].scrollIntoView).toHaveBeenCalledOnce(); expect(f.nodes[3].focus).not.toHaveBeenCalled(); expect(f.context.selected).toBeUndefined(); expect(f.context.document).toEqual(before);
    f.render(); f.flush(); expect(f.nodes[1].focus).toHaveBeenCalledOnce();
  });
  it.each(['a', 'layer'])('prefers the current selected %s row', (selected) => {
    const f = fixture(); f.remove(); f.context.selected = selected; f.render(); f.flush(); expect(f.nodes[selected === 'a' ? 1 : 0].focus).toHaveBeenCalledOnce();
  });
  it('returns from a removed quick action to its surviving object name', () => {
    const f = fixture(); const action = f.node('object', 'b'); f.first('object:b').onFocusCapture({ target: action }); action.isConnected = false; f.dom.activeElement = f.dom.body; f.context.selected = undefined; f.render(); f.flush(); expect(f.old.focus).toHaveBeenCalledOnce();
  });
  it.each(['another control', 'new document', 'rename opens', 'rename closes', 'deliberate blur', 'empty list', 'detached target'])('does not take focus after %s', (condition) => {
    const f = fixture();
    if (condition === 'deliberate blur') f.first('object:b').onBlurCapture({ target: f.old });
    if (condition === 'rename closes') { f.context.renamingObjectId = 'b'; const editing = f.render(); editing('object:b').onFocusCapture({ target: f.old }); f.flush(); }
    f.remove();
    if (condition === 'another control') f.dom.activeElement = {};
    if (condition === 'new document') f.context.document = { ...f.context.document, id: 'other' };
    if (condition === 'rename opens') f.context.renamingObjectId = 'b';
    if (condition === 'rename closes') f.context.renamingObjectId = undefined;
    if (condition === 'empty list') f.rows([]);
    if (condition === 'detached target') f.nodes[3].isConnected = false;
    f.render(); f.flush(); for (const node of f.nodes) expect(node.focus).not.toHaveBeenCalled();
  });
  it('binds both object and layer row controls to typed identities', () => {
    expect(rowBindings).toEqual(['outlinerFocusProps(`object:${object.id}`)', 'outlinerFocusProps(`layer:${id}`)']);
  });
});
