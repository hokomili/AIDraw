import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { ReactElement } from 'react';
import ts from 'typescript';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, writePixels, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSnapshot } from '../../src/common/contracts';
import * as colors from '../../src/common/palette-color';
import { PaletteControls, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';
import { applyPaletteSelectionEdit } from '../../src/renderer/palette-selection-action';
import type { FieldCommit } from '../../src/renderer/use-confirmed-field-draft';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    const values = hooks.values;
    return [values[index], (value: any) => { values[index] = typeof value === 'function' ? value(values[index]) : value; }];
  },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (previous?.dependencies.length === dependencies.length && previous.dependencies.every((value: unknown, i: number) => Object.is(value, dependencies[i]))) return;
    const entry = { dependencies: [...dependencies], cleanup: undefined as (() => void) | undefined };
    hooks.values[index] = entry;
    hooks.effects.push(() => { previous?.cleanup?.(); entry.cleanup = setup(); });
  },
}));
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };
function alphaHelper() {
  const helper = Reflect.get(colors, 'paletteColorWithAlpha');
  expect(helper, 'planned palette alpha helper').toBeTypeOf('function');
  return helper as (color: string, alpha: number, index: number) => string;
}
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const key = (value: string, source: any, overrides: Record<string, unknown> = {}) => ({ key: value, currentTarget: source, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides });

function fieldFixture(commit: FieldCommit<number> = vi.fn(() => false)) {
  const noop = () => undefined;
  const props: PaletteControlsProps & { onAlphaChange: FieldCommit<number> } = {
    palette: [{ id: 'zero', name: 'Transparent', color: '#00000000' }, { id: 'one', name: 'First', color: '#123456' }, { id: 'two', name: 'Selected', color: '#34567880' }],
    selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 0, selectedUsage: 0, hasCustomOverride: false,
    onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onSelect: vi.fn(), onColorChange: noop,
    onPrevious: noop, onNext: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop,
    onAlphaChange: commit,
  };
  const parent: any[] = []; let child: any[] = [], childKey: string | null | undefined, node: any;
  const body = {}, dom = { body, activeElement: body as any, hasFocus: vi.fn(() => true) };
  vi.stubGlobal('document', dom);
  const swatch = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, grid = { querySelector: () => swatch };
  const unmount = () => { for (const value of [...parent, ...child]) value?.cleanup?.(); if (node) node.isConnected = false; };
  cleanups.push(unmount);
  const render = () => {
    hooks.values = parent; hooks.cursor = 0; hooks.effects = [];
    const elements = descendants(PaletteControls(props)), effects = hooks.effects.splice(0);
    const gridElement = elements.find(element => element.props.className === 'palette-grid');
    if (gridElement) gridElement.props.ref.current = grid;
    const field = elements.find(element => typeof element.type === 'function' && element.type.name === 'PaletteAlphaInput');
    expect(field, 'planned selected-palette alpha field').toBeDefined();
    if (childKey !== field!.key) {
      child.forEach(value => value?.cleanup?.()); child = []; if (node) node.isConnected = false; node = undefined; childKey = field!.key;
    }
    hooks.values = child; hooks.cursor = 0;
    const tree = (field!.type as (props: any) => ReactElement<any>)(field!.props), children = descendants(tree);
    const input = children.find(element => element.type === 'input')!;
    node ??= { isConnected: true, value: '', ownerDocument: dom }; input.props.ref.current = node;
    [...hooks.effects.splice(0), ...effects].forEach(effect => effect());
    const source = node;
    return {
      source, input: input.props, field: field!.props, error: children.find(element => element.props.role === 'alert')?.props.children,
      type: (value: string, target = source) => { target.value = value; input.props.onChange({ currentTarget: target }); },
      blur: (target = source) => input.props.onBlur({ currentTarget: target }),
      press: (value: string, target = source, overrides: Record<string, unknown> = {}) => { const event = key(value, target, overrides); input.props.onKeyDown(event); return event; },
      focus: () => { dom.activeElement = source; input.props.onFocus({ currentTarget: source }); },
    };
  };
  return { props, render, unmount, dom, swatch, replaceInput: () => { if (node) node.isConnected = false; node = undefined; } };
}

