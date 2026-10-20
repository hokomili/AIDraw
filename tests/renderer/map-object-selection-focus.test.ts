import { createPixelDocument, type PixelTilemap } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMapObjectCreationFocus } from '../../src/renderer/use-map-object-creation-focus';
import { useMapObjectDeletionFocus } from '../../src/renderer/use-map-object-deletion-focus';

const subject = process.env.AIDRAW_MAP_OBJECT_SELECTION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted map-object focus subject is required.');
const finalSubject = subject === 'final';
const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
const editor = vi.hoisted(() => ({ state: undefined as any, listeners: new Set<() => void>() }));
vi.mock('../../src/renderer/store', () => ({ useEditorStore: { getState: () => editor.state, subscribe: (listener: () => void) => { editor.listeners.add(listener); return () => editor.listeners.delete(listener); } } }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = initial; return [hooks.values[i], (value: any) => { hooks.values[i] = typeof value === 'function' ? value(hooks.values[i]) : value; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const i = hooks.cursor++, old = hooks.values[i]; if (old?.deps.every((value: unknown, j: number) => Object.is(value, deps[j]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[i] = { deps: [...deps], cleanup: setup() }; }); },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; editor.state = undefined; editor.listeners.clear(); });

function fixture(kind: 'creation' | 'deletion') {
  const document = createPixelDocument('tilemap'), map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  const base = map.layers[map.layerIds[0]];
  const object = (id: string) => ({ id, type: 'rectangle' as const, x: 0, y: 0, width: 4, height: 4, properties: {} });
  const a = { ...base, id: 'object-a', type: 'object' as const, objects: [object('shared'), object('remove')] }; delete a.chunks;
  const b = { ...base, id: 'object-b', type: 'object' as const, objects: [object('shared'), object('created')] }; delete b.chunks;
  map.layers[a.id] = a; map.layers[b.id] = b; map.layerIds.push(a.id, b.id);
  const owner = (layerId: string, objectId: string) => ({ documentId: document.id, mapId: map.id, layerId, objectId });
  const dom: any = { body: {}, activeElement: undefined, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const button: any = { isConnected: true, ownerDocument: dom, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const target: any = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; dom.activeElement = button;
  const objects = { current: new Map<string, any>([['created', target], ['shared', target]]) }, layers = { current: new Map<string, any>([[a.id, target]]) }, creation = { current: button };
  editor.state = { snapshot: { activeDocument: document }, selectedEntityId: 'shared', selectedEntityIds: ['shared'], selectedMapObjectOwner: owner(a.id, 'shared'), selectedTool: 'select' };
  function CreationFocusSubject(currentDocument: typeof document, currentMap: typeof map) {
    return useMapObjectCreationFocus(currentDocument, currentMap, editor.state.selectedEntityId, objects, creation, editor.state.selectedMapObjectOwner);
  }
  function DeletionFocusSubject(currentDocument: typeof document, currentMap: typeof map) {
    return useMapObjectDeletionFocus(currentDocument, currentMap, editor.state.selectedEntityId, objects, layers, editor.state.selectedMapObjectOwner);
  }
  const render = (currentDocument = document, currentMap = map): any => {
    hooks.cursor = 0;
    const prepare = kind === 'creation' ? CreationFocusSubject(currentDocument, currentMap) : DeletionFocusSubject(currentDocument, currentMap);
    while (hooks.effects.length) hooks.effects.shift()!();
    return prepare;
  };
  const prepare = render();
  const completion = kind === 'creation' ? prepare(a.id, button) : prepare(a.id, 'remove', button);
  if (!completion) throw new Error('Expected a focused admitted source.');
  if (kind === 'creation') {
    editor.state.selectedEntityId = 'created'; editor.state.selectedEntityIds = ['created']; editor.state.selectedMapObjectOwner = owner(a.id, 'created');
    completion('created');
  } else completion();
  render();
  const finish = (change: 'unchanged' | 'other-layer' | 'same-owner-new-visit' | 'cleared') => {
    const objectId = kind === 'creation' ? 'created' : 'shared';
    if (change === 'other-layer') editor.state.selectedMapObjectOwner = owner(b.id, objectId);
    else if (change === 'same-owner-new-visit') editor.state.selectedMapObjectOwner = owner(a.id, objectId);
    else if (change === 'cleared') editor.state.selectedMapObjectOwner = undefined;
    for (const listener of editor.listeners) listener();
    const next = structuredClone(document); next.revision++;
    const nextMap = next.pixelAssets[map.id] as PixelTilemap; nextMap.revision++;
    if (kind === 'creation') nextMap.layers[a.id].objects!.push(object('created'));
    else nextMap.layers[a.id].objects = nextMap.layers[a.id].objects!.filter(entry => entry.id !== 'remove');
    editor.state.snapshot = { activeDocument: next }; button.isConnected = false; dom.activeElement = dom.body;
    render(next, nextMap);
  };
  return { finish, target, completion };
}

describe('map-object focus follows an exact selection visit', () => {
  it.each((['creation', 'deletion'] as const).flatMap(kind => (['unchanged', 'other-layer', 'same-owner-new-visit', 'cleared'] as const).map(change => [kind, change] as const)))('%s completion handles %s ownership', (kind, change) => {
    const f = fixture(kind); f.finish(change);
    expect(f.target.focus).toHaveBeenCalledTimes(change === 'unchanged' || !finalSubject ? 1 : 0);
    expect(f.target.scrollIntoView).toHaveBeenCalledTimes(change === 'unchanged' || !finalSubject ? 1 : 0);
    f.completion.dispose();
  });
});
