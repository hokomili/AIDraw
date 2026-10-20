
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import type { ReactElement } from 'react';
import { bitmapTextCells, createDefaultBitmapFont, wrapPixelPoints } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BitmapTextDialog, type BitmapTextRequest } from '../../src/renderer/components/BitmapTextDialog';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { expandSpriteSymmetry } from '../../src/common/sprite-symmetry';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: any) => { const i = hooks.cursor++, values = hooks.values; if (!(i in values)) { const entry = { value: typeof initial === 'function' ? initial() : initial, set: (value: any) => { entry.value = typeof value === 'function' ? value(entry.value) : value; } }; values[i] = entry; } return [values[i].value, values[i].set]; },
  useCallback: (value: unknown) => value,
  useMemo: (calculate: () => unknown) => calculate(),
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const i = hooks.cursor++, old = hooks.values[i]; if (dependencies && old?.dependencies?.length === dependencies.length && old.dependencies.every((v: unknown, j: number) => Object.is(v, dependencies[j]))) return; const entry = { dependencies: dependencies && [...dependencies], cleanup: undefined as void | (() => void) }; hooks.values[i] = entry; hooks.effects.push(() => { old?.cleanup?.(); entry.cleanup = setup(); }); },
  useEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const i = hooks.cursor++, old = hooks.values[i]; if (dependencies && old?.dependencies?.length === dependencies.length && old.dependencies.every((v: unknown, j: number) => Object.is(v, dependencies[j]))) return; const entry = { dependencies: dependencies && [...dependencies], cleanup: undefined as void | (() => void) }; hooks.values[i] = entry; hooks.effects.push(() => { old?.cleanup?.(); entry.cleanup = setup(); }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const textContent = (value: any): string => Array.isArray(value) ? value.map(textContent).join('') : value?.props ? textContent(value.props.children) : String(value ?? '');
type Source = { isConnected: boolean; value: string };
const smallFont = () => ({ ...createDefaultBitmapFont(), lineHeight: 2, glyphs: { X: { width: 2, advance: 3, rows: ['##', '#.'] } } });
function dialogFixture() {
  const font = smallFont();
  const props: Parameters<typeof BitmapTextDialog>[0] = { fonts: [font], selectedFontId: font.id, origin: { x: 0, y: 0 }, spriteSize: { width: 4, height: 4 }, paletteIndex: 2, wrap: false, onSelectedFontChange: vi.fn(), onManageFonts: vi.fn(), onSubmit: vi.fn<(request: BitmapTextRequest) => Promise<void>>(async () => undefined), onFontsReplace: vi.fn(async () => false), onClose: vi.fn() };
  const sources = new Map<string, Source>();
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const elements = descendants(BitmapTextDialog(props));
    const native = elements.filter(node => ['input', 'select', 'textarea'].includes(String(node.type)));
    const mounted = new Map<ReactElement<any>, Source>();
    for (const [i, node] of native.entries()) {
      const key = node.props['aria-label'] ?? String(i);
      let source = sources.get(key); if (!source) { source = { isConnected: true, value: String(node.props.value ?? '') }; sources.set(key, source); }
      mounted.set(node, source); if (typeof node.props.ref === 'function') node.props.ref(source);
    }
    hooks.effects.splice(0).forEach(effect => effect());
    const field = (axis: 'x' | 'y') => {
      const node = elements.find(entry => entry.type === 'input' && entry.props['aria-label'] === `Bitmap text ${axis.toUpperCase()}`);
      expect(node, 'native coordinate field').toBeDefined();
      const source = mounted.get(node!)!;
      return { props: node!.props, source, ref: node!.props.ref, change: (value: string, current = source, targetValue = value) => { current.value = value; node!.props.onChange({ currentTarget: current, target: { value: targetValue } }); }, blur: (current = source) => node!.props.onBlur({ currentTarget: current }) };
    };
    const text = elements.find(entry => entry.type === 'textarea')!, textSource = mounted.get(text)!;
    return { field, elements, paint: elements.find(entry => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props, error: elements.find(entry => entry.props.role === 'alert')?.props.children, points: elements.filter(entry => entry.type === 'rect').map(entry => ({ x: entry.props.x, y: entry.props.y })), text: (value: string) => { textSource.value = value; text.props.onChange({ currentTarget: textSource }); }, cancel: elements.find(entry => entry.type === 'button' && entry.props.children === 'Cancel')!.props.onClick };
  };
  const ready = () => { render().text('X'); return render(); };
  return { props, font, render, ready, replace: () => sources.clear(), unmount: () => hooks.values.forEach(value => value?.cleanup?.()) };
}

describe('keyboard bitmap text placement drafts', () => {
  it('exposes the pointer origin as labeled whole-pixel native fields', () => {
    const f = dialogFixture(); f.props.origin = { x: -2, y: 3 }; const view = f.ready();
    expect(view.field('x').props).toMatchObject({ type: 'number', step: '1', min: '-16777216', max: '16777216', value: '-2' });
    expect(view.field('y').props.value).toBe('3'); expect(f.props.onSubmit).not.toHaveBeenCalled();
  });
  it('preserves the exact legacy request when placement is unchanged', async () => {
    const f = dialogFixture(); f.ready().paint.onClick(); await flush();
    expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'X', fontId: f.font.id, scale: 1, letterSpacing: 0, lineSpacing: 0, align: 'left' });
  });
  it('previews coordinates without painting and submits the latest drafts before repaint', async () => {
    const f = dialogFixture(), view = f.ready(); view.field('x').change('1'); view.field('y').change('2');
    expect(f.props.onSubmit).not.toHaveBeenCalled(); view.paint.onClick(); await flush();
    expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'X', fontId: f.font.id, scale: 1, letterSpacing: 0, lineSpacing: 0, align: 'left', origin: { x: 1, y: 2 } });
    expect(f.render().points).toEqual([{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 1, y: 3 }]);
    expect(textContent(f.render().elements.find(entry => entry.type === 'small'))).toBe('palette index 2 · anchor 1, 2');
  });
  it.each(['x', 'y'] as const)('reads the currentTarget %s draft', axis => {
    const f = dialogFixture(), view = f.ready(); view.field(axis).change('2', undefined, '99');
    expect(f.render().field(axis).props.value).toBe('2'); expect(f.props.onSubmit).not.toHaveBeenCalled();
  });
  const invalid = ['', ' ', '-', '1.5', '1e2', 'Infinity', '16777217', '-16777217'];
  for (const axis of ['x', 'y'] as const) it.each(invalid)(`retains an invalid ${axis} draft %j without painting`, async raw => {
    const f = dialogFixture(), view = f.ready(); view.field(axis).change(raw); view.field(axis).blur(); view.paint.onClick(); await flush();
    expect(f.render().field(axis).props.value).toBe(raw); expect(f.render().error).toMatch(/whole.*coordinate/i); expect(f.render().paint['aria-disabled']).toBe(true); expect(f.props.onSubmit).not.toHaveBeenCalled();
  });
  for (const axis of ['x', 'y'] as const) it.each([[' +0003 ', '3', 3], [' -0001 ', '-1', -1], ['16777216', '16777216', 16777216], ['-16777216', '-16777216', -16777216]] as const)(`normalizes a valid ${axis} raw draft %s only at blur`, async (raw, normalized, value) => {
    const f = dialogFixture(); f.props.wrap = true; const view = f.ready(); view.field(axis).change(raw);
    expect(f.render().field(axis).props.value).toBe(raw); f.render().field(axis).blur(); const ready = f.render(); expect(ready.field(axis).props.value).toBe(normalized); ready.paint.onClick(); await flush();
    expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'X', fontId: f.font.id, scale: 1, letterSpacing: 0, lineSpacing: 0, align: 'left', origin: { x: axis === 'x' ? value : 0, y: axis === 'y' ? value : 0 } });
  });
  for (const reason of ['detached', 'unregistered', 'replacement', 'refresh', 'unmount', 'null'] as const) it.each(['x', 'y'] as const)(`refuses ${reason} %s change and blur callbacks`, axis => {
    const f = dialogFixture(), old = f.ready(); old.field(axis).change('01');
    if (reason === 'detached') old.field(axis).source.isConnected = false;
    else if (reason === 'replacement') { f.replace(); f.render(); }
    else if (reason === 'refresh') f.render();
    else if (reason === 'unmount') f.unmount();
    else if (reason === 'null') old.field(axis).ref(null);
    const source = reason === 'unregistered' ? { isConnected: true, value: '' } : old.field(axis).source;
    old.field(axis).change('2', source); old.field(axis).blur(source);
    expect(f.render().field(axis).props.value).toBe('01'); expect(f.props.onSubmit).not.toHaveBeenCalled();
  });
  it.each(['x', 'y'] as const)('keeps the replacement %s registration after older null cleanup', axis => {
    const f = dialogFixture(), old = f.ready(); f.replace(); const current = f.render(); old.field(axis).ref(null); current.field(axis).change('2');
    expect(f.render().field(axis).props.value).toBe('2');
  });
  it.each(['x', 'y'] as const)('holds the %s draft through a pending Paint', async axis => {
    const f = dialogFixture(); let resolve!: () => void; vi.mocked(f.props.onSubmit).mockImplementation(() => new Promise<void>(yes => { resolve = yes; }));
    const view = f.ready(); view.field(axis).change('01'); view.paint.onClick(); const busy = f.render();
    expect(busy.field(axis).props.readOnly).toBe(true); busy.field(axis).change('2'); busy.field(axis).blur(); busy.paint.onClick();
    expect(f.render().field(axis).props.value).toBe('01'); expect(f.props.onSubmit).toHaveBeenCalledOnce(); resolve(); await flush(); expect(f.render().field(axis).props.readOnly).toBe(false);
  });
  it('allows negative placement through Wrap and refuses fully clipped text', async () => {
    const f = dialogFixture(), view = f.ready(); view.field('x').change('-3'); view.paint.onClick(); await flush();
    expect(f.props.onSubmit).not.toHaveBeenCalled(); expect(f.render().paint['aria-disabled']).toBe(true);
    f.props.wrap = true; const wrapped = f.render(); expect(wrapped.points).toEqual([{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }]); wrapped.paint.onClick(); await flush(); expect(f.props.onSubmit).toHaveBeenCalledOnce();
  });
  it('returns to the legacy request after restoring the original coordinates', async () => {
    const f = dialogFixture(), view = f.ready(); view.field('x').change('2'); view.field('x').change('0'); view.paint.onClick(); await flush();
    expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith({ text: 'X', fontId: f.font.id, scale: 1, letterSpacing: 0, lineSpacing: 0, align: 'left' });
  });
  it('keeps coordinate drafts for a deliberate retry after an ambiguous Paint failure', async () => {
    const f = dialogFixture(); vi.mocked(f.props.onSubmit).mockRejectedValueOnce(new Error('lost reply')); const view = f.ready(); view.field('x').change('1'); view.paint.onClick(); await flush();
    expect(f.render().error).toMatch(/Could not confirm/); expect(f.render().field('x').props.value).toBe('1'); f.render().paint.onClick(); await flush(); expect(f.props.onSubmit).toHaveBeenCalledTimes(2);
  });
  it('cancels without a paint transaction', () => { const f = dialogFixture(); f.ready().cancel(); expect(f.props.onClose).toHaveBeenCalledOnce(); expect(f.props.onSubmit).not.toHaveBeenCalled(); });
});

