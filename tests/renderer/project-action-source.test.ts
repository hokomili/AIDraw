import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createIllustrationDocument, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, nextTilesetFirstGid, nowIso, type AIDrawDocument, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { createSelectedPixelLayer } from '../../src/renderer/pixel-layer-creation';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES } from '../../src/common/workspace-layout';
import { packPixelLinks } from '../../src/common/pixel-links';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function evaluate(code: string, context: Record<string, unknown>) {
  return runInNewContext(`(() => { ${ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function callback(component: string, name: string, context: Record<string, unknown>) {
  const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === component)!;
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed);
    if (name === 'selectAsset' && ts.isArrowFunction(node) && node.getText(parsed).includes('"Select project asset"')) expression = node.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(panel);
  expect(expression).not.toBe('');
  return evaluate(`const action = ${expression}`, context);
}
function snapshot(document: AIDrawDocument): WorkspaceSnapshot {
  return { workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document, documents: [], jobs: [], canUndo: false, canRedo: false, agentHistories: [], checkpoints: [], mcp: { running: true, sessions: [] } };
}
function fixture(illustration = false) {
  const document = illustration ? createIllustrationDocument() : createPixelDocument('project');
  if (document.kind === 'pixel') {
    const extra = createPixelSprite('Other'); document.assetIds.push(extra.id); document.pixelAssets[extra.id] = extra;
  }
  let live = structuredClone(document); let result: ReturnType<typeof applyTransaction> | undefined;
  const requests = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (request) => {
    try { result = applyTransaction(live, request); live = result.document; return { status: 'committed' }; }
    catch { return { status: 'conflict', message: 'Source changed' }; }
  });
  vi.stubGlobal('window', { aidraw: { applyTransaction: requests }, setTimeout: vi.fn() });
  useEditorStore.setState({ snapshot: snapshot(live), rightPanel: 'layers', workspaceLayoutPreferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES });
  const context: Record<string, unknown> = { document, applyTransaction: useEditorStore.getState().apply, useEditorStore: (selector: (state: unknown) => unknown) => selector(useEditorStore.getState()), structuredClone, createPixelSprite, createPixelTileset, createPixelTilemap, nextTilesetFirstGid, packPixelLinks, createId, nowIso, HUMAN_ACTOR, notify: vi.fn() };
  context.linkLifetime = { current: { pending: false } };
  if (document.kind === 'pixel') { context.assets = document.assetIds.map((id) => document.pixelAssets[id]); context.asset = document.pixelAssets[document.assetIds.at(-1)!]; }
  const layerFactory = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'newIllustrationLayer')!;
  context.newIllustrationLayer = evaluate(`${layerFactory.getText(parsed)}; const action = newIllustrationLayer`, context);
  const action = (name: string) => {
    if (name === 'addPixelLayer') {
      if (document.kind !== 'pixel') throw new Error('Expected pixel document');
      const asset = document.pixelAssets[document.activeAssetId]; if (asset.type === 'tileset') throw new Error('Expected layers');
      return createSelectedPixelLayer(useEditorStore, { mounted: true, pending: false }, document, asset, asset.type === 'sprite' ? 'pixel' : 'tile');
    }
    const component = name === 'addPixelLayer' || name === 'addIllustrationLayer' ? 'RightSidebar' : 'AssetsPanel';
    context.apply = callback(component, 'apply', context);
    return callback(component, name, context)(name === 'selectAsset' && document.kind === 'pixel' ? document.assetIds.at(-1)! : 'vector');
  };
  return { document, requests, action, current: () => live, inverse: () => result!.inverse, setLive(next: AIDrawDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
}
afterEach(() => vi.unstubAllGlobals());

describe('project action source ownership', () => {
  it.each(['addSprite', 'addTileset', 'addMap', 'selectAsset', 'packProject', 'addPixelLayer', 'addIllustrationLayer'])('%s cannot edit another document with cloned entity IDs', async (name) => {
    const f = fixture(name === 'addIllustrationLayer'); const other = structuredClone(f.document); other.id = 'other-document'; f.setLive(other);
    await f.action(name); expect(f.requests).not.toHaveBeenCalled(); expect(f.current()).toEqual(other);
  });
  it.each(['addTileset', 'addMap', 'addPixelLayer'])('%s refuses outdated planning after another canonical edit', async (name) => {
    const f = fixture(); const tx: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Newer edit', operations: [{ kind: 'document.rename', name: 'Newer project' }] };
    const changed = applyTransaction(f.document, tx).document; f.setLive(changed);
    await f.action(name); expect(f.current()).toEqual(changed);
  });
  it.each(['addSprite', 'addTileset', 'addMap', 'selectAsset', 'addPixelLayer', 'addIllustrationLayer'])('%s still commits with an exact inverse', async (name) => {
    const f = fixture(name === 'addIllustrationLayer'); await f.action(name);
    expect(f.requests).toHaveBeenCalledOnce(); expect(f.requests.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision);
    expect(f.current().revision).toBe(f.document.revision + 1);
    const restored = applyTransaction(f.current(), f.inverse()).document;
    if (restored.kind === 'pixel' && f.document.kind === 'pixel') {
      expect(restored.assetIds).toEqual(f.document.assetIds); expect(restored.activeAssetId).toBe(f.document.activeAssetId);
      for (const id of restored.assetIds) {
        expect(restored.pixelAssets[id]).toEqual({ ...f.document.pixelAssets[id], revision: restored.pixelAssets[id].revision, updatedAt: restored.pixelAssets[id].updatedAt });
      }
    } else if (restored.kind === 'illustration' && f.document.kind === 'illustration') {
      expect(restored.layerIds).toEqual(f.document.layerIds); expect(restored.layers).toEqual(f.document.layers);
    } else throw new Error('Document kind changed');
  });
  it('does not add a layer to the formerly active sprite', async () => {
    const f = fixture(); const document = f.document as PixelDocument;
    const changed = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Select other sprite', operations: [{ kind: 'pixel.active-asset.set', assetId: document.assetIds.at(-1)! }] }).document;
    f.setLive(changed); await f.action('addPixelLayer'); expect(f.current()).toEqual(changed);
  });
});
