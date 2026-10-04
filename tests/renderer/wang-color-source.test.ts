import type { ReactElement } from 'react';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelTileset, nowIso, type CanvasTransaction, type PixelDocument, type PixelTileset } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial }),
  useLayoutEffect: () => undefined,
}));

function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
type Source = { isConnected: boolean; value: string };
function fixture(alpha: '' | '00' | '80' = '80') {
  let document = createPixelDocument('project', 'Wang color source');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sheet sprite');
  const tileset = createPixelTileset('Terrain', sprite.id, 8, 8, sprite.width / 8, sprite.height / 8);
  tileset.wangSets = [
    { id: 'land', name: 'Land', type: 'mixed', colors: [{ id: 7, name: 'Selected', color: '#123456' + alpha, tileId: 0, probability: 0.75 }, { id: 12, name: 'Sibling', color: '#abcdef40', tileId: 0, probability: 1 }], tiles: [{ tileId: 0, wangId: [7, 12, 7, 12, 7, 12, 7, 12] }] },
    { id: 'water', name: 'Water', type: 'edge', colors: [{ id: 7, name: 'Other selected', color: '#65432120', tileId: 0, probability: 1 }], tiles: [] },
  ];
  document.assetIds.push(tileset.id); document.pixelAssets[tileset.id] = tileset;
  const noop = () => undefined;
  const props: Parameters<typeof WangTerrainSetEditor>[0] = { set: tileset.wangSets[0], children: null, onRename: noop, onChangeType: noop, onChangeColor: noop, onDeleteColor: noop, pending: false };
  const deliveries: Array<{ setId: string; index: number; patch: unknown; label: string }> = [];
  const nodes = new Map<number, { key: string; source: Source }>(); const refs: Array<(source: any) => void> = []; let inverse: CanvasTransaction | undefined;
  const currentTileset = () => document.pixelAssets[tileset.id] as PixelTileset;
  const replace = (asset: PixelTileset, label: string) => {
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, documentId: document.id, expectedDocumentRevision: document.revision, label, createdAt: nowIso(), operations: [{ kind: 'pixel.asset.replace', asset, expectedRevision: currentTileset().revision }] });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; return result.inverse;
  };
  const render = () => {
    refs.splice(0).forEach(ref => ref(null));
    const setId = props.set.id;
    props.onChangeColor = (index, patch, label) => {
      deliveries.push({ setId, index, patch, label });
      const asset = structuredClone(currentTileset());
      asset.wangSets = asset.wangSets.map(set => set.id !== setId ? set : { ...set, colors: set.colors.map((entry, position) => position === index ? { ...entry, ...patch } : entry) });
      inverse = replace(asset, label); props.set = currentTileset().wangSets.find(set => set.id === props.set.id)!; return true;
    };
    const inputs = descendants(WangTerrainSetEditor(props)).filter(element => element.type === 'input' && element.props.type === 'color');
    const fields = new Map<number, { input: ReactElement<any>; source: Source; change: (rgb: string, source?: Source) => void }>();
    for (const input of inputs) {
      const id = Number(/Wang color (\d+) value/.exec(input.props['aria-label'])![1]);
      const key = input.key ?? String(id); let registered = nodes.get(id);
      if (!registered || registered.key !== key) { if (registered) registered.source.isConnected = false; registered = { key, source: { isConnected: true, value: '' } }; nodes.set(id, registered); }
      const source = registered.source;
      if (typeof input.props.ref === 'function') { input.props.ref(source); refs.push(input.props.ref); }
      fields.set(id, { input, source, change: (rgb, eventSource = source) => { eventSource.value = rgb; input.props.onChange({ currentTarget: eventSource }); } });
    }
    return fields.get(7)!;
  };
  const refresh = (kind: 'alpha' | 'order') => {
    const asset = structuredClone(currentTileset()), set = asset.wangSets.find(set => set.id === props.set.id)!;
    if (kind === 'alpha') set.colors[0].color = '#12345640'; else set.colors.reverse();
    replace(asset, 'Controlled source publication'); props.set = currentTileset().wangSets.find(set => set.id === props.set.id)!;
  };
  return {
    props, render, refresh, deliveries, document: () => document, tilesetId: tileset.id,
    disposeRef: () => refs.splice(0).forEach(ref => ref(null)),
    unmount: () => { refs.splice(0).forEach(ref => ref(null)); nodes.forEach(node => { node.source.isConnected = false; }); },
    replaceInput: () => { nodes.forEach(node => { node.source.isConnected = false; }); nodes.clear(); },
    switchSet: () => { props.set = currentTileset().wangSets[1]; },
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const result = applyTransaction(document, inverse); return { document: result.document as PixelDocument, redo: () => applyTransaction(result.document, result.inverse).document as PixelDocument }; },
  };
}

