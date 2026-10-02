import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, nowIso, type CanvasOperation, type CanvasTransaction } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import type { ApplyTransactionResponse } from '../../src/common/contracts';
import { moveTileAnimationFrame } from '../../src/common/tile-animation';
import { tilesetAnimationReplacementOperation } from '../../src/common/tileset-animation-replacement';
import { createImageCollectionTileset, imageCollectionAuthoringGuardError, imageCollectionSourceDependencyGuards, replaceImageCollectionTileMetadata } from '../../src/common/image-collection-authoring';
import { atlasAnimationFixture, atlasOf } from '../support/atlas-animation-fixture';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['replace', 'updateTile', 'runTilesetAction'].includes(node.name.getText(parsed))) expressions[node.name.getText(parsed)] = node.initializer!.getText(parsed);
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TileAnimationEditor') { const action = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'onChange') as ts.JsxAttribute; expressions.animation = (action.initializer as ts.JsxExpression).expression!.getText(parsed); }
  ts.forEachChild(node, visit);
}; visit(parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!);
function callback(expression: string, context: Record<string, unknown>): (...args: any[]) => Promise<unknown> { if (!expression) throw new Error('Missing production atlas animation callback'); return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context); }
function control(context: Record<string, unknown>) {
  const store = context.useEditorStore as { getState: () => unknown } | undefined;
  const listeners = new Set<() => void>();
  context.useEditorStore = { getState: store?.getState ?? (() => ({ snapshot: { activeDocument: context.document }, selectedTool: 'select' })), subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); } };
  context.tilesetActionLifetime = { current: { mounted: true, pending: false, choice: 0, retire: undefined } };
  context.setTilesetActionPending = vi.fn(); context.notify ??= vi.fn();
  context.runTilesetAction = callback(expressions.runTilesetAction, context);
  context.tilesetAnimationReplacementOperation = tilesetAnimationReplacementOperation;
  context.replace = callback(expressions.replace, context); context.updateTile = callback(expressions.updateTile, context);
  return callback(expressions.animation, context);
}
const actions = ['Add', 'Timing', 'Tile ID', 'Move', 'Delete'] as const;
function edit(before: ReturnType<typeof atlasAnimationFixture>['tileset']['tiles'][number]['animation'], action: typeof actions[number]) {
  if (action === 'Add') return { animation: [...before, { tileId: 3, durationMs: 100 }], label: 'Add animated tile frame' };
  if (action === 'Timing') return { animation: before.map((entry, index) => index === 1 ? { ...entry, durationMs: 250 } : entry), label: 'Edit animated tile timing' };
  if (action === 'Tile ID') return { animation: before.map((entry, index) => index === 1 ? { ...entry, tileId: 3 } : entry), label: 'Edit animated tile frame' };
  if (action === 'Move') return { animation: moveTileAnimationFrame(before, 0, 1), label: 'Reorder animated tile frames' };
  return { animation: before.filter((_, index) => index !== 1), label: 'Delete animated tile frame' };
}

