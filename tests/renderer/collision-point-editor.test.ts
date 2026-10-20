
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
import { tilesetTileMetadataReplacementOperation } from '../../src/common/tileset-tile-metadata-replacement';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import * as core from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollisionPointEditor } from '../../src/renderer/components/CollisionPointEditor';
import { imageCollectionAuthoringGuardError, imageCollectionSourceDependencyGuards, replaceImageCollectionTileMetadata } from '../../src/common/image-collection-authoring';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (deps && previous?.deps?.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const key = (value: string, flags: Record<string, unknown> = {}) => ({ key: value, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
type Commit = (shape: core.CollisionShape, label: string) => Promise<boolean>;
function fixture(type: 'polygon' | 'polyline' = 'polygon', kind: 'collision' | 'map object' = 'collision') {
  const shape: core.CollisionShape = { id: 'shape', type, x: 10, y: -5, points: [{ x: 0.5, y: -2.25 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }], properties: { solid: true } };
  let resolve!: (result: boolean) => void; let reject!: (error: Error) => void;
  const onChange = vi.fn<Commit>(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
  const props = { shape, sourceKey: 'revision-0/tile-1/shape', onChange, kind, disabled: false, pending: undefined as boolean | undefined };
  const render = () => {
    hooks.cursor = 0; const elements = descendants(CollisionPointEditor(props));
    const status = elements.find((entry) => entry.props.role === 'status')?.props.children;
    return { elements, inputs: elements.filter((entry) => entry.type === 'input').map((entry) => entry.props),
      number: elements.find((entry) => entry.props['aria-label']?.endsWith(' point number'))!.props,
      button: (label: string) => elements.find((entry) => entry.type === 'button' && entry.props.children === label)!.props,
      keyboard: elements.find((entry) => entry.props.className === 'collision-point-coordinates')!.props.onKeyDown,
      error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
      stale: status === undefined ? undefined : [status].flat().join(''),
    };
  };
  return { props, shape, onChange, render, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}

describe('keyboard collision points', () => {
  it('stages both exact fractional coordinates before one confirmation, retaining source and siblings', async () => {
    const f = fixture(); const before = structuredClone(f.shape); const view = f.render();
    view.inputs[0].onChange({ currentTarget: { value: '-12.125' } }); view.inputs[1].onChange({ currentTarget: { value: '03.75' } });
    expect(f.onChange).not.toHaveBeenCalled(); view.keyboard(key('Enter')); view.button('Apply coordinates').onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ ...before, points: [{ x: -12.125, y: 3.75 }, ...before.points!.slice(1)] }, 'Edit collision point coordinates');
    expect(f.shape).toEqual(before); expect(f.render().inputs[0].readOnly).toBe(true);
    f.resolve(false); await settle(); expect(f.render().inputs[1].value).toBe('03.75'); expect(f.render().error).toMatch(/not applied/);
  });
  it.each(['', ' ', 'NaN', 'Infinity', String(core.MAX_COLLISION_POINT_COORDINATE + 1)])('refuses invalid coordinate %j without a transaction', (value) => {
    const f = fixture(); const view = f.render(); view.inputs[0].onChange({ currentTarget: { value } }); view.keyboard(key('Enter'));
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/Enter coordinates/);
  });
  it('accepts exact coordinate limits and clears a confirmed draft', async () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: String(-core.MAX_COLLISION_POINT_COORDINATE) } });
    f.render().inputs[1].onChange({ currentTarget: { value: String(core.MAX_COLLISION_POINT_COORDINATE) } }); f.render().keyboard(key('Enter'));
    f.props.shape = f.onChange.mock.calls[0][0]; f.props.sourceKey = 'revision-1'; f.render(); f.resolve(true); await settle();
    expect(f.render().inputs.map((input) => input.value)).toEqual([-core.MAX_COLLISION_POINT_COORDINATE, core.MAX_COLLISION_POINT_COORDINATE]); expect(f.render().stale).toBeUndefined();
  });
  it('clears unchanged numeric text without history and leaves Tab, handled, composing and modified keys alone', () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: '00.500' } }); f.render().keyboard(key('Enter'));
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().inputs[0].value).toBe(0.5);
    f.render().inputs[0].onChange({ currentTarget: { value: '4.5' } });
    for (const event of [key('Tab'), key('Enter', { defaultPrevented: true }), key('Enter', { nativeEvent: { isComposing: true } }), ...['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map((flag) => key('Enter', { [flag]: true }))]) {
      f.render().keyboard(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(f.onChange).not.toHaveBeenCalled(); const escape = key('Escape'); f.render().keyboard(escape); expect(f.render().inputs[0].value).toBe(0.5); expect(escape.stopPropagation).toHaveBeenCalledOnce();
  });
  it('blocks navigation and topology changes while a coordinate draft exists or is pending', async () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: '3' } }); const view = f.render();
    for (const label of ['Next', 'Insert point after', 'Delete point']) view.button(label).onClick(); expect(view.number.onCommit(4)).toBe(false);
    expect(f.render().number.value).toBe(1); expect(f.onChange).not.toHaveBeenCalled(); view.keyboard(key('Enter'));
    view.button('Reset coordinates').onClick(); view.inputs[0].onChange({ currentTarget: { value: '9' } }); expect(f.render().inputs[0].value).toBe('3');
    f.resolve(false); await settle(); f.render().button('Reset coordinates').onClick(); f.render().button('Next').onClick(); expect(f.render().number.value).toBe(2);
  });
  it('keeps the original callback and requires explicit Reset after source refresh', async () => {
    const f = fixture(); const old = f.render(); old.inputs[0].onChange({ currentTarget: { value: '3' } });
    const replacement = vi.fn<Commit>(async () => true); f.props.onChange = replacement; f.render().keyboard(key('Enter'));
    expect(f.onChange).toHaveBeenCalledOnce(); expect(replacement).not.toHaveBeenCalled(); f.resolve(false); await settle();
    f.props.shape = { ...f.shape, points: [{ x: 100, y: 200 }, ...f.shape.points!.slice(1)] }; f.props.sourceKey = 'revision-1';
    f.render().keyboard(key('Enter')); old.button('Insert point after').onClick(); expect(f.onChange).toHaveBeenCalledOnce(); expect(replacement).not.toHaveBeenCalled(); expect(f.render().inputs[0].value).toBe('3'); expect(f.render().stale).toMatch(/Reset/);
    f.render().button('Reset coordinates').onClick(); old.inputs[0].onChange({ currentTarget: { value: '999' } }); expect(f.render().inputs[0].value).toBe(100);
    f.render().inputs[0].onChange({ currentTarget: { value: '4' } }); f.render().keyboard(key('Enter')); await settle(); expect(replacement).toHaveBeenCalledOnce();
  });
  it('contains rejected replies and ignores all retired controls and pending completions', async () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: '3' } }); f.render().keyboard(key('Enter')); f.reject(); await settle();
    expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().inputs[0].value).toBe('3');
    const view = f.render(); view.keyboard(key('Enter')); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes;
    f.resolve(true); await settle(); for (const label of ['Next', 'Apply coordinates', 'Reset coordinates', 'Insert point after', 'Delete point']) view.button(label).onClick(); view.inputs[0].onChange({ currentTarget: { value: '8' } });
    expect(hooks.writes).toBe(writes); expect(f.onChange).toHaveBeenCalledTimes(2);
  });
  it('inserts on the polygon closing edge and follows the new point only after confirmation', async () => {
    const f = fixture(); f.render().number.onCommit(4); f.render().button('Insert point after').onClick();
    const next = f.onChange.mock.calls[0][0]; expect(next.points).toEqual([...f.shape.points!, { x: 0, y: 3 }]); expect(f.render().number.value).toBe(4);
    f.props.shape = next; f.props.sourceKey = 'revision-1'; f.render(); f.resolve(true); await settle(); expect(f.render().number.value).toBe(5);
  });
  it('deletes the last point and follows its surviving neighbor without disturbing properties', async () => {
    const f = fixture(); f.render().number.onCommit(4); f.render().button('Delete point').onClick();
    const next = f.onChange.mock.calls[0][0]; expect(next).toEqual({ ...f.shape, points: f.shape.points!.slice(0, 3) }); f.props.shape = next; f.resolve(true); await settle();
    expect(f.render().number.value).toBe(3); f.render().button('Delete point').onClick(); expect(f.onChange).toHaveBeenCalledOnce();
  });
  it('does not insert after a polyline endpoint or delete below its two-point minimum', () => {
    const f = fixture('polyline'); f.props.shape = { ...f.shape, points: f.shape.points!.slice(0, 2) }; f.render().number.onCommit(2);
    f.render().button('Insert point after').onClick(); f.render().button('Delete point').onClick(); expect(f.onChange).not.toHaveBeenCalled();
    f.render().button('Previous').onClick(); f.render().button('Insert point after').onClick(); expect(f.onChange.mock.calls[0][0].points).toEqual([f.shape.points![0], { x: 4, y: -1 }, f.shape.points![1]]); f.resolve(true);
  });
  it('bounds the rendered controls and allows the final stored point while enforcing the point limit', () => {
    const f = fixture(); f.props.shape = { ...f.shape, points: Array.from({ length: core.MAX_COLLISION_POINTS }, (_, i) => ({ x: i, y: -i })) };
    const count = f.render().elements.length; f.render().number.onCommit(core.MAX_COLLISION_POINTS); const view = f.render();
    expect(view.number.value).toBe(core.MAX_COLLISION_POINTS); expect(view.inputs.map((input) => input.value)).toEqual([65535, -65535]); expect(view.elements).toHaveLength(count); expect(count).toBeLessThan(40);
    view.button('Insert point after').onClick(); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('does not move the point selection on a different shape revision after a delayed insert reply', async () => {
    const f = fixture(); f.render().button('Insert point after').onClick(); f.props.sourceKey = 'revision-2'; f.props.shape = { ...f.shape, points: [{ x: 2, y: 3 }, ...f.shape.points!.slice(1)] }; f.render();
    f.resolve(true); await settle(); expect(f.render().number.value).toBe(1); expect(f.render().inputs[0].value).toBe(2);
  });
  it('labels a retained draft with its original point number and origin after the source shrinks', () => {
    const f = fixture(); f.render().number.onCommit(4); f.render().inputs[0].onChange({ currentTarget: { value: '-3.5' } });
    f.props.shape = { ...f.shape, x: 90, points: f.shape.points!.slice(0, 3) }; f.props.sourceKey = 'revision-1'; const view = f.render();
    expect(view.number.value).toBe(4); expect(view.number.max).toBe(4); expect(view.inputs[0]['aria-label']).toBe('Collision point 4 X');
    const description = view.elements.find((entry) => entry.type === 'p' && !entry.props.role)!; expect(description.props.children).toContain(10); expect(description.props.children).not.toContain(90);
    view.button('Reset coordinates').onClick(); expect(f.render().number.value).toBe(3); expect(f.render().inputs[0].value).toBe(8);
  });
  it('labels map geometry and history as map-object points', () => {
    const f = fixture('polygon', 'map object'); const view = f.render();
    expect(view.elements[0].props['aria-label']).toBe('Points for map object shape'); expect(view.inputs[0]['aria-label']).toBe('Map object point 1 X');
    view.inputs[0].onChange({ currentTarget: { value: '3.5' } }); view.keyboard(key('Enter'));
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ points: [{ x: 3.5, y: -2.25 }, ...f.shape.points!.slice(1)] }), 'Edit map object point coordinates'); f.resolve(true);
  });
  it('allows read-only point inspection but refuses all edits while the map layer is protected', () => {
    const f = fixture('polygon', 'map object'); const old = f.render(); f.props.disabled = true; const view = f.render();
    old.inputs[0].onChange({ currentTarget: { value: '5' } }); old.button('Insert point after').onClick(); old.button('Delete point').onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(view.inputs.every((input) => input.readOnly)).toBe(true);
    view.button('Next').onClick(); expect(f.render().number.value).toBe(2); expect(f.render().inputs[0].value).toBe(8); expect(f.render().button('Delete point')['aria-disabled']).toBe(true);
  });
  it('retains a draft and allows Reset when a map layer becomes protected', () => {
    const f = fixture('polygon', 'map object'); f.render().inputs[0].onChange({ currentTarget: { value: '5' } }); const old = f.render();
    f.props.disabled = true; f.props.sourceKey = 'locked-revision'; f.render(); old.keyboard(key('Enter')); expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().inputs[0].value).toBe('5');
    f.render().button('Reset coordinates').onClick(); expect(f.render().inputs[0].value).toBe(0.5);
  });
});

