import { describe, expect, it } from 'vitest';
import { CanvasTransactionSchema, applyTransaction, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, migrateDocument, nowIso, type GroupObject, type IllustrationDocument, type ShapeObject } from '@aidraw/core';
import { exportIllustrationFragment, importDocumentFragmentOperations } from '../../src/common/document-fragment';
import { renderIllustration } from '../../src/main/render-document';

function fixture() {
  const document = createIllustrationDocument('Fragment geometry');
  document.artboard = { ...document.artboard, width: 256, height: 256, background: null };
  const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!;
  if (layer.type !== 'vector') throw new Error('Expected vector layer');
  const base = (id: string, x: number, y: number) => ({ id, name: id, layerId: layer.id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { ...IDENTITY_TRANSFORM, x, y } });
  const shape = (id: string, x: number, y: number, color: string): ShapeObject => ({ ...base(id, x, y), type: 'shape', shape: 'rectangle', cornerRadius: 0, width: 20, height: 20, fill: { kind: 'solid', color }, stroke: { paint: { kind: 'none' }, width: 1, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } });
  const group = (id: string, x: number, y: number, childIds: string[]): GroupObject => ({ ...base(id, x, y), type: 'group', childIds });
  return { document, layer, shape, group };
}

async function assertRigidImport(source: IllustrationDocument, offsetX: number, offsetY: number, selectedIds: string[] = []) {
  const original = structuredClone(source);
  migrateDocument(structuredClone(source));
  const fragment = exportIllustrationFragment(source, selectedIds);
  const frozenFragment = structuredClone(fragment);
  const target = createIllustrationDocument('Imported geometry');
  target.artboard = structuredClone(source.artboard);
  const targetLayer = Object.values(target.layers).find((entry) => entry.type === 'vector')!;
  const marker: ShapeObject = { ...fixture().shape('existing-target', 0, 0, '#ffffff'), layerId: targetLayer.id, visible: false };
  target.objects[marker.id] = marker; targetLayer.objectIds.push(marker.id);
  const before = structuredClone(target);
  const operations = importDocumentFragmentOperations(target, fragment, { offsetX, offsetY });
  const transaction = CanvasTransactionSchema.parse({ id: 'import-geometry', clientOperationId: 'import-geometry', documentId: target.id, actor: HUMAN_ACTOR, label: 'Import geometry', createdAt: nowIso(), operations });
  const result = applyTransaction(target, transaction);
  if (result.document.kind !== 'illustration') throw new Error('Expected illustration');
  expect((result.document.layers[targetLayer.id] as typeof targetLayer).objectIds[0]).toBe(marker.id);
  migrateDocument(structuredClone(result.document));
  const pixels = async (document: IllustrationDocument) => (await renderIllustration(document)).getContext('2d').getImageData(0, 0, 256, 256).data;
  const sourcePixels = await pixels(source);
  const actualPixels = await pixels(result.document);
  const expected = new Uint8ClampedArray(sourcePixels.length);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const targetX = x + offsetX; const targetY = y + offsetY;
    if (targetX < 0 || targetY < 0 || targetX >= 256 || targetY >= 256) continue;
    expected.set(sourcePixels.subarray((y * 256 + x) * 4, (y * 256 + x) * 4 + 4), (targetY * 256 + targetX) * 4);
  }
  expect(sourcePixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
  expect(Buffer.from(actualPixels).equals(Buffer.from(expected))).toBe(true);
  expect(source).toEqual(original);
  expect(fragment).toEqual(frozenFragment);
  expect(target).toEqual(before);
  const undone = applyTransaction(result.document, result.inverse);
  const redone = applyTransaction(undone.document, undone.inverse);
  if (undone.document.kind !== 'illustration' || redone.document.kind !== 'illustration') throw new Error('Expected illustration history');
  expect(undone.document.objects).toEqual(before.objects);
  expect(Buffer.from(await pixels(undone.document)).equals(Buffer.from(await pixels(before)))).toBe(true);
  expect(redone.document.objects).toEqual(result.document.objects);
  expect(Buffer.from(await pixels(redone.document)).equals(Buffer.from(actualPixels))).toBe(true);
  return result.document;
}

