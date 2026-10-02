import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, nowIso, type CanvasOperation, type CanvasTransaction, type TileDefinition } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import type { ApplyTransactionResponse } from '../../src/common/contracts';
import { TILE_VARIANT_GROUP_PROPERTY } from '../../src/common/tile-variants';
import { tilesetTileMetadataReplacementOperation } from '../../src/common/tileset-tile-metadata-replacement';
import { atlasAnimationFixture, atlasOf } from '../support/atlas-animation-fixture';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['replace', 'updateTile', 'addCollision', 'deleteCollisionAction'].includes(node.name.getText(parsed))) expressions[node.name.getText(parsed)] = node.initializer!.getText(parsed);
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) for (const attribute of node.attributes.properties) {
    if (!ts.isJsxAttribute(attribute) || !attribute.initializer || !ts.isJsxExpression(attribute.initializer) || !attribute.initializer.expression) continue; const tag = node.tagName.getText(parsed); const name = attribute.name.getText(parsed); const expression = attribute.initializer.expression.getText(parsed);
    if (tag === 'ConfirmedNumberInput' && name === 'onCommit' && expression.includes('probability')) expressions.probability = expression;
    if (tag === 'ConfirmedTextInput' && name === 'onCommit' && expression.includes('TILE_VARIANT_GROUP_PROPERTY')) expressions.variant = expression;
    if (tag === 'ScopedCustomPropertyEditor' && name === 'onChange') expressions[expression.includes('Set collision property') ? 'collisionProperties' : 'tileProperties'] = expression;
    if (tag === 'CollisionShapeManager' && name === 'onChange') expressions.collisionGeometry = expression;
    if (tag === 'CollisionShapeManager' && name === 'onDelete') expressions.deleteCollision = expression;
  }
  ts.forEachChild(node, visit);
}; visit(parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!);
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => unknown { if (!expressions[name]) throw new Error(`Missing production metadata callback ${name}`); return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expressions[name]};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context); }
const actions = ['Probability', 'Variant set', 'Variant clear', 'Property set', 'Property delete', 'Collision geometry', 'Collision properties', 'Collision add', 'Collision delete'] as const;
function edit(tile: TileDefinition, action: typeof actions[number]) {
  const next = structuredClone(tile); let name = ''; let args: unknown[] = [];
  if (action === 'Probability') { name = 'probability'; args = [0.25]; next.probability = 0.25; }
  if (action === 'Variant set' || action === 'Variant clear') { name = 'variant'; args = [action === 'Variant set' ? 'grass' : '']; if (action === 'Variant set') next.properties[TILE_VARIANT_GROUP_PROPERTY] = 'grass'; else delete next.properties[TILE_VARIANT_GROUP_PROPERTY]; }
  if (action === 'Property set') { name = 'tileProperties'; next.properties = JSON.parse('{"numericText":"0008","enabled":true,"__proto__":"changed","  spaced  ":2.5,"":"empty"}'); args = [next.properties, 'set']; }
  if (action === 'Property delete') { name = 'tileProperties'; delete next.properties.enabled; args = [next.properties, 'delete']; }
  if (action === 'Collision geometry') { name = 'collisionGeometry'; next.collisions[0] = { ...next.collisions[0], x: 2.5, y: -1 }; args = ['existing-box', { x: 2.5, y: -1 }, 'Move tile collision']; }
  if (action === 'Collision properties') { name = 'collisionProperties'; next.collisions[0].properties = JSON.parse('{"enabled":false,"numericText":"00123","__proto__":"own"}'); args = [next.collisions[0].properties, 'set']; }
  if (action === 'Collision add') { name = 'addCollision'; next.collisions.push({ id: 'collision_new', type: 'rectangle', x: 0, y: 0, width: 16, height: 16, properties: {} }); }
  if (action === 'Collision delete') { name = 'deleteCollision'; next.collisions = []; args = ['existing-box']; }
  return { name, args, next };
}

describe('native atlas tile metadata edits avoid unrelated atlas metadata', () => {
  for (const action of actions) it.each([false, true])(`${action} large=%s retains addressed fields, animation/artwork and exact history`, async large => {
    const f = atlasAnimationFixture(large); f.tileset.tiles[0].properties[TILE_VARIANT_GROUP_PROPERTY] = 'old'; f.tileset.tiles[0].collisions = [{ id: 'existing-box', type: 'rectangle', x: 1.25, y: 2, width: 4, height: 5, properties: { old: true } }]; const before = structuredClone(f.tileset); const next = edit(before.tiles[0], action); const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-metadata-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; let bytes = 0; let calls = 0; let pending: Promise<boolean> | undefined;
    try {
      service.addDocument(f.document); const apply = (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { calls++; expect(documentId).toBe(f.document.id); expect(revision).toBe(f.document.revision); const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }; bytes = Buffer.byteLength(JSON.stringify(transaction)); pending = service.apply(transaction).then(result => { reply = result; return result.status === 'committed'; }); return pending; };
      // Capacity-only structural wrapper; actual completion lifetime is covered by the separate metadata-completion checks.
      const context: Record<string, unknown> = { document: f.document, tileset: f.tileset, selectedTile: f.tileset.tiles[0], selectedCollision: f.tileset.tiles[0].collisions[0], selectedCollisionIds: ['existing-box'], effectiveSelectedTileId: 0, imageCollection: false, structuredClone, apply, tilesetTileMetadataReplacementOperation, TILE_VARIANT_GROUP_PROPERTY, collisionType: 'rectangle', selectedSource: undefined, createId: (prefix: string) => `${prefix}_new`, setSelectedCollisionIds: vi.fn(), tilesetActionLifetime: { current: { pending: false } }, prepareCollisionDeletionFocus: () => undefined, runTilesetAction: (commit: () => Promise<boolean>) => commit() }; for (const name of ['replace', 'updateTile', 'deleteCollisionAction']) context[name] = callback(name, context); await callback(next.name, context)(...next.args); await pending; expect(reply?.status, `${bytes} bytes: ${reply?.message}`).toBe('committed'); expect(calls).toBe(1); if (large) expect(bytes).toBeLessThan(2000);
      const changed = atlasOf(service.getDocument(f.document.id)); expect(changed).toEqual({ ...before, tiles: { ...before.tiles, 0: next.next }, revision: changed.revision, updatedAt: changed.updatedAt }); expect((await service.undo(f.document.id)).status).toBe('committed'); const undone = atlasOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...before, revision: undone.revision, updatedAt: undone.updatedAt }); expect((await service.redo(f.document.id)).status).toBe('committed'); const redone = atlasOf(service.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); const current = service.getDocument(f.document.id)!; if (current.kind !== 'pixel') throw new Error('Missing pixel document'); for (const asset of [f.source, f.unrelated]) expect(current.pixelAssets[asset.id]).toEqual(asset); expect(f.tileset).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
