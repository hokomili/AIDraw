import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as core from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { planIllustrationObjectDuplicate } from '@common/illustration-duplicate';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let expression = '';
function visit(node: ts.Node) { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'duplicateObject') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }
visit(parsed);
const callback = ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture(kind: string) {
  const document = core.createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const timestamp = core.nowIso();
  const base = { revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: core.HUMAN_ACTOR.id, layerId: layer.id, visible: true, locked: false, opacity: 0.7, blendMode: 'normal' as const, transform: { ...core.IDENTITY_TRANSFORM, x: 12, y: 18 } };
  const shape = (id: string): core.ShapeObject => ({ ...base, id, name: id, type: 'shape', shape: 'rectangle', cornerRadius: 3, width: 20, height: 30, fill: { kind: 'solid', color: '#ddaa55' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } });
  const group = (id: string, childIds: string[]): core.GroupObject => ({ ...base, id, name: id, type: 'group', childIds });
  const child = shape('child'); const sibling = shape('sibling'); const mask = { ...shape('mask'), visible: false };
  let root: core.IllustrationObject = child; let objects: core.IllustrationObject[] = [child, sibling];
  if (kind !== 'plain' && kind !== 'nested leaf') { root = group('root', kind === 'empty' ? [] : [child.id]); objects = [root, child, sibling]; }
  if (kind === 'nested group' || kind === 'nested placement') {
    const inner = group('inner', [child.id]); (root as core.GroupObject).childIds = [inner.id]; objects.push(inner);
  }
  if (kind === 'internal mask' || kind === 'external mask') {
    child.maskObjectId = mask.id; objects.push(mask);
    if (kind === 'internal mask') (root as core.GroupObject).childIds.push(mask.id);
  }
  if (kind === 'nested leaf' || kind === 'nested placement') {
    const parent = group('parent', [root.id, sibling.id]); parent.transform = { ...parent.transform, x: 200, scaleX: 2, rotation: 20 }; objects.push(parent);
  }
  document.objects = Object.fromEntries(objects.map((object) => [object.id, object])); layer.objectIds = objects.map((object) => object.id);
  core.migrateDocument(structuredClone(document)); return { document, layer, root, child, sibling, group, shape };
}
function content(document: core.IllustrationDocument) {
  const strip = (records: Record<string, core.IllustrationObject | core.IllustrationLayer>) => Object.fromEntries(Object.entries(records).map(([id, record]) => [id, Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'revision' && key !== 'updatedAt'))]));
  return { objects: strip(document.objects), layers: strip(document.layers), layerIds: document.layerIds, animation: document.animation, assets: document.assets };
}
function run(f: ReturnType<typeof fixture>) {
  let result: core.IllustrationDocument | undefined; let inverse: core.CanvasTransaction | undefined; const setSelectedObjects = vi.fn(); const notify = vi.fn();
  const applySelection = vi.fn((_label: string, operations: core.CanvasOperation[], select: () => void) => {
    const transaction = core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId: f.document.id, actor: core.HUMAN_ACTOR, createdAt: core.nowIso(), label: 'Duplicate object', operations });
    const applied = core.applyTransaction(f.document, transaction); result = applied.document as core.IllustrationDocument; inverse = applied.inverse; select(); return true;
  });
  runInNewContext(callback, { ...core, structuredClone, document: f.document, applySelection, setSelectedObjects, notify, planIllustrationObjectDuplicate })(f.root);
  return { result, inverse, setSelectedObjects, notify, applySelection };
}

