import type { ReactElement } from 'react';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelTileset, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { TransactionTraceStore } from '@main/trace-store';
import type { ApplyTransactionResponse } from '../../src/common/contracts';
import { ForegroundColorInput } from '../../src/renderer/components/ForegroundColorInput';

function fixture(atlas: boolean, large: boolean) {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite; const first = sprite.frameIds[0]; const cel = Object.values(sprite.cels)[0];
  sprite.frameIds.push('foreground-target'); sprite.frames['foreground-target'] = { ...sprite.frames[first], id: 'foreground-target' }; sprite.cels.target = { ...cel, id: 'target', frameId: 'foreground-target', chunks: {} };
  sprite.paletteOverrides[first] = structuredClone(document.palette); sprite.paletteOverrides['foreground-target'] = structuredClone(document.palette); sprite.paletteOverrides['foreground-target'][1].color = '#11223380';
  if (large) { sprite.width = 1280; sprite.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  if (atlas) { const tileset = createPixelTileset('Atlas', sprite.id); document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id; }
  return { document, sprite, frameId: 'foreground-target' };
}
function transaction(document: PixelDocument, label: string, operations: CanvasOperation[], revision?: number): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }; }

describe('foreground frame-palette edits avoid unrelated sprite artwork', () => {
  for (const atlas of [false, true]) it.each([false, true])(`atlas=${atlas} large=%s edits the observed frame with alpha and exact Undo/Redo`, async large => {
    const f = fixture(atlas, large); const root = await mkdtemp(join(tmpdir(), 'aidraw-foreground-capacity-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); const pending: Promise<ApplyTransactionResponse>[] = []; let bytes = 0; let operation: CanvasOperation | undefined; const setColor = vi.fn();
    try {
      service.addDocument(f.document); const apply = vi.fn(async (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { expect(documentId).toBe(f.document.id); expect(revision).toBe(f.document.revision); operation = operations[0]; const request = transaction(f.document, label, operations, revision); bytes = Buffer.byteLength(JSON.stringify(request)); const promise = service.apply(request); pending.push(promise); return (await promise).status === 'committed'; });
      const input = ForegroundColorInput({ document: f.document, primaryColor: '#ffffff', pixelIndex: 1, animation: { activeAssetId: f.sprite.id, activeFrameId: f.frameId }, setColor, apply }) as ReactElement<{ onChange(event: { target: { value: string }; currentTarget: { isConnected: boolean } }): void }>;
      input.props.onChange({ currentTarget: { isConnected: true }, target: { value: '#abcdef' } }); const reply = await pending[0]; expect(reply.status, `${bytes} bytes: ${reply.message}`).toBe('committed'); expect(apply).toHaveBeenCalledOnce(); expect(setColor).not.toHaveBeenCalled(); if (large) { expect(operation?.kind).toBe('pixel.frame.palette.replace'); expect(bytes).toBeLessThan(4000); }
      const changed = (service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
      const expected = structuredClone(f.sprite.paletteOverrides); expected[f.frameId][1].color = '#abcdef80'; expect(changed.paletteOverrides).toEqual(expected); expect(changed.cels).toEqual(f.sprite.cels); expect(changed.frames).toEqual(f.sprite.frames); expect(changed.layers).toEqual(f.sprite.layers); expect((service.getDocument(f.document.id)! as PixelDocument).palette).toEqual(f.document.palette);
      if (atlas) expect((service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.document.activeAssetId]).toEqual(f.document.pixelAssets[f.document.activeAssetId]);
      expect((await service.undo(f.document.id)).status).toBe('committed'); const undone = (service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite; expect(undone.paletteOverrides).toEqual(f.sprite.paletteOverrides); expect(undone.cels).toEqual(f.sprite.cels);
      expect((await service.redo(f.document.id)).status).toBe('committed'); const redone = (service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite; expect(redone.paletteOverrides).toEqual(expected); expect(redone.cels).toEqual(f.sprite.cels);
      const trace = await traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); if (large) { expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 4000)).toBe(true); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.frame.palette.replace'))).toBe(true); }
      expect(f.sprite.paletteOverrides[f.frameId][1].color).toBe('#11223380');
    } finally { await Promise.all(pending); await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each([false, true])('atlas=%s preserves the document guard when unrelated canonical work precedes the color reply', async atlas => {
    const f = fixture(atlas, false); const root = await mkdtemp(join(tmpdir(), 'aidraw-foreground-guard-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); const pending: Promise<ApplyTransactionResponse>[] = [];
    try {
      service.addDocument(f.document); const apply = async (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { expect(documentId).toBe(f.document.id); const promise = service.apply(transaction(f.document, label, operations, revision)); pending.push(promise); return (await promise).status === 'committed'; };
      const input = ForegroundColorInput({ document: f.document, primaryColor: '#ffffff', pixelIndex: 1, animation: { activeAssetId: f.sprite.id, activeFrameId: f.frameId }, setColor: vi.fn(), apply }) as ReactElement<{ onChange(event: { target: { value: string }; currentTarget: { isConnected: boolean } }): void }>;
      expect((await service.apply(transaction(f.document, 'Later name', [{ kind: 'document.rename', name: 'Later document' }]))).status).toBe('committed'); const before = service.getDocument(f.document.id);
      input.props.onChange({ currentTarget: { isConnected: true }, target: { value: '#abcdef' } }); expect((await pending[0]).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before); expect((await service.undo(f.document.id)).status).toBe('committed'); expect((service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.sprite.id]).toEqual(f.sprite);
    } finally { await Promise.all(pending); await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
