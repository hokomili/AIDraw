import type { ReactElement } from 'react';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelTileset, nowIso, type CanvasTransaction, type PixelDocument, type PixelTileset } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { deleteWangColor } from '../../src/common/wang-authoring';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial }),
  useLayoutEffect: () => undefined,
}));

const parentSubject = process.env.AIDRAW_WANG_DELETE_SUBJECT === 'parent';
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
type Source = { isConnected: boolean; disabled: boolean };
function fixture(...options: [reply?: unknown, register?: boolean]) {
  const reply = options.length ? options[0] : true, register = options[1] ?? true;
  const props: Parameters<typeof WangTerrainSetEditor>[0] = {
    set: { id: 'land', name: 'Land', type: 'mixed', colors: [
      { id: 7, name: 'Selected', color: '#12345680', tileId: 0, probability: 0.75 },
      { id: 12, name: 'Sibling', color: '#abcdef40', tileId: 0, probability: 1 },
    ], tiles: [] },
    children: null, onRename: vi.fn(), onChangeType: vi.fn(), onChangeColor: vi.fn(), onDeleteColor: vi.fn(), pending: false,
  };
  const deliveries: Array<{ setId: string; render: number; id: number; button: unknown }> = [];
  const sources = new Map<number, { key: string; source: Source }>(); let refs: Array<(source: Source | null) => void> = [], serial = 0;
  const render = () => {
    refs.forEach(ref => ref(null)); refs = []; serial++;
    const setId = props.set.id, render = serial;
    props.onDeleteColor = (id, button) => { deliveries.push({ setId, render, id, button }); return reply; };
    const buttons = elements(WangTerrainSetEditor(props)).filter(element => element.type === 'button' && element.props.className === 'wang-color-delete');
    const views = new Map<number, { button: ReactElement<any>; source: Source; click(options?: { defaultPrevented?: boolean; currentTarget?: unknown }): { reply: unknown; reads: number } }>();
    const ids = new Set(props.set.colors.map(color => color.id));
    for (const [id, node] of sources) if (!ids.has(id)) { node.source.isConnected = false; sources.delete(id); }
    for (const button of buttons) {
      const id = Number(/, ID (\d+)$/.exec(button.props['aria-label'])![1]), key = button.key ?? String(id);
      let node = sources.get(id);
      if (!node || node.key !== key) { if (node) node.source.isConnected = false; node = { key, source: { isConnected: true, disabled: false } }; sources.set(id, node); }
      const source = node.source, ref = button.props.ref;
      if (register && typeof ref === 'function') { ref(source); refs.push(ref); }
      views.set(id, { button, source, click: (options = {}) => {
        let reads = 0;
        const result = button.props.onClick({ defaultPrevented: options.defaultPrevented ?? false, get currentTarget() { reads++; return options.currentTarget ?? source; }, get target() { throw new Error('Delete must use currentTarget'); } });
        return { reply: result, reads };
      } });
    }
    return views.get(7) ?? views.values().next().value!;
  };
  return { props, deliveries, sources, render, dispose: () => { refs.forEach(ref => ref(null)); refs = []; }, unmount: () => { refs.forEach(ref => ref(null)); refs = []; sources.forEach(node => { node.source.isConnected = false; }); }, replace: () => { sources.forEach(node => { node.source.isConnected = false; }); sources.clear(); } };
}