const canvasSource = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const canvasAst = ts.createSourceFile('PixelCanvas.tsx', canvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function productionHandler(name: string, context: Record<string, any>): (...args: any[]) => any {
  let expression: string | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(canvasAst) === name && node.initializer) expression = node.initializer.getText(canvasAst); ts.forEachChild(node, visit); }; visit(canvasAst);
  expect(expression, 'production callback ' + name).toBeDefined();
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function productionButton(context: Record<string, any>) {
  let jsx: string | undefined;
  const visit = (node: ts.Node) => { if (ts.isJsxElement(node) && node.openingElement.tagName.getText(canvasAst) === 'button' && node.openingElement.attributes.properties.some(p => ts.isJsxAttribute(p) && p.name.getText(canvasAst) === 'aria-label' && p.initializer && ts.isStringLiteral(p.initializer) && p.initializer.text === 'Add bitmap text')) jsx = node.getText(canvasAst); ts.forEachChild(node, visit); }; visit(canvasAst);
  expect(jsx, 'native bitmap text command').toBeDefined();
  return runInNewContext(ts.transpileModule(`(${jsx})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React }, fileName: 'command.tsx' }).outputText, { ...context, React: { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props: { ...(props as object), children } }) }, CaseUpper: () => undefined, EDITOR_DENSITY: { secondaryIcon: 12 } });
}
function commandFixture() {
  const sprite = { id: 'sprite', type: 'sprite', width: 4, height: 4, frameIds: ['frame'] };
  const document = { id: 'doc', kind: 'pixel', revision: 7, activeAssetId: 'sprite', pixelAssets: { sprite } };
  const state = { snapshot: { activeDocument: document }, selectedEntityId: 'layer', selectedTool: 'pencil' };
  const source = { isConnected: true };
  const context: Record<string, any> = { sprite, document, selectedEntityId: 'layer', tool: 'pencil', activeFrameId: 'frame', mountedRef: { current: true }, frameEditRef: { current: undefined }, frameEditPending: false, bitmapTextPoint: undefined, bitmapTextPointRef: { current: undefined }, bitmapTextButtonRef: { current: undefined }, bitmapTextButtonLease: {}, frameActions: { isCurrent: () => true, supersede: vi.fn() }, readFrameId: () => 'frame', useEditorStore: { getState: () => state }, pixelGestureContextMatches, editableSpriteLayer: vi.fn(() => ({ id: 'layer' })), cancelGesture: vi.fn(), pauseFramePlayback: vi.fn(), setFontLibraryOpen: vi.fn(), setGlyphMapperOpen: vi.fn(), setGlyphSheetMapperOpen: vi.fn(), setBitmapTextPoint: vi.fn(point => { context.bitmapTextPointRef.current = point; }) };
  context.currentTimelineSprite = productionHandler('currentTimelineSprite', context); context.isCurrentFrameSource = productionHandler('isCurrentFrameSource', context); context.readGestureContext = productionHandler('readGestureContext', context);
  const render = (current = context, native = source) => { current.bindBitmapTextButton = productionHandler('bindBitmapTextButton', current); current.openBitmapText = productionHandler('openBitmapText', current); const button = productionButton(current); button.props.ref(native); return button.props; };
  const changed = () => ({ ...context, bitmapTextButtonLease: {} });
  return { context, state, source, render, changed };
}
describe('native keyboard bitmap text command', () => {
  it('opens at zero without a document edit and retires the gesture and preview first', () => {
    const f = commandFixture(), button = f.render(); expect(button.type).toBe('button'); expect(button.disabled).not.toBe(true); expect(button['aria-disabled']).not.toBe(true);
    button.onClick({ currentTarget: f.source, defaultPrevented: false });
    expect(f.context.cancelGesture).toHaveBeenCalledOnce(); expect(f.context.pauseFramePlayback).toHaveBeenCalledOnce(); expect(f.context.frameActions.supersede).toHaveBeenCalledOnce(); expect(f.context.setBitmapTextPoint).toHaveBeenCalledExactlyOnceWith({ x: 0, y: 0 });
    expect(f.context.cancelGesture.mock.invocationCallOrder[0]).toBeLessThan(f.context.setBitmapTextPoint.mock.invocationCallOrder[0]);
  });
  it.each(['handled', 'detached', 'foreign', 'retired-render', 'unmount', 'scope', 'frame', 'layer', 'tool', 'document', 'pending', 'readonly', 'already-open'] as const)('refuses a %s command before changing local state', reason => {
    const f = commandFixture(), button = f.render(); let source = f.source;
    if (reason === 'handled') { /* The event below supplies prior ownership. */ }
    else if (reason === 'detached') f.source.isConnected = false;
    else if (reason === 'foreign') source = { isConnected: true };
    else if (reason === 'retired-render') f.render(f.changed());
    else if (reason === 'unmount') f.context.mountedRef.current = false;
    else if (reason === 'scope') f.context.frameActions.isCurrent = () => false;
    else if (reason === 'frame') f.context.readFrameId = () => 'other';
    else if (reason === 'layer') f.state.selectedEntityId = 'other';
    else if (reason === 'tool') f.state.selectedTool = 'text';
    else if (reason === 'document') f.state.snapshot.activeDocument = { ...f.state.snapshot.activeDocument, revision: 8 };
    else if (reason === 'pending') f.context.frameEditRef.current = { owner: f.context.frameActions };
    else if (reason === 'readonly') f.context.editableSpriteLayer.mockReturnValue(undefined);
    else f.context.bitmapTextPointRef.current = { x: 2, y: 2 };
    button.onClick({ currentTarget: source, defaultPrevented: reason === 'handled' });
    expect(f.context.setBitmapTextPoint).not.toHaveBeenCalled(); expect(f.context.cancelGesture).not.toHaveBeenCalled(); expect(f.context.pauseFramePlayback).not.toHaveBeenCalled(); expect(f.context.frameActions.supersede).not.toHaveBeenCalled();
  });
  it('keeps the replacement command registered after old null cleanup', () => {
    const f = commandFixture(), old = f.render(), current = f.render(f.changed(), { isConnected: true }); old.ref(null); const native = f.context.bitmapTextButtonRef.current.source;
    current.onClick({ currentTarget: native, defaultPrevented: false }); expect(f.context.setBitmapTextPoint).toHaveBeenCalledOnce();
  });
});

function paintFixture() {
  const font = smallFont(), point = { x: 0, y: 0 }, acquire = vi.fn(async () => ({ acquired: true, lockId: 'lock' })), release = vi.fn(async () => undefined), apply = vi.fn<(action: unknown, label: string, operations: any[]) => Promise<boolean>>(async () => true);
  const context: Record<string, any> = { sprite: { id: 'sprite', width: 4, height: 4 }, bitmapTextPoint: point, bitmapTextPointRef: { current: point }, activeFrameId: 'frame', document: { id: 'doc', bitmapFonts: [font] }, beginSelectionAction: vi.fn(() => ({ id: 'action' })), selectionActionCurrent: vi.fn(() => true), bitmapTextCells, wrapPixelPoints, withSymmetry: (points: any[]) => expandSpriteSymmetry(points, { mode: 'none', horizontalAxis: 1.5, verticalAxis: 1.5 }), wrapEditing: false, pixelSelectionBounds, window: { aidraw: { acquireHumanLock: acquire, releaseHumanLock: release } }, editableSpriteLayer: () => ({ id: 'layer' }), selectedEntityId: 'layer', celFor: () => ({ id: 'cel', revision: 6 }), applySelectionAction: apply, uniqueChanges: (points: any[], index: number) => [...new Map(points.map(p => [p.x + ',' + p.y, { ...p, index }])).values()], pixelIndex: 2, setBitmapTextPoint: vi.fn() };
  const request = { text: 'X', fontId: font.id, scale: 1, letterSpacing: 0, lineSpacing: 0, align: 'left' as const };
  return { context, acquire, release, apply, request, paint: (value: typeof request & { origin?: { x: number; y: number } } = request) => productionHandler('addBitmapText', context)(value) };
}
describe('production bitmap text placement transaction', () => {
  it('retains pointer placement and the existing canonical operation for legacy requests', async () => {
    const f = paintFixture(); await f.paint();
    expect(f.apply.mock.calls[0][2]).toEqual([{ kind: 'pixel.cel.set', spriteId: 'sprite', celId: 'cel', changes: [{ x: 0, y: 0, index: 2 }, { x: 1, y: 0, index: 2 }, { x: 0, y: 1, index: 2 }], expectedRevision: 6 }]); expect(f.release).toHaveBeenCalledExactlyOnceWith('lock');
  });
  it('paints the explicit coordinates through the same human lock and cel revision', async () => {
    const f = paintFixture(); await f.paint({ ...f.request, origin: { x: 1, y: 2 } });
    expect(f.acquire).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'pixel', assetId: 'sprite', x: 1, y: 2, width: 2, height: 2 } });
    expect(f.apply.mock.calls[0][1]).toBe('Add bitmap text'); expect(f.apply.mock.calls[0][2][0]).toEqual({ kind: 'pixel.cel.set', spriteId: 'sprite', celId: 'cel', changes: [{ x: 1, y: 2, index: 2 }, { x: 2, y: 2, index: 2 }, { x: 1, y: 3, index: 2 }], expectedRevision: 6 }); expect(f.context.setBitmapTextPoint).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.release).toHaveBeenCalledExactlyOnceWith('lock');
  });
  it.each([false, true])('preserves finite clipping or Wrap for explicit coordinates, wrap=%s', async wrap => {
    const f = paintFixture(); f.context.wrapEditing = wrap; await f.paint({ ...f.request, origin: { x: -1, y: 0 } });
    expect(f.apply.mock.calls[0][2][0].changes).toEqual(wrap ? [{ x: 3, y: 0, index: 2 }, { x: 0, y: 0, index: 2 }, { x: 3, y: 1, index: 2 }] : [{ x: 0, y: 0, index: 2 }]);
  });
  it('applies existing symmetry after explicit text placement', async () => {
    const f = paintFixture(); f.context.withSymmetry = (points: any[]) => expandSpriteSymmetry(points, { mode: 'horizontal', horizontalAxis: 1.5, verticalAxis: 1.5 }); await f.paint({ ...f.request, origin: { x: 1, y: 2 } });
    expect(f.apply.mock.calls[0][2][0].changes).toEqual([{ x: 2, y: 2, index: 2 }, { x: 1, y: 2, index: 2 }, { x: 1, y: 3, index: 2 }, { x: 2, y: 3, index: 2 }]);
  });
  it.each(['point', 'context'] as const)('releases an owned lock after %s retirement without applying or closing', async reason => {
    const f = paintFixture(); let resolve!: (result: { acquired: boolean; lockId: string }) => void; f.acquire.mockImplementation(() => new Promise(yes => { resolve = yes; })); const pending = f.paint({ ...f.request, origin: { x: 1, y: 2 } });
    if (reason === 'point') f.context.bitmapTextPointRef.current = { x: 0, y: 0 }; else f.context.selectionActionCurrent.mockReturnValue(false);
    resolve({ acquired: true, lockId: 'lock' }); await pending;
    expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setBitmapTextPoint).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lock');
  });
  it('preserves the dialog on lock denial', async () => { const f = paintFixture(); f.acquire.mockResolvedValue({ acquired: false, lockId: 'denied' }); await f.paint(); expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setBitmapTextPoint).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled(); });
});
