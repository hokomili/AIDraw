import { readFileSync } from 'node:fs';
import { runInNewContext as runBoundContext } from 'node:vm';
import ts from 'typescript';
import * as core from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { snapObjectTransform } from '@common/snapping';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';

const transformSubject = process.env.AIDRAW_SELECTION_TRANSFORM_SUBJECT ?? 'final';
const transformFinalSubject = transformSubject === 'final';
// This naming/core-Undo fixture supplies a controlled host, not native input admission.
function runInNewContext(code: string, original: Record<string, any>): any {
  const animation = original.useEditorStore.getState().canvasAnimation;
  const selection = original.selectedObjects.map((object: core.IllustrationObject) => object.id);
  const state = { snapshot: { activeDocument: original.document }, selectedTool: 'select', selectedEntityIds: selection, canvasAnimation: animation };
  const context: Record<string, any> = { ...original, tool: 'select', sourceCurrent: () => true, nodeRenderTimeMs: animation?.illustrationTimeMs,
    mountedRef: { current: true }, canvasRef: { current: undefined }, transformEditSourceRef: { current: undefined },
    createIllustrationSelectionEligibility, fixtureTransformBindings: {},
    useEditorStore: { getState: () => state, subscribe: () => () => undefined } };
  const callback = runBoundContext(code, context);
  return (event: any) => {
    context.canvasRef.current = event.currentTarget;
    const capture = context.fixtureTransformBindings.captureTransformEditSource;
    if (capture && context.gestureRef.current?.kind === 'move') {
      context.gestureRef.current.transformEditSource = capture(context.document, selection, context.gestureRef.current.originalObjects, event.currentTarget);
    }
    return callback(event);
  };
}


