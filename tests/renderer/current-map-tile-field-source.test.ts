import { createPixelDocument, createPixelTilemap, createPixelTileset } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectCurrentMapTileset, selectScopedMapTileId } from '../../src/common/map-tile-authoring';
import { CurrentMapTileControl } from '../../src/renderer/components/CurrentMapTileControl';

const hooks = vi.hoisted(() => ({ refs: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.refs[index] ?? (hooks.refs[index] = { current: initial }); },
}));
afterEach(() => { hooks.refs = []; hooks.cursor = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
type NativeSource = HTMLInputElement | HTMLSelectElement;
type Field = { props: any; source: NativeSource };
const labels = ['Current tile tileset', 'Current tile local tile ID'] as const;

function fixture() {
  const document = createPixelDocument('project', 'Current tile native source');
  const atlasSource = document.pixelAssets[document.activeAssetId]; if (atlasSource.type !== 'sprite') throw new Error('Expected sprite');
  const atlas = createPixelTileset('Terrain atlas', atlasSource.id, 8, 8, 2, 1); atlas.firstGid = 1;
  const other = createPixelTileset('Other atlas', atlasSource.id, 8, 8, 2, 1); other.firstGid = 17;
  const map = createPixelTilemap('Village'); map.tilesetIds = [atlas.id, other.id];
  document.pixelAssets[atlas.id] = atlas; document.pixelAssets[other.id] = other; document.pixelAssets[map.id] = map; document.assetIds.push(atlas.id, other.id, map.id);
  const focusRef = vi.fn();
  const state: any = { pixelIndex: 2, choice: undefined, draft: undefined };
  let props: Parameters<typeof CurrentMapTileControl>[0];
  const changeTileset = vi.fn((tilesetId: string) => {
    const tileset = props.tilesets.find(entry => entry.id === tilesetId); if (!tileset) return;
    const update = selectCurrentMapTileset({ documentId: props.document.id, mapId: props.map.id }, tileset, state.pixelIndex - 1);
    state.choice = update.choice; state.draft = update.draft;
    if (update.nextPixelIndex !== undefined) state.pixelIndex = update.nextPixelIndex;
  });
  const changeTile = vi.fn((value: string) => {
    const tileset = props.tilesets.find(entry => entry.id === props.tilesetId); if (!tileset) return;
    const update = selectScopedMapTileId({ documentId: props.document.id, mapId: props.map.id, tilesetId: tileset.id }, tileset, value);
    state.draft = update.draft;
    if (update.nextPixelIndex !== undefined) state.pixelIndex = update.nextPixelIndex;
  });
  props = { document, map, tilesets: [atlas, other], tilesetId: atlas.id, tileIdDraft: '0', onTilesetChange: changeTileset, onTileIdDraftChange: changeTile, tilesetRef: focusRef };
  let fields = new Map<string, Field>();
  const documents = () => JSON.stringify(props.document);
  const render = () => {
    hooks.cursor = 0;
    const root = CurrentMapTileControl(props), next = new Map<string, Field>();
    for (const node of descendants(root).filter(entry => ['input', 'select'].includes(String(entry.type)))) {
      const label = node.props['aria-label']; if (!labels.includes(label)) continue;
      const source = fields.get(label)?.source ?? ({ isConnected: true, value: '' } as NativeSource);
      source.value = String(node.props.value ?? ''); node.props.ref?.(source);
      next.set(label, { props: node.props, source });
    }
    fields = next;
  };
  render();
  return { atlas, other, map, state, focusRef, changeTileset, changeTile, documents, render,
    field: (label: string) => fields.get(label)!,
    refresh: () => { props = { ...props, tileIdDraft: '1' }; render(); },
    documentSwitch: () => { props = { ...props, document: { ...props.document, id: 'other-document' } }; render(); },
    mapSwitch: () => { props = { ...props, map: { ...props.map, id: 'other-map', name: 'Other map' } }; render(); },
  };
}
const retirements = ['detached', 'unregistered', 'physical replacement', 'props refresh', 'document switch', 'map switch', 'connected ref disposal'] as const;

describe('native current-map tile field source ownership', () => {
  it.each(labels.flatMap(label => retirements.map(retirement => [label, retirement] as const)))('refuses retired %s %s before choice, draft or palette intent changes', (label, retirement) => {
    const f = fixture(), old = f.field(label);
    let source = old.source;
    if (retirement === 'detached') Object.assign(source, { isConnected: false });
    if (retirement === 'unregistered') source = { isConnected: true, value: '' } as NativeSource;
    if (retirement === 'physical replacement') old.props.ref?.({ isConnected: true, value: '0' } as NativeSource);
    if (retirement === 'props refresh') f.refresh();
    if (retirement === 'document switch') f.documentSwitch();
    if (retirement === 'map switch') f.mapSwitch();
    if (retirement === 'connected ref disposal') old.props.ref?.(null);
    const before = structuredClone(f.state), documentBefore = f.documents();
    source.value = label === labels[0] ? f.other.id : '1';
    old.props.onChange({ currentTarget: source, target: source });
    expect(f.changeTileset).not.toHaveBeenCalled(); expect(f.changeTile).not.toHaveBeenCalled();
    expect(f.state).toEqual(before); expect(f.documents()).toBe(documentBefore);
  });

  it.each(labels.flatMap(label => ['ordinary', 'props refresh'].map(mode => [label, mode] as const)))('keeps current %s %s exact after older cleanup and target disagreement', (label, mode) => {
    const f = fixture(), old = f.field(label);
    if (mode === 'props refresh') { f.refresh(); old.props.ref?.(null); }
    const field = f.field(label), documentBefore = f.documents();
    const value = label === labels[0] ? f.other.id : '01';
    field.source.value = value;
    field.props.onChange({ currentTarget: field.source, target: { value: label === labels[0] ? f.atlas.id : '0' } });
    if (label === labels[0]) {
      expect(f.changeTileset).toHaveBeenCalledExactlyOnceWith(f.other.id); expect(f.changeTile).not.toHaveBeenCalled();
      expect(f.state).toEqual({ pixelIndex: 2, choice: { documentId: JSON.parse(documentBefore).id, mapId: f.map.id, tilesetId: f.other.id }, draft: undefined });
      expect(f.focusRef.mock.calls.map(call => call[0])).toEqual(mode === 'props refresh' ? [field.source, field.source] : [field.source]);
    } else {
      expect(f.changeTile).toHaveBeenCalledExactlyOnceWith('01'); expect(f.changeTileset).not.toHaveBeenCalled();
      expect(f.state).toEqual({ pixelIndex: 2, choice: undefined, draft: { documentId: JSON.parse(documentBefore).id, mapId: f.map.id, tilesetId: f.atlas.id, value: '01' } });
    }
    expect(f.documents()).toBe(documentBefore);
  });

  it.each(['', '1.5'])('retains current invalid atlas draft %j without inventing palette intent', (value) => {
    const f = fixture(), field = f.field(labels[1]), documentBefore = f.documents(); field.source.value = value;
    field.props.onChange({ currentTarget: field.source, target: { value: '1' } });
    expect(f.changeTile).toHaveBeenCalledExactlyOnceWith(value); expect(f.changeTileset).not.toHaveBeenCalled();
    expect(f.state).toEqual({ pixelIndex: 2, choice: undefined, draft: { documentId: JSON.parse(documentBefore).id, mapId: f.map.id, tilesetId: f.atlas.id, value } });
    expect(f.documents()).toBe(documentBefore);
  });
});