describe('Wang RGB input source ownership', () => {
  for (const alpha of ['', '00', '80'] as const) {
    it.each(['detached', 'unregistered', 'unmount', 'input replacement', 'set switch', 'props refresh', 'connected ref disposal'] as const)(`refuses retired %s input with alpha ${alpha || 'opaque RGB'}`, retirement => {
      const f = fixture(alpha), old = f.render();
      if (retirement === 'detached') old.source.isConnected = false;
      else if (retirement === 'unmount') f.unmount();
      else if (retirement === 'input replacement') { f.replaceInput(); f.render(); }
      else if (retirement === 'set switch') { f.switchSet(); f.render(); }
      else if (retirement === 'props refresh') { f.refresh('alpha'); f.render(); }
      else if (retirement === 'connected ref disposal') f.disposeRef();
      const before = structuredClone(f.document()); old.change('#876543', retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined);
      expect(f.deliveries).toEqual([]); expect(f.document()).toEqual(before);
    });
    it.each(['ordinary', 'alpha refresh', 'reordered'] as const)(`keeps current %s RGB with alpha ${alpha || 'opaque RGB'} exact and undoable`, refresh => {
      const f = fixture(alpha); f.render(); if (refresh !== 'ordinary') f.refresh(refresh === 'alpha refresh' ? 'alpha' : 'order');
      const view = f.render(), before = structuredClone(f.document()), original = before.pixelAssets[f.tilesetId] as PixelTileset;
      const index = original.wangSets[0].colors.findIndex(color => color.id === 7), expected = '#876543' + (refresh === 'alpha refresh' ? '40' : alpha);
      view.change('#876543');
      expect(f.deliveries).toEqual([{ setId: 'land', index, patch: { color: expected }, label: 'Change Wang color' }]);
      const changed = f.document().pixelAssets[f.tilesetId] as PixelTileset;
      expect(changed.wangSets[0].colors[index]).toEqual({ ...original.wangSets[0].colors[index], color: expected });
      expect(changed.wangSets[0].colors.filter((_, position) => position !== index)).toEqual(original.wangSets[0].colors.filter((_, position) => position !== index));
      expect(changed.wangSets[1]).toEqual(original.wangSets[1]); expect(changed.wangSets[0].tiles).toEqual(original.wangSets[0].tiles);
      expect(changed).toEqual({ ...original, wangSets: changed.wangSets, revision: original.revision + 1, updatedAt: changed.updatedAt });
      expect(f.document().palette).toEqual(before.palette); expect(f.document().pixelAssets[before.activeAssetId]).toEqual(before.pixelAssets[before.activeAssetId]);
      const restored = f.undo(); expect((restored.document.pixelAssets[f.tilesetId] as PixelTileset).wangSets).toEqual(original.wangSets);
      expect((restored.redo().pixelAssets[f.tilesetId] as PixelTileset).wangSets).toEqual(changed.wangSets);
    });
  }
  it('retains current pending refusal with a registered connected input', () => {
    const f = fixture(); f.props.pending = true; const view = f.render(); expect(view.source.isConnected).toBe(true); view.change('#876543'); expect(f.deliveries).toEqual([]);
  });
  it('omits unchanged current RGB without discarding its stored alpha', () => {
    const f = fixture(), before = structuredClone(f.document()); f.render().change('#123456'); expect(f.deliveries).toEqual([]); expect(f.document()).toEqual(before);
  });
});
