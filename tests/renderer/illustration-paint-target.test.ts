import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, BUILT_IN_RASTER_BRUSH_PRESETS, createId, createIllustrationDocument, HUMAN_ACTOR, nowIso, rasterBrushDynamics, resolveRasterBrushPreset, type CanvasOperation, type GroupLayer, type PaintLayer } from '@aidraw/core';
import { resolveIllustrationPaintLayer } from '../../src/renderer/canvas/illustration-paint-target';

function fixture() {
  const document = createIllustrationDocument('Selected paint target');
  const first = Object.values(document.layers).find((layer): layer is PaintLayer => layer.type === 'paint')!;
  const selected: PaintLayer = { ...structuredClone(first), id: 'selected-paint', name: 'Selected paint' };
  document.layers[selected.id] = selected; document.layerIds.push(selected.id);
  return { document, first, selected };
}

const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (event: unknown) => Promise<void> {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error('Missing handler ' + name);
  const code = ts.transpileModule('const value = (' + expression + ');', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  if (name === 'onPointerDown' || name === 'finishGesture') {
    const canvasRef: { current: unknown } = { current: undefined };
    const currentStore = context.useEditorStore as { getState: () => Record<string, unknown> };
    const pointerContext = {
      ...context, canvasRef, mountedRef: { current: true },
      useEditorStore: { getState: () => ({ ...currentStore.getState(), selectedTool: context.tool, selectedEntityIds: context.selectedIds }) },
    };
    const callback = runInNewContext('(() => { ' + code + '; return value; })()', pointerContext);
    return (event: unknown) => {
      canvasRef.current = (event as { currentTarget: unknown }).currentTarget;
      return callback(event);
    };
  }
  return runInNewContext('(() => { ' + code + '; return value; })()', context);
}

describe('illustration paint target and captured native-handler intent (source, not native dispatch)', () => {
  it('honors selected paint layers and refuses explicit wrong-kind, missing, ambiguous or protected targets', () => {
    const { document, first, selected } = fixture();
    expect(resolveIllustrationPaintLayer(document, [])).toBe(first);
    expect(resolveIllustrationPaintLayer(document, [selected.id])).toBe(selected);
    expect(resolveIllustrationPaintLayer(document, [first.id, selected.id])).toBeUndefined();
    expect(resolveIllustrationPaintLayer(document, ['missing'])).toBeUndefined();
    const vector = Object.values(document.layers).find((layer) => layer.type === 'vector')!;
    expect(resolveIllustrationPaintLayer(document, [vector.id])).toBeUndefined();
    const group: GroupLayer = { ...selected, type: 'group', id: 'parent', childIds: [selected.id] };
    selected.parentId = group.id; document.layers[group.id] = group;
    document.layerIds = document.layerIds.filter((id) => id !== selected.id); document.layerIds.push(group.id);
    expect(resolveIllustrationPaintLayer(document, [group.id])).toBeUndefined();
    for (const key of ['locked', 'visible'] as const) {
      group[key] = key === 'locked';
      expect(resolveIllustrationPaintLayer(document, [selected.id])).toBeUndefined();
      group[key] = key !== 'locked';
    }
    expect(resolveIllustrationPaintLayer(document, [selected.id])).toBe(selected);
    group.childIds = [];
    expect(resolveIllustrationPaintLayer(document, [selected.id])).toBeUndefined();
  });

  it.each(['brush', 'eraser'])('keeps %s admission, commit and reducer history on the selected layer', async (tool) => {
    const { document, first, selected } = fixture();
    const gestureRef: { current: unknown } = { current: undefined };
    const apply = vi.fn(async () => true);
    const context: Record<string, unknown> = {
      tool, document, selectedIds: [selected.id], color: '#ab1234', brushSize: 80, brushPreset: 'hard-round', opacity: 1,
      gestureRef, setGesture: (value: unknown) => { gestureRef.current = value; }, onPointerMove: () => undefined,
      toWorld: () => ({ x: 20, y: 30, pressure: 0.5, time: 0 }), apply,
      useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) },
      resolveIllustrationPaintLayer, resolveRasterBrushPreset, rasterBrushDynamics, BUILT_IN_RASTER_BRUSH_PRESETS, createId, HUMAN_ACTOR,
    };
    const target = { focus: () => undefined, setPointerCapture: () => undefined, hasPointerCapture: () => true, releasePointerCapture: () => undefined };
    const event = { button: 0, buttons: 1, pointerId: 1, currentTarget: target };
    await handler('onPointerDown', context)(event);
    expect(gestureRef.current).toMatchObject({ paintTarget: { layerId: selected.id, layerRevision: 0, documentRevision: 0 } });
    context.selectedIds = [first.id];
    await handler('finishGesture', context)(event);
    expect(apply).toHaveBeenCalledTimes(1);
    const [label, operations, revision] = apply.mock.calls[0] as unknown as [string, CanvasOperation[], number];
    expect(operations).toEqual([expect.objectContaining({ kind: 'illustration.paint.stroke', layerId: selected.id, expectedRevision: 0 })]);
    expect(revision).toBe(0);
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, expectedDocumentRevision: revision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), playback: { mode: 'instant', speed: 1 }, operations });
    expect(result.document.kind).toBe('illustration'); if (result.document.kind !== 'illustration') throw new Error('Expected illustration');
    expect((result.document.layers[selected.id] as PaintLayer).strokes).toHaveLength(1);
    expect(result.document.layers[first.id]).toEqual(first);
    const undo = applyTransaction(result.document, result.inverse);
    expect(undo.document.kind).toBe('illustration'); if (undo.document.kind !== 'illustration') throw new Error('Expected illustration');
    expect((undo.document.layers[selected.id] as PaintLayer).strokes).toEqual([]);
  });

  it.each(['lock', 'hide', 'remove', 'revision'])('refuses a captured gesture after %s without redirecting it', async (change) => {
    const { document, first, selected } = fixture();
    const apply = vi.fn(); const gestureRef = { current: { kind: 'stroke', points: [{ x: 1, y: 2 }], paintTarget: { layerId: selected.id, layerRevision: 0, documentRevision: 0 } } };
    if (change === 'lock') selected.locked = true;
    if (change === 'hide') selected.visible = false;
    if (change === 'remove') delete document.layers[selected.id];
    if (change === 'revision') document.revision += 1;
    await handler('finishGesture', { tool: 'brush', document, gestureRef, setGesture: () => undefined, onPointerMove: () => undefined, apply, resolveIllustrationPaintLayer, useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) } })({ currentTarget: { hasPointerCapture: () => false } });
    expect(apply).not.toHaveBeenCalled(); expect(first.strokes).toEqual([]);
  });
});