describe('native atlas animation edits avoid unrelated tile metadata', () => {
  for (const action of actions) it.each([false, true])(`${action} large=%s retains sibling metadata, source artwork and exact history`, async large => {
    const f = atlasAnimationFixture(large); const before = structuredClone(f.tileset); const next = edit(before.tiles[0].animation, action); const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-animation-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; let bytes = 0; let calls = 0;
    try {
      service.addDocument(f.document); const apply = async (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { calls++; expect(label).toBe(next.label); expect(documentId).toBe(f.document.id); expect(revision).toBe(f.document.revision); const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }; bytes = Buffer.byteLength(JSON.stringify(transaction)); reply = await service.apply(transaction); return reply.status === 'committed'; };
      const onChange = control({ document: f.document, tileset: f.tileset, selectedTile: f.tileset.tiles[0], effectiveSelectedTileId: 0, imageCollection: false, structuredClone, apply }); await onChange(next.animation, next.label); expect(reply?.status, `${bytes} bytes: ${reply?.message}`).toBe('committed'); expect(calls).toBe(1); if (large) expect(bytes).toBeLessThan(2000);
      const changed = atlasOf(service.getDocument(f.document.id)); expect(changed).toEqual({ ...before, tiles: { ...before.tiles, 0: { ...before.tiles[0], animation: next.animation } }, revision: changed.revision, updatedAt: changed.updatedAt });
      expect((await service.undo(f.document.id)).status).toBe('committed'); const undone = atlasOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...before, revision: undone.revision, updatedAt: undone.updatedAt }); expect((await service.redo(f.document.id)).status).toBe('committed'); const redone = atlasOf(service.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt });
      const current = service.getDocument(f.document.id)!; if (current.kind !== 'pixel') throw new Error('Missing pixel document'); expect(current.pixelAssets[f.source.id]).toEqual(f.source); expect(current.pixelAssets[f.unrelated.id]).toEqual(f.unrelated); expect(f.tileset).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['atlas-document-drift', 'collection-unrelated-rename', 'collection-source-drift'] as const)('retains native admission for %s', async condition => {
    const f = atlasAnimationFixture(); const imageCollection = condition.startsWith('collection'); const tileset = imageCollection ? createImageCollectionTileset(f.document, 'Collection', [f.source.id, f.unrelated.id]) : f.tileset; if (imageCollection) { f.document.pixelAssets[tileset.id] = tileset; f.document.assetIds.push(tileset.id); f.document.activeAssetId = tileset.id; } const next = [{ tileId: 1, durationMs: 250 }]; const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-animation-admission-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; const requests: CanvasTransaction[] = []; const notify = vi.fn();
    try {
      service.addDocument(f.document); const later: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label: 'Later change', createdAt: nowIso(), operations: condition === 'collection-source-drift' ? [{ kind: 'pixel.layer.metadata.replace', assetId: f.source.id, layerId: f.source.layerIds[0], changes: { name: 'Later source' }, expectedRevision: f.source.revision }] : [{ kind: 'document.rename', name: 'Later document' }] }; expect((await service.apply(later)).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
      const apply = async (label: string, operations: CanvasOperation[], documentId: string, expectedDocumentRevision?: number) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision, operations }; requests.push(transaction); reply = await service.apply(transaction); return reply.status === 'committed'; };
      const onChange = control({ document: f.document, tileset, selectedTile: tileset.tiles[0], effectiveSelectedTileId: 0, imageCollection, structuredClone, apply, replaceImageCollectionTileMetadata, imageCollectionAuthoringGuardError, imageCollectionSourceDependencyGuards, useEditorStore: { getState: () => ({ snapshot: { activeDocument: service.getDocument(f.document.id) } }) }, notify, Error }); await onChange(next, 'Edit animated tile timing');
      if (condition === 'collection-source-drift') { expect(requests).toEqual([]); expect(notify).toHaveBeenCalledOnce(); expect(service.getDocument(f.document.id)).toEqual(before); }
      else if (condition === 'atlas-document-drift') { expect(requests).toHaveLength(1); expect(requests[0].expectedDocumentRevision).toBe(f.document.revision); expect(requests[0].operations[0].kind).toBe('pixel.tileset.animation.replace'); expect(reply?.status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before); }
      else { expect(reply?.status).toBe('committed'); expect(requests).toHaveLength(1); expect(requests[0].expectedDocumentRevision).toBeUndefined(); expect(requests[0].operations[0]).toMatchObject({ kind: 'pixel.asset.replace', expectedRevision: tileset.revision, expectedSpriteDependencies: imageCollectionSourceDependencyGuards(f.document, tileset) }); expect(atlasOf(service.getDocument(f.document.id)).tiles[0].animation).toEqual(next); expect(service.getDocument(f.document.id)?.name).toBe('Later document'); }
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it('retains native full-atlas creation and Undo for an implicit selected tile', async () => {
    const f = atlasAnimationFixture(); const selectedTile = structuredClone(f.tileset.tiles[0]); delete f.tileset.tiles[0]; const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-animation-implicit-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); const operations: CanvasOperation[] = [];
    try {
      service.addDocument(f.document); const apply = async (label: string, input: CanvasOperation[], documentId: string, expectedDocumentRevision?: number) => { operations.push(...input); return (await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision, operations: input })).status === 'committed'; }; const next = [{ tileId: 1, durationMs: 250 }]; const onChange = control({ document: f.document, tileset: f.tileset, selectedTile, effectiveSelectedTileId: 0, imageCollection: false, structuredClone, apply }); expect(await onChange(next, 'Add animated tile frame')).toBe(true); expect(operations[0].kind).toBe('pixel.asset.replace'); expect(atlasOf(service.getDocument(f.document.id)).tiles[0]).toEqual({ ...selectedTile, animation: next }); expect((await service.undo(f.document.id)).status).toBe('committed'); expect(Object.hasOwn(atlasOf(service.getDocument(f.document.id)).tiles, '0')).toBe(false);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
