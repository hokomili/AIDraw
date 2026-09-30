import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import type { ApplyTransactionResponse } from '../../src/common/contracts';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { addNativePixelLayer, planNativePixelLayerAddition } from '../../src/common/pixel-layer-add';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const sidebar = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'RightSidebar')!;
function action(document: PixelDocument, apply: unknown) {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'addPixelLayer') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(sidebar);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { document, apply, addNativePixelLayer, planNativePixelLayerAddition }) as (kind: string) => void;
}
function fixture(kind: 'sprite' | 'tilemap', large: boolean) {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId]; if (asset.type === 'tileset') throw new Error('Expected layers');
  if (asset.type === 'sprite') {
    if (large) { asset.width = 1280; asset.height = 1280; const cel = Object.values(asset.cels)[0]; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  } else if (large) {
    const sprite = createPixelSprite('Tile source', 16, 16); const tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1); document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; asset.tilesetIds = [tileset.id];
    asset.width = 704; asset.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64');
    for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) asset.layers[asset.layerIds[0]].chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
  }
  return { document, asset };
}

describe('production blank pixel layer creation', () => {
  for (const [assetKind, layerKind] of [['sprite', 'pixel'], ['sprite', 'group'], ['tilemap', 'tile'], ['tilemap', 'object'], ['tilemap', 'group']] as const) {
    it.each([true, false])(`${assetKind} ${layerKind} adds a blank layer with large=%s without copying existing artwork`, async (large) => {
      const f = fixture(assetKind, large); if (large) expect(Buffer.byteLength(JSON.stringify(f.asset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-creation-ui-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); let pending: Promise<ApplyTransactionResponse> | undefined; let requestBytes = 0;
        const apply = (label: string, operations: CanvasOperation[]) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, expectedDocumentRevision: f.document.revision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; requestBytes = Buffer.byteLength(JSON.stringify(transaction)); pending = service.apply(transaction); return pending; };
        action(f.document, apply)(layerKind); const reply = await pending; expect(reply?.status, `${requestBytes} bytes`).toBe('committed'); if (large) expect(requestBytes).toBeLessThan(2000);
        const changed = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id]; if (changed.type === 'tileset') throw new Error('Expected layers'); const layerId = changed.layerIds.at(-1)!;
        expect(changed.layers[layerId].type).toBe(layerKind); expect(changed.layerIds).toEqual([...f.asset.layerIds, layerId]);
        for (const id of f.asset.layerIds) expect(changed.layers[id]).toEqual(f.asset.layers[id]);
        if (changed.type === 'sprite' && f.asset.type === 'sprite') { expect(changed.frames).toEqual(f.asset.frames); expect(changed.frameIds).toEqual(f.asset.frameIds); for (const [id, cel] of Object.entries(f.asset.cels)) expect(changed.cels[id]).toEqual(cel); const added = Object.values(changed.cels).filter((cel) => cel.layerId === layerId); expect(added.map((cel) => cel.frameId)).toEqual(layerKind === 'pixel' ? f.asset.frameIds : []); expect(added.every((cel) => Object.keys(cel.chunks).length === 0)).toBe(true); }
        expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const undone = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id]; expect(undone).toEqual({ ...f.asset, revision: undone.revision, updatedAt: undone.updatedAt });
        expect((await service.redo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const redone = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id]; expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt });
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
  }
});
