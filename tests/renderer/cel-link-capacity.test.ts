import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, createPixelDocument, nowIso, pixelRawCelForFrame, setPixelFrameCelsLinked, type CanvasOperation, type CanvasTransaction, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import type { ApplyTransactionResponse } from '../../src/common/contracts';
import { planSpriteCelExposureLink, planSpriteFrameCelLink } from '../../src/common/sprite-frame-cel-link';
import { isWritableSpriteLayer } from '../../src/common/sprite-layer-access';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

const parsed = ts.createSourceFile('PixelCanvas.tsx', readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function action(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  if (!expression) throw new Error(`Missing native ${name}`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context) as (...args: string[]) => Promise<unknown>;
}
function fixture(grouped: boolean, linked: boolean, large: boolean) {
  const document = createPixelDocument('sprite'); let sprite = document.pixelAssets[document.activeAssetId] as PixelSprite; const layer = sprite.layers[sprite.layerIds[0]]; const originalFrame = Object.values(sprite.frames)[0]; const originalCel = Object.values(sprite.cels)[0];
  sprite.layers.background = { ...layer, id: 'background', name: 'Other layer' }; sprite.layerIds.push('background'); sprite.frameIds = ['first', 'target', 'artwork'];
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...originalFrame, id, name: `Frame ${index + 1}` }]));
  sprite.cels = Object.fromEntries(sprite.frameIds.flatMap((frameId, frameIndex) => sprite.layerIds.map((layerId, layerIndex) => { const id = `cel-${frameIndex}-${layerIndex}`; return [id, { ...originalCel, id, layerId, frameId, chunks: {} }]; })));
  if (grouped) { sprite.layers.group = { ...layer, id: 'group', name: 'Parent group', type: 'group', childIds: [...sprite.layerIds] }; for (const id of sprite.layerIds) sprite.layers[id].parentId = 'group'; sprite.layerIds = ['group']; }
  if (large) { sprite.width = 1280; sprite.height = 1280; const cel = pixelRawCelForFrame(sprite, 'background', 'artwork')!; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  if (linked) { sprite = setPixelFrameCelsLinked(sprite, 'target', true); document.pixelAssets[sprite.id] = sprite; }
  return { document, sprite, layerId: layer.id };
}

describe('native cel linking on sprites with unrelated large artwork', () => {
  for (const [name, linked] of [['toggleCelExposureLink', false], ['toggleCelExposureLink', true], ['toggleCelLink', false], ['toggleCelLink', true]] as const) {
    for (const grouped of [false, true]) {
      it.each([true, false])(`${name} ${linked ? 'unlink' : 'link'} grouped=${grouped} large=%s retains compact admission and exact history`, async large => {
        const f = fixture(grouped, linked, large); const before = structuredClone(f.sprite); if (large) expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
        const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-link-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; let bytes = 0; let calls = 0;
        try {
          service.addDocument(f.document);
          const apply = async (label: string, operations: CanvasOperation[]) => { calls++; const request: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, expectedDocumentRevision: f.document.revision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; bytes = Buffer.byteLength(JSON.stringify(request)); reply = await service.apply(request); return reply.status === 'committed'; };
          const context = { sprite: f.sprite, activeFrameId: 'target', apply, currentTimelineSprite: () => f.sprite, isCurrentFrameSource: () => true, beginFrameAction: () => () => true, beginFrameEdit: () => ({ complete: () => {} }), notify: (message: string) => { throw new Error(message); }, planSpriteCelExposureLink, planSpriteFrameCelLink, pixelRawCelForFrame, isWritableSpriteLayer };
          await action(name, context)(f.layerId, 'target'); expect(reply?.status, `${bytes} bytes: ${reply?.message}`).toBe('committed'); expect(calls).toBe(1); if (large) expect(bytes).toBeLessThan(2000);
          const changed = (service.getDocument(f.document.id) as typeof f.document).pixelAssets[f.sprite.id] as PixelSprite;
          const targetIds = Object.values(before.cels).filter(cel => cel.frameId === 'target' && (name === 'toggleCelLink' || cel.layerId === f.layerId)).map(cel => cel.id);
          for (const [id, cel] of Object.entries(before.cels)) {
            if (!targetIds.includes(id)) expect(changed.cels[id]).toEqual(cel);
            else { expect(Boolean(changed.cels[id].linkedToCelId)).toBe(!linked); expect(changed.cels[id].chunks).toEqual({}); expect(changed.cels[id].revision).toBe(cel.revision + 1); }
          }
          expect(changed.layers).toEqual(before.layers); expect(changed.frames).toEqual(before.frames); expect(changed.frameIds).toEqual(before.frameIds); expect(changed.layerIds).toEqual(before.layerIds);
          expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const undone = (service.getDocument(f.document.id) as typeof f.document).pixelAssets[f.sprite.id] as PixelSprite;
          expect((await service.redo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const redone = (service.getDocument(f.document.id) as typeof f.document).pixelAssets[f.sprite.id] as PixelSprite;
          for (const [id, cel] of Object.entries(before.cels)) {
            if (!targetIds.includes(id)) { expect(undone.cels[id]).toEqual(cel); expect(redone.cels[id]).toEqual(cel); }
            else { expect(undone.cels[id]).toEqual({ ...cel, revision: cel.revision + 2, updatedAt: undone.cels[id].updatedAt }); expect(redone.cels[id]).toEqual({ ...changed.cels[id], revision: cel.revision + 3, updatedAt: redone.cels[id].updatedAt }); }
          }
          expect(f.sprite).toEqual(before);
        } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
      });
    }
  }
});