const appSource = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function callback(name: string, context: Record<string, unknown>) {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  expect(expression, `planned ${name} callback`).not.toBe('');
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function snapshot(document: PixelDocument): WorkspaceSnapshot { return { workspaceRevision: 1, activeDocument: document, activeDocumentId: document.id, documents: [], jobs: [], mcp: { running: true, sessions: [] }, canUndo: false, canRedo: false, agentHistories: [], checkpoints: [] }; }
function canonicalFixture(color = '#12AB3440') {
  type State = ReturnType<Parameters<typeof applyPaletteSelectionEdit>[0]['getState']>;
  const document = createPixelDocument('sprite', 'Alpha source'); document.revision = 4;
  document.palette = [{ id: 'transparent', name: 'Transparent', color: '#00000000' }, { id: 'one', name: 'First', color: '#abcdef' }, { id: 'two', name: 'Selected', color }, { id: 'three', name: 'Last', color: '#876543ff' }];
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  writePixels(Object.values(sprite.cels)[0], [{ x: 2, y: 3, index: 2 }]);
  sprite.paletteOverrides[sprite.frameIds[0]] = structuredClone(document.palette); sprite.paletteOverrides[sprite.frameIds[0]][2].color = '#aabbcc20';
  document.paletteCycles = [{ id: 'cycle', name: 'Cycle', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 }];
  document.stamps = [{ id: 'stamp', name: 'Stamp', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, index: 2 }] }];
  const listeners = new Set<(state: State) => void>(), replies: Array<(value: boolean) => void> = [], scope = new AbortController();
  const apply = vi.fn<State['apply']>(() => new Promise<boolean>(resolve => replies.push(resolve)));
  const state: State = { snapshot: snapshot(document), pixelIndex: 2, primaryColor: color, selectedTool: 'pencil', apply, notify: vi.fn() };
  const emit = () => [...listeners].forEach(listener => listener(state));
  const busy = { current: false }, setPending = vi.fn((value: boolean) => { busy.current = value; });
  const setColor = vi.fn((value: string) => { state.primaryColor = value; emit(); });
  const context: Record<string, any> = {
    document, index: 2, storedIndex: 2, structuredClone, ...colors, applyPaletteSelectionEdit, setColor,
    paletteMountedRef: { current: true }, paletteSelectionScopeRef: { current: scope }, paletteActionPendingRef: busy, setPaletteActionPending: setPending,
    paletteDocumentRef: { current: document }, paletteAwaitingRevisionRef: { current: undefined },
    useEditorStore: { getState: () => state, subscribe: (listener: (state: State) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
  };
  context.applyPaletteSelection = callback('applyPaletteSelection', context); context.updateSelectedColor = callback('updateSelectedColor', context);
  const alpha = callback('updateSelectedAlpha', context);
  const retire = () => { context.paletteMountedRef.current = false; scope.abort(); }; cleanups.push(() => { retire(); replies.forEach(reply => reply(false)); });
  let inverse: CanvasTransaction | undefined, adopted = document;
  const publish = () => {
    const [label, operations, documentId, revision] = apply.mock.calls.at(-1)!;
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, documentId: documentId!, expectedDocumentRevision: revision });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); adopted = result.document; inverse = result.inverse;
    state.snapshot = snapshot(adopted);
    let expression = '';
    const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('paletteDocumentRef.current = document')) expression = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
    expect(expression).not.toBe(''); runInNewContext(ts.transpileModule(`(${expression})()`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...context, document: adopted }); emit();
  };
  return { document, context, state, apply, alpha, busy, setColor, setPending, listeners, emit, retire, publish, reply: (value: boolean) => replies.at(-1)!(value), adopted: () => adopted,
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const undone = applyTransaction(adopted, inverse); return { document: undone.document as PixelDocument, redo: () => applyTransaction(undone.document, undone.inverse).document as PixelDocument }; } };
}

