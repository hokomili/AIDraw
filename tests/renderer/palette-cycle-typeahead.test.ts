import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { menuFocusIndex, menuTypeahead } from '../../src/renderer/popover-navigation';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
const guide = 'Up/Down and Home/End browse cycles; type a cycle name to find it. Enter/Space edits. Tab reaches Delete.';
function nodes(root: ts.Node, predicate: (node: ts.Node) => boolean) { const found: ts.Node[] = []; const visit = (node: ts.Node) => { if (predicate(node)) found.push(node); ts.forEachChild(node, visit); }; visit(root); return found; }
const opening = (className: string) => nodes(panel, node => ts.isJsxOpeningElement(node) && node.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'className' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === className))[0] as ts.JsxOpeningElement;
const main = opening('palette-cycle-main'), list = opening('palette-cycle-list');
function evaluate(expression: string, context: Record<string, unknown>) { return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context); }
function attributes(node: ts.JsxOpeningElement, context: Record<string, unknown>) { const result: Record<string, any> = {}; for (const attribute of node.attributes.properties) if (ts.isJsxAttribute(attribute)) { const value = attribute.initializer; result[attribute.name.getText(parsed)] = value && ts.isStringLiteral(value) ? value.text : value && ts.isJsxExpression(value) && value.expression ? evaluate(value.expression.getText(parsed), context) : true; } return result; }
const navigation = nodes(panel, node => ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'navigatePaletteCycle')[0] as ts.VariableDeclaration | undefined;
const ownership = nodes(panel, node => ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.getText(parsed).includes('paletteCycleKeyboardOwnerRef'))[0] as ts.CallExpression | undefined;

function fixture(count = 5, pending = false) {
  const document = createPixelDocument('sprite');
  document.paletteCycles = ['water', 'fire', 'leaves', 'glass', 'stars'].slice(0, count).map((id, index) => ({ id, name: [' Amber', 'Amethyst', 'Azure', 'Fire', 'E\u0301bène'][index], fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 }));
  const body = {}, dom = { activeElement: body as unknown, hasFocus: vi.fn(() => true) }, openCycle = vi.fn(), deletePaletteCycle = vi.fn(), apply = vi.fn(), setCycleDraft = vi.fn(), setWorkspaceLayoutPreferences = vi.fn();
  const rows = document.paletteCycles.map(cycle => { const target: any = { isConnected: true, disabled: false, ownerDocument: dom, dataset: { paletteCycleId: cycle.id }, focus: vi.fn(() => { dom.activeElement = target; }), scrollIntoView: vi.fn() }; return target; });
  let hiddenAncestor = false, queried = rows;
  const root: any = { isConnected: true, ownerDocument: dom, querySelectorAll: vi.fn(() => queried), closest: vi.fn(() => hiddenAncestor ? {} : null), contains: (target: unknown) => rows.includes(target as any) };
  const state: any = { snapshot: { activeDocument: document }, workspaceLayoutPreferences: {}, apply, setWorkspaceLayoutPreferences };
  const context: Record<string, any> = { document, paletteCyclesExpanded: true, paletteMountedRef: { current: true }, paletteSelectionScopeRef: { current: new AbortController() }, paletteCycleListRef: { current: null }, paletteCycleKeyboardOwnerRef: { current: undefined }, paletteCycleSearchRef: { current: { query: "", at: 0 } }, useEditorStore: { getState: () => state }, menuFocusIndex, menuTypeahead, openCycle, deletePaletteCycle, apply, setCycleDraft, paletteActionPending: pending, paletteActionPendingRef: { current: pending }, cycleSourceRef: { current: undefined } };
  let dependencies: unknown[] | undefined, cleanup: (() => void) | undefined;
  context.useLayoutEffect = (setup: () => (() => void), next: unknown[]) => { if (dependencies?.length === next.length && dependencies.every((value, index) => Object.is(value, next[index]))) return; cleanup?.(); dependencies = [...next]; cleanup = setup(); };
  const render = () => {
    const renderContext: Record<string, any> = { ...context };
    renderContext.navigatePaletteCycle = navigation?.initializer && evaluate(navigation.initializer.getText(parsed), renderContext);
    const rootProps = attributes(list, renderContext); if (rootProps.ref) rootProps.ref.current = root;
    if (ownership) evaluate(ownership.getText(parsed), renderContext);
    const buttons: Record<string, any>[] = renderContext.document.paletteCycles.map((cycle: unknown) => attributes(main, { ...renderContext, cycle }));
    return { rootProps, buttons };
  };
  const key = (view: ReturnType<typeof render>, index: number, name: string, extra: Record<string, unknown> = {}, focused = true) => {
    const current = rows[index]; if (focused) dom.activeElement = current;
    const event: any = { currentTarget: current, target: current, key: name, timeStamp: 100, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra };
    view.buttons[index]?.onKeyDown?.(event); return event;
  };
  const blur = (view: ReturnType<typeof render>, relatedTarget: unknown) => view.rootProps.onBlur?.({ currentTarget: root, relatedTarget });
  const actions = () => { expect(openCycle).not.toHaveBeenCalled(); expect(deletePaletteCycle).not.toHaveBeenCalled(); expect(apply).not.toHaveBeenCalled(); expect(setCycleDraft).not.toHaveBeenCalled(); expect(setWorkspaceLayoutPreferences).not.toHaveBeenCalled(); };
  return { context, document, state, dom, rows, root, render, key, blur, actions, openCycle, deletePaletteCycle, unmount: () => cleanup?.(), hidden: () => { hiddenAncestor = true; }, truncate: () => { queried = rows.slice(1); }, first: render() };
}