const app = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!;
const actions = new Map<string, string>();
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['updateTile', 'replace', 'runTilesetAction'].includes(node.name.getText(parsed))) actions.set(node.name.getText(parsed), node.initializer!.getText(parsed));
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'CollisionPointEditor') {
    const attr = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onChange') as ts.JsxAttribute;
    actions.set('onChange', (attr.initializer as ts.JsxExpression).expression!.getText(parsed));
  }
  ts.forEachChild(node, visit);
}; visit(panel);
function bindAction(name: string, context: Record<string, unknown>) {
  expect(actions.has(name)).toBe(true);
  return runInNewContext(ts.transpileModule(`(${actions.get(name)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}

describe('collision point canonical callback', () => {
  it.each(['atlas coordinates', 'atlas insert', 'atlas delete', 'collection coordinates', 'collection insert', 'collection delete'])('preserves neighbors, source artwork and exact Undo/Redo for %s', async (mode) => {
    const f = fixture(); const document = core.createPixelDocument(); const spriteId = document.activeAssetId;
    const tileset = core.createPixelTileset('Collision tiles', spriteId, 16, 16, 2, 2); const collection = mode.startsWith('collection');
    if (collection) { tileset.spriteAssetId = undefined; tileset.columns = 0; tileset.rows = 0; }
    const neighbor = { ...f.shape, id: 'neighbor', properties: { exact: 'kept' } };
    tileset.tiles = { 0: { id: 0, sourceX: 0, sourceY: 0, ...(collection ? { imageAssetId: spriteId } : {}), probability: 0.25, animation: [{ tileId: 0, durationMs: 123 }], collisions: [neighbor, f.shape], properties: { tile: true } },
      3: { id: 3, sourceX: 0, sourceY: 0, ...(collection ? { imageAssetId: spriteId } : {}), probability: 1, animation: [], collisions: [neighbor], properties: {} } };
    document.assetIds.push(tileset.id); document.pixelAssets[tileset.id] = tileset; document.activeAssetId = tileset.id; core.migrateDocument(document);
    let live = document; let result: ReturnType<typeof core.applyTransaction> | undefined; const listeners = new Set<() => void>();
    const apply = vi.fn(async (label: string, operations: core.CanvasOperation[], documentId: string, expectedDocumentRevision?: number) => {
      const transaction = core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId, expectedDocumentRevision, actor: core.HUMAN_ACTOR, label, createdAt: core.nowIso(), operations });
      result = core.applyTransaction(live, transaction); live = result.document as core.PixelDocument; core.migrateDocument(live); listeners.forEach(listener => listener()); return true;
    });
    const context: Record<string, unknown> = { imageCollection: collection, tileset, document, selectedTile: tileset.tiles[0], effectiveSelectedTileId: 0, structuredClone, apply, tilesetTileMetadataReplacementOperation, replaceImageCollectionTileMetadata, imageCollectionAuthoringGuardError, imageCollectionSourceDependencyGuards, tilesetActionLifetime: { current: { mounted: true, pending: false, choice: 0, retire: undefined } }, setTilesetActionPending: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: live }, selectedTool: 'select' }), subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); } }, notify: vi.fn() };
    context.runTilesetAction = bindAction('runTilesetAction', context); context.replace = bindAction('replace', context); context.updateTile = bindAction('updateTile', context); f.props.onChange = bindAction('onChange', context);
    const before = structuredClone(document);
    if (mode.endsWith('coordinates')) { f.render().inputs[0].onChange({ currentTarget: { value: '-1.125' } }); f.render().inputs[1].onChange({ currentTarget: { value: '2.75' } }); f.render().keyboard(key('Enter')); }
    else f.render().button(mode.endsWith('insert') ? 'Insert point after' : 'Delete point').onClick();
    await settle(); expect(apply).toHaveBeenCalledOnce(); expect(f.render().error).toBeUndefined(); expect(result).toBeDefined();
    const changed = live.pixelAssets[tileset.id] as core.PixelTileset;
    expect(changed.tiles[0].collisions[1].points).toEqual(mode.endsWith('coordinates') ? [{ x: -1.125, y: 2.75 }, ...f.shape.points!.slice(1)] : mode.endsWith('insert') ? [f.shape.points![0], { x: 4, y: -1 }, ...f.shape.points!.slice(1)] : f.shape.points!.slice(1));
    expect(changed.tiles[0]).toEqual({ ...tileset.tiles[0], collisions: [neighbor, { ...f.shape, points: changed.tiles[0].collisions[1].points }] }); expect(changed.tiles[3]).toEqual(tileset.tiles[3]); expect(live.pixelAssets[spriteId]).toEqual(before.pixelAssets[spriteId]);
    const undone = core.applyTransaction(live, result!.inverse); const restored = undone.document as core.PixelDocument;
    expect((restored.pixelAssets[tileset.id] as core.PixelTileset).tiles).toEqual(tileset.tiles);
    const redone = core.applyTransaction(restored, undone.inverse).document as core.PixelDocument; expect((redone.pixelAssets[tileset.id] as core.PixelTileset).tiles).toEqual(changed.tiles);
    expect(document).toEqual(before);
  });
});

const mapPanel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
const mapActions = new Map<string, string>();
const visitMap = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['updateLayer', 'updateAsset'].includes(node.name.getText(parsed))) mapActions.set(node.name.getText(parsed), node.initializer!.getText(parsed));
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'CollisionPointEditor') {
    const attr = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onChange') as ts.JsxAttribute;
    mapActions.set('onChange', (attr.initializer as ts.JsxExpression).expression!.getText(parsed));
  }
  ts.forEachChild(node, visitMap);
}; visitMap(mapPanel);
function mapFixture() {
  const f = fixture('polygon', 'map object'); const document = core.createPixelDocument('tilemap'); let live = document;
  const map = document.pixelAssets[document.activeAssetId] as core.PixelTilemap; const layer = map.layers[map.layerIds[0]];
  layer.type = 'object'; delete layer.chunks; layer.objects = [{ ...f.shape, id: 'neighbor' }, f.shape];
  const group: core.TilemapLayer = { ...layer, id: 'group', type: 'group', childIds: [layer.id] }; delete group.objects; layer.parentId = group.id; map.layerIds = [group.id]; map.layers[group.id] = group; core.migrateDocument(document);
  let result: ReturnType<typeof core.applyTransaction> | undefined;
  const apply = vi.fn(async (label: string, operations: core.CanvasOperation[], documentId: string, expectedDocumentRevision: number) => {
    result = core.applyTransaction(live, core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId, expectedDocumentRevision, actor: core.HUMAN_ACTOR, label, createdAt: core.nowIso(), operations }));
    live = result.document as core.PixelDocument; core.migrateDocument(live); return true;
  });
  const context: Record<string, unknown> = { document, asset: map, selectedLayer: layer, structuredClone, apply, mapObjectLayerWriteError, mapObjectReplacementOperation, notify: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } };
  for (const name of ['updateAsset', 'updateLayer', 'onChange']) {
    expect(mapActions.has(name)).toBe(true);
    context[name] = runInNewContext(ts.transpileModule(`(${mapActions.get(name)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  }
  f.props.onChange = context.onChange as typeof f.props.onChange;
  return { ...f, document, map, layer, group, apply, context, live: () => live, setLive: (value: core.PixelDocument) => { live = value; }, result: () => result };
}

describe('map object point canonical callback', () => {
  it.each(['coordinates', 'insert', 'delete'])('preserves neighbors, ancestors and exact Undo/Redo for %s', async (mode) => {
    const f = mapFixture(); const before = structuredClone(f.document);
    if (mode === 'coordinates') { f.render().inputs[0].onChange({ currentTarget: { value: '-3.125' } }); f.render().keyboard(key('Enter')); }
    else f.render().button(mode === 'insert' ? 'Insert point after' : 'Delete point').onClick();
    await settle(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.render().error).toBeUndefined();
    const after = f.live().pixelAssets[f.map.id] as core.PixelTilemap; const objects = after.layers[f.layer.id].objects!;
    expect(objects[0]).toEqual(f.layer.objects![0]); expect(after.layers[f.group.id]).toEqual(f.group); expect(after.layerIds).toEqual(f.map.layerIds);
    const edited = objects[1]; if (edited.type === 'tile') throw new Error('Expected map shape');
    expect(edited.points).toEqual(mode === 'coordinates' ? [{ x: -3.125, y: -2.25 }, ...f.shape.points!.slice(1)] : mode === 'insert' ? [f.shape.points![0], { x: 4, y: -1 }, ...f.shape.points!.slice(1)] : f.shape.points!.slice(1));
    const undone = core.applyTransaction(f.live(), f.result()!.inverse); const restored = undone.document as core.PixelDocument;
    expect((restored.pixelAssets[f.map.id] as core.PixelTilemap).layers).toEqual(f.map.layers);
    const redone = core.applyTransaction(restored, undone.inverse).document as core.PixelDocument; expect((redone.pixelAssets[f.map.id] as core.PixelTilemap).layers).toEqual(after.layers); expect(f.document).toEqual(before);
  });
  it.each(['locked layer', 'hidden layer', 'locked group', 'hidden group'])('refuses %s even if a stale control invokes the parent callback', async (condition) => {
    const f = mapFixture(); const target = condition.endsWith('group') ? f.group : f.layer;
    if (condition.startsWith('locked')) target.locked = true; else target.visible = false;
    const before = structuredClone(f.document); await f.props.onChange({ ...f.shape, points: [{ x: 99, y: 99 }, ...f.shape.points!.slice(1)] }, 'Edit map object point coordinates');
    expect(f.apply).not.toHaveBeenCalled(); expect(f.context.notify).toHaveBeenCalledOnce(); expect(f.live()).toEqual(before);
  });
  it.each(['map revision', 'document revision', 'document identity'])('refuses drift in %s without changing the replacement', async (condition) => {
    const f = mapFixture(); const replacement = structuredClone(f.document);
    if (condition === 'map revision') replacement.pixelAssets[f.map.id].revision++;
    if (condition === 'document revision') replacement.revision++;
    if (condition === 'document identity') replacement.id = 'replacement';
    f.setLive(replacement); const before = structuredClone(replacement); f.render().inputs[0].onChange({ currentTarget: { value: '99' } }); f.render().keyboard(key('Enter')); await settle();
    expect(f.live()).toEqual(before); expect(f.result()).toBeUndefined(); expect(f.render().inputs[0].value).toBe('99'); expect(f.render().error).toBeDefined();
  });
});


describe('collision point shared admission', () => {
  it('presents incoming pending as readonly coordinates and guarded focusable ordinal/navigation', () => {
    const f = fixture(); f.props.pending = true; const view = f.render();
    expect(view.elements[0].props['aria-busy']).toBe(true); expect(view.inputs.every(input => input.readOnly)).toBe(true); expect(view.number.disabled).not.toBe(true); expect(view.number.pending).toBe(true); expect(view.button('Next')['aria-disabled']).toBe(true);
  });
  it('guards old X/Y changes before creating a draft while incoming work is pending', () => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render(); old.inputs[0].onChange({ currentTarget: { value: '3' } }); old.inputs[1].onChange({ currentTarget: { value: '4' } });
    expect(f.render().inputs.map(input => input.value)).toEqual([0.5, -2.25]); expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toBeUndefined();
  });
  it('guards old Apply/Enter with an existing draft and retains both exact strings', async () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: '03.5' } }); f.render().inputs[1].onChange({ currentTarget: { value: '-4.25' } }); const old = f.render(); f.props.pending = true; f.render(); old.button('Apply coordinates').onClick(); old.keyboard(key('Enter')); await settle();
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().inputs.map(input => input.value)).toEqual(['03.5', '-4.25']); expect(f.render().error).toBeUndefined();
  });
  it('guards old Reset/Escape without discarding an existing draft', () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: '03.5' } }); const old = f.render(); f.props.pending = true; f.render(); old.button('Reset coordinates').onClick(); old.keyboard(key('Escape'));
    expect(f.render().inputs[0].value).toBe('03.5'); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('guards old Next and ordinal callbacks while incoming work is pending', () => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render(); old.button('Next').onClick(); expect(old.number.onCommit(4)).toBe(false); expect(f.render().number.value).toBe(1); expect(f.onChange).not.toHaveBeenCalled();
  });
  it.each(['Insert point after', 'Delete point'])('guards an old %s callback before topology submission', label => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render(); old.button(label).onClick(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toBeUndefined(); expect(f.props.shape).toEqual(f.shape);
  });
  it('keeps the ordinal keyboard stop guarded while its own coordinate request is held', () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: '3.5' } }); f.render().keyboard(key('Enter')); const held = f.render(); expect(held.number.disabled).not.toBe(true); expect(held.number.pending).toBe(true); expect(held.number.onCommit(2)).toBe(false); expect(f.onChange).toHaveBeenCalledOnce(); f.resolve(false);
  });
  it('retains the original same-source draft callback after incoming pending releases', async () => {
    const f = fixture(); f.render().inputs[0].onChange({ currentTarget: { value: '03.5' } }); const replacement = vi.fn<Commit>(async () => true); f.props.pending = true; f.props.onChange = replacement; f.render(); f.props.pending = false; f.render().keyboard(key('Enter'));
    expect(replacement).not.toHaveBeenCalled(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ ...f.shape, points: [{ x: 3.5, y: -2.25 }, ...f.shape.points!.slice(1)] }, 'Edit collision point coordinates'); f.resolve(false); await settle(); expect(f.render().inputs[0].value).toBe('03.5');
  });
  it('retains its dispatched insert confirmation and follow-up through shared pending', async () => {
    const f = fixture(); f.render().button('Insert point after').onClick(); const next = f.onChange.mock.calls[0][0]; f.props.pending = true; f.props.shape = next; f.props.sourceKey = 'revision-1'; f.render(); f.resolve(true); await settle(); expect(f.render().number.value).toBe(2); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ ...f.shape, points: [f.shape.points![0], { x: 4, y: -1 }, ...f.shape.points!.slice(1)] }, 'Insert collision point');
  });
});
