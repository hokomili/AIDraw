import type { ReactElement } from 'react';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelTileset, nowIso, type CanvasTransaction, type PixelDocument, type PixelTileset, type WangSet } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { assignWangTile } from '../../src/common/wang-authoring';
import { WangSignatureFields } from '../../src/renderer/components/WangSignatureEditor';
import { WANG_SIGNATURE_SLOTS, withWangSignatureSlot, type WangSignatureSlotIndex } from '../../src/renderer/wang-signature';

const parentSubject = process.env.AIDRAW_WANG_SIGNATURE_SOURCE_SUBJECT === 'parent';
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
type Source = { isConnected: boolean; disabled: boolean; value: string };
function fixture(selectedSlot: WangSignatureSlotIndex, core = false, register = true) {
  let document = createPixelDocument('project', 'Wang signature source');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const tileset = createPixelTileset('Terrain', sprite.id, 8, 8, sprite.width / 8, sprite.height / 8);
  const seed: Parameters<typeof WangSignatureFields>[0]['wangId'] = [7, 0, 12, 7, 0, 12, 7, 0];
  tileset.wangSets = ['land', 'water'].map<WangSet>(id => ({ id, name: id, type: 'mixed', colors: [
    { id: 7, name: 'Selected', color: '#12345680', tileId: 0, probability: 0.75 },
    { id: 12, name: 'Sibling', color: '#abcdef40', tileId: 0, probability: 1 },
  ], tiles: [{ tileId: 0, wangId: [...seed] }, { tileId: 1, wangId: [...seed].reverse() as WangSet['tiles'][number]['wangId'] }] }));
  document.assetIds.push(tileset.id); document.pixelAssets[tileset.id] = tileset;
  const currentTileset = () => document.pixelAssets[tileset.id] as PixelTileset;
  let setId = 'land', inverse: CanvasTransaction | undefined, serial = 0;
  const props: Parameters<typeof WangSignatureFields>[0] = { tileId: 0, wangId: seed, colors: tileset.wangSets[0].colors, pending: false, onChange: vi.fn() };
  const sync = () => { const set = currentTileset().wangSets.find(set => set.id === setId)!; props.colors = set.colors; props.wangId = set.tiles.find(tile => tile.tileId === props.tileId)!.wangId; };
  sync();
  const replace = (asset: PixelTileset, label: string) => {
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, documentId: document.id, expectedDocumentRevision: document.revision, label, createdAt: nowIso(), operations: [{ kind: 'pixel.asset.replace', asset, expectedRevision: currentTileset().revision }] });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; inverse = result.inverse;
  };
  const deliveries: Array<{ setId: string; tileId: number; render: number; slot: number; colorId: number }> = [], reads: string[] = [];
  const nodes = new Map<number, { key: string; source: Source }>(); let refs: Array<(source: Source | null) => void> = [];
  const source = () => { let value = ''; return { isConnected: true, disabled: false, get value() { reads.push('value'); return value; }, set value(next: string) { value = next; } }; };
  const render = () => {
    refs.forEach(ref => ref(null)); refs = []; serial++;
    const selectedSet = setId, tileId = props.tileId, signature = props.wangId, render = serial;
    props.onChange = (slot, colorId) => { deliveries.push({ setId: selectedSet, tileId, render, slot, colorId }); if (core) replace(assignWangTile(currentTileset(), selectedSet, { tileId, wangId: withWangSignatureSlot(signature, slot, colorId) }), 'Assign Wang terrain slot'); return true; };
    const labels = elements(WangSignatureFields(props)).filter(element => element.type === 'label' && element.props.className.startsWith('wang-signature-slot'));
    const views = labels.map((label, index) => {
      const input = elements(label).find(element => element.type === 'select')!, key = label.key ?? String(index); let node = nodes.get(index);
      if (!node || node.key !== key) { if (node) node.source.isConnected = false; node = { key, source: source() }; nodes.set(index, node); }
      const registered = node.source, ref = input.props.ref;
      if (register && typeof ref === 'function') { ref(registered); refs.push(ref); }
      return { input, source: registered, change: (colorId: number, canceled = false, eventSource = registered) => { eventSource.value = String(colorId); return input.props.onChange({ defaultPrevented: canceled, get currentTarget() { reads.push('currentTarget'); return eventSource; }, get target() { throw new Error('Signature fields must use currentTarget'); } }); } };
    });
    return views[selectedSlot];
  };
  const replaceNodes = () => { nodes.forEach(node => { node.source.isConnected = false; }); nodes.clear(); };
  const publish = (kind: 'color' | 'signature') => {
    const asset = structuredClone(currentTileset()), set = asset.wangSets.find(set => set.id === setId)!;
    if (kind === 'color') set.colors[0] = { ...set.colors[0], name: 'Refreshed', color: '#87654300' };
    else { const tile = set.tiles.find(tile => tile.tileId === props.tileId)!; tile.wangId = withWangSignatureSlot(tile.wangId, selectedSlot, tile.wangId[selectedSlot] === 12 ? 7 : 12); }
    replace(asset, 'Controlled signature publication'); sync();
  };
  return { props, deliveries, reads, nodes, render, publish, newSource: source, document: () => document, tilesetId: tileset.id, selectedSet: () => setId, serial: () => serial,
    release: () => { refs.forEach(ref => ref(null)); refs = []; }, unmount: () => { refs.forEach(ref => ref(null)); refs = []; replaceNodes(); }, replaceNodes,
    selectTile: () => { props.tileId = 1; sync(); }, selectSet: () => { setId = 'water'; replaceNodes(); sync(); },
    undo: () => { if (!inverse) throw new Error('Missing inverse'); const restored = applyTransaction(document, inverse); return { document: restored.document as PixelDocument, redo: () => applyTransaction(restored.document, restored.inverse).document as PixelDocument }; },
  };
}

