import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, nowIso, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

function fixture(kind: 'sprite' | 'tilemap', large = false) {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite | PixelTilemap;
  const layer = asset.layers[asset.layerIds[0]]; const other = { ...layer, id: 'other-layer', name: 'Other layer' }; asset.layers[other.id] = other; asset.layerIds.push(other.id);
  if (asset.type === 'sprite') {
    const cel = Object.values(asset.cels)[0]; writePixels(cel, [{ x: 1, y: 1, index: 7 }]);
    asset.cels['other-cel'] = { ...cel, id: 'other-cel', layerId: other.id, chunks: {} };
    if (large) { asset.width = 1280; asset.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  } else {
    Object.assign(asset.layers[layer.id], { offsetX: -11, offsetY: 13, parallaxX: 0.75, parallaxY: 1.25 });
    const sprite = createPixelSprite('Tile source', 16, 16); const tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1); document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; asset.tilesetIds = [tileset.id];
    if (large) { asset.width = 704; asset.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64'); for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) asset.layers[layer.id].chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  }
  const operation = { kind: 'pixel.layer.metadata.replace' as const, assetId: asset.id, layerId: layer.id, changes: { name: 'Renamed layer' }, expectedRevision: asset.revision };
  return { document, asset, layer, other, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Layer metadata', createdAt: nowIso(), operations }; }
function assetOf(document: unknown): PixelSprite | PixelTilemap { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelSprite | PixelTilemap; }

describe('compact layer metadata service', () => {
  it.each(['parallax-artwork', 'offset-y'] as const)('map paired-offset Undo preserves/refuses the appropriate later %s', async (target) => {
    const f = fixture('tilemap'); const root = await mkdtemp(join(tmpdir(), 'aidraw-map-offset-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [{ ...f.operation, changes: { offsetX: -1234, offsetY: 5678 } }]))).status).toBe('committed'); const current = assetOf(service.getDocument(f.document.id));
      const changes = target === 'offset-y' ? { offsetY: 42 } : { parallaxX: -0.375 }; const operations: CanvasOperation[] = [{ ...f.operation, changes, expectedRevision: current.revision }];
      if (target === 'parallax-artwork') operations.push({ kind: 'pixel.tilemap.set', mapId: current.id, layerId: f.layer.id, changes: [{ x: 3, y: 4, gid: 1 }], expectedRevision: current.layers[f.layer.id].revision });
      expect((await service.apply(tx(f.document, operations, { id: 'placement-agent', kind: 'agent', name: 'Placement agent', color: '#123456' }))).status).toBe('committed'); const before = service.getDocument(f.document.id)!; const foreign = assetOf(before);
      expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(target === 'offset-y' ? 'conflict' : 'committed'); const latest = service.getDocument(f.document.id)!; const restored = assetOf(latest);
      if (target === 'offset-y') expect(latest).toEqual(before);
      else expect(restored).toEqual({ ...foreign, layers: { ...foreign.layers, [f.layer.id]: { ...foreign.layers[f.layer.id], offsetX: -11, offsetY: 13 } }, revision: restored.revision, updatedAt: restored.updatedAt });
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  for (const kind of ['sprite', 'tilemap'] as const) {
    it(`${kind} large artwork retains compact traces, exact Undo/Redo, native archive and journal/compacted recovery`, async () => {
      const f = fixture(kind, true); expect(Buffer.byteLength(JSON.stringify(f.asset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-metadata-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
      try {
        service.addDocument(f.document); const changes = { name: 'Renamed layer', visible: false, locked: true, opacity: 0.375, ...(kind === 'tilemap' ? { offsetX: -1234, offsetY: 5678, parallaxX: -0.375, parallaxY: 0 } : {}) }; const request = tx(f.document, [{ ...f.operation, changes }]); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(2000);
        expect((await service.apply(request)).status).toBe('committed'); const changed = assetOf(service.getDocument(f.document.id));
        expect(changed).toEqual({ ...f.asset, layers: { ...f.asset.layers, [f.layer.id]: { ...f.layer, ...changes } }, revision: changed.revision, updatedAt: changed.updatedAt });
        expect((await service.apply(request)).status).toBe('duplicate'); expect((await service.undo(f.document.id)).status).toBe('committed'); expect(assetOf(service.getDocument(f.document.id)).layers).toEqual(f.asset.layers);
        expect((await service.redo(f.document.id)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!; expect(assetOf(latest).layers).toEqual(changed.layers);
        await service.flushRecovery(); const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3); expect(trace.every((entry) => entry.transaction.operations.every((operation) => operation.kind === f.operation.kind))).toBe(true); expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
        const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)!;
        // Journal replay regenerates activity identities/timestamps and touched root/asset stamps.
        expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...(latest as PixelDocument).pixelAssets, [f.asset.id]: { ...assetOf(latest), updatedAt: assetOf(replay).updatedAt } } });
        const native = await writeNativeDocument(join(root, 'layers.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
        await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });

    it.each(['same-field', 'other-field', 'other-layer', 'artwork', 'asset', 'palette-order'] as const)(`${kind} actor Undo preserves/refuses the appropriate later %s`, async (target) => {
      const f = fixture(kind); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); const current = assetOf(service.getDocument(f.document.id));
        const agent = { id: 'metadata-agent', kind: 'agent' as const, name: 'Metadata agent', color: '#123456' }; let operations: CanvasOperation[];
        if (target === 'artwork') operations = current.type === 'sprite' ? [{ kind: 'pixel.cel.set', spriteId: current.id, celId: Object.values(current.cels)[0].id, changes: [{ x: 3, y: 4, index: 2 }], expectedRevision: Object.values(current.cels)[0].revision }] : [{ kind: 'pixel.tilemap.set', mapId: current.id, layerId: f.layer.id, changes: [{ x: 3, y: 4, gid: 1 }], expectedRevision: current.layers[f.layer.id].revision }];
        else if (target === 'asset') operations = [{ kind: 'pixel.asset.replace', asset: { ...current, name: 'Foreign asset' }, expectedRevision: current.revision }];
        else if (target === 'palette-order') { const entryIds = f.document.palette.map((entry) => entry.id); [entryIds[1], entryIds[7]] = [entryIds[7], entryIds[1]]; operations = [{ kind: 'pixel.palette.reorder', entryIds, expectedRevision: service.getDocument(f.document.id)!.revision }]; }
        else operations = [{ ...f.operation, layerId: target === 'other-layer' ? f.other.id : f.layer.id, changes: target === 'other-field' ? { opacity: 0.375 } : { name: 'Foreign name' }, expectedRevision: current.revision }];
        expect((await service.apply(tx(f.document, operations, agent))).status).toBe('committed'); const beforeUndo = service.getDocument(f.document.id) as PixelDocument; const foreign = assetOf(beforeUndo);
        const disjoint = target !== 'same-field' && target !== 'asset'; expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(disjoint ? 'committed' : 'conflict'); const latest = service.getDocument(f.document.id) as PixelDocument; const restored = assetOf(latest);
        if (disjoint) { expect(restored).toEqual({ ...foreign, layers: { ...foreign.layers, [f.layer.id]: { ...foreign.layers[f.layer.id], name: f.layer.name } }, revision: restored.revision, updatedAt: restored.updatedAt }); expect(latest.palette).toEqual(beforeUndo.palette); for (const id of latest.assetIds.filter((id) => id !== f.asset.id)) expect(latest.pixelAssets[id]).toEqual(beforeUndo.pixelAssets[id]); }
        else expect(latest).toEqual(beforeUndo);
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });

    it.each(['asset', 'layer', 'region'] as const)(`${kind} blocks agent metadata during a human %s lock`, async (scope) => {
      const f = fixture(kind); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-lock-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); const lock = service.acquireLock(scope === 'region' ? { documentId: f.document.id, region: { kind: kind === 'sprite' ? 'pixel' : 'tile', assetId: f.asset.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [scope === 'asset' ? f.asset.id : f.layer.id] });
        const request = tx(f.document, [f.operation], { id: 'locked-agent', kind: 'agent', name: 'Locked agent', color: '#123456' }); const before = service.getDocument(f.document.id);
        expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before); service.releaseLock(lock.lockId!); expect((await service.apply(request)).status).toBe('committed');
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });

    it(`${kind} retains the additional human document revision guard`, async () => {
      const f = fixture(kind); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-document-guard-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); expect((await service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Newer document' }]))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
        expect((await service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: f.document.revision })).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before);
        expect((await service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: before.revision })).status).toBe('committed');
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
  }
});
