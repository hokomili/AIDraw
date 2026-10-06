import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { mapPropertyReplacementOperation } from '../../src/common/map-property-replacement';
import type { ApplyTransactionResponse } from '../../src/common/contracts';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let updateExpression = ''; let propertyExpression = ''; let geometryActionExpression = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'updateAsset') updateExpression = node.initializer!.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'runMapGeometryAction') geometryActionExpression = node.initializer!.getText(parsed);
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'MapPropertyEditor') {
    const attribute = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'onChange') as ts.JsxAttribute;
    if (attribute.initializer && ts.isJsxExpression(attribute.initializer)) propertyExpression = attribute.initializer.expression!.getText(parsed);
  }
  ts.forEachChild(node, visit);
}; visit(parsed);
function callback(expression: string, context: Record<string, unknown>): (...args: any[]) => Promise<unknown> { context.mapSetupExpanded = true; const setupStore = context.useEditorStore as { getState: () => Record<string, unknown> }; context.useEditorStore = { ...setupStore, getState: () => ({ ...setupStore.getState(), workspaceLayoutPreferences: { mapSetupExpanded: true } }) }; if (!expression) throw new Error('Missing production map-property callback'); return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context); }
function fixture(grouped: boolean, large: boolean) {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const layer = map.layers[map.layerIds[0]];
  const source = createPixelSprite('Atlas source', 16, 16); const tileset = createPixelTileset('Atlas', source.id, 16, 16, 1, 1); document.pixelAssets[source.id] = source; document.pixelAssets[tileset.id] = tileset; document.assetIds.push(source.id, tileset.id); map.tilesetIds = [tileset.id];
  if (grouped) { const group = { ...layer, id: 'group', type: 'group' as const, childIds: [layer.id] }; delete group.chunks; layer.parentId = group.id; map.layers[group.id] = group; map.layerIds = [group.id]; }
  map.properties = JSON.parse('{"numericText":"00123","enabled":false,"speed":2.5,"__proto__":"exact","constructor":true,"  spaced  ":"keep"," ":0}');
  if (large) { map.width = 704; map.height = 704; const chunk = Buffer.alloc(4096); for (let index = 0; index < 1024; index++) chunk.writeUInt32LE(1, index * 4); const data = chunk.toString('base64'); for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) layer.chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  return { document, map };
}

describe('native map custom properties avoid unrelated tile artwork', () => {
  for (const action of ['set', 'delete'] as const) for (const grouped of [false, true]) it.each([false, true])(`${action} grouped=${grouped} large=%s preserves typed exact keys and canonical history`, async large => {
    const f = fixture(grouped, large); const before = structuredClone(f.map); const properties = structuredClone(f.map.properties); if (action === 'set') properties.speed = 4.75; else delete properties.speed;
    const root = await mkdtemp(join(tmpdir(), 'aidraw-map-property-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; let bytes = 0; let calls = 0;
    try {
      service.addDocument(f.document);
      const apply = async (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { calls++; expect(documentId).toBe(f.document.id); expect(revision).toBe(f.document.revision); const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }; bytes = Buffer.byteLength(JSON.stringify(transaction)); reply = await service.apply(transaction); return reply.status === 'committed'; };
      const context: Record<string, unknown> = { document: f.document, asset: f.map, apply, mapPropertyReplacementOperation, mapGeometryOwner: { current: { mounted: true, pending: false, documentId: f.document.id, assetId: f.map.id } }, setMapGeometryPending: () => undefined, notify: () => undefined, useEditorStore: { getState: () => ({ snapshot: { activeDocument: service.getDocument(f.document.id) } }) } }; context.updateAsset = callback(updateExpression, context); context.runMapGeometryAction = callback(geometryActionExpression, context);
      await callback(propertyExpression, context)(properties, action); expect(reply?.status, `${bytes} bytes: ${reply?.message}`).toBe('committed'); expect(calls).toBe(1); if (large) expect(bytes).toBeLessThan(2000);
      const changed = (service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.map.id] as PixelTilemap; expect(changed).toEqual({ ...before, properties, revision: changed.revision, updatedAt: changed.updatedAt }); expect(Object.hasOwn(changed.properties, '__proto__')).toBe(true);
      expect((await service.undo(f.document.id)).status).toBe('committed'); const undone = (service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.map.id] as PixelTilemap; expect(undone).toEqual({ ...before, revision: undone.revision, updatedAt: undone.updatedAt });
      expect((await service.redo(f.document.id)).status).toBe('committed'); const redone = (service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.map.id] as PixelTilemap; expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); expect(f.map).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
