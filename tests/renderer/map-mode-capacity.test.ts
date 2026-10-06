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
import { mapModeReplacementOperation } from '../../src/common/map-mode-replacement';
import { mapOf, mapPropertyFixture } from '../support/map-property-fixture';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['runMapGeometryAction', 'updateAsset', 'updateMapMode'].includes(node.name.getText(parsed))) expressions[node.name.getText(parsed)] = node.initializer!.getText(parsed);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'select' && node.getText(parsed).includes('Change map orientation')) { const action = node.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'onChange') as ts.JsxAttribute; expressions.orientation = (action.initializer as ts.JsxExpression).expression!.getText(parsed); }
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TilemapStorageChoice') { const action = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'onChange') as ts.JsxAttribute; expressions.storage = (action.initializer as ts.JsxExpression).expression!.getText(parsed); }
  ts.forEachChild(node, visit);
}; visit(parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!);
function callback(expression: string, context: Record<string, unknown>): (...args: any[]) => Promise<unknown> { context.mapSetupExpanded = true; const setupStore = context.useEditorStore as { getState: () => Record<string, unknown> }; context.useEditorStore = { ...setupStore, getState: () => ({ ...setupStore.getState(), workspaceLayoutPreferences: { mapSetupExpanded: true } }) }; if (!expression) throw new Error('Missing production map mode callback'); return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context); }
const modes = ['isometric', 'orthogonal', 'infinite', 'finite'] as const;
function fixture(mode: typeof modes[number], grouped = true, large = false) {
  const f = mapPropertyFixture(large); f.map.orientation = mode === 'orthogonal' ? 'isometric' : 'orthogonal'; f.map.infinite = mode === 'finite';
  if (mode === 'finite') f.layer.chunks!['-1,-1'] = { x: -32, y: -32, width: 32, height: 32, data: Buffer.alloc(4096).toString('base64') };
  if (!grouped) { delete f.layer.parentId; Reflect.deleteProperty(f.objects, 'parentId'); delete f.map.layers[f.group.id]; f.map.layerIds = [f.layer.id, f.objects.id]; }
  return f;
}
function controls(context: Record<string, unknown>) {
  context.mapModeLease = {}; context.mapModeLeaseRef = { current: context.mapModeLease };
  const document = context.document as { id: string }; const asset = context.asset as { id: string };
  context.mapGeometryOwner = { current: { mounted: true, pending: false, documentId: document.id, assetId: asset.id } };
  context.setMapGeometryPending = () => undefined; context.notify = () => undefined;
  context.ownsMapOrientationField = () => !(context.mapGeometryOwner as { current: { pending: boolean } }).current.pending;
  context.mapModeReplacementOperation = mapModeReplacementOperation;
  context.runMapGeometryAction = callback(expressions.runMapGeometryAction, context);
  context.updateAsset = callback(expressions.updateAsset, context);
  context.updateMapMode = callback(expressions.updateMapMode, context);
  const orientation = callback(expressions.orientation, context);
  return { orientation: (event: { target?: unknown; currentTarget?: unknown }) => orientation({ ...event, currentTarget: event.currentTarget ?? event.target }), storage: callback(expressions.storage, context) };
}

describe('native map modes avoid unrelated tile artwork', () => {
  for (const mode of modes) for (const grouped of [false, true]) it.each([false, true])(`${mode} grouped=${grouped} large=%s retains all stored geometry/artwork and exact history`, async large => {
    const f = fixture(mode, grouped, large); const before = structuredClone(f.map); const root = await mkdtemp(join(tmpdir(), 'aidraw-map-mode-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; let bytes = 0; let calls = 0;
    try {
      service.addDocument(f.document); const apply = async (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { calls++; expect(documentId).toBe(f.document.id); expect(revision).toBe(f.document.revision); const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }; bytes = Buffer.byteLength(JSON.stringify(transaction)); reply = await service.apply(transaction); return reply.status === 'committed'; }; const actions = controls({ document: f.document, asset: f.map, apply, useEditorStore: { getState: () => ({ snapshot: { activeDocument: service.getDocument(f.document.id) } }) } });
      if (mode === 'isometric' || mode === 'orthogonal') await actions.orientation({ target: { value: mode } }); else await actions.storage(mode === 'infinite'); expect(reply?.status, `${bytes} bytes: ${reply?.message}`).toBe('committed'); expect(calls).toBe(1); if (large) expect(bytes).toBeLessThan(2000);
      const changed = mapOf(service.getDocument(f.document.id)); const expected = mode === 'isometric' || mode === 'orthogonal' ? { ...before, orientation: mode } : { ...before, infinite: mode === 'infinite' }; expect(changed).toEqual({ ...expected, revision: changed.revision, updatedAt: changed.updatedAt }); expect((await service.undo(f.document.id)).status).toBe('committed'); const undone = mapOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...before, revision: undone.revision, updatedAt: undone.updatedAt }); expect((await service.redo(f.document.id)).status).toBe('committed'); const redone = mapOf(service.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); expect(f.map).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['isometric', 'infinite'] as const)('retains original document revision for %s after unrelated document work', async mode => {
    const f = fixture(mode); const root = await mkdtemp(join(tmpdir(), 'aidraw-map-mode-document-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); let reply: ApplyTransactionResponse | undefined; const apply = async (label: string, operations: CanvasOperation[], documentId: string, revision: number) => { reply = await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }); return reply.status === 'committed'; }; const actions = controls({ document: f.document, asset: f.map, apply, useEditorStore: { getState: () => ({ snapshot: { activeDocument: service.getDocument(f.document.id) } }) } }); expect((await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label: 'Later name', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Later document' }] })).status).toBe('committed'); const before = service.getDocument(f.document.id); expect(mapOf(before).revision).toBe(f.map.revision);
      const result = mode === 'isometric' ? actions.orientation({ target: { value: mode } }) : actions.storage(true); await expect(result).resolves.toBe(false); expect(reply?.status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
