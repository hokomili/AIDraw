import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasTransactionSchema, HUMAN_ACTOR, IDENTITY_TRANSFORM, applyTransaction, createId, createIllustrationDocument, generatedEntityName, illustrationKeyframesForObject, nowIso, type CanvasTransaction, type IllustrationDocument, type IllustrationKeyframe, type ShapeObject } from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';

const source = readFileSync(new URL('../../src/renderer/components/IllustrationAnimationPanel.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('IllustrationAnimationPanel.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function action(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  expect(expression).not.toBe('');
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
function snapshot(document: IllustrationDocument): WorkspaceSnapshot { return { workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document, documents: [], jobs: [], canUndo: false, canRedo: false, agentHistories: [], checkpoints: [], mcp: { running: true, sessions: [] } }; }
function fixture(route: string) {
  const document = createIllustrationDocument('Animation'); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const timestamp = nowIso();
  const object: ShapeObject = { id: 'shape', type: 'shape', shape: 'rectangle', cornerRadius: 0, name: 'Shape', layerId: layer.id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM, x: 64 }, width: 4, height: 3, fill: { kind: 'solid', color: '#abcdef' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  const keyframe: IllustrationKeyframe = { id: 'keyframe', revision: 0, name: 'Pose', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, objectId: object.id, timeMs: 250, transform: { ...IDENTITY_TRANSFORM }, opacity: 1, visible: true, easing: 'linear' };
  if (route === 'deleteAtPlayhead') { document.animation.keyframeIds = [keyframe.id]; document.animation.keyframes[keyframe.id] = keyframe; }
  let live = structuredClone(document); let inverse!: CanvasTransaction;
  const request = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (transaction) => {
    try { const result = applyTransaction(live, CanvasTransactionSchema.parse(transaction)); live = result.document as IllustrationDocument; inverse = result.inverse; return { status: 'committed' }; }
    catch { return { status: 'conflict', message: 'Source changed' }; }
  });
  vi.stubGlobal('window', { aidraw: { applyTransaction: request }, setTimeout: vi.fn() }); useEditorStore.setState({ snapshot: snapshot(live), selectedEntityId: object.id, selectedEntityIds: [object.id] });
  const mounted = { current: true };
  const sourceCurrent = action('sourceCurrent', { document, mounted, useEditorStore, useCallback: (callback: () => boolean) => callback });
  const context = { sourceCurrent, document, apply: useEditorStore.getState().apply, selectedObjects: [object], timeMs: 250, keyframesAtPlayhead: route === 'deleteAtPlayhead' ? [keyframe] : [], easing: 'linear', nowIso, createId, HUMAN_ACTOR, generatedEntityName, illustrationKeyframesForObject, structuredClone, animationTimeLabel: () => '0.25s' };
  return { document, request, run: () => action(route, context)(route === 'changeSettings' ? { durationMs: 3000 } : undefined), current: () => live, inverse: () => inverse, setLive(next: IllustrationDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
}
afterEach(() => vi.unstubAllGlobals());
const routes = ['changeSettings', 'captureKeyframes', 'deleteAtPlayhead'];
describe('illustration animation source ownership', () => {
  it.each(routes)('%s cannot dispatch into a different document with cloned object/keyframe IDs', async (route) => {
    const f = fixture(route); const other = structuredClone(f.document); other.id = 'other-document'; f.setLive(other);
    await f.run(); expect(f.request).not.toHaveBeenCalled(); expect(f.current()).toEqual(other);
  });

  it.each(routes)('%s refuses its stale plan after a canonical document change', async (route) => {
    const f = fixture(route); const changed = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Newer source', operations: [{ kind: 'document.rename', name: 'Newer' }] }).document as IllustrationDocument;
    f.setLive(changed); await f.run(); expect(f.current()).toEqual(changed);
  });

  it.each(routes)('%s retains its canonical result and exact animation Undo', async (route) => {
    const f = fixture(route); await f.run(); expect(f.request).toHaveBeenCalledOnce();
    expect(f.request.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision); expect(f.current().revision).toBe(f.document.revision + 1);
    if (route === 'changeSettings') expect(f.current().animation.durationMs).toBe(3000);
    else if (route === 'captureKeyframes') expect(Object.values(f.current().animation.keyframes)[0]).toMatchObject({ timeMs: 250, objectId: 'shape', transform: { x: 64 } });
    else expect(f.current().animation.keyframeIds).toEqual([]);
    const restored = applyTransaction(f.current(), f.inverse()).document as IllustrationDocument;
    expect(restored.animation).toEqual(f.document.animation); expect(restored.objects).toEqual(f.document.objects);
  });
});
