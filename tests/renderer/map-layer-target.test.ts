import { HUMAN_ACTOR, createPixelTilemap, nowIso, type TilemapLayer } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { resolveWritableMapTileLayer } from '../../src/renderer/canvas/map-layer-target';

function layer(id: string, type: TilemapLayer['type'], patch: Partial<TilemapLayer> = {}): TilemapLayer {
  const timestamp = nowIso();
  return {
    id, revision: 0, name: id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
    type, visible: true, locked: false, opacity: 1, offsetX: 0, offsetY: 0, parallaxX: 1, parallaxY: 1,
    ...(type === 'tile' ? { chunks: {} } : type === 'group' ? { childIds: [] } : { objects: [] }),
    ...patch,
  };
}

function fixture() {
  const map = createPixelTilemap('Map target');
  const rails = layer('rails', 'tile');
  const selected = layer('selected', 'tile', { offsetX: 7, offsetY: -3 });
  map.layerIds = [rails.id, selected.id];
  map.layers = { rails, selected };
  return { map, rails, selected };
}

describe('map tile editing target', () => {
  it.each(['locked', 'hidden'] as const)('does not redirect an explicitly selected %s tile layer', (state) => {
    const { map, selected } = fixture();
    if (state === 'locked') selected.locked = true;
    else selected.visible = false;
    const before = structuredClone(map);
    expect(resolveWritableMapTileLayer(map, selected.id)).toBeUndefined();
    expect(map).toEqual(before);
  });

  it.each(['object', 'group'] as const)('requires a tile target when a %s layer is selected', (type) => {
    const { map } = fixture();
    map.layers.selected = layer('selected', type);
    expect(resolveWritableMapTileLayer(map, 'selected')).toBeUndefined();
  });

  it.each(['locked', 'hidden', 'missing', 'non-group', 'cyclic'] as const)('refuses a selected tile with %s ancestry', (state) => {
    const { map, selected } = fixture();
    const group = layer('group', 'group', { childIds: [selected.id], offsetX: 11, offsetY: 5 });
    selected.parentId = group.id;
    map.layerIds = ['rails', group.id];
    map.layers[group.id] = group;
    if (state === 'locked') group.locked = true;
    if (state === 'hidden') group.visible = false;
    if (state === 'missing') selected.parentId = 'missing';
    if (state === 'non-group') selected.parentId = 'rails';
    if (state === 'cyclic') group.parentId = group.id;
    expect(resolveWritableMapTileLayer(map, selected.id)).toBeUndefined();
  });

  it('retains the selected writable destination and composed coordinates', () => {
    const { map, selected } = fixture();
    const group = layer('group', 'group', { childIds: [selected.id], offsetX: 11, offsetY: 5 });
    selected.parentId = group.id;
    map.layers[group.id] = group;
    map.layerIds = ['rails', group.id];
    expect(resolveWritableMapTileLayer(map, selected.id)).toMatchObject({ layer: selected, offsetX: 18, offsetY: 2 });
    selected.locked = true;
    expect(resolveWritableMapTileLayer(map, selected.id)).toBeUndefined();
    selected.locked = false;
    expect(resolveWritableMapTileLayer(map, selected.id)?.layer).toBe(selected);
  });

  it('keeps the default target when the map or a non-layer entity is selected', () => {
    const { map, rails } = fixture();
    for (const selection of [undefined, map.id, 'another-asset']) {
      expect(resolveWritableMapTileLayer(map, selection)?.layer).toBe(rails);
    }
  });

  it('skips locked ancestors when choosing a default and returns no destination when none is writable', () => {
    const { map, rails, selected } = fixture();
    const group = layer('group', 'group', { childIds: [rails.id], locked: true });
    rails.parentId = group.id;
    map.layers[group.id] = group;
    map.layerIds = [group.id, selected.id];
    expect(resolveWritableMapTileLayer(map, undefined)?.layer).toBe(selected);
    selected.locked = true;
    expect(resolveWritableMapTileLayer(map, undefined)).toBeUndefined();
  });
});
