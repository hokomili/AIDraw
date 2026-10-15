import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, createIllustrationDocument, type GroupLayer, type GroupObject, type IllustrationLayer, type IllustrationObject, type ShapeObject, type VectorLayer } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { combineSelection, type LassoPoint, type SelectionCombination } from '../../src/common/lasso';
import { lassoSelectsIllustrationObjects } from '../../src/common/illustration-lasso';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';

const subject = process.env.AIDRAW_LASSO_SCENE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted lasso-scene subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const branches: ts.Block[] = [];
const locate = (node: ts.Node) => {
  if (ts.isIfStatement(node) && node.expression.getText(tree) === "gesture.kind === 'lasso'" && ts.isBlock(node.thenStatement) && node.thenStatement.getText(tree).includes("await import('../../common/illustration-lasso')")) branches.push(node.thenStatement);
  ts.forEachChild(node, locate);
};
locate(tree);
if (branches.length !== 1) throw new Error('One actual illustration lasso completion branch is required.');
const statements = branches[0].statements.map(node => node.getFullText(tree));
const moduleIndex = statements.findIndex(text => text.includes("await import('../../common/illustration-lasso')"));
if (moduleIndex < 0) throw new Error('The actual deferred geometry binding is required.');
const postImportBody = statements.filter((text, index) => index !== moduleIndex).join('');
const programme = ts.transpileModule('async function completeLasso() {' + postImportBody + '\n}\ncompleteLasso;', { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS } }).outputText;
const timestamp = '2026-10-15T00:00:00.000Z';
const noStroke = { paint: { kind: 'none' as const }, width: 0, opacity: 1, lineCap: 'round' as const, lineJoin: 'round' as const, dash: [] };
const base = (id: string, layerId: string) => ({ id, revision: 0, name: id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, layerId, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: structuredClone(IDENTITY_TRANSFORM) });
const ellipse = (id: string, layerId: string): ShapeObject => ({ ...base(id, layerId), type: 'shape', shape: 'ellipse', width: 100, height: 100, fill: { kind: 'solid', color: '#8268dd' }, stroke: noStroke });
function scene() {
  const document = createIllustrationDocument('Scene selection eligibility');
  const layer = Object.values(document.layers).find((item): item is VectorLayer => item.type === 'vector');
  if (!layer) throw new Error('Expected vector layer');
  const child = ellipse('child', layer.id); document.objects = { [child.id]: child }; layer.objectIds = [child.id];
  return { document, layer, child };
}
type Scene = ReturnType<typeof scene>;
function wrapLayer(s: Scene, target: IllustrationLayer = s.layer, id = 'layer-group'): GroupLayer {
  const group: GroupLayer = { id, revision: 0, name: id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, type: 'group', visible: true, locked: false, opacity: 1, blendMode: 'normal', childIds: [target.id] };
  s.document.layers[id] = group; target.parentId = id;
  s.document.layerIds = s.document.layerIds.map(item => item === target.id ? id : item);
  return group;
}
function wrapObject(s: Scene, target: IllustrationObject = s.child, id = 'object-group'): GroupObject {
  const group: GroupObject = { ...base(id, s.layer.id), type: 'group', childIds: [target.id] };
  s.document.objects[id] = group; s.layer.objectIds.push(id); return group;
}
const changedScenes: Array<{ name: string; arrange: (s: Scene) => void }> = [
  { name: 'hidden vector layer', arrange: s => { s.layer.visible = false; } },
  { name: 'locked vector layer', arrange: s => { s.layer.locked = true; } },
  { name: 'hidden layer group', arrange: s => { wrapLayer(s).visible = false; } },
  { name: 'locked layer group', arrange: s => { wrapLayer(s).locked = true; } },
  { name: 'hidden object group', arrange: s => { wrapObject(s).visible = false; } },
  { name: 'locked object group', arrange: s => { wrapObject(s).locked = true; } },
  { name: 'hidden object grandparent', arrange: s => { wrapObject(s, wrapObject(s), 'outer-object-group').visible = false; } },
  { name: 'locked layer grandparent', arrange: s => { wrapLayer(s, wrapLayer(s), 'outer-layer-group').locked = true; } },
  { name: 'detached vector layer', arrange: s => { s.document.layerIds = s.document.layerIds.filter(id => id !== s.layer.id); } },
  { name: 'detached root object', arrange: s => { s.layer.objectIds = []; } },
  { name: 'missing vector layer', arrange: s => { delete s.document.layers[s.layer.id]; } },
  { name: 'missing layer parent', arrange: s => { s.layer.parentId = 'missing'; } },
  { name: 'mislinked layer parent', arrange: s => { wrapLayer(s).childIds = []; } },
  { name: 'ambiguous object parents', arrange: s => { wrapObject(s); wrapObject(s, s.child, 'other-object-group'); } },
  { name: 'cyclic object ancestry', arrange: s => { const inner = wrapObject(s), outer = wrapObject(s, inner, 'outer-object-group'); inner.childIds.push(outer.id); } },
  { name: 'cyclic layer ancestry', arrange: s => { const inner = wrapLayer(s), outer = wrapLayer(s, inner, 'outer-layer-group'); outer.parentId = inner.id; inner.childIds.push(outer.id); } },
  { name: 'cross-layer object parent', arrange: s => { const group = wrapObject(s); group.layerId = 'another-vector-layer'; } },
  { name: 'unrooted object parent', arrange: s => { const group = wrapObject(s); s.layer.objectIds = s.layer.objectIds.filter(id => id !== group.id); } },
];const polygon: LassoPoint[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
function completion(s: Scene, options: { polygon?: LassoPoint[]; mode?: SelectionCombination; containment?: boolean; selected?: string[] } = {}) {
  const outline = options.polygon ?? polygon, selectionInput = options.selected ? [...options.selected] : [];
  const state: { snapshot?: { activeDocument?: unknown }; selectedEntityIds: string[] } = { snapshot: { activeDocument: s.document }, selectedEntityIds: selectionInput };
  const snapshot = state.snapshot, before = structuredClone(s.document), owned = { current: true };
  const getState = vi.fn(() => state), publish = vi.fn((ids: string[]) => { state.selectedEntityIds = ids; });
  const geometry = vi.fn(lassoSelectsIllustrationObjects), eligibility = vi.fn(createIllustrationSelectionEligibility);
  const gesture = { points: outline.slice(0, -1), end: outline[outline.length - 1], selectionCombination: options.mode, containment: options.containment };
  const run = runInNewContext(programme, { gesture, ownsSource: () => owned.current, useEditorStore: { getState }, setSelectedIds: publish, lassoSelectsIllustrationObjects: geometry, createIllustrationSelectionEligibility: eligibility, combineSelection }) as () => Promise<void>;
  const unchanged = () => { expect(s.document).toEqual(before); expect(state.snapshot).toBe(snapshot); expect(selectionInput).toEqual(options.selected ?? []); };
  return { state, owned, getState, publish, geometry, eligibility, run, unchanged, selectionInput };
}
describe('owned illustration lasso completion after geometry-module resolution', () => {
  it.each(changedScenes)('[change] excludes a child through $name', async ({ arrange }) => {
    const s = scene(); arrange(s); const f = completion(s);
    await f.run();
    expect(f.state.selectedEntityIds.includes(s.child.id)).toBe(!finalSubject);
    expect(f.publish).toHaveBeenCalledOnce(); f.unchanged();
  });
  it('[change] excludes an own locked object while retaining its geometry result', async () => {
    const s = scene(); s.child.locked = true; const f = completion(s);
    await f.run();
    expect(f.geometry.mock.results[0].value).toContain(s.child.id);
    expect(f.state.selectedEntityIds.includes(s.child.id)).toBe(!finalSubject);
    f.unchanged();
  });
  it.each(['flat', 'object-group', 'layer-group', 'nested-groups'] as const)('keeps eligible %s geometry selectable', async kind => {
    const s = scene(); if (kind === 'object-group' || kind === 'nested-groups') wrapObject(s); if (kind === 'layer-group' || kind === 'nested-groups') wrapLayer(s);
    const f = completion(s); await f.run();
    expect(f.state.selectedEntityIds).toContain(s.child.id); expect(f.publish).toHaveBeenCalledOnce(); f.unchanged();
  });
  it('retains the existing own-hidden geometry refusal', async () => {
    const s = scene(); s.child.visible = false; const f = completion(s); await f.run();
    expect(f.state.selectedEntityIds).toEqual([]); expect(f.publish).toHaveBeenCalledOnce(); f.unchanged();
  });
  it('keeps the current selection when the source is no longer owned before the store read', async () => {
    const s = scene(), f = completion(s, { selected: ['retained'] }); f.owned.current = false;
    f.getState.mockImplementation(() => { throw new Error('Unowned store read'); });
    await f.run();
    expect(f.getState).not.toHaveBeenCalled(); expect(f.geometry).not.toHaveBeenCalled(); expect(f.eligibility).not.toHaveBeenCalled(); expect(f.publish).not.toHaveBeenCalled();
    expect(f.state.selectedEntityIds).toEqual(['retained']); f.unchanged();
  });
  it.each(['missing-snapshot', 'missing-document', 'pixel-document'] as const)('refuses %s without geometry or selection publication', async kind => {
    const s = scene(), before = structuredClone(s.document), f = completion(s, { selected: ['retained'] });
    if (kind === 'missing-snapshot') f.state.snapshot = undefined;
    else if (kind === 'missing-document') f.state.snapshot!.activeDocument = undefined;
    else f.state.snapshot!.activeDocument = { kind: 'pixel', id: s.document.id };
    const snapshot = f.state.snapshot; await f.run();
    expect(f.geometry).not.toHaveBeenCalled(); expect(f.eligibility).not.toHaveBeenCalled(); expect(f.publish).not.toHaveBeenCalled();
    expect(f.state.selectedEntityIds).toEqual(['retained']); expect(f.state.snapshot).toBe(snapshot); expect(s.document).toEqual(before); expect(f.selectionInput).toEqual(['retained']);
  });
});
function selectionScene() {
  const s = scene(); s.child.id = 'free'; s.document.objects = { free: s.child }; s.layer.objectIds = ['free'];
  const hiddenLayer: VectorLayer = { ...s.layer, id: 'hidden-layer', visible: false, objectIds: ['hidden'] };
  const lockedLayer: VectorLayer = { ...s.layer, id: 'locked-layer', locked: true, objectIds: ['locked'] };
  s.document.layers[hiddenLayer.id] = hiddenLayer; s.document.layers[lockedLayer.id] = lockedLayer;
  s.document.layerIds.push(hiddenLayer.id, lockedLayer.id);
  const hidden = ellipse('hidden', hiddenLayer.id), locked = ellipse('locked', lockedLayer.id), kept = ellipse('kept', s.layer.id);
  kept.transform.x = 200; kept.transform.y = 200;
  s.document.objects.hidden = hidden; s.document.objects.locked = locked; s.document.objects.kept = kept; s.layer.objectIds.push(kept.id);
  return s;
}
describe('scene eligibility precedes the existing lasso combination contract', () => {
  it.each([
    { mode: 'replace' as const, parent: ['free', 'hidden', 'locked'], final: ['free'] },
    { mode: 'add' as const, parent: ['kept', 'hidden', 'free', 'locked'], final: ['kept', 'hidden', 'free'] },
    { mode: 'subtract' as const, parent: ['kept'], final: ['kept', 'hidden'] },
    { mode: 'intersect' as const, parent: ['hidden'], final: [] },
  ])('[change] filters incoming hits for $mode without rewriting prior selection', async ({ mode, parent, final }) => {
    const s = selectionScene(), f = completion(s, { mode, selected: ['kept', 'hidden'] }); await f.run();
    expect(f.geometry.mock.results[0].value).toEqual(['free', 'hidden', 'locked']);
    expect(f.state.selectedEntityIds).toEqual(finalSubject ? final : parent);
    expect(f.eligibility).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.publish).toHaveBeenCalledOnce(); f.unchanged();
  });
  it('[change] retains default replace semantics after filtering', async () => {
    const s = selectionScene(), f = completion(s, { selected: ['kept', 'hidden'] }); await f.run();
    expect(f.state.selectedEntityIds).toEqual(finalSubject ? ['free'] : ['free', 'hidden', 'locked']);
    f.unchanged();
  });
  it.each([false, true])('retains the actual geometry containment flag %s', async containment => {
    const s = scene(), f = completion(s, { polygon: [{ x: -2, y: 45 }, { x: 3, y: 45 }, { x: 3, y: 55 }, { x: -2, y: 55 }], containment });
    await f.run();
    expect(f.state.selectedEntityIds.includes(s.child.id)).toBe(!containment);
    expect(f.geometry.mock.calls[0][2]).toBe(containment); f.unchanged();
  });
});

