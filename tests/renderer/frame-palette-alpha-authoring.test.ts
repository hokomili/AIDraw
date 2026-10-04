import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelTileset, nowIso, writePixels, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSnapshot } from '../../src/common/contracts';
import * as colors from '../../src/common/palette-color';
import { PaletteAlphaInput } from '../../src/renderer/components/PaletteAlphaInput';
import { applyPaletteSelectionEdit } from '../../src/renderer/palette-selection-action';
import { useRetiredInputFocus } from '../../src/renderer/use-retired-input-focus';
import type { FieldCommit } from '../../src/renderer/use-confirmed-field-draft';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: any) => { const i = hooks.cursor++, values = hooks.values; if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial; return [values[i], (value: any) => { values[i] = typeof value === 'function' ? value(values[i]) : value; }]; },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies?: unknown[]) => {
    const i = hooks.cursor++, previous = hooks.values[i];
    if (dependencies && previous?.dependencies?.length === dependencies.length && previous.dependencies.every((value: unknown, j: number) => Object.is(value, dependencies[j]))) return;
    const entry = { dependencies: dependencies && [...dependencies], cleanup: undefined as (() => void) | undefined }; hooks.values[i] = entry;
    hooks.effects.push(() => { previous?.cleanup?.(); entry.cleanup = setup(); });
  },
}));
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function projected(name: string, context: Record<string, unknown>, declaration = false): any {
  let expression = '';
  if (declaration) expression = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)?.getText(parsed) ?? '';
  else { const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = `const ${name} = ${node.initializer!.getText(parsed)};`; ts.forEachChild(node, visit); }; visit(panel); }
  expect(expression, `planned ${name} source`).not.toBe('');
  const code = ts.transpileModule(expression, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText;
  return runInNewContext(`(() => { ${code}; return ${name}; })()`, { ...context, exports: {}, require: (module: string) => { if (module === 'react/jsx-runtime') return jsx; throw new Error(`Unexpected projected dependency ${module}`); } });
}
function snapshot(document: PixelDocument): WorkspaceSnapshot { return { workspaceRevision: 1, activeDocument: document, activeDocumentId: document.id, documents: [], jobs: [], mcp: { running: true, sessions: [] }, canUndo: false, canRedo: false, agentHistories: [], checkpoints: [] }; }
function documentFixture(atlas = false, color = '#12AB3440') {
  const document = createPixelDocument('sprite', 'Frame alpha'); document.revision = 4;
  document.palette = [{ id: 'zero', name: 'Transparent', color: '#00000000' }, { id: 'one', name: 'First', color: '#abcdef' }, { id: 'two', name: 'Selected', color: '#34567880' }, { id: 'three', name: 'Last', color: '#fedcba' }];
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const first = sprite.frameIds[0], second = 'frame:你好:second';
  sprite.frames[first].name = 'Idle 你好'; sprite.frames[second] = { ...sprite.frames[first], id: second, name: 'Second' }; sprite.frameIds.push(second);
  sprite.paletteOverrides[first] = structuredClone(document.palette); sprite.paletteOverrides[first][2].color = color;
  sprite.paletteOverrides[second] = structuredClone(document.palette); sprite.paletteOverrides[second][2].color = '#11223320';
  writePixels(Object.values(sprite.cels)[0], [{ x: 2, y: 3, index: 2 }]);
  document.paletteCycles = [{ id: 'cycle', name: 'Cycle', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 }];
  document.stamps = [{ id: 'stamp', name: 'Stamp', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, index: 2 }] }];
  if (atlas) { const tileset = createPixelTileset('Atlas', sprite.id); document.pixelAssets[tileset.id] = tileset; document.activeAssetId = tileset.id; }
  const animation = { activeAssetId: sprite.id, activeFrameId: first, playing: false, onionSkin: true, direction: 'forward' as const };
  return { document, sprite, first, second, animation };
}
function canonicalFixture(atlas = false, color?: string) {
  type State = ReturnType<Parameters<typeof applyPaletteSelectionEdit>[0]['getState']>;
  const base = documentFixture(atlas, color), { document, sprite, first } = base;
  const listeners = new Set<(state: State) => void>(), replies: Array<{ resolve: (value: boolean) => void; reject: (error: Error) => void }> = [], scope = new AbortController();
  const apply = vi.fn<State['apply']>(() => new Promise<boolean>((resolve, reject) => replies.push({ resolve, reject })));
  const state: State = { snapshot: snapshot(document), pixelIndex: 2, primaryColor: '#12AB3440', selectedTool: 'pencil', canvasAnimation: base.animation, apply, notify: vi.fn() };
  const emit = () => [...listeners].forEach(listener => listener(state));
  const busy = { current: false }, setPending = vi.fn((value: boolean) => { busy.current = value; }), setColor = vi.fn((value: string) => { state.primaryColor = value; emit(); });
  const context: Record<string, any> = { document, index: 2, storedIndex: 2, structuredClone, ...colors, applyPaletteSelectionEdit, setColor,
    paletteMountedRef: { current: true }, paletteSelectionScopeRef: { current: scope }, paletteActionPendingRef: busy, paletteFilePendingRef: { current: false }, setPaletteActionPending: setPending,
    paletteDocumentRef: { current: document }, paletteAwaitingRevisionRef: { current: undefined },
    useEditorStore: { getState: () => state, subscribe: (listener: (state: State) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
  };
  context.framePaletteAlphaTarget = projected('framePaletteAlphaTarget', {}, true);
  context.frameAlphaTarget = context.framePaletteAlphaTarget(document, base.animation, 2);
  const alpha = projected('updateSelectedFrameAlpha', context);
  const retire = () => { context.paletteMountedRef.current = false; scope.abort(); }; cleanups.push(() => { retire(); replies.forEach(reply => reply.resolve(false)); });
  let inverse: CanvasTransaction | undefined, adopted = document;
  const adoptProps = () => {
    let effect = '';
    const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('paletteDocumentRef.current = document')) effect = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
    expect(effect).not.toBe(''); runInNewContext(ts.transpileModule(`(${effect})()`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...context, document: adopted });
  };
  const publish = (props = true) => {
    const [label, operations, documentId, revision] = apply.mock.calls.at(-1)!;
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, documentId: documentId!, expectedDocumentRevision: revision });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); adopted = result.document; inverse = result.inverse;
    state.snapshot = snapshot(adopted); if (props) adoptProps(); emit();
  };
  return { ...base, context, state, apply, alpha, busy, setColor, setPending, listeners, emit, retire, publish, adoptProps,
    reply: (value: boolean) => replies.at(-1)!.resolve(value), reject: () => replies.at(-1)!.reject(new Error('Unavailable')),
    adopted: () => adopted, undo: () => { if (!inverse) throw new Error('Missing inverse'); const undone = applyTransaction(adopted, inverse); return { document: undone.document as PixelDocument, redo: () => applyTransaction(undone.document, undone.inverse).document as PixelDocument }; },
    nextPalette: (alpha: number) => sprite.paletteOverrides[first].map((entry, i) => i === 2 ? { ...entry, color: '#12AB34' + (alpha === 255 ? '' : alpha.toString(16).padStart(2, '0')) } : entry),
  };
}
function descendants(value: any): any[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fieldFixture(commit: FieldCommit<number> = vi.fn(() => false)) {
  const base = documentFixture(), parent: any[] = []; let child: any[] = [], childKey: string | null | undefined, node: any;
  const dom = { body: {}, activeElement: undefined as any, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const swatch = { isConnected: true, ownerDocument: dom, matches: () => false, focus: vi.fn(() => { dom.activeElement = swatch; }), scrollIntoView: vi.fn() };
  const querySelector = vi.fn(() => swatch), sectionRef = { current: { querySelector } };
  const target = projected('framePaletteAlphaTarget', {}, true)(base.document, base.animation, 2);
  const props = { document: base.document, target, pending: false, playing: false, onCommit: commit, sectionRef };
  const component = projected('FramePaletteAlphaControl', { useRef: React.useRef, useLayoutEffect: React.useLayoutEffect, useRetiredInputFocus, PaletteAlphaInput, ...colors }, true);
  const unmount = () => { for (const value of [...parent, ...child]) value?.cleanup?.(); if (node) node.isConnected = false; }; cleanups.push(unmount);
  const render = () => {
    hooks.values = parent; hooks.cursor = 0; hooks.effects = [];
    const rows = descendants(component(props)), parentEffects = hooks.effects.splice(0);
    const field = rows.find(element => element.type === PaletteAlphaInput);
    if (!field || childKey !== field.key) { child.forEach(value => value?.cleanup?.()); child = []; if (node) node.isConnected = false; node = undefined; childKey = field?.key; }
    if (!field) { parentEffects.forEach(effect => effect()); return undefined; }
    hooks.values = child; hooks.cursor = 0;
    const children = descendants(PaletteAlphaInput(field.props)), input = children.find(element => element.type === 'input')!;
    node ??= { isConnected: true, disabled: false, value: '', ownerDocument: dom, matches: (selector: string) => selector === ':disabled' && node.disabled };
    node.disabled = input.props.disabled; input.props.ref.current = node;
    [...hooks.effects.splice(0), ...parentEffects].forEach(effect => effect());
    const native = node;
    const press = (key: string, nativeSource = native, overrides: Record<string, unknown> = {}) => { const event = { key, currentTarget: nativeSource, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides }; input.props.onKeyDown(event); return event; };
    return { source: native, input: input.props, field: field.props, rows, error: children.find(element => element.props.role === 'alert')?.props.children,
      type: (value: string, targetSource = native) => { targetSource.value = value; input.props.onChange({ currentTarget: targetSource }); }, press,
      blur: (relatedTarget: unknown = null) => input.props.onBlur({ currentTarget: native, relatedTarget }), focus: () => { dom.activeElement = native; input.props.onFocus({ currentTarget: native, relatedTarget: null }); },
    };
  };
  return { ...base, props, render, unmount, dom, swatch, querySelector, replace: () => { if (node) node.isConnected = false; node = undefined; } };
}

describe('frame palette alpha authoring', () => {
  it('wires the distinct confirmed callback and section focus target beside document controls', () => {
    const nodes: ts.JsxSelfClosingElement[] = [];
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'FramePaletteAlphaControl') nodes.push(node); ts.forEachChild(node, visit); }; visit(panel);
    expect(nodes).toHaveLength(1); const text = nodes[0].getText(parsed);
    expect(text).toContain('onCommit={updateSelectedFrameAlpha}'); expect(text).toContain('sectionRef={paletteSectionRef}'); expect(text).toContain('pending={paletteActionPending || paletteFilePending}'); expect(text).toContain('target={frameAlphaTarget}');
  });
  it.each([false, true])('resolves only the exact published animation owner (atlas %s)', atlas => {
    const f = documentFixture(atlas), resolve = projected('framePaletteAlphaTarget', {}, true);
    expect(resolve(f.document, f.animation, 2)).toMatchObject({ sprite: f.sprite, frameId: f.first, index: 2, entry: f.sprite.paletteOverrides[f.first][2] });
    expect(resolve(f.document, { ...f.animation, activeAssetId: f.document.activeAssetId + ':other' }, 2)).toBeUndefined(); expect(resolve(f.document, { ...f.animation, activeFrameId: 'missing' }, 2)).toBeUndefined();
    delete f.sprite.paletteOverrides[f.first]; expect(resolve(f.document, f.animation, 2)).toBeUndefined();
  });
  for (const atlas of [false, true]) for (const alpha of [0, 128, 255]) it.each(['reply-first', 'publication-first'] as const)(`edits only frame alpha ${alpha}, preserving RGB/artwork/base palette and Undo/Redo (atlas ${atlas}, %s)`, async order => {
    const f = canonicalFixture(atlas), before = structuredClone(f.document); let settled = false;
    const pending = f.alpha(alpha).then((value: boolean) => { settled = true; return value; });
    expect(f.apply).toHaveBeenCalledExactlyOnceWith('Update frame palette alpha', [{ kind: 'pixel.frame.palette.replace', spriteId: f.sprite.id, frameId: f.first, paletteOverride: f.nextPalette(alpha), expectedRevision: f.sprite.revision }], before.id, before.revision);
    if (order === 'reply-first') f.reply(true); else f.publish(); await flush(); expect(settled).toBe(false); expect(f.busy.current).toBe(true);
    if (order === 'reply-first') f.publish(); else f.reply(true); expect(await pending).toBe(true); expect(f.busy.current).toBe(false); expect(f.listeners.size).toBe(0);
    const changed = f.adopted(), sprite = changed.pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(changed.palette).toEqual(before.palette); expect(changed.paletteCycles).toEqual(before.paletteCycles); expect(changed.stamps).toEqual(before.stamps); expect(changed.activeAssetId).toBe(before.activeAssetId);
    expect(sprite.cels).toEqual(f.sprite.cels); expect(sprite.frames).toEqual(f.sprite.frames); expect(sprite.frameIds).toEqual(f.sprite.frameIds); expect(sprite.tags).toEqual(f.sprite.tags); expect(sprite.paletteOverrides[f.second]).toEqual(f.sprite.paletteOverrides[f.second]); expect(sprite.paletteOverrides[f.first]).toEqual(f.nextPalette(alpha));
    expect(f.setColor).toHaveBeenCalledExactlyOnceWith(f.nextPalette(alpha)[2].color); const undone = f.undo(); const restored = undone.document.pixelAssets[f.sprite.id]; if (restored.type !== 'sprite') throw new Error('Expected sprite'); expect(restored.paletteOverrides).toEqual(f.sprite.paletteOverrides); expect(restored.cels).toEqual(f.sprite.cels); expect((undone.redo().pixelAssets[f.sprite.id] as typeof f.sprite).paletteOverrides).toEqual(sprite.paletteOverrides); expect(f.document).toEqual(before);
  });
  it.each(['#12AB34', '#12AB34FF', '#12AB3440', '#12AB3400'])('leaves exact no-op %s outside admission and history', async color => {
    const f = canonicalFixture(false, color), alpha = color.length === 9 ? Number.parseInt(color.slice(7), 16) : 255;
    expect(await f.alpha(alpha)).toBe(true); expect(f.apply).not.toHaveBeenCalled(); expect(f.setPending).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it.each(['action pending', 'file pending', 'props retired', 'revision', 'document', 'asset', 'selection', 'frame', 'animation owner', 'playing', 'no override', 'slot zero', 'invalid byte', 'unmounted'] as const)('refuses %s before dispatch', async condition => {
    const f = canonicalFixture();
    if (condition === 'action pending') f.busy.current = true;
    else if (condition === 'file pending') f.context.paletteFilePendingRef.current = true;
    else if (condition === 'props retired') f.context.paletteDocumentRef.current = structuredClone(f.document);
    else if (condition === 'revision') f.state.snapshot = snapshot({ ...f.document, revision: 5 });
    else if (condition === 'document') f.state.snapshot = snapshot(createPixelDocument('sprite'));
    else if (condition === 'asset') f.state.snapshot = snapshot({ ...f.document, activeAssetId: 'missing' });
    else if (condition === 'selection') f.state.pixelIndex = 1;
    else if (condition === 'frame') f.state.canvasAnimation = { ...f.animation, activeFrameId: f.second };
    else if (condition === 'animation owner') f.state.canvasAnimation = { ...f.animation, activeAssetId: 'other' };
    else if (condition === 'playing') f.state.canvasAnimation = { ...f.animation, playing: true };
    else if (condition === 'no override') { const live = structuredClone(f.document); delete (live.pixelAssets[f.sprite.id] as typeof f.sprite).paletteOverrides[f.first]; f.state.snapshot = snapshot(live); }
    else if (condition === 'slot zero') { f.state.pixelIndex = 0; f.alpha = projected('updateSelectedFrameAlpha', { ...f.context, index: 0, storedIndex: 0, frameAlphaTarget: f.context.framePaletteAlphaTarget(f.document, f.animation, 0) }); }
    else if (condition === 'unmounted') f.retire();
    expect(await f.alpha(condition === 'invalid byte' ? 1.5 : 32)).toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.setPending).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('retains refusal for exact deliberate retry and releases observers', async () => {
    const f = canonicalFixture(), first = f.alpha(32); f.reply(false); expect(await first).toBe(false); expect(f.busy.current).toBe(false); expect(f.listeners.size).toBe(0);
    const retry = f.alpha(32); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.apply.mock.calls[1]).toEqual(f.apply.mock.calls[0]); f.reply(false); expect(await retry).toBe(false); expect(f.setColor).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it.each(['frame', 'owner', 'playing', 'selection', 'tool'] as const)('keeps accepted work from clearing a retired %s owner, even after return', async condition => {
    const f = canonicalFixture(), pending = f.alpha(32);
    if (condition === 'frame') f.state.canvasAnimation = { ...f.animation, activeFrameId: f.second };
    else if (condition === 'owner') f.state.canvasAnimation = { ...f.animation, activeAssetId: 'other' };
    else if (condition === 'playing') f.state.canvasAnimation = { ...f.animation, playing: true };
    else if (condition === 'selection') f.state.pixelIndex = 1;
    else f.state.selectedTool = 'eraser'; f.emit();
    f.state.canvasAnimation = f.animation; f.state.pixelIndex = 2; f.state.selectedTool = 'pencil'; f.emit(); f.publish(); f.reply(true);
    expect(await pending).toBe(false); expect(f.setColor).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0); expect(f.busy.current).toBe(false);
  });
  it('does not confirm a different published palette at the expected revision', async () => {
    const f = canonicalFixture(), pending = f.alpha(32), other = structuredClone(f.document); other.revision++;
    (other.pixelAssets[f.sprite.id] as typeof f.sprite).paletteOverrides[f.first][2].color = '#12AB3411'; f.state.snapshot = snapshot(other); f.emit(); f.reply(true);
    expect(await pending).toBe(false); expect(f.setColor).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0); expect(f.context.paletteAwaitingRevisionRef.current).toBe(4);
  });
  it('keeps shared admission busy until React adopts an already published source', async () => {
    const f = canonicalFixture(), pending = f.alpha(32); f.publish(false); f.reply(true); expect(await pending).toBe(true);
    expect(f.busy.current).toBe(true); expect(f.context.paletteAwaitingRevisionRef.current).toBe(4); expect(await f.alpha(64)).toBe(false); expect(f.apply).toHaveBeenCalledTimes(1); f.adoptProps(); expect(f.busy.current).toBe(false);
  });
  it('releases a waiting accepted source on unmount without UI follow-up', async () => {
    const f = canonicalFixture(), pending = f.alpha(32); f.reply(true); await flush(); expect(f.listeners.size).toBe(1); f.retire(); expect(await pending).toBe(false); expect(f.listeners.size).toBe(0); expect(f.setColor).not.toHaveBeenCalled(); expect(f.busy.current).toBe(false);
  });
  it('reports an unconfirmed apply without clearing the proposed source', async () => {
    const f = canonicalFixture(), pending = f.alpha(32); f.reject(); expect(await pending).toBe(false); expect(f.state.notify).toHaveBeenCalledTimes(1); expect(f.listeners.size).toBe(0); expect(f.setColor).not.toHaveBeenCalled(); expect(f.busy.current).toBe(false);
  });
  it('shows a distinct frame label and exact byte bounds while leaving document controls separate', () => {
    const f = fieldFixture(), view = f.render()!; expect(view.input).toMatchObject({ value: 64, type: 'number', min: 0, max: 255, step: 1 }); expect(view.input['aria-label']).toMatch(/frame.*Idle 你好.*alpha.*index 2.*Selected/i);
    expect(f.querySelector).toHaveBeenCalledWith('button[data-palette-index="2"]'); expect(view.rows.filter(node => node.props.className === 'palette-alpha-field')).toHaveLength(1);
  });
  it('protects slot zero and requires paused playback', async () => {
    const commit = vi.fn(() => true), f = fieldFixture(commit); f.props.playing = true; const playing = f.render()!; playing.type('32'); playing.press('Enter'); expect(playing.input.disabled).toBe(true); expect(playing.input.title).toMatch(/pause/i);
    f.props.playing = false; f.props.target = { ...f.props.target, index: 0, entry: f.sprite.paletteOverrides[f.first][0] }; const zero = f.render()!; zero.type('255'); zero.blur(); expect(zero.input.value).toBe(0); expect(zero.input.disabled).toBe(true); await flush(); expect(commit).not.toHaveBeenCalled();
  });
  it('retains the initiating draft through refresh, refusal and deliberate retry', async () => {
    const replies: Array<(value: boolean) => void> = [], oldCommit = vi.fn(() => new Promise<boolean>(resolve => replies.push(resolve))), newer = vi.fn(() => true), f = fieldFixture(oldCommit);
    f.render()!.type('032'); f.props.onCommit = newer; const draft = f.render()!; draft.blur(); draft.press('Enter'); expect(oldCommit).toHaveBeenCalledExactlyOnceWith(32); expect(newer).not.toHaveBeenCalled(); expect(f.render()!.input.value).toBe('032');
    replies[0](false); await flush(); expect(f.render()!.error).toMatch(/draft.*retained/i); f.render()!.press('Enter'); expect(oldCommit).toHaveBeenCalledTimes(2); f.props.target = { ...f.props.target, entry: { ...f.props.target.entry, color: '#12AB3420' } }; f.render(); replies[1](true); await flush(); expect(f.render()!.input.value).toBe(32); expect(newer).not.toHaveBeenCalled();
  });
  it.each(['frame', 'entry', 'index'] as const)('rekeys and retires a %s draft without retargeting', condition => {
    const commit = vi.fn(() => true), f = fieldFixture(commit), old = f.render()!; old.type('32');
    if (condition === 'frame') f.props.target = { ...f.props.target, frameId: f.second };
    else if (condition === 'entry') f.props.target = { ...f.props.target, entry: { ...f.props.target.entry, id: 'replacement' } };
    else f.props.target = { ...f.props.target, index: 1, entry: f.sprite.paletteOverrides[f.first][1] }; f.render(); old.press('Enter'); expect(commit).not.toHaveBeenCalled(); expect(old.source.isConnected).toBe(false);
  });
  it.each(['detached', 'unregistered', 'replacement', 'unmount'] as const)('refuses retired %s native input events', condition => {
    const commit = vi.fn(() => true), f = fieldFixture(commit), old = f.render()!;
    if (condition === 'detached') old.source.isConnected = false; else if (condition === 'replacement') { f.replace(); f.render(); } else if (condition === 'unmount') f.unmount();
    const native = condition === 'unregistered' ? { isConnected: true, value: '' } : old.source; old.type('32', native); const event = old.press('Enter', native); expect(commit).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
  });
  it('keeps a pending draft read-only and leaves handled/composing keys to their owner', async () => {
    const commit = vi.fn(() => true), f = fieldFixture(commit); f.render()!.type('32');
    for (const override of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) expect(f.render()!.press('Enter', undefined, override).preventDefault).not.toHaveBeenCalled();
    f.props.pending = true; const view = f.render()!; view.type('64'); view.blur(); view.press('Enter'); expect(f.render()!.input.value).toBe('32'); expect(view.input.readOnly).toBe(true); expect(commit).not.toHaveBeenCalled(); f.props.pending = false; f.render()!.press('Escape'); await flush(); expect(f.render()!.input.value).toBe(64);
  });
  it.each(['body', 'another control', 'background', 'deliberate blur', 'document switch'] as const)('recovers removed frame focus only for %s ownership', condition => {
    const f = fieldFixture(), old = f.render()!; old.focus(); if (condition === 'deliberate blur') old.blur({}); old.source.isConnected = false;
    f.dom.activeElement = condition === 'another control' ? {} : f.dom.body; if (condition === 'background') f.dom.hasFocus.mockReturnValue(false); if (condition === 'document switch') f.props.document = { ...f.document, id: 'other' };
    f.props.target = undefined; f.render(); f.render();
    if (condition === 'body') { expect(f.swatch.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.swatch.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); }
    else expect(f.swatch.focus).not.toHaveBeenCalled();
  });
});
