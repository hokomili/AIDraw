import { CanvasOperationSchema, createPixelDocument, type CollisionShape, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PixelLayers } from '../../src/renderer/App';
import { MapObjectTypeSelect } from '../../src/renderer/components/MapObjectTypeSelect';
import { changeMapObjectType, mapObjectLayerWriteError, mapObjectTypeError } from '../../src/renderer/map-object-editing';

const state = vi.hoisted(() => ({
  selectedEntityId: 'objects',
  workspaceLayoutPreferences: { mapSetupExpanded: false },
  snapshot: undefined as { activeDocument: PixelDocument } | undefined,
  setSelectedEntity: vi.fn(), apply: vi.fn(), notify: vi.fn(), setWorkspaceLayoutPreferences: vi.fn(),
}));
vi.mock('../../src/renderer/store', () => ({
  useEditorStore: Object.assign((select: (value: typeof state) => unknown) => select(state), { getState: () => state }),
}));

const shape: CollisionShape = {
  id: 'shape', type: 'ellipse', x: -12, y: 5, width: 16, height: 24,
  properties: { name: '入口', enabled: true },
};

function fixture() {
  const document = createPixelDocument('tilemap', 'Object controls');
  const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  const tile = map.layers[map.layerIds[0]];
  const layer: TilemapLayer = { ...tile, id: 'objects', name: 'Objects', type: 'object', objects: [structuredClone(shape)] };
  delete layer.chunks;
  map.layers[layer.id] = layer;
  map.layerIds.push(layer.id);
  state.snapshot = { activeDocument: document };
  return { document, map, layer };
}

beforeEach(() => { state.selectedEntityId = 'objects'; vi.clearAllMocks(); });