describe('illustration fragment world-space placement', () => {
  it.each(['object-order', 'layer-order', 'layer-group-order'])('exports canonical $0 after reordering, independent of record creation order', async (mode) => {
    const { document, layer, shape } = fixture();
    const red = shape('red', 20, 20, '#ff0000'); red.opacity = 0.7;
    const blue = shape('blue', 20, 20, '#0000ff'); blue.opacity = 0.5;
    document.objects = { red, blue }; layer.objectIds = [blue.id, red.id];
    if (mode !== 'object-order') {
      const second = { ...structuredClone(layer), id: 'second-layer', name: 'Second', objectIds: [blue.id] }; blue.layerId = second.id; layer.objectIds = [red.id];
      document.layers[second.id] = second;
      if (mode === 'layer-order') document.layerIds = [second.id, ...document.layerIds];
      else {
        const parent = { ...layer, id: 'parent-layer', name: 'Parent', type: 'group' as const, childIds: [second.id, layer.id] };
        delete (parent as { objectIds?: string[] }).objectIds;
        layer.parentId = parent.id; second.parentId = parent.id; document.layers[parent.id] = parent;
        document.layerIds = [parent.id, ...document.layerIds.filter((id) => id !== layer.id)];
      }
    }
    const imported = await assertRigidImport(document, 16, 16, [red.id, blue.id]);
    const importedLayer = Object.values(imported.layers).find((entry) => entry.type === 'vector')!;
    expect(importedLayer.objectIds.map((id) => imported.objects[id].name)).toEqual(['existing-target', 'blue', 'red']);
  });

  it.each(['group-first', 'visible-mask-last', 'shared-mask-last'])('admits forward dependencies for $0 while preserving exact stacking and pixels', async (mode) => {
    const { document, layer, shape, group } = fixture();
    const leaf = shape('leaf', 10, 10, '#ff0000'); leaf.opacity = 0.7;
    const root = shape('root', mode === 'group-first' ? 90 : 14, mode === 'group-first' ? 55 : 16, '#0000ff'); root.opacity = 0.5;
    const outer = group('outer', 80, 45, [leaf.id]);
    const mask = shape('mask', 12, 12, '#ffd000'); mask.width = 8;
    if (mode !== 'group-first') leaf.maskObjectId = mask.id;
    if (mode === 'shared-mask-last') root.maskObjectId = mask.id;
    document.objects = mode === 'group-first' ? { outer, root, leaf } : mode === 'visible-mask-last' ? { leaf, root, mask } : { outer, root, leaf, mask };
    layer.objectIds = Object.keys(document.objects);
    const imported = await assertRigidImport(document, 16, 16);
    const importedLayer = Object.values(imported.layers).find((entry) => entry.type === 'vector')!;
    const names = importedLayer.objectIds.map((id) => imported.objects[id]).filter((object) => object.visible).map((object) => object.name);
    expect(names).toEqual(layer.objectIds.map((id) => document.objects[id]).filter((object) => object.visible).map((object) => object.name));
  });

  it.each([{ x: 16, y: 16 }, { x: -7, y: 9 }, { x: 0, y: 0 }])('translates mixed-depth leaves rigidly by $x/$y', async ({ x, y }) => {
    const { document, layer, shape, group } = fixture();
    const red = shape('red', 10, 10, '#ff0000');
    const blue = shape('blue', 10, 10, '#0000ff');
    const loose = shape('loose', 180, 100, '#00ff00');
    const inner = group('inner', 70, 0, [blue.id]);
    const outer = group('outer', 30, 30, [red.id, inner.id]);
    document.objects = { red, blue, loose, inner, outer };
    layer.objectIds = Object.keys(document.objects);
    const imported = await assertRigidImport(document, x, y);
    for (const child of [red, blue, inner]) expect(Object.values(imported.objects).find((object) => object.name === child.name)?.transform).toEqual(child.transform);
    expect(Object.values(imported.objects)).toHaveLength(6);
  });

  it('preserves rotated and scaled nested geometry without changing child transforms', async () => {
    const { document, layer, shape, group } = fixture();
    const leaf = shape('leaf', 12, 15, '#f04080');
    const inner = group('inner', 18, 8, [leaf.id]);
    inner.transform.rotation = 90; inner.transform.scaleX = 2;
    const outer = group('outer', 110, 40, [inner.id]);
    outer.transform.scaleY = 2;
    document.objects = { leaf, inner, outer }; layer.objectIds = Object.keys(document.objects);
    await assertRigidImport(document, 13, -5);
  });

  it.each(['nested-hidden', 'hidden-shared', 'visible-shared', 'group-clip'] as const)('preserves mask geometry for $0', async (mode) => {
    const { document, layer, shape, group } = fixture();
    const mask = shape('mask', 12, 12, '#ffd000'); mask.width = 8; mask.visible = mode === 'visible-shared';
    const leaf = shape('leaf', 10, 10, '#ff0000');
    const root = shape('root', 10, 10, '#0000ff');
    const outer = group('outer', 80, 45, [leaf.id]);
    if (mode === 'group-clip') { mask.transform.x = 92; mask.transform.y = 57; outer.maskObjectId = mask.id; }
    else leaf.maskObjectId = mask.id;
    const shared = mode === 'visible-shared' || mode === 'hidden-shared';
    if (shared) root.maskObjectId = mask.id;
    document.objects = shared ? { mask, leaf, root, outer } : { mask, leaf, outer };
    layer.objectIds = Object.keys(document.objects);
    await assertRigidImport(document, 16, 16);
  });

  it('refuses expanded mask copies over the canonical operation limit without mutating inputs', () => {
    const { document, layer, shape, group } = fixture();
    const children: string[] = [];
    for (let index = 0; index < 95; index++) {
      const mask = shape(`mask-${index}`, 10, 10, '#ffd000');
      const leaf = shape(`leaf-${index}`, 10, 10, '#ff0000');
      leaf.maskObjectId = mask.id;
      document.objects[mask.id] = mask; document.objects[leaf.id] = leaf; children.push(leaf.id);
    }
    const outer = group('outer', 20, 20, children);
    document.objects[outer.id] = outer; layer.objectIds = Object.keys(document.objects);
    const fragment = exportIllustrationFragment(document, []);
    const frozen = structuredClone(fragment);
    const target = createIllustrationDocument('Bounded import'); const before = structuredClone(target);
    expect(() => importDocumentFragmentOperations(target, fragment)).toThrow('Fragment expansion exceeds 256 canonical operations.');
    expect(fragment).toEqual(frozen); expect(target).toEqual(before);
  });

  it.each(['group', 'mask'])('refuses cyclic $0 dependencies before returning a partial plan', (kind) => {
    const { document, layer, shape, group } = fixture();
    const first = kind === 'group' ? group('first', 0, 0, ['second']) : { ...shape('first', 0, 0, '#ff0000'), maskObjectId: 'second' };
    const second = kind === 'group' ? group('second', 0, 0, ['first']) : { ...shape('second', 0, 0, '#00ff00'), maskObjectId: 'first' };
    document.objects = { first, second }; layer.objectIds = [first.id, second.id];
    const fragment = exportIllustrationFragment(document, []); const before = structuredClone(fragment); const target = createIllustrationDocument(); const original = structuredClone(target);
    expect(() => importDocumentFragmentOperations(target, fragment)).toThrow('Illustration fragment object dependencies contain a cycle.');
    expect(fragment).toEqual(before); expect(target).toEqual(original);
  });
});