describe('outliner duplicate preserves authored hierarchy', () => {
  it.each(['plain', 'empty', 'group', 'nested group', 'nested leaf', 'nested placement', 'internal mask', 'external mask'])('duplicates %s with source geometry, relations and Undo intact', (kind) => {
    const f = fixture(kind); const before = structuredClone(f.document); const actual = run(f);
    expect(actual.notify).not.toHaveBeenCalled(); expect(actual.result).toBeDefined(); const result = actual.result!;
    const duplicateId = actual.setSelectedObjects.mock.calls[0]?.[0][0] as string; expect(duplicateId).toBeTruthy();
    const copies = new Map<string, string>();
    const check = (id: string, copiedId: string) => {
      const original = before.objects[id]; const copied = result.objects[copiedId]; copies.set(id, copiedId);
      expect(before.objects[copiedId]).toBeUndefined(); expect(copied).toMatchObject({ type: original.type, transform: original.transform, opacity: original.opacity, visible: original.visible, layerId: original.layerId });
      expect(copied.name).toBe(id === f.root.id ? `${original.name} copy` : original.name);
      if (original.type === 'group' && copied.type === 'group') { expect(copied.childIds).toHaveLength(original.childIds.length); original.childIds.forEach((childId, index) => check(childId, copied.childIds[index])); }
      else if (original.type === 'shape') expect(copied).toMatchObject({ shape: original.shape, width: original.width, height: original.height, fill: original.fill });
    };
    check(f.root.id, duplicateId);
    for (const [id, copiedId] of copies) if (before.objects[id].maskObjectId) expect(result.objects[copiedId].maskObjectId).toBe(copies.get(before.objects[id].maskObjectId!) ?? before.objects[id].maskObjectId);
    expect(Object.keys(result.objects)).toHaveLength(Object.keys(before.objects).length + copies.size);
    const parent = Object.values(before.objects).find((object) => object.type === 'group' && object.childIds.includes(f.root.id));
    if (parent?.type === 'group') { const expected = [...parent.childIds]; expected.splice(expected.indexOf(f.root.id) + 1, 0, duplicateId); expect(result.objects[parent.id]).toMatchObject({ childIds: expected, transform: parent.transform }); }
    else {
      const roots = (document: core.IllustrationDocument) => { const childIds = new Set(Object.values(document.objects).flatMap((object) => object.type === 'group' ? object.childIds : [])); return (document.layers[f.layer.id] as core.VectorLayer).objectIds.filter((id) => !childIds.has(id)); };
      const expected = roots(before); expected.splice(expected.indexOf(f.root.id) + 1, 0, duplicateId); expect(roots(result)).toEqual(expected);
    }
    for (const [id, object] of Object.entries(before.objects)) if (id !== parent?.id) expect(result.objects[id]).toEqual(object);
    core.migrateDocument(structuredClone(result));
    const restored = core.applyTransaction(result, core.CanvasTransactionSchema.parse(actual.inverse)).document as core.IllustrationDocument;
    expect(content(restored)).toEqual(content(before)); expect(f.document).toEqual(before);
  });

  it('refuses a group larger than one canonical transaction before dispatch', () => {
    const f = fixture('group'); const children = Array.from({ length: 256 }, (_, index) => f.shape(`child-${index}`));
    f.root = f.group('large', children.map((object) => object.id)); f.document.objects = Object.fromEntries([f.root, ...children].map((object) => [object.id, object])); f.layer.objectIds = Object.keys(f.document.objects);
    const before = structuredClone(f.document); const actual = run(f);
    expect(actual.applySelection).not.toHaveBeenCalled(); expect(actual.setSelectedObjects).not.toHaveBeenCalled(); expect(actual.notify).toHaveBeenCalledWith(expect.stringMatching(/256|too many|limited/i), 'error'); expect(f.document).toEqual(before);
  });

  it('admits exactly 256 copied objects and undoes the complete group', () => {
    const f = fixture('group'); const children = Array.from({ length: 255 }, (_, index) => f.shape(`child-${index}`));
    f.root = f.group('boundary', children.map((object) => object.id)); f.document.objects = Object.fromEntries([f.root, ...children].map((object) => [object.id, object])); f.layer.objectIds = Object.keys(f.document.objects);
    const before = structuredClone(f.document); const actual = run(f); expect(actual.notify).not.toHaveBeenCalled(); expect(actual.applySelection).toHaveBeenCalledOnce();
    expect(actual.applySelection.mock.calls[0][1]).toHaveLength(256); expect(Object.keys(actual.result!.objects)).toHaveLength(512);
    core.migrateDocument(structuredClone(actual.result));
    const restored = core.applyTransaction(actual.result!, core.CanvasTransactionSchema.parse(actual.inverse)).document as core.IllustrationDocument;
    expect(content(restored)).toEqual(content(before)); expect(f.document).toEqual(before);
  });
});