function extract(path: string, names: string[]) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const parts: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && names.includes(node.name.getText(parsed))) parts.push(`const ${node.getText(parsed)};`);
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? '')) parts.push(node.getText(parsed));
    ts.forEachChild(node, visit);
  }
  visit(parsed); expect(parts).toHaveLength(names.length);
  if (names.includes('captureTransformEditSource')) parts.push('Object.assign(fixtureTransformBindings, { captureTransformEditSource });');
  return ts.transpileModule(parts.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
const timeFormat = extract('../../src/common/animation-time-label.ts', ['animationTimeLabel']).replace('export ', '');
const panel = timeFormat + extract('../../src/renderer/components/IllustrationAnimationPanel.tsx', ['captureKeyframes']);
const canvas = timeFormat + extract('../../src/renderer/canvas/IllustrationCanvas.tsx', ['finishGesture', 'transformedGestureObjects', ...(transformFinalSubject ? ['retireTransformEditSource', 'currentTransformEditDocument', 'captureTransformEditSource'] : [])]);
const names = [
  { label: 'maximum ASCII', name: 'A'.repeat(200) },
  { label: 'maximum Unicode', name: '🎨'.repeat(100) },
  { label: 'offset Unicode', name: `A${'🎨'.repeat(99)}Z` },
  { label: 'ordinary control', name: 'Shape' },
];

function fixture(name: string, existing: boolean) {
  const document = core.createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!;
  document.snapSettings.tolerance = 0;
  const timestamp = core.nowIso();
  const object: core.ShapeObject = { id: 'shape', type: 'shape', shape: 'rectangle', cornerRadius: 0, name, layerId: layer.id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: core.HUMAN_ACTOR.id, visible: true, locked: false, opacity: 0.75, blendMode: 'normal', transform: { ...core.IDENTITY_TRANSFORM, x: 40, y: 60 }, width: 12, height: 18, fill: { kind: 'solid', color: '#abcdef' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  const old: core.IllustrationKeyframe = { id: 'old-keyframe', revision: 0, name: 'Earlier pose', createdAt: timestamp, updatedAt: timestamp, createdBy: core.HUMAN_ACTOR.id, objectId: object.id, timeMs: 250, transform: { ...core.IDENTITY_TRANSFORM, x: 1 }, opacity: 1, visible: false, easing: 'linear' };
  if (existing) { document.animation.keyframeIds.push(old.id); document.animation.keyframes[old.id] = old; }
  core.migrateDocument(structuredClone(document));
  return { document, object, old };
}

describe.each(['capture', 'drag'])('generated illustration keyframe names during %s', (route) => {
  it.each(names.flatMap((entry) => [false, true].map((existing) => ({ ...entry, existing }))))('$label (existing keyframe: $existing)', async ({ name, existing }) => {
    const f = fixture(name, existing); const before = structuredClone(f.document); let result: core.IllustrationDocument | undefined;
    const apply = vi.fn(async (label: string, operations: core.CanvasOperation[]) => {
      const transaction = core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId: f.document.id, actor: core.HUMAN_ACTOR, label, createdAt: core.nowIso(), operations });
      const applied = core.applyTransaction(f.document, transaction); result = applied.document as core.IllustrationDocument;
      core.migrateDocument(structuredClone(result));
      const restored = core.applyTransaction(result, core.CanvasTransactionSchema.parse(applied.inverse)).document as core.IllustrationDocument;
      core.migrateDocument(structuredClone(restored));
      expect(restored.objects).toEqual(before.objects); expect(restored.animation.keyframeIds).toEqual(before.animation.keyframeIds);
      if (existing) expect(restored.animation.keyframes[f.old.id]).toEqual({ ...f.old, revision: restored.animation.keyframes[f.old.id].revision, updatedAt: restored.animation.keyframes[f.old.id].updatedAt });
      else expect(restored.animation.keyframes).toEqual({});
      return true;
    });
    const releaseHumanLock = vi.fn(); const releasePointerCapture = vi.fn();
    const gestureRef = { current: { kind: 'move', originalObjects: [f.object], start: { x: 0, y: 0 }, end: { x: 12, y: 17 }, lockPromise: Promise.resolve({ acquired: true, lockId: 'pose-lock' }) } as unknown };
    const context = { ...core, structuredClone, document: f.document, apply, selectedObjects: [f.object], timeMs: 250, keyframesAtPlayhead: existing ? [f.old] : [], easing: 'linear',
      snapObjectTransform, onPointerMove: vi.fn(), gestureRef, setGesture: (value: unknown) => { gestureRef.current = value; },
      useEditorStore: { getState: () => ({ canvasAnimation: { illustrationTimeMs: 250 } }) }, window: { aidraw: { releaseHumanLock } },
    };
    const callback = runInNewContext(`(() => { ${route === 'capture' ? panel : canvas}; return ${route === 'capture' ? 'captureKeyframes' : 'finishGesture'}; })()`, context);
    await callback({ pointerId: 7, currentTarget: { hasPointerCapture: () => true, releasePointerCapture } });
    expect(apply).toHaveBeenCalledOnce(); expect(result).toBeDefined(); expect(f.document).toEqual(before);
    const pose = Object.values(result!.animation.keyframes)[0];
    expect(pose.name.length).toBeLessThanOrEqual(200); expect(pose.name.endsWith(' · 0.25s')).toBe(true); expect(Buffer.from(pose.name).toString('utf8')).toBe(pose.name);
    expect(pose).toMatchObject({ objectId: f.object.id, timeMs: 250, transform: { ...f.object.transform, x: route === 'drag' ? 52 : 40, y: route === 'drag' ? 77 : 60 }, opacity: f.object.opacity, visible: f.object.visible });
    expect(result!.objects).toEqual(before.objects); expect(result!.animation.keyframeIds).toHaveLength(1);
    if (existing) expect(pose.id).toBe(f.old.id);
    if (name === 'Shape') expect(pose.name).toBe('Shape · 0.25s');
    if (route === 'drag') { expect(releaseHumanLock).toHaveBeenCalledExactlyOnceWith('pose-lock'); expect(releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7); }
  });
});