describe('map object shape conversions', () => {
  it.each(['polygon', 'polyline'] as const)('refuses %s conversion without inventing points or mutating the source', (type) => {
    const before = structuredClone(shape);
    expect(mapObjectTypeError(shape, type)).toMatch(/existing points/);
    expect(() => changeMapObjectType(shape, type)).toThrow(/Use \+ Object/);
    expect(shape).toEqual(before);
    const markup = renderToStaticMarkup(createElement(MapObjectTypeSelect, { object: shape, label: 'Object type 1', disabled: false, onChange: vi.fn(), onInvalid: vi.fn() }));
    expect(markup).toContain(`value="${type}" disabled=""`);
    expect(markup).toContain('(requires points)');
  });

  it('retains all geometry and properties on each valid conversion and satisfies the canonical operation schema', () => {
    const { map, layer } = fixture();
    const source: CollisionShape = { ...shape, type: 'polygon', points: [{ x: 1, y: 2 }, { x: 11, y: 2 }, { x: 5, y: 9 }] };
    for (const type of ['rectangle', 'ellipse', 'polygon', 'polyline'] as const) {
      const converted = changeMapObjectType(source, type);
      expect(converted).toEqual({ ...source, type });
      layer.objects = [converted];
      expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: map, expectedRevision: map.revision }).success).toBe(true);
    }
    expect(source.type).toBe('polygon');
  });

  it.each(['rectangle', 'ellipse'] as const)('disallows a dimensionless point shape from becoming %s', (type) => {
    const object: CollisionShape = { id: 'line', type: 'polyline', x: 0, y: 0, points: [{ x: 0, y: 0 }, { x: 12, y: 5 }], properties: {} };
    expect(mapObjectTypeError(object, type)).toMatch(/width and height/);
    expect(() => changeMapObjectType(object, type)).toThrow();
    expect(mapObjectTypeError({ ...object, width: 0, height: 0 }, type)).toBeUndefined();
  });

  it('uses the guarded actual select handler for invalid, valid and disabled changes', () => {
    const onChange = vi.fn(); const onInvalid = vi.fn();
    const control = MapObjectTypeSelect({ object: shape, label: 'Object type', disabled: false, onChange, onInvalid });
    control.props.onChange({ target: { value: 'polygon' } });
    expect(onChange).not.toHaveBeenCalled(); expect(onInvalid).toHaveBeenCalledWith(expect.stringContaining('existing points'));
    control.props.onChange({ target: { value: 'rectangle' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...shape, type: 'rectangle' });
    MapObjectTypeSelect({ object: shape, label: 'Object type', disabled: true, onChange, onInvalid }).props.onChange({ target: { value: 'rectangle' } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('map object layer content controls', () => {
  it('keeps tile identity fixed in a mixed inspector and disables its delete and editing controls under a lock', () => {
    const { document, layer } = fixture();
    layer.objects!.push({ id: 'door', type: 'tile', gid: 0xa000_0011, x: 5, y: 6, width: 16, height: 24, rotation: 20, name: 'Door', className: 'portal', properties: {} });
    state.selectedEntityId = 'door';
    const writable = renderToStaticMarkup(createElement(PixelLayers, { document }));
    expect(writable).toContain('Fixed tile object GID 2684354577');
    expect(writable).toContain('aria-label="Object type 1"');
    expect(writable).not.toContain('aria-label="Object type 2"');
    expect(writable).toContain('aria-label="Tile object X"');
    expect(writable).not.toContain('aria-label="Tile object GID"');
    layer.locked = true;
    const locked = renderToStaticMarkup(createElement(PixelLayers, { document }));
    expect(locked.match(/<button[^>]*title="Delete map object"[^>]*>/gu)?.every((entry) => entry.includes('disabled=""'))).toBe(true);
    const x = locked.match(/<input\b[^>]*>/gu)?.find((entry) => entry.includes('aria-label="Tile object X"'));
    expect(x).toContain('disabled=""');
  });

  it.each(['locked', 'hidden', 'parent-locked', 'parent-hidden', 'missing-parent', 'non-group-parent', 'cycle'] as const)('disables all content controls for %s layers, leaving the layer controls available', (condition) => {
    const { document, map, layer } = fixture();
    if (condition === 'locked') layer.locked = true;
    else if (condition === 'hidden') layer.visible = false;
    else {
      const group = { ...map.layers[map.layerIds[0]], id: 'group', name: 'Parent', type: 'group' as const, childIds: [layer.id] };
      delete group.chunks; layer.parentId = group.id; map.layers[group.id] = group;
      map.layerIds = [map.layerIds[0], group.id];
      if (condition === 'parent-locked') group.locked = true;
      if (condition === 'parent-hidden') group.visible = false;
      if (condition === 'missing-parent') layer.parentId = 'missing';
      if (condition === 'non-group-parent') layer.parentId = map.layerIds[0];
      if (condition === 'cycle') group.parentId = group.id;
    }
    const before = structuredClone(document);
    expect(mapObjectLayerWriteError(map, layer.id)).toMatch(/visible, unlocked/);
    const markup = renderToStaticMarkup(createElement(PixelLayers, { document }));
    for (const label of ['New map object type', 'Object type 1', 'Object x 1', 'Object y 1', 'Object width 1', 'Object height 1']) {
      const control = markup.match(/<(?:input|select)\b[^>]*>/gu)?.find((entry) => entry.includes(`aria-label="${label}"`));
      expect(control, label).toContain('disabled=""');
    }
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>\+ Object<\/button>/u);
    expect(markup).toMatch(/<button[^>]*title="Delete map object"[^>]*disabled=""/u);
    expect(markup).toContain('Map objects require a visible, unlocked object layer');
    expect(markup.match(/<button[^>]*title="(?:Lock|Unlock) layer"[^>]*>/gu)?.every((entry) => !entry.includes('disabled'))).toBe(true);
    expect(document).toEqual(before);
  });

  it('permits visible, unlocked object content and refuses missing or wrong-kind destinations', () => {
    const { document, map, layer } = fixture();
    expect(mapObjectLayerWriteError(map, layer.id)).toBeUndefined();
    expect(mapObjectLayerWriteError(map, 'missing')).toBeDefined();
    expect(mapObjectLayerWriteError(map, map.layerIds[0])).toBeDefined();
    const markup = renderToStaticMarkup(createElement(PixelLayers, { document }));
    for (const label of ['Object type 1', 'Object x 1', 'Object y 1', 'Object width 1', 'Object height 1']) {
      const control = markup.match(/<(?:input|select)\b[^>]*>/gu)?.find((entry) => entry.includes(`aria-label="${label}"`));
      expect(control, label).not.toContain('disabled');
    }
    expect(markup).toContain('Changing type uses existing geometry.');
  });
});