describe('palette alpha authoring', () => {
  for (const original of ['#12AB3400', '#12AB3480', '#12AB34']) {
    it.each([0, 1, 128, 254, 255])(`authors alpha %i while retaining RGB and exact no-op spelling from ${original}`, alpha => {
      const helper = alphaHelper(), current = original.length === 9 ? Number.parseInt(original.slice(7), 16) : 255;
      expect(helper(original, alpha, 2)).toBe(alpha === current ? original : '#12AB34' + (alpha === 255 ? '' : alpha.toString(16).padStart(2, '0')));
      expect(colors.paletteColorWithRgb(helper(original, alpha, 2), '#abcdef', 2)).toBe('#abcdef' + (helper(original, alpha, 2).length === 9 ? helper(original, alpha, 2).slice(7) : ''));
    });
  }
  it('preserves an explicit opaque suffix and protects the transparent slot', () => {
    const helper = alphaHelper(); expect(helper('#12AB34FF', 255, 2)).toBe('#12AB34FF'); expect(helper('#12AB3480', 255, 0)).toBe('#12AB3400');
  });
  it.each([-1, 256, 1.5, Number.NaN, Infinity])('refuses invalid alpha %s before producing a canonical color', alpha => { const helper = alphaHelper(); expect(() => helper('#123456', alpha, 2)).toThrow(/alpha/i); });
  it('wires the confirmed alpha callback into the actual palette panel', () => {
    let expression = '';
    const visit = (node: ts.Node) => { if (ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onAlphaChange') expression = (node.initializer as ts.JsxExpression).expression!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
    expect(expression).toBe('updateSelectedAlpha');
  });
  it.each([0, 128, 255])('shows alpha %i with exact byte bounds and a selected-entry label', alpha => {
    const f = fieldFixture(); f.props.palette = f.props.palette.map((entry, index) => index === 2 ? { ...entry, color: '#345678' + (alpha === 255 ? '' : alpha.toString(16).padStart(2, '0')) } : entry);
    const view = f.render(); expect(view.input.value).toBe(alpha); expect(view.input).toMatchObject({ type: 'number', min: 0, max: 255, step: 1 }); expect(view.input['aria-label']).toMatch(/alpha.*index 2.*Selected/i);
  });
  it('keeps transparent-slot alpha disabled and leaves RGB available', () => {
    const commit = vi.fn(() => true), f = fieldFixture(commit); f.props.selectedIndex = 0;
    const view = f.render(); expect(view.input.value).toBe(0); expect(view.input.disabled).toBe(true); view.type('255'); view.blur(); view.press('Enter'); expect(commit).not.toHaveBeenCalled();
  });
  it('retains a raw draft through pending/refusal and clears only after confirmed source adoption', async () => {
    const replies: Array<(value: boolean) => void> = [], commit = vi.fn(() => new Promise<boolean>(resolve => replies.push(resolve))), f = fieldFixture(commit);
    const first = f.render(); first.type('032'); const edited = f.render(); edited.blur(); edited.press('Enter');
    expect(commit).toHaveBeenCalledExactlyOnceWith(32); expect(f.render().input.value).toBe('032'); expect(f.render().input.readOnly).toBe(true);
    edited.type('90'); expect(f.render().input.value).toBe('032'); replies[0](false); await flush(); expect(f.render().error).toMatch(/draft.*retained/i); expect(f.render().input.value).toBe('032');
    f.render().press('Enter'); expect(commit).toHaveBeenCalledTimes(2); f.props.palette = f.props.palette.map((entry, index) => index === 2 ? { ...entry, color: '#34567820' } : entry); f.render(); replies[1](true); await flush(); expect(f.render().input.value).toBe(32); expect(f.render().error).toBeUndefined();
  });
  it.each(['12.5', '-1', '256', 'NaN', 'Infinity'])('retains invalid raw alpha %s without canonical dispatch', async raw => {
    const commit = vi.fn(() => true), f = fieldFixture(commit); f.render().type(raw); f.render().blur(); await flush();
    expect(f.render().input.value).toBe(raw); expect(f.render().error).toMatch(/whole.*0.*255/i); expect(commit).not.toHaveBeenCalled(); f.render().press('Escape'); expect(f.render().input.value).toBe(128);
  });
  it.each(['128', ''])('leaves an unchanged or empty draft %s outside history', async raw => {
    const commit = vi.fn(() => true), f = fieldFixture(commit); f.render().type(raw); f.render().blur(); await flush(); expect(f.render().input.value).toBe(128); expect(commit).not.toHaveBeenCalled();
  });
  it('keeps the initiating alpha callback through a same-entry refresh', async () => {
    const first = vi.fn(() => false), newer = vi.fn(() => true), f = fieldFixture(first); f.render().type('64'); f.props.onAlphaChange = newer; f.render().blur(); await flush();
    expect(first).toHaveBeenCalledExactlyOnceWith(64); expect(newer).not.toHaveBeenCalled(); expect(f.render().input.value).toBe('64');
  });
  it.each(['detached', 'unregistered', 'selection', 'entry replacement', 'input replacement', 'unmount'] as const)('refuses retired %s alpha input events', condition => {
    const commit = vi.fn(() => true), f = fieldFixture(commit), old = f.render();
    if (condition === 'detached') old.source.isConnected = false;
    else if (condition === 'selection') { f.props.selectedIndex = 1; f.render(); }
    else if (condition === 'entry replacement') { f.props.palette = f.props.palette.map((entry, index) => index === 2 ? { ...entry, id: 'replacement' } : entry); f.render(); }
    else if (condition === 'input replacement') { f.replaceInput(); f.render(); }
    else if (condition === 'unmount') f.unmount();
    const source = condition === 'unregistered' ? { isConnected: true, value: '' } : old.source;
    old.type('64', source); old.blur(source); const event = old.press('Enter', source); expect(commit).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
  });
  it('blocks an existing alpha draft while another palette action owns admission', async () => {
    const commit = vi.fn(() => true), f = fieldFixture(commit); f.render().type('64'); const old = f.render(); f.props.actionPending = true; f.render(); old.type('32'); old.blur(); old.press('Enter');
    expect(commit).not.toHaveBeenCalled(); expect(f.render().input.value).toBe('64'); expect(f.render().input.readOnly).toBe(true);
    f.props.actionPending = false; f.render().press('Escape'); await flush(); expect(f.render().input.value).toBe(128);
  });
  it.each(['Enter', 'Escape'])('leaves handled, composing and modified %s with its owner', value => {
    const commit = vi.fn(() => true), f = fieldFixture(commit); f.render().type('64');
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const event = f.render().press(value, undefined, overrides); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.render().input.value).toBe('64');
    }
    expect(commit).not.toHaveBeenCalled();
  });
  it.each(['body', 'another control', 'background', 'deliberate blur'] as const)('recovers removed alpha focus only for %s ownership', condition => {
    const f = fieldFixture(), old = f.render(); old.focus(); if (condition === 'deliberate blur') old.blur();
    old.source.isConnected = false; f.dom.activeElement = condition === 'another control' ? {} : f.dom.body; if (condition === 'background') f.dom.hasFocus.mockReturnValue(false);
    f.props.palette = f.props.palette.slice(0, 2); f.props.selectedIndex = 1; f.render(); f.render();
    if (condition === 'body') { expect(f.swatch.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.swatch.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); }
    else expect(f.swatch.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  for (const alpha of [0, 128, 255]) {
    it.each(['reply-first', 'publication-first'] as const)(`commits alpha ${alpha} with exact palette/override/artwork Undo and Redo (%s)`, async order => {
      const f = canonicalFixture(), before = structuredClone(f.document); let settled = false;
      const pending = f.alpha(alpha).then((value: boolean) => { settled = true; return value; });
      expect(f.apply).toHaveBeenCalledExactlyOnceWith('Update palette alpha', [{ kind: 'pixel.palette.replace', palette: before.palette.map((entry, index) => index === 2 ? { ...entry, color: '#12AB34' + (alpha === 255 ? '' : alpha.toString(16).padStart(2, '0')) } : entry) }], before.id, 4);
      if (order === 'reply-first') f.reply(true); else f.publish(); await flush(); expect(settled).toBe(false); expect(f.busy.current).toBe(true);
      if (order === 'reply-first') f.publish(); else f.reply(true); expect(await pending).toBe(true); expect(f.busy.current).toBe(false); expect(f.listeners.size).toBe(0);
      const changed = f.adopted(); expect(changed.palette.filter((_, index) => index !== 2)).toEqual(before.palette.filter((_, index) => index !== 2)); expect(changed.pixelAssets).toEqual(before.pixelAssets); expect(changed.stamps).toEqual(before.stamps); expect(changed.paletteCycles).toEqual(before.paletteCycles);
      expect(f.setColor).toHaveBeenCalledExactlyOnceWith(changed.palette[2].color); const undone = f.undo(); expect(undone.document.palette).toEqual(before.palette); expect(undone.document.pixelAssets).toEqual(before.pixelAssets); expect(undone.redo().palette).toEqual(changed.palette); expect(f.document).toEqual(before);
    });
  }
  it.each(['#12AB34', '#12AB34FF', '#12AB3480', '#12AB3400'])('leaves unchanged canonical alpha from %s outside admission/history', async color => {
    const f = canonicalFixture(color), alpha = color.length === 9 ? Number.parseInt(color.slice(7), 16) : 255;
    expect(await f.alpha(alpha)).toBe(true); expect(f.apply).not.toHaveBeenCalled(); expect(f.setPending).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0); expect(f.setColor).not.toHaveBeenCalled();
  });
  it.each(['pending', 'different props', 'new revision', 'other document', 'selection', 'unmount', 'slot zero', 'invalid byte'] as const)('refuses %s canonical alpha source without dispatch', async condition => {
    const f = canonicalFixture();
    if (condition === 'pending') f.busy.current = true;
    else if (condition === 'different props') f.context.paletteDocumentRef.current = structuredClone(f.document);
    else if (condition === 'new revision') f.state.snapshot = snapshot({ ...f.document, revision: 5 });
    else if (condition === 'other document') f.state.snapshot = snapshot(createPixelDocument('sprite'));
    else if (condition === 'selection') f.state.pixelIndex = 1;
    else if (condition === 'unmount') f.retire();
    else if (condition === 'slot zero') { f.context.index = 0; f.context.storedIndex = 0; f.state.pixelIndex = 0; }
    expect(await f.alpha(condition === 'invalid byte' ? 256 : 32)).toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('retains a refused alpha proposal for deliberate retry and releases every observer', async () => {
    const f = canonicalFixture(), first = f.alpha(32); f.reply(false); expect(await first).toBe(false); expect(f.busy.current).toBe(false); expect(f.listeners.size).toBe(0); expect(f.setColor).not.toHaveBeenCalled();
    const retry = f.alpha(32); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.apply.mock.calls[1]).toEqual(f.apply.mock.calls[0]); f.reply(false); expect(await retry).toBe(false); expect(f.listeners.size).toBe(0);
  });
  it.each(['tool', 'selection'] as const)('waits for canonical alpha publication after a later %s choice retires foreground follow-up', async choice => {
    const f = canonicalFixture(); let settled = false; const pending = f.alpha(32).then((value: boolean) => { settled = true; return value; });
    if (choice === 'tool') f.state.selectedTool = 'eraser'; else f.state.pixelIndex = 1; f.emit(); f.reply(true); await flush(); expect(settled).toBe(false); expect(f.busy.current).toBe(true); expect(f.setColor).not.toHaveBeenCalled();
    f.publish(); expect(await pending).toBe(true); expect(f.listeners.size).toBe(0); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('retires a source-waiting alpha confirmation without component writes or leaked observers', async () => {
    const f = canonicalFixture(), pending = f.alpha(32); f.reply(true); await flush(); f.retire(); expect(await pending).toBe(false); expect(f.listeners.size).toBe(0); expect(f.setPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('does not turn an unrelated publication into confirmation of a refused alpha edit', async () => {
    const f = canonicalFixture(), pending = f.alpha(32); f.state.snapshot = snapshot({ ...f.document, revision: 5 }); f.emit(); f.reply(false);
    expect(await pending).toBe(false); expect(f.listeners.size).toBe(0); expect(f.setColor).not.toHaveBeenCalled();
  });
});
