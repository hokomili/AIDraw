import { DOMMatrix, DOMPoint, Path2D, createCanvas } from '@napi-rs/canvas';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, createIllustrationDocument, type GroupLayer, type GroupObject, type IllustrationLayer, type IllustrationObject, type ShapeObject, type VectorLayer } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { hitTestAll } from '../../src/renderer/canvas/illustration-hit-test';

Object.assign(globalThis, { DOMMatrix, DOMPoint, Path2D });
const subject = process.env.AIDRAW_SCENE_SELECTION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted scene-selection subject is required.');
const finalSubject = subject === 'final';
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
function hit(s: Scene): string[] {
  return hitTestAll(s.document, { x: 50, y: 50, pressure: 0.5 }, createCanvas(1, 1).getContext('2d') as unknown as CanvasRenderingContext2D).map(object => object.id);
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
];
describe('illustration hit testing inherits scene eligibility', () => {
  it.each(changedScenes)('[change] refuses a child through $name before geometry selection', ({ arrange }) => {
    const s = scene(); arrange(s); const before = structuredClone(s.document);
    expect(createIllustrationSelectionEligibility(s.document)(s.child)).toBe(false);
    expect(hit(s).includes(s.child.id)).toBe(!finalSubject);
    expect(s.document).toEqual(before);
  });
  it('[change] refreshes inherited visibility on each hit query', () => {
    const s = scene(), group = wrapLayer(s);
    expect(hit(s).includes(s.child.id)).toBe(true);
    group.visible = false; expect(hit(s).includes(s.child.id)).toBe(!finalSubject);
    group.visible = true; expect(hit(s).includes(s.child.id)).toBe(true);
  });
  it('[change] refuses inherited-hidden candidates before reading their geometry', () => {
    const s = scene(); s.layer.visible = false; let reads = 0;
    Object.defineProperty(s.child, 'width', { configurable: true, enumerable: true, get() { reads += 1; return 100; } });
    expect(hit(s).includes(s.child.id)).toBe(!finalSubject);
    expect(reads === 0).toBe(finalSubject);
  });
  it.each(['visible', 'locked'] as const)('retains the existing own %s refusal', field => {
    const s = scene(); if (field === 'visible') s.child.visible = false; else s.child.locked = true;
    expect(hit(s).includes(s.child.id)).toBe(false);
    expect(createIllustrationSelectionEligibility(s.document)(s.child)).toBe(false);
  });
  it.each(['flat', 'object-group', 'layer-group', 'nested-groups'] as const)('keeps an eligible %s child selectable', kind => {
    const s = scene();
    if (kind === 'object-group' || kind === 'nested-groups') wrapObject(s);
    if (kind === 'layer-group' || kind === 'nested-groups') wrapLayer(s);
    expect(hit(s).includes(s.child.id)).toBe(true);
    expect(createIllustrationSelectionEligibility(s.document)(s.child)).toBe(true);
  });
});
describe('query-local illustration eligibility controls', () => {
  it('keeps a hidden child from poisoning its visible parent or sibling cache', () => {
    const s = scene(), group = wrapObject(s), peer = ellipse('peer', s.layer.id);
    s.document.objects[peer.id] = peer; s.layer.objectIds.push(peer.id); group.childIds.push(peer.id); s.child.visible = false;
    const eligible = createIllustrationSelectionEligibility(s.document);
    expect(eligible(s.child)).toBe(false); expect(eligible(peer)).toBe(true); expect(eligible(group)).toBe(true);
  });
  it('keeps a hidden layer branch from poisoning another vector root', () => {
    const s = scene(), peerLayer: VectorLayer = { ...s.layer, id: 'peer-layer', objectIds: ['peer'] }, peer = ellipse('peer', peerLayer.id);
    s.document.layers[peerLayer.id] = peerLayer; s.document.layerIds.push(peerLayer.id); s.document.objects[peer.id] = peer; s.layer.visible = false;
    const eligible = createIllustrationSelectionEligibility(s.document);
    expect(eligible(s.child)).toBe(false); expect(eligible(peer)).toBe(true);
  });
  it.each(['id-copy', 'inherited-key'] as const)('declines a %s that is not an own canonical object identity', kind => {
    const s = scene(), eligible = createIllustrationSelectionEligibility(s.document);
    const foreign = kind === 'id-copy' ? { ...s.child } : { ...s.child, id: 'toString' };
    expect(eligible(foreign)).toBe(false); expect(eligible(s.child)).toBe(true);
  });
  it('retains opaque own IDs without consulting Object.prototype', () => {
    const s = scene(); s.child.id = '__proto__'; s.layer.objectIds = [s.child.id]; s.document.objects = Object.create(null);
    Object.defineProperty(s.document.objects, s.child.id, { value: s.child, enumerable: true });
    expect(createIllustrationSelectionEligibility(s.document)(s.child)).toBe(true);
    expect(Object.getPrototypeOf(s.document.objects)).toBeNull();
  });
  it.each(['object-key', 'layer-key', 'non-vector-owner', 'non-group-layer-parent'] as const)('declines malformed %s membership', kind => {
    const s = scene();
    if (kind === 'object-key') s.child.id = 'different-object-key';
    if (kind === 'layer-key') s.layer.id = 'different-layer-key';
    if (kind === 'non-vector-owner') (s.layer as unknown as { type: string }).type = 'paint';
    if (kind === 'non-group-layer-parent') { const parent: VectorLayer = { ...s.layer, id: 'vector-parent', objectIds: [] }; s.document.layers[parent.id] = parent; s.layer.parentId = parent.id; }
    expect(createIllustrationSelectionEligibility(s.document)(s.child)).toBe(false);
  });
  it.each([false, true])('walks deep ancestry iteratively with a cycle flag of %s', cycle => {
    const s = scene(); let root: IllustrationObject = s.child; let inner: GroupObject | undefined;
    for (let i = 0; i < 2048; i += 1) { root = wrapObject(s, root, 'deep-group-' + i); inner ??= root as GroupObject; }
    if (cycle) inner!.childIds.push(root.id);
    const before = structuredClone(s.document), eligible = createIllustrationSelectionEligibility(s.document);
    expect(eligible(s.child)).toBe(!cycle); expect(eligible(root)).toBe(!cycle);
    expect(s.document).toEqual(before);
  });
  it('reads frozen ownership arrays and objects without modifying the snapshot', () => {
    const s = scene(), group = wrapObject(s); wrapLayer(s);
    const before = structuredClone(s.document);
    for (const object of Object.values(s.document.objects)) { if (object.type === 'group') Object.freeze(object.childIds); Object.freeze(object.transform); Object.freeze(object); }
    for (const layer of Object.values(s.document.layers)) { if (layer.type === 'vector') Object.freeze(layer.objectIds); else if (layer.type === 'group') Object.freeze(layer.childIds); Object.freeze(layer); }
    Object.freeze(s.document.objects); Object.freeze(s.document.layers); Object.freeze(s.document.layerIds); Object.freeze(s.document);
    const eligible = createIllustrationSelectionEligibility(s.document);
    expect(eligible(s.child)).toBe(true); expect(eligible(group)).toBe(true);
    expect(s.document).toEqual(before);
  });
});
