import { tilesetWangReplacementOperation } from '../../src/common/tileset-wang-replacement';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, nowIso, type CanvasOperation, type CanvasTransaction, type WangSet } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import type { ApplyTransactionResponse } from '../../src/common/contracts';
import { upsertWangSet, deleteWangSet, upsertWangColor, deleteWangColor, assignWangTile } from '../../src/common/wang-authoring';
import { withWangSignatureSlot } from '../../src/renderer/wang-signature';
import { atlasOf } from '../support/atlas-animation-fixture';
import { atlasWangFixture } from '../support/atlas-wang-fixture';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['replace', 'replaceWang', 'addTerrain', 'addWangColor', 'updateWangSet', 'updateWangColor', 'assignWangSlot', 'deleteWangColorAction'].includes(node.name.getText(parsed))) expressions[node.name.getText(parsed)] = node.initializer!.getText(parsed);
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) for (const attribute of node.attributes.properties) {
    if (!ts.isJsxAttribute(attribute) || !attribute.initializer || !ts.isJsxExpression(attribute.initializer) || !attribute.initializer.expression) continue;
    if (attribute.name.getText(parsed) === 'onDeleteColor') expressions.deleteColor = attribute.initializer.expression.getText(parsed);
    if (node.tagName.getText(parsed) === 'button' && node.getText(parsed).includes('Delete Wang terrain set') && attribute.name.getText(parsed) === 'onClick') expressions.deleteTerrain = attribute.initializer.expression.getText(parsed);
  }
  ts.forEachChild(node, visit);
};
visit(parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!);
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => unknown {
  if (!expressions[name]) throw new Error(`Missing production Wang callback ${name}`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expressions[name]};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
const actions = ['Add terrain', 'Rename terrain', 'Change mode', 'Add color', 'Rename color', 'Color value', 'Color probability', 'Delete color', 'Assign slot', 'Delete terrain'] as const;
function edit(f: ReturnType<typeof atlasWangFixture>, action: typeof actions[number]) {
  const sets = structuredClone(f.tileset.wangSets); let name = ''; let args: unknown[] = [];
  if (action === 'Add terrain') { name = 'addTerrain'; sets.push({ id: 'wang_new', name: 'Terrain 3', type: 'mixed', colors: [{ id: 1, name: 'Terrain 3', color: f.document.palette[Math.min(6, f.document.palette.length - 1)]?.color ?? '#ff6b7a', tileId: 0, probability: 1 }], tiles: [{ tileId: 0, wangId: [1, 1, 1, 1, 1, 1, 1, 1] }] }); }
  if (action === 'Rename terrain') { name = 'updateWangSet'; sets[0].name = 'Meadow'; args = [sets[0], 'Rename Wang set']; }
  if (action === 'Change mode') { name = 'updateWangSet'; sets[0].type = 'corner'; args = [sets[0], 'Change Wang set mode']; }
  if (action === 'Add color') { name = 'addWangColor'; sets[0].colors.push({ id: 2, name: 'Terrain 2', color: f.document.palette[Math.min(5, f.document.palette.length - 1)]?.color ?? '#ff6b7a', tileId: 0, probability: 1 }); }
  if (action === 'Rename color' || action === 'Color value' || action === 'Color probability') { name = 'updateWangColor'; const patch = action === 'Rename color' ? { name: 'Moss' } : action === 'Color value' ? { color: '#22446680' } : { probability: 0.25 }; Object.assign(sets[0].colors[0], patch); args = [0, patch, action]; }
  if (action === 'Delete color') { name = 'deleteColor'; args = [1]; sets[0].colors.shift(); sets[0].tiles.shift(); }
  if (action === 'Assign slot') { name = 'assignWangSlot'; args = [0, 3]; sets[0].tiles[0].wangId[0] = 3; }
  if (action === 'Delete terrain') { name = 'deleteTerrain'; sets.shift(); }
  return { name, args, sets: sets as WangSet[] };
}

describe('native atlas Wang edits avoid unrelated atlas metadata', () => {
  for (const action of actions) it.each([false, true])(`${action} large=%s preserves terrain/artwork and exact history`, async large => {
    const f = atlasWangFixture(large); const before = structuredClone(f.tileset); const next = edit(f, action); const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-wang-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); let reply: ApplyTransactionResponse | undefined; let bytes = 0; let calls = 0; let pending: Promise<boolean> | undefined;
    try {
      service.addDocument(f.document);
      const apply = (label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => { calls++; expect(documentId).toBe(f.document.id); expect(revision).toBe(f.document.revision); const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations }; bytes = Buffer.byteLength(JSON.stringify(transaction)); pending = service.apply(transaction).then(result => { reply = result; return result.status === 'committed'; }); return pending; };
      // Capacity-only structural wrapper; actual lifetime ownership keeps its separate completion evidence.
      const context: Record<string, unknown> = { document: f.document, tileset: f.tileset, activeWangSet: f.tileset.wangSets[0], activeTileWangId: f.tileset.wangSets[0].tiles[0].wangId, effectiveSelectedTileId: 0, imageCollection: false, structuredClone, apply, tilesetWangReplacementOperation, upsertWangSet, deleteWangSet, upsertWangColor, deleteWangColor, assignWangTile, withWangSignatureSlot, createId: (prefix: string) => `${prefix}_new`, notify: vi.fn(), setSelectedWangSetId: vi.fn(), tilesetActionLifetime: { current: { pending: false } }, prepareWangColorDeletionFocus: () => undefined, runTilesetAction: (commit: () => Promise<boolean>) => commit() };
      for (const name of ['replace', 'replaceWang', 'updateWangSet', 'deleteWangColorAction']) context[name] = callback(name, context);
      await callback(next.name, context)(...next.args); await pending; expect(reply?.status, `${bytes} bytes: ${reply?.message}`).toBe('committed'); expect(calls).toBe(1); if (large) expect(bytes).toBeLessThan(2000);
      const changed = atlasOf(service.getDocument(f.document.id)); expect(changed).toEqual({ ...before, wangSets: next.sets, revision: changed.revision, updatedAt: changed.updatedAt }); expect((await service.undo(f.document.id)).status).toBe('committed'); const undone = atlasOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...before, revision: undone.revision, updatedAt: undone.updatedAt }); expect((await service.redo(f.document.id)).status).toBe('committed'); const redone = atlasOf(service.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); const current = service.getDocument(f.document.id)!; if (current.kind !== 'pixel') throw new Error('Missing pixel document'); for (const asset of [f.source, f.unrelated]) expect(current.pixelAssets[asset.id]).toEqual(asset); expect(f.tileset).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