describe('lasso result and snapshot boundaries', () => {
  it('[change] declines an ID that is not an own document object key', async () => {
    const s = scene(); s.child.id = 'constructor'; const f = completion(s); await f.run();
    expect(f.geometry.mock.results[0].value).toContain('constructor');
    expect(f.state.selectedEntityIds).toEqual(finalSubject ? [] : ['constructor']); f.unchanged();
  });
  it('keeps an own opaque object ID selectable without prototype access', async () => {
    const s = scene(); s.child.id = '__proto__'; s.layer.objectIds = [s.child.id]; s.document.objects = Object.create(null);
    Object.defineProperty(s.document.objects, s.child.id, { value: s.child, enumerable: true });
    const f = completion(s); await f.run();
    expect(f.state.selectedEntityIds).toEqual(['__proto__']); f.unchanged();
  });
  it('keeps an exact painted-geometry miss empty', async () => {
    const s = scene(), f = completion(s, { polygon: [{ x: 1, y: 1 }, { x: 8, y: 1 }, { x: 8, y: 8 }, { x: 1, y: 8 }] });
    await f.run(); expect(f.geometry.mock.results[0].value).toEqual([]); expect(f.state.selectedEntityIds).toEqual([]); f.unchanged();
  });
  it('[change] creates fresh eligibility for each current snapshot', async () => {
    const s = scene(), f = completion(s); await f.run(); expect(f.state.selectedEntityIds).toContain(s.child.id);
    const next = { ...s.document, layers: { ...s.document.layers, [s.layer.id]: { ...s.layer, visible: false } } }, beforeNext = structuredClone(next);
    f.state.snapshot!.activeDocument = next; await f.run();
    expect(f.state.selectedEntityIds.includes(s.child.id)).toBe(!finalSubject);
    expect(f.eligibility).toHaveBeenCalledTimes(finalSubject ? 2 : 0); expect(next).toEqual(beforeNext); f.unchanged();
  });
});