describe('Wang signature source ownership', () => {
  for (const slot of WANG_SIGNATURE_SLOTS) {
    it.each(['detached', 'disabled', 'unregistered', 'foreign', 'connected ref release', 'unmount', 'input replacement', 'tile selection', 'set switch', 'color refresh', 'signature refresh', 'callback refresh', 'pending publication'] as const)(`refuses retired %s delivery at slot ${slot.index + 1}`, retirement => {
      const f = fixture(slot.index, false, retirement !== 'unregistered'), old = f.render(); let source = old.source;
      if (retirement === 'detached') source.isConnected = false;
      else if (retirement === 'disabled') source.disabled = true;
      else if (retirement === 'foreign') source = f.nodes.get((slot.index + 1) % 8)!.source;
      else if (retirement === 'unregistered') source = f.newSource();
      else if (retirement === 'connected ref release') f.release();
      else if (retirement === 'unmount') f.unmount();
      else if (retirement === 'input replacement') { f.replaceNodes(); f.render(); }
      else if (retirement === 'tile selection') { f.selectTile(); f.render(); }
      else if (retirement === 'set switch') { f.selectSet(); f.render(); }
      else if (retirement === 'color refresh' || retirement === 'signature refresh') { f.publish(retirement === 'color refresh' ? 'color' : 'signature'); f.render(); }
      else if (retirement === 'callback refresh') f.render();
      else if (retirement === 'pending publication') { f.props.pending = true; f.render(); }
      const before = structuredClone(f.document()); expect(old.change(12, false, source)).toBeUndefined();
      expect(f.deliveries).toEqual(parentSubject ? [{ setId: 'land', tileId: 0, render: 1, slot: slot.index, colorId: 12 }] : []);
      expect(f.reads.filter(read => read === 'value')).toEqual(parentSubject ? ['value'] : []); expect(f.document()).toEqual(before);
    });
    it(`retains earlier cancellation before any source access at slot ${slot.index + 1}`, () => {
      const f = fixture(slot.index), view = f.render(); expect(view.change(12, true)).toBeUndefined(); expect(f.deliveries).toEqual([]); expect(f.reads).toEqual([]);
    });
    it(`keeps current pending slot ${slot.index + 1} reachable without dispatch`, () => {
      const f = fixture(slot.index); f.props.pending = true; const view = f.render(); expect(view.change(12)).toBeUndefined(); expect(f.deliveries).toEqual([]); expect(f.reads).toEqual([]);
      expect(view.input.props['aria-disabled']).toBe(true); expect(view.input.props.disabled).not.toBe(true); expect(view.input.props.tabIndex).not.toBe(-1);
    });
    it.each(['ordinary', 'color refresh', 'signature refresh', 'late retired cleanup'] as const)(`keeps current %s slot ${slot.index + 1} exact and undoable`, refresh => {
      const f = fixture(slot.index, true), old = f.render();
      if (refresh === 'color refresh' || refresh === 'signature refresh') f.publish(refresh === 'color refresh' ? 'color' : 'signature');
      const view = refresh === 'ordinary' ? old : f.render(); if (refresh === 'late retired cleanup') old.input.props.ref?.(null);
      const before = structuredClone(f.document()), original = before.pixelAssets[f.tilesetId] as PixelTileset, colorId = f.props.wangId[slot.index] === 12 ? 7 : 12;
      expect(view.change(colorId)).toBeUndefined(); expect(f.deliveries).toEqual([{ setId: 'land', tileId: 0, render: f.serial(), slot: slot.index, colorId }]); expect(f.reads.filter(read => read === 'value')).toEqual(['value']);
      const changed = f.document().pixelAssets[f.tilesetId] as PixelTileset, oldSet = original.wangSets[0], newSet = changed.wangSets[0];
      expect(newSet.tiles[0].wangId).toEqual(oldSet.tiles[0].wangId.map((id, index) => index === slot.index ? colorId : id)); expect(newSet.tiles[1]).toEqual(oldSet.tiles[1]); expect(newSet.colors).toEqual(oldSet.colors); expect(changed.wangSets[1]).toEqual(original.wangSets[1]);
      expect(f.document().palette).toEqual(before.palette); expect(f.document().pixelAssets[before.activeAssetId]).toEqual(before.pixelAssets[before.activeAssetId]); expect(f.document().revision).toBe(before.revision + 1); expect(changed.revision).toBe(original.revision + 1);
      const restored = f.undo(); expect((restored.document.pixelAssets[f.tilesetId] as PixelTileset).wangSets).toEqual(original.wangSets); expect((restored.redo().pixelAssets[f.tilesetId] as PixelTileset).wangSets).toEqual(changed.wangSets);
      expect(view.input.props.value).toBe(oldSet.tiles[0].wangId[slot.index]); expect(view.input.props.disabled).not.toBe(true); expect(view.input.props.tabIndex).not.toBe(-1);
    });
  }
});
