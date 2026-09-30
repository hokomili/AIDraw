import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';
import { planNativePixelLayerAddition } from '../../src/common/pixel-layer-add';

const AGENT = { id: 'move-agent', kind: 'agent' as const, name: 'Move agent', color: '#123456' };
function fixture(kind: 'sprite' | 'tilemap', large = false) {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite | PixelTilemap;
  const layer = asset.layers[asset.layerIds[0]]; const other = { ...structuredClone(layer), id: 'other-layer', name: 'Other layer' }; const group = { ...structuredClone(layer), id: 'group', name: 'Group', type: 'group' as const, childIds: [] };
  if ('chunks' in other) other.chunks = {};
  if ('chunks' in group) delete group.chunks;
  asset.layers[other.id] = other; asset.layers[group.id] = group; asset.layerIds.push(other.id, group.id);
  if (asset.type === 'sprite') {
    const cel = Object.values(asset.cels)[0]; asset.cels['other-cel'] = { ...cel, id: 'other-cel', layerId: other.id, chunks: {} };
    if (large) { asset.width = 1280; asset.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  } else {
    const source = createPixelSprite('Tile source', 16, 16); const tileset = createPixelTileset('Tiles', source.id, 16, 16, 1, 1); document.assetIds.push(source.id, tileset.id); document.pixelAssets[source.id] = source; document.pixelAssets[tileset.id] = tileset; asset.tilesetIds = [tileset.id];
    if (large) { asset.width = 704; asset.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64'); for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) asset.layers[layer.id].chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  }
  const unrelated = createPixelSprite('Unrelated sprite', 16, 16); document.pixelAssets[unrelated.id] = unrelated; document.assetIds.push(unrelated.id);
  const operation = { kind: 'pixel.layer.move' as const, assetId: asset.id, layerId: layer.id, parentId: group.id, index: 0, expectedRevision: asset.revision };
  return { document, asset, layer, other, group, unrelated, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Move layer', createdAt: nowIso(), operations }; }
function assetOf(document: unknown): PixelSprite | PixelTilemap { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelSprite | PixelTilemap; }

describe('compact layer movement service', () => {
  for (const kind of ['sprite', 'tilemap'] as const) {
    it(`${kind} large-artwork Undo/Redo remains in durable traces, native files and both recovery forms`, async () => {
      const f = fixture(kind, true); expect(Buffer.byteLength(JSON.stringify(f.asset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-move-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
      try {
        service.addDocument(f.document); const request = tx(f.document, [f.operation]); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(2000);
        expect((await service.apply(request)).status).toBe('committed'); const changed = assetOf(service.getDocument(f.document.id));
        expect(changed).toEqual({ ...f.asset, layerIds: [f.other.id, f.group.id], layers: { ...f.asset.layers, [f.layer.id]: { ...f.layer, parentId: f.group.id }, [f.group.id]: { ...f.group, childIds: [f.layer.id] } }, revision: changed.revision, updatedAt: changed.updatedAt });
        expect((await service.apply(request)).status).toBe('duplicate');
        expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const undone = assetOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.asset, revision: undone.revision, updatedAt: undone.updatedAt });
        expect((await service.redo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!; expect(assetOf(latest)).toEqual({ ...changed, revision: assetOf(latest).revision, updatedAt: assetOf(latest).updatedAt });
        await service.flushRecovery(); const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3); expect(trace.map((entry) => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every((entry) => entry.transaction.operations.every((operation) => operation.kind === f.operation.kind))).toBe(true); expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
        const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)!;
        expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...(latest as PixelDocument).pixelAssets, [f.asset.id]: { ...assetOf(latest), updatedAt: assetOf(replay).updatedAt } } });
        const native = await writeNativeDocument(join(root, 'moves.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
        await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });

    it.each(['artwork', 'other-layer-metadata', 'same-asset-order', 'other-asset'] as const)(`${kind} keeps the existing asset-wide structural history policy after later %s`, async (target) => {
      const f = fixture(kind); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-move-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); const current = assetOf(service.getDocument(f.document.id)); let operation: CanvasOperation;
        if (target === 'artwork') operation = current.type === 'sprite' ? { kind: 'pixel.cel.set', spriteId: current.id, celId: Object.values(current.cels)[0].id, changes: [{ x: 2, y: 3, index: 7 }], expectedRevision: Object.values(current.cels)[0].revision } : { kind: 'pixel.tilemap.set', mapId: current.id, layerId: f.layer.id, changes: [{ x: 2, y: 3, gid: 1 }], expectedRevision: current.layers[f.layer.id].revision };
        else if (target === 'other-layer-metadata') operation = { kind: 'pixel.layer.metadata.replace', assetId: current.id, layerId: f.other.id, changes: { name: 'Foreign edit' }, expectedRevision: current.revision };
        else if (target === 'same-asset-order') operation = { ...f.operation, layerId: f.other.id, expectedRevision: current.revision };
        else operation = { kind: 'pixel.layer.metadata.replace', assetId: f.unrelated.id, layerId: f.unrelated.layerIds[0], changes: { name: 'Foreign edit' }, expectedRevision: f.unrelated.revision };
        expect((await service.apply(tx(f.document, [operation], AGENT))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
        expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(target === 'other-asset' ? 'committed' : 'conflict');
        if (target === 'other-asset') { const latest = service.getDocument(f.document.id) as PixelDocument; expect(assetOf(latest).layers).toEqual(f.asset.layers); expect(latest.pixelAssets[f.unrelated.id]).toEqual((before as PixelDocument).pixelAssets[f.unrelated.id]); }
        else expect(service.getDocument(f.document.id)).toEqual(before);
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });

    it.each(['asset', 'source-layer', 'target-group', 'other-layer', 'region', 'unrelated-asset'] as const)(`${kind} honors a human %s lock before mutation and exact retry`, async (scope) => {
      const f = fixture(kind); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-move-lock-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
      try {
        service.addDocument(f.document);
        const id = scope === 'asset' ? f.asset.id : scope === 'source-layer' ? f.layer.id : scope === 'target-group' ? f.group.id : scope === 'unrelated-asset' ? f.unrelated.id : f.other.id;
        const lock = service.acquireLock(scope === 'region' ? { documentId: f.document.id, region: { kind: kind === 'sprite' ? 'pixel' : 'tile', assetId: f.asset.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [id] });
        const request = tx(f.document, [{ kind: 'document.rename', name: 'Atomic move' }, f.operation], AGENT); const before = service.getDocument(f.document.id)!;
        if (scope !== 'unrelated-asset') {
          expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await traces.list(f.document.id)).toEqual([]); expect(await service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' });
          service.releaseLock(lock.lockId!);
        }
        expect((await service.apply(request)).status).toBe('committed'); expect((await service.apply(request)).status).toBe('duplicate');
        if (scope === 'unrelated-asset') service.releaseLock(lock.lockId!);
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });

    it(`${kind} preserves human ownership and the additional document revision guard`, async () => {
      const f = fixture(kind); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-move-human-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); const lock = service.acquireLock({ documentId: f.document.id, objectIds: [f.asset.id, f.layer.id] });
        expect((await service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Newer document' }]))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
        expect((await service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: f.document.revision })).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before);
        expect((await service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: before.revision })).status).toBe('committed'); service.releaseLock(lock.lockId!);
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
  }
});

describe('compact layer creation service', () => {
  it.each(['sprite', 'tilemap'] as const)('%s creation restores a prior zero-editable asset exactly through history', async (kind) => {
    const f = fixture(kind); for (const layer of Object.values(f.asset.layers)) if (layer.type === 'pixel' || layer.type === 'tile') { if (f.asset.type === 'sprite') Object.assign(layer, { type: 'group', childIds: [] }); else { Object.assign(layer, { type: 'object', objects: [] }); delete f.asset.layers[layer.id].chunks; } }
    const addition = planNativePixelLayerAddition(f.asset, kind === 'sprite' ? 'pixel' : 'tile'); const root = await mkdtemp(join(tmpdir(), 'aidraw-first-editable-layer-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [addition]))).status).toBe('committed'); const added = assetOf(service.getDocument(f.document.id));
      expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const undone = assetOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.asset, revision: undone.revision, updatedAt: undone.updatedAt });
      expect((await service.redo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const redone = assetOf(service.getDocument(f.document.id)); expect(redone).toEqual({ ...added, revision: redone.revision, updatedAt: redone.updatedAt });
      expect((await traces.list(f.document.id)).map((entry) => entry.transaction.operations[0].kind)).toEqual(['pixel.layer.add', 'pixel.asset.replace', 'pixel.asset.replace']);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each([['sprite', 'pixel'], ['sprite', 'group'], ['tilemap', 'tile'], ['tilemap', 'object'], ['tilemap', 'group']] as const)('%s %s creation owns new records and keeps all large-artwork traces/native/recovery exact', async (kind, layerKind) => {
    const f = fixture(kind, true); const addition = planNativePixelLayerAddition(f.asset, layerKind); expect(Buffer.byteLength(JSON.stringify(f.asset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    for (const entity of [addition.layer, ...addition.cels]) Object.assign(entity, { revision: 999, createdBy: 'forged', createdAt: '1970-01-01T00:00:00.000Z', updatedAt: '1970-01-01T00:00:00.000Z' });
    const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-create-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const request = tx(f.document, [addition], AGENT); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(2000); expect((await service.apply(request)).status).toBe('committed'); const changed = assetOf(service.getDocument(f.document.id)); const layer = changed.layers[addition.layer.id]; const stamp = layer.createdAt;
      expect(layer).toEqual({ ...addition.layer, revision: 0, createdBy: AGENT.id, createdAt: stamp, updatedAt: stamp }); expect(stamp).not.toBe(addition.layer.createdAt);
      const cels = changed.type === 'sprite' ? Object.values(changed.cels).filter((cel) => cel.layerId === layer.id) : [];
      expect(cels).toEqual(addition.cels.map((cel) => ({ ...cel, revision: 0, createdBy: AGENT.id, createdAt: stamp, updatedAt: stamp })));
      expect(changed).toEqual({ ...f.asset, layers: { ...f.asset.layers, [layer.id]: layer }, layerIds: [...f.asset.layerIds, layer.id], ...(changed.type === 'sprite' && f.asset.type === 'sprite' ? { cels: { ...f.asset.cels, ...Object.fromEntries(cels.map((cel) => [cel.id, cel])) } } : {}), revision: changed.revision, updatedAt: changed.updatedAt });
      expect((await service.apply(request)).status).toBe('duplicate'); expect((await service.undo(f.document.id, AGENT)).status).toBe('committed'); const undone = assetOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.asset, revision: undone.revision, updatedAt: undone.updatedAt });
      expect((await service.redo(f.document.id, AGENT)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!; expect(assetOf(latest)).toEqual({ ...changed, revision: assetOf(latest).revision, updatedAt: assetOf(latest).updatedAt });
      await service.flushRecovery(); const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3); expect(trace.map((entry) => entry.transaction.operations[0].kind)).toEqual(['pixel.layer.add', 'pixel.layer.delete', 'pixel.layer.add']); expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
      const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)!;
      expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...(latest as PixelDocument).pixelAssets, [f.asset.id]: { ...assetOf(latest), updatedAt: assetOf(replay).updatedAt } } });
      const native = await writeNativeDocument(join(root, 'creation.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
      await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  for (const kind of ['sprite', 'tilemap'] as const) {
    for (const phase of ['add', 'delete'] as const) {
      it.each(['same-asset', 'other-asset'] as const)(`${kind} ${phase} preserves structural actor history after %s edits`, async (target) => {
        const f = fixture(kind); const addition = planNativePixelLayerAddition(f.asset, kind === 'sprite' ? 'pixel' : 'object'); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-create-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
        try {
          service.addDocument(f.document); expect((await service.apply(tx(f.document, [addition]))).status).toBe('committed'); const added = assetOf(service.getDocument(f.document.id));
          if (phase === 'delete') expect((await service.apply(tx(f.document, [{ kind: 'pixel.layer.delete', assetId: f.asset.id, layerId: addition.layer.id, expectedRevision: added.revision }]))).status).toBe('committed');
          const current = assetOf(service.getDocument(f.document.id)); const owner = target === 'same-asset' ? current : f.unrelated;
          expect((await service.apply(tx(f.document, [{ kind: 'pixel.layer.metadata.replace', assetId: owner.id, layerId: target === 'same-asset' ? f.other.id : f.unrelated.layerIds[0], changes: { name: 'Foreign edit' }, expectedRevision: owner.revision }], AGENT))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
          expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(target === 'same-asset' ? 'conflict' : 'committed');
          if (target === 'same-asset') expect(service.getDocument(f.document.id)).toEqual(before);
          else { const latest = service.getDocument(f.document.id) as PixelDocument; const expected = phase === 'add' ? f.asset : added; expect(assetOf(latest)).toEqual({ ...expected, revision: assetOf(latest).revision, updatedAt: assetOf(latest).updatedAt }); expect(latest.pixelAssets[f.unrelated.id]).toEqual((before as PixelDocument).pixelAssets[f.unrelated.id]); }
        } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
      });

      it.each(['asset', 'layer', 'region', 'unrelated-asset'] as const)(`${kind} ${phase} honors human %s locks before state/history/trace/dedupe and exact retry`, async (scope) => {
        const f = fixture(kind); const addition = planNativePixelLayerAddition(f.asset, kind === 'sprite' ? 'pixel' : 'object'); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-create-lock-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
        try {
          service.addDocument(f.document); let operation: CanvasOperation = addition;
          if (phase === 'delete') { expect((await service.apply(tx(f.document, [addition]))).status).toBe('committed'); operation = { kind: 'pixel.layer.delete', assetId: f.asset.id, layerId: addition.layer.id, expectedRevision: assetOf(service.getDocument(f.document.id)).revision }; }
          const lock = service.acquireLock(scope === 'region' ? { documentId: f.document.id, region: { kind: kind === 'sprite' ? 'pixel' : 'tile', assetId: f.asset.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [scope === 'asset' ? f.asset.id : scope === 'layer' ? f.layer.id : f.unrelated.id] });
          const request = tx(f.document, [{ kind: 'document.rename', name: 'Atomic creation' }, operation], AGENT); const before = service.getDocument(f.document.id)!; const beforeTrace = await traces.list(f.document.id);
          if (scope !== 'unrelated-asset') { expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before); expect(await traces.list(f.document.id)).toEqual(beforeTrace); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' }); service.releaseLock(lock.lockId!); }
          expect((await service.apply(request)).status).toBe('committed'); expect((await service.apply(request)).status).toBe('duplicate'); if (scope === 'unrelated-asset') service.releaseLock(lock.lockId!);
        } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
      });

      it(`${kind} ${phase} retains human edits under their own lock and the extra document revision guard`, async () => {
        const f = fixture(kind); const addition = planNativePixelLayerAddition(f.asset, kind === 'sprite' ? 'pixel' : 'object'); const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-create-human-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
        try {
          service.addDocument(f.document); let operation: CanvasOperation = addition;
          if (phase === 'delete') { expect((await service.apply(tx(f.document, [addition]))).status).toBe('committed'); operation = { kind: 'pixel.layer.delete', assetId: f.asset.id, layerId: addition.layer.id, expectedRevision: assetOf(service.getDocument(f.document.id)).revision }; }
          const revision = service.getDocument(f.document.id)!.revision; const lock = service.acquireLock({ documentId: f.document.id, objectIds: [f.asset.id, f.layer.id] }); expect((await service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Newer doc' }]))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
          expect((await service.apply({ ...tx(f.document, [operation]), expectedDocumentRevision: revision })).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before);
          expect((await service.apply({ ...tx(f.document, [operation]), expectedDocumentRevision: before.revision })).status).toBe('committed'); service.releaseLock(lock.lockId!);
        } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
      });
    }
  }
});