describe('Wang color delete source ownership', () => {
  it.each(['detached', 'disabled', 'unregistered', 'foreign', 'connected ref release', 'unmount', 'button replacement', 'set switch', 'metadata refresh', 'callback refresh', 'color reorder', 'pending publication', 'color removed', 'color reinserted'] as const)('refuses the retired %s delete delivery', retirement => {
    const reply = { accepted: true }, f = fixture(reply, retirement !== 'unregistered'), old = f.render();
    let source: Source = old.source;
    if (retirement === 'detached') source.isConnected = false;
    else if (retirement === 'disabled') source.disabled = true;
    else if (retirement === 'foreign') source = f.sources.get(12)!.source;
    else if (retirement === 'connected ref release') f.dispose();
    else if (retirement === 'unmount') f.unmount();
    else if (retirement === 'button replacement') { f.replace(); f.render(); }
    else if (retirement === 'set switch') { f.props.set = { ...f.props.set, id: 'water', name: 'Water' }; const next = f.render(); expect(next.button.key).toBe(parentSubject ? null : JSON.stringify(['water', 7])); }
    else if (retirement === 'metadata refresh') { f.props.set = { ...f.props.set, name: 'New name' }; f.render(); }
    else if (retirement === 'callback refresh') f.render();
    else if (retirement === 'color reorder') { f.props.set = { ...f.props.set, colors: [...f.props.set.colors].reverse() }; f.render(); }
    else if (retirement === 'pending publication') { f.props.pending = true; f.render(); }
    else if (retirement === 'color removed' || retirement === 'color reinserted') { const removed = f.props.set.colors[0]; f.props.set = { ...f.props.set, colors: f.props.set.colors.slice(1) }; f.render(); if (retirement === 'color reinserted') { f.props.set = { ...f.props.set, colors: [...f.props.set.colors, removed] }; f.render(); } }
    const before = structuredClone(f.props.set), result = old.click({ currentTarget: source });
    expect(f.deliveries).toEqual(parentSubject ? [{ setId: 'land', render: 1, id: 7, button: source }] : []);
    expect(result.reply).toBe(parentSubject ? reply : undefined); expect(f.props.set).toEqual(before);
  });
  it('refuses a current pending button while keeping it naturally focusable', () => {
    const f = fixture(); f.props.pending = true; const view = f.render();
    const result = view.click(); expect(f.deliveries).toEqual(parentSubject ? [{ setId: 'land', render: 1, id: 7, button: view.source }] : []);
    expect(result.reply).toBe(parentSubject ? true : undefined); expect(view.button.props['aria-disabled']).toBe(true); expect(view.button.props.disabled).not.toBe(true); expect(view.button.props.tabIndex).not.toBe(-1);
  });
  it.each(['ordinary', 'disabled', 'pending'] as const)('respects earlier cancellation on a %s button before reading its source', state => {
    const f = fixture(); f.props.pending = state === 'pending'; const view = f.render(); view.source.disabled = state === 'disabled';
    expect(view.click({ defaultPrevented: true })).toEqual({ reply: undefined, reads: 0 }); expect(f.deliveries).toEqual([]);
  });
  it.each(['ordinary', 're-enabled', 'reconnected'] as const)('admits the current %s registered button', state => {
    const f = fixture(), view = f.render(); if (state === 're-enabled') { view.source.disabled = true; view.source.disabled = false; } if (state === 'reconnected') { view.source.isConnected = false; view.source.isConnected = true; }
    expect(view.click().reply).toBe(true); expect(f.deliveries).toEqual([{ setId: 'land', render: 1, id: 7, button: view.source }]);
    expect(view.button.props['aria-label']).toBe('Delete Wang color Selected, ID 7'); expect(view.button.props.title).toBe(view.button.props['aria-label']); expect(view.button.props.type).toBe('button'); expect(view.button.props.disabled).not.toBe(true); expect(view.button.props.tabIndex).not.toBe(-1);
  });
  it.each([true, false, undefined, Promise.resolve(false)])('returns the exact current delegate reply %j', reply => {
    const f = fixture(reply), view = f.render(); expect(view.click().reply).toBe(reply); expect(f.deliveries).toEqual([{ setId: 'land', render: 1, id: 7, button: view.source }]);
  });
  it.each(['set switch', 'color reorder', 'callback refresh', 'metadata refresh', 'pending cleared', 'late retired cleanup'] as const)('keeps the new button after %s bound to its current color and callback', refresh => {
    const f = fixture(), old = f.render();
    if (refresh === 'set switch') f.props.set = { ...f.props.set, id: 'water', name: 'Water' };
    else if (refresh === 'color reorder') f.props.set = { ...f.props.set, colors: [...f.props.set.colors].reverse() };
    else if (refresh === 'metadata refresh') f.props.set = { ...f.props.set, colors: f.props.set.colors.map(color => ({ ...color, name: color.name + ' refreshed' })) };
    else if (refresh === 'pending cleared') { f.props.pending = true; f.render(); f.props.pending = false; }
    const view = f.render(); if (refresh === 'late retired cleanup') old.button.props.ref?.(null);
    expect(view.click().reply).toBe(true); expect(f.deliveries).toEqual([{ setId: f.props.set.id, render: refresh === 'pending cleared' ? 3 : 2, id: 7, button: view.source }]);
  });
  it.each(['first', 'middle', 'last', 'single'] as const)('keeps a current %s deletion exact and undoable through the in-memory core', position => {
    let document = createPixelDocument('project', 'Wang delete source');
    const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    const tileset = createPixelTileset('Terrain', sprite.id, 8, 8, sprite.width / 8, sprite.height / 8);
    const ids = position === 'single' ? [7] : [7, 12, 20], deleted = ids[position === 'middle' ? 1 : position === 'last' ? 2 : 0];
    tileset.wangSets = [
      { id: 'land', name: 'Land', type: 'mixed', colors: ids.map((id, index) => ({ id, name: String(id), color: index === 0 ? '#12345680' : '#abcdef', tileId: 0, probability: 0.75 })), tiles: [{ tileId: 0, wangId: [deleted, ids[0], deleted, 0, deleted, 0, deleted, 0] }, { tileId: 1, wangId: [deleted, 0, deleted, 0, deleted, 0, deleted, 0] }] },
      { id: 'water', name: 'Water', type: 'edge', colors: [{ id: deleted, name: 'Other', color: '#65432120', tileId: 0, probability: 1 }], tiles: [] },
    ];
    document.assetIds.push(tileset.id); document.pixelAssets[tileset.id] = tileset;
    const before = structuredClone(document), original = before.pixelAssets[tileset.id] as PixelTileset; let inverse: CanvasTransaction | undefined;
    const reply = Promise.resolve(true), deliveries: unknown[] = [], source = { isConnected: true, disabled: false };
    const tree = WangTerrainSetEditor({ set: tileset.wangSets[0], children: null, onRename: vi.fn(), onChangeType: vi.fn(), onChangeColor: vi.fn(), onDeleteColor: (id, button) => {
      deliveries.push([id, button]); const asset = deleteWangColor(document.pixelAssets[tileset.id] as PixelTileset, 'land', id);
      const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, documentId: document.id, expectedDocumentRevision: document.revision, label: 'Delete Wang color', createdAt: nowIso(), operations: [{ kind: 'pixel.asset.replace', asset, expectedRevision: original.revision }] });
      if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; inverse = result.inverse; return reply;
    } });
    const button = elements(tree).find(element => element.type === 'button' && element.props.className === 'wang-color-delete' && element.props['aria-label'].endsWith(`, ID ${deleted}`))!;
    button.props.ref?.(source); expect(button.props.onClick({ currentTarget: source })).toBe(reply); expect(deliveries).toEqual([[deleted, source]]);
    const changed = document.pixelAssets[tileset.id] as PixelTileset, expectedTiles = original.wangSets[0].tiles.map(tile => ({ ...tile, wangId: tile.wangId.map(id => id === deleted ? 0 : id) })).filter(tile => tile.wangId.some(Boolean));
    expect(changed.wangSets[0].colors).toEqual(original.wangSets[0].colors.filter(color => color.id !== deleted)); expect(changed.wangSets[0].tiles).toEqual(expectedTiles); expect(changed.wangSets[1]).toEqual(original.wangSets[1]);
    expect(document.palette).toEqual(before.palette); expect(document.pixelAssets[before.activeAssetId]).toEqual(before.pixelAssets[before.activeAssetId]); expect(document.revision).toBe(before.revision + 1); expect(changed.revision).toBe(original.revision + 1);
    if (!inverse) throw new Error('Missing inverse'); const restored = applyTransaction(document, inverse); expect((restored.document as PixelDocument).pixelAssets[tileset.id]).toMatchObject({ wangSets: original.wangSets });
    const redone = applyTransaction(restored.document, restored.inverse); expect(((redone.document as PixelDocument).pixelAssets[tileset.id] as PixelTileset).wangSets).toEqual(changed.wangSets);
  });
});
