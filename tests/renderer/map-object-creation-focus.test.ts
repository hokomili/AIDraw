import { createPixelDocument, type PixelTilemap } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMapObjectCreationFocus } from '../../src/renderer/use-map-object-creation-focus';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
const editor = vi.hoisted(() => ({ state: undefined as any, listeners: new Set<() => void>() }));
vi.mock('../../src/renderer/store', () => ({ useEditorStore: { getState: () => editor.state, subscribe: (listener: () => void) => { editor.listeners.add(listener); return () => editor.listeners.delete(listener); } } }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const old = hooks.values[index]; if (old?.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() }; }); },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; editor.state = undefined; editor.listeners.clear(); });

function fixture() {
  const document = createPixelDocument('tilemap'); const asset = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  const layer = { ...asset.layers[asset.layerIds[0]], id: 'objects', type: 'object' as const, objects: [{ id: 'existing', type: 'rectangle' as const, x: 0, y: 0, width: 4, height: 4, properties: {} }] }; delete layer.chunks; asset.layers.objects = layer; asset.layerIds.push('objects');
  const focuses = new Set<(event: FocusEvent) => void>();
  const dom = { body: {}, activeElement: undefined as unknown, addEventListener: vi.fn((_event: string, listener: (event: FocusEvent) => void) => focuses.add(listener)), removeEventListener: vi.fn((_event: string, listener: (event: FocusEvent) => void) => focuses.delete(listener)) }; const blurs = new Set<(event: FocusEvent) => void>();
  const button = { isConnected: true, ownerDocument: dom, addEventListener: vi.fn((_event: string, listener: (event: FocusEvent) => void) => blurs.add(listener)), removeEventListener: vi.fn((_event: string, listener: (event: FocusEvent) => void) => blurs.delete(listener)) }; dom.activeElement = button;
  const target = { isConnected: true, focus: vi.fn(function (this: unknown) { dom.activeElement = this; }), scrollIntoView: vi.fn() };
  const objectButtons = { current: new Map([['new', target]]) as unknown as Map<string, HTMLButtonElement> }; const creationButton = { current: button as unknown as HTMLButtonElement | null };
  const props = { document, asset, selected: 'objects' }; editor.state = { snapshot: { activeDocument: document }, selectedEntityId: 'objects', selectedEntityIds: ['objects'], selectedTool: 'pencil', canvasAnimation: undefined };
  function Harness() { return useMapObjectCreationFocus(props.document, props.asset, props.selected, objectButtons, creationButton); }
  const render = () => { hooks.cursor = 0; const prepare = Harness(); for (const effect of hooks.effects.splice(0)) effect(); return prepare; };
  const prepare = render(); const completion = prepare('objects', button as unknown as HTMLButtonElement)!;
  const select = () => { editor.state.selectedEntityId = props.selected = 'new'; editor.state.selectedEntityIds = ['new']; };
  const publish = () => { const next = structuredClone(props.document); const map = next.pixelAssets[next.activeAssetId] as PixelTilemap; next.revision++; map.revision++; map.layers.objects.objects!.push({ id: 'new', type: 'ellipse', x: 0, y: 0, width: 4, height: 4, properties: {} }); props.document = next; props.asset = map; editor.state.snapshot.activeDocument = next; for (const listener of editor.listeners) listener(); };
  const blur = (relatedTarget: unknown = null) => { for (const listener of [...blurs]) listener({ relatedTarget } as FocusEvent); dom.activeElement = relatedTarget ?? dom.body; };
  const emit = () => { for (const listener of [...editor.listeners]) listener(); };
  return { props, button, target, dom, blurs, focuses, objectButtons, creationButton, prepare, completion, render, select, publish, blur, emit };
}
describe('confirmed map-object creation focus ownership', () => {
  it('focuses and reveals the exact newly selected row once, preserving canonical bytes', () => {
    const f = fixture(); f.publish(); f.select(); f.completion('new'); f.completion.dispose(); const before = structuredClone(f.props.document); f.render();
    expect(f.target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.props.document).toEqual(before); expect(f.blurs.size).toBe(0); expect(f.focuses.size).toBe(0); expect(editor.listeners.size).toBe(0); f.render(); f.completion('new'); expect(f.target.focus).toHaveBeenCalledOnce();
  });
  it('waits for its snapshot while keeping the source focused', () => {
    const f = fixture(); f.select(); f.completion('new'); f.completion.dispose(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(1); expect(editor.listeners.size).toBe(1); f.publish(); f.render(); expect(f.target.focus).toHaveBeenCalledOnce(); expect(editor.listeners.size).toBe(0);
  });
  it('allows only its confirmed selection to remove the source before a delayed snapshot', () => {
    const f = fixture(); f.select(); f.completion('new'); f.creationButton.current = null; f.blur(); f.button.isConnected = false; f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.publish(); f.render(); expect(f.target.focus).toHaveBeenCalledOnce(); expect(f.blurs.size).toBe(0);
  });
  it('allows own removal blur while Chromium still reports the source connected', () => {
    const f = fixture(); f.select(); f.completion('new'); f.creationButton.current = null; f.blur(); expect(f.button.isConnected).toBe(true); f.button.isConnected = false; f.publish(); f.render(); expect(f.target.focus).toHaveBeenCalledOnce();
  });
  it.each(['before confirmation', 'after confirmation', 'waiting for snapshot'])('retires an explicit blur and return %s', (when) => {
    const f = fixture(); if (when === 'after confirmation') f.publish(); if (when !== 'before confirmation') { f.select(); f.completion('new'); } f.blur(); f.dom.activeElement = f.button; if (when === 'before confirmation') { f.publish(); f.select(); f.completion('new'); } else if (when === 'waiting for snapshot') f.publish(); f.render(); f.completion.dispose(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(0); expect(editor.listeners.size).toBe(0);
  });
  it('does not reclaim a connected outside focus destination', () => {
    const f = fixture(); f.select(); f.completion('new'); f.creationButton.current = null; f.blur({}); f.button.isConnected = false; f.publish(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); expect(editor.listeners.size).toBe(0);
  });
  it('retires an outside focus round trip after its own source was removed', () => {
    const f = fixture(); f.select(); f.completion('new'); f.creationButton.current = null; f.blur(); f.button.isConnected = false; f.render(); const outside = {}; f.dom.activeElement = outside; for (const listener of [...f.focuses]) listener({ target: outside } as unknown as FocusEvent); f.dom.activeElement = f.dom.body; f.publish(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(0); expect(f.focuses.size).toBe(0); expect(editor.listeners.size).toBe(0);
  });
  it.each(['selection', 'tool', 'frame', 'document', 'asset', 'revision'])('permanently retires a later %s round trip before its snapshot', (kind) => {
    const f = fixture(); f.select(); f.completion('new'); const old = { ...editor.state }; const live = editor.state.snapshot.activeDocument;
    if (kind === 'selection') editor.state.selectedEntityIds = ['existing'];
    if (kind === 'tool') editor.state.selectedTool = 'fill';
    if (kind === 'frame') editor.state.canvasAnimation = { activeFrameId: 'other' };
    if (kind === 'document') editor.state.snapshot = { activeDocument: { ...live, id: 'other' } };
    if (kind === 'asset') editor.state.snapshot = { activeDocument: { ...live, activeAssetId: 'other' } };
    if (kind === 'revision') editor.state.snapshot = { activeDocument: { ...live, revision: live.revision + 2 } };
    f.emit(); editor.state = old; f.emit(); f.publish(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(0); expect(editor.listeners.size).toBe(0);
  });
  it.each(['document', 'asset'])('retires a rendered %s scope even when its identity returns', (kind) => {
    const f = fixture(); const old = { ...f.props }; if (kind === 'document') f.props.document = { ...old.document, id: 'other' }; else f.props.asset = { ...old.asset, id: 'other' }; f.render(); Object.assign(f.props, old); f.render(); const writes = hooks.writes; f.publish(); f.select(); f.completion('new'); f.render(); expect(hooks.writes).toBe(writes); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(0);
  });
  it.each(['before confirmation', 'waiting for snapshot'])('releases pending listeners at unmount %s', (when) => {
    const f = fixture(); if (when === 'waiting for snapshot') { f.select(); f.completion('new'); } for (const value of hooks.values) value?.cleanup?.(); const writes = hooks.writes; f.publish(); f.select(); f.completion('new'); expect(hooks.writes).toBe(writes); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(0); expect(editor.listeners.size).toBe(0);
  });
  it('cannot revive a disposed refused completion', () => { const f = fixture(); f.completion.dispose(); const writes = hooks.writes; f.publish(); f.select(); f.completion('new'); f.render(); expect(hooks.writes).toBe(writes); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.button); expect(f.blurs.size).toBe(0); });
  it.each(['missing', 'disconnected'])('does not choose another row for a %s target', (kind) => { const f = fixture(); f.publish(); f.select(); f.completion('new'); if (kind === 'missing') f.objectButtons.current.clear(); else f.target.isConnected = false; f.render(); f.objectButtons.current.set('new', f.target as unknown as HTMLButtonElement); f.target.isConnected = true; f.render(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(0); });
  it('refuses completion whose own selection did not remain current', () => { const f = fixture(); f.publish(); f.completion('new'); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.blurs.size).toBe(0); expect(editor.listeners.size).toBe(0); });
  it('does not prepare from an unfocused, disconnected or stale source ref', () => {
    const f = fixture(); f.completion.dispose(); f.dom.activeElement = {}; expect(f.prepare('objects', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.dom.activeElement = f.button; f.button.isConnected = false; expect(f.prepare('objects', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.button.isConnected = true; f.creationButton.current = null; expect(f.prepare('objects', f.button as unknown as HTMLButtonElement)).toBeUndefined(); expect(f.blurs.size).toBe(0);
  });
});
