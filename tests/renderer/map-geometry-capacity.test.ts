import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, nowIso, type CanvasOperation, type CanvasTransaction } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import type { ApplyTransactionResponse } from '../../src/common/contracts';
import { mapGeometryReplacementOperation } from '../../src/common/map-geometry-replacement';
import { mapOf, mapPropertyFixture } from '../support/map-property-fixture';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let updateExpression = ''; let geometryActionExpression = ''; const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'updateAsset') updateExpression = node.initializer!.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'runMapGeometryAction') geometryActionExpression = node.initializer!.getText(parsed);
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'ConfirmedNumberInput') {
    const name = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'aria-label') as ts.JsxAttribute | undefined;
    const action = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'onCommit') as ts.JsxAttribute | undefined;
    if (name?.initializer && ts.isStringLiteral(name.initializer) && action?.initializer && ts.isJsxExpression(action.initializer)) expressions[name.initializer.text] = action.initializer.expression!.getText(parsed);
  }
  ts.forEachChild(node, visit);
}; visit(parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!);
function callback(expression: string, context: Record<string, unknown>): (...args: any[]) => Promise<unknown> { context.mapSetupExpanded = true; const setupStore = context.useEditorStore as { getState: () => Record<string, unknown> }; context.useEditorStore = { ...setupStore, getState: () => ({ ...setupStore.getState(), workspaceLayoutPreferences: { mapSetupExpanded: true } }) }; if (!expression) throw new Error('Missing production map geometry callback'); return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context); }
function bindGeometryContext(context: Record<string, unknown>) {
  const document = context.document as { id: string }; const asset = context.asset as { id: string };
  context.mapGeometryOwner = { current: { mounted: true, pending: false, documentId: document.id, assetId: asset.id } };
  context.setMapGeometryPending = () => undefined; context.notify = () => undefined;
  context.runMapGeometryAction = callback(geometryActionExpression, context);
  context.updateAsset = callback(updateExpression, context);
}
const fields = [{ label: 'Map width', field: 'width' }, { label: 'Map height', field: 'height' }, { label: 'Map tile width', field: 'tileWidth' }, { label: 'Map tile height', field: 'tileHeight' }] as const;

describe('native map geometry avoids unrelated tile artwork', () => {
  for (const { label, field } of fields) for (const grouped of [false, true]) it.each([false, true])(`${field} grouped=${grouped} large=%s preserves exact other geometry, artwork and history`, async large => {
    const f = mapPropertyFixture(large); if (!grouped) { delete f.layer.parentId; Reflect.deleteProperty(f.objects, 'parentId'); delete f.map.layers[f.group.id]; f.map.layerIds = [f.layer.id, f.objects.id]; }
    const before = structuredClone(f.map); const value = f.map[field] + 1; const root = await mkdtemp(join(tmpdir(), 'aidraw-map-geometry-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; let bytes = 0; let calls = 0;
    try {
      service.addDocument(f.document); const apply = async (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { calls++; expect(documentId).toBe(f.document.id); expect(revision).toBe(f.document.revision); const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }; bytes = Buffer.byteLength(JSON.stringify(transaction)); reply = await service.apply(transaction); return reply.status === 'committed'; };
      const context: Record<string, unknown> = { document: f.document, asset: f.map, apply, mapGeometryReplacementOperation, useEditorStore: { getState: () => ({ snapshot: { activeDocument: service.getDocument(f.document.id) } }) } }; bindGeometryContext(context); await callback(expressions[label], context)(value); expect(reply?.status, `${bytes} bytes: ${reply?.message}`).toBe('committed'); expect(calls).toBe(1); if (large) expect(bytes).toBeLessThan(2000);
      const changed = mapOf(service.getDocument(f.document.id)); expect(changed).toEqual({ ...before, [field]: value, revision: before.revision + 1, updatedAt: changed.updatedAt }); expect((await service.undo(f.document.id)).status).toBe('committed'); const undone = mapOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...before, revision: undone.revision, updatedAt: undone.updatedAt }); expect((await service.redo(f.document.id)).status).toBe('committed'); const redone = mapOf(service.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); expect(f.map).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['Map width', 'Map tile width'])('retains the original document revision for %s after an unrelated rename', async label => {
    const f = mapPropertyFixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-map-geometry-document-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); let reply: ApplyTransactionResponse | undefined; const apply = async (label: string, operations: CanvasOperation[], documentId: string, revision: number) => { reply = await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }); return reply.status === 'committed'; }; const context: Record<string, unknown> = { document: f.document, asset: f.map, apply, mapGeometryReplacementOperation, useEditorStore: { getState: () => ({ snapshot: { activeDocument: service.getDocument(f.document.id) } }) } }; bindGeometryContext(context); const retained = callback(expressions[label], context);
      expect((await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label: 'Later document', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Later name' }] })).status).toBe('committed'); const before = service.getDocument(f.document.id); expect(mapOf(before).revision).toBe(f.map.revision); await expect(retained(24)).resolves.toBe(false); expect(reply?.status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