describe('named color cycle name browsing', () => {
  const firstLetters = [
    { index: 4, key: 'a', next: 0, shift: false }, { index: 0, key: 'a', next: 1, shift: false },
    { index: 1, key: 'a', next: 2, shift: false }, { index: 2, key: 'a', next: 0, shift: false },
    { index: 3, key: 'a', next: 0, shift: false }, { index: 0, key: 'A', next: 1, shift: true },
    { index: 1, key: 'f', next: 3, shift: false }, { index: 3, key: 'F', next: 3, shift: true },
    { index: 0, key: 'é', next: 4, shift: false }, { index: 4, key: 'É', next: 4, shift: true },
  ];
  it.each(firstLetters)('$key from $index finds authored name at $next with Shift $shift', ({ index, key, next, shift }) => {
    const f = fixture(), before = structuredClone(f.document), event = f.key(f.first, index, key, { shiftKey: shift, timeStamp: 100 });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(f.rows.map(source => source.focus.mock.calls.length)).toEqual(f.rows.map((_, at) => at === next && next !== index ? 1 : 0));
    if (next !== index) { expect(f.rows[next].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.rows[next].scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); }
    expect(f.document).toEqual(before); f.actions();
  });
  it('cycles repeated letters through all matching names in authored order', () => {
    const f = fixture();
    for (const [index, next, timeStamp] of [[4, 0, 100], [0, 1, 200], [1, 2, 300], [2, 0, 400]]) {
      const event = f.key(f.first, index, 'a', { timeStamp }); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.rows[next]);
    }
    expect(f.rows.map(source => source.focus.mock.calls.length)).toEqual([2, 1, 1, 0, 0]); f.actions();
  });
  it.each([{ suffix: 'm', next: 0 }, { suffix: 'z', next: 2 }, { suffix: 'f', next: 3 }])('extends or falls back from a prefix with $suffix to $next', ({ suffix, next }) => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    expect(f.key(f.first, 0, suffix, { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.rows[next]);
    expect(f.rows.map(source => source.focus.mock.calls.length)).toEqual(f.rows.map((_, at) => at === 0 || at === next ? 1 : 0)); f.actions();
  });
  it.each([{ timeStamp: 800, next: 2 }, { timeStamp: 801, next: 1 }, { timeStamp: 99, next: 1 }])('uses the exact prefix clock boundary at $timeStamp', ({ timeStamp, next }) => {
    const f = fixture(); expect(f.key(f.first, 0, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    const event = f.key(f.first, 1, 'z', { timeStamp }); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.rows[next]); expect(f.rows[2].focus.mock.calls.length).toBe(next === 2 ? 1 : 0); f.actions();
  });
  it('consumes a valid unmatched name character without focusing or editing', () => {
    const f = fixture(), event = f.key(f.first, 1, 'q'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.rows.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.actions();
  });
  it.each(['?', ' ', '\n', '\u0000'])('preserves unsupported name key %j', key => {
    const f = fixture(), event = f.key(f.first, 1, key); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.rows.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.actions();
  });
  it.each(['ArrowDown', 'End', 'Tab', 'outside blur'])('starts a fresh name after %s', route => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    if (route === 'outside blur') f.blur(f.first, {}); else f.key(f.first, 0, route, { timeStamp: 150 });
    const index = route === 'ArrowDown' ? 1 : route === 'End' ? 4 : 0;
    expect(f.key(f.first, index, 'z', { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.rows[2].focus).not.toHaveBeenCalled(); f.actions();
  });
  it.each(['inside blur', 'unchanged repaint'])('retains a short prefix across %s without focusing on publication', route => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    if (route === 'inside blur') f.blur(f.first, f.rows[1]); else f.render();
    expect(f.rows[2].focus).not.toHaveBeenCalled(); expect(f.key(f.first, 0, 'z', { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.rows[2].focus).toHaveBeenCalledOnce(); f.actions();
  });
  it.each(['document', 'disclosure'])('starts a fresh prefix after committed %s publication', kind => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    if (kind === 'document') { f.context.document = structuredClone(f.document); f.state.snapshot.activeDocument = f.context.document; }
    else { f.context.paletteCyclesExpanded = false; f.state.workspaceLayoutPreferences.paletteCyclesExpanded = false; f.render(); f.context.paletteCyclesExpanded = true; f.state.workspaceLayoutPreferences.paletteCyclesExpanded = true; }
    const current = f.render(); expect(f.key(current, 0, 'z', { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.rows[2].focus).not.toHaveBeenCalled(); f.actions();
  });
  it.each(['background', 'unfocused', 'hidden', 'detached card', 'wrong ID', 'foreign list', 'unregistered list', 'nested field', 'modified', 'unmounted'])('refuses typed names from a %s source', kind => {
    const f = fixture(), extra: Record<string, unknown> = {};
    if (kind === 'background') f.dom.hasFocus.mockReturnValue(false); if (kind === 'hidden') f.hidden(); if (kind === 'detached card') f.rows[4].isConnected = false;
    if (kind === 'wrong ID') f.rows[4].dataset.paletteCycleId = 'other'; if (kind === 'foreign list') f.root.ownerDocument = {}; if (kind === 'unregistered list') f.context.paletteCycleListRef.current = null;
    if (kind === 'nested field') extra.target = {}; if (kind === 'modified') extra.ctrlKey = true; if (kind === 'unmounted') f.unmount();
    const event = f.key(f.first, 4, 'a', extra, kind !== 'unfocused'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.rows.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.actions();
  });
  it.each(['detached', 'wrong ID', 'foreign document'])('refuses an unavailable %s name destination before consumption', kind => {
    const f = fixture(); if (kind === 'detached') f.rows[0].isConnected = false; if (kind === 'wrong ID') f.rows[0].dataset.paletteCycleId = 'other'; if (kind === 'foreign document') f.rows[0].ownerDocument = {};
    const event = f.key(f.first, 4, 'a'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.rows[0].focus).not.toHaveBeenCalled(); f.actions();
  });
  it('allows name browsing with pending fields and preserves their drafts and callbacks', () => {
    const f = fixture(5, true), before = structuredClone(f.document); expect(f.key(f.first, 4, 'a').preventDefault).toHaveBeenCalledOnce(); expect(f.rows[0].focus).toHaveBeenCalledOnce(); expect(f.context.paletteActionPending).toBe(true); expect(f.document).toEqual(before); f.actions();
  });
  it('owns a single matching cycle name without refocusing', () => {
    const f = fixture(1), event = f.key(f.first, 0, 'a'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.rows[0].focus).not.toHaveBeenCalled(); expect(f.rows[0].scrollIntoView).not.toHaveBeenCalled(); f.actions();
  });
  it('names cycle search in the visible and accessible guide', () => {
    const f = fixture(); expect(f.first.rootProps['aria-description']).toBe(guide); expect(source).toContain(`<small className="palette-cycle-keyboard-note">${guide}</small>`); f.actions();
  });
  it.each(['document', 'revision', 'cycle array'])('refuses typed names after immediate live %s drift', kind => {
    const f = fixture(); f.state.snapshot.activeDocument = { ...f.document, ...(kind === 'document' ? { id: 'other' } : kind === 'revision' ? { revision: f.document.revision + 1 } : { paletteCycles: [...f.document.paletteCycles] }) };
    const event = f.key(f.first, 4, 'a'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.rows.every(row => row.focus.mock.calls.length === 0)).toBe(true); f.actions();
  });
});
