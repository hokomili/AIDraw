import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, applyTransaction, createId, createIllustrationDocument, nowIso, type CanvasTransaction, type IllustrationDocument, type ShapeObject } from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const components = ['IllustrationLayers', 'ObjectInspector', 'ArtboardInspector'] as const;
function callback(component: string, name: string, context: Record<string, unknown>) {
  const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === component)!; let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function snapshot(document: IllustrationDocument): WorkspaceSnapshot { return { workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document, documents: [], jobs: [], canUndo: false, canRedo: false, agentHistories: [], checkpoints: [], mcp: { running: true, sessions: [] } }; }
function fixture(component: typeof components[number]) {
  const document = createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const time = nowIso();
  const object: ShapeObject = { id: 'shape', type: 'shape', shape: 'rectangle', cornerRadius: 0, name: 'Shape', layerId: layer.id, revision: 0, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, width: 4, height: 3, fill: { kind: 'solid', color: '#abcdef' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  let live = structuredClone(document); let inverse!: CanvasTransaction;
  const request = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (transaction) => { try { const result = applyTransaction(live, transaction); live = result.document as IllustrationDocument; inverse = result.inverse; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Source changed' }; } });
  vi.stubGlobal('window', { aidraw: { applyTransaction: request }, setTimeout: vi.fn() }); useEditorStore.setState({ snapshot: snapshot(live) });
  const context: Record<string, unknown> = { document, applyTransaction: useEditorStore.getState().apply, useEditorStore: (select: (state: unknown) => unknown) => select(useEditorStore.getState()), snapSettings: document.snapSettings };
  context.apply = callback(component, 'apply', context);
  const run = () => component === 'ArtboardInspector' ? callback(component, 'replaceSnapping', context)({ grid: true }) : callback(component, 'replace', context)({ ...(component === 'IllustrationLayers' ? layer : object), name: 'Edited' }, 'Rename');
  return { document, request, run, current: () => live, inverse: () => inverse, setLive(next: IllustrationDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
}
afterEach(() => vi.unstubAllGlobals());
describe('illustration inspector source ownership', () => {
  it.each(components)('%s cannot edit a different document with cloned IDs', async (component) => {
    const f = fixture(component); const other = structuredClone(f.document); other.id = 'other'; f.setLive(other); await f.run(); expect(f.request).not.toHaveBeenCalled(); expect(f.current()).toEqual(other);
  });
  it.each(components)('%s refuses an old plan after a document-level change', async (component) => {
    const f = fixture(component); const changed = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Newer document', operations: [{ kind: 'document.rename', name: 'Newer' }] }).document as IllustrationDocument;
    f.setLive(changed); await f.run(); expect(f.current()).toEqual(changed);
  });
  it.each(components)('%s retains a valid authored edit and exact Undo', async (component) => {
    const f = fixture(component); await f.run(); expect(f.request).toHaveBeenCalledOnce(); expect(f.current().revision).toBe(1); expect(f.request.mock.calls[0][0].expectedDocumentRevision).toBe(0);
    const restored = applyTransaction(f.current(), f.inverse()).document as IllustrationDocument;
    for (const collection of ['objects', 'layers'] as const) {
      expect(Object.keys(restored[collection])).toEqual(Object.keys(f.document[collection]));
      for (const [id, entry] of Object.entries(restored[collection])) expect(entry).toEqual({ ...f.document[collection][id], revision: entry.revision, updatedAt: entry.updatedAt });
    }
    expect(restored.snapSettings).toEqual(f.document.snapSettings);
  });
});
