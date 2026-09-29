import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as core from '@aidraw/core';
import { planIllustrationObjectSiblingMoves } from '@common/illustration-object-order';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'IllustrationLayers')!;
function evaluate(text: string, context: Record<string, unknown>) { return runInNewContext(ts.transpileModule(`(${text})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context); }
function binding(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return expression ? evaluate(expression, context) : undefined;
}
function control(direction: -1 | 1, attribute: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.attributes.properties.some((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'title' && entry.initializer?.getText(parsed) === `"Move object ${direction === -1 ? 'up' : 'down'}"`)) {
      const attr = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === attribute) as ts.JsxAttribute;
      expression = (attr.initializer as ts.JsxExpression).expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(panel); expect(expression).not.toBe(''); return evaluate(expression, context);
}
function fixture() {
  const document = core.createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const time = core.nowIso();
  const base = (id: string) => ({ id, name: id, revision: 0, layerId: layer.id, createdAt: time, updatedAt: time, createdBy: core.HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { ...core.IDENTITY_TRANSFORM, x: 20, y: 30 } });
  const shape = (id: string): core.ShapeObject => ({ ...base(id), type: 'shape', shape: 'rectangle', width: 12, height: 12, cornerRadius: 0, fill: { kind: 'solid', color: '#123456' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } });
  for (const id of ['a', 'b', 'lower', 'upper', 'nested-child']) document.objects[id] = shape(id);
  document.objects.nested = { ...base('nested'), type: 'group', childIds: ['nested-child'] };
  document.objects.group = { ...base('group'), type: 'group', childIds: ['a', 'nested', 'b'], transform: { ...core.IDENTITY_TRANSFORM, x: 170, y: 230, scaleX: 2, rotation: 30 } };
  layer.objectIds = ['lower', 'a', 'nested-child', 'group', 'b', 'nested', 'upper'];
  core.migrateDocument(document); return { document, layer };
}
function content(document: core.IllustrationDocument) {
  const result = structuredClone(document); result.revision = 0; result.activity = []; result.dirty = false;
  for (const record of [result, ...Object.values(result.layers), ...Object.values(result.objects)]) { record.updatedAt = ''; record.revision = 0; }
  return result;
}
function run(f: ReturnType<typeof fixture>, id: string, direction: -1 | 1) {
  let result: core.IllustrationDocument | undefined; let inverse: core.CanvasTransaction | undefined;
  const apply = vi.fn((label: string, operations: core.CanvasOperation[]) => {
    const transaction = core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId: f.document.id, actor: core.HUMAN_ACTOR, createdAt: core.nowIso(), label, operations });
    const applied = core.applyTransaction(f.document, transaction); result = applied.document as core.IllustrationDocument; inverse = applied.inverse;
  });
  const context: Record<string, unknown> = { document: f.document, layer: f.layer, object: f.document.objects[id], layerIndex: f.layer.objectIds.indexOf(id), apply, objectSiblingMoves: planIllustrationObjectSiblingMoves(f.document) };
  context.moveUp = binding('moveUp', context); context.moveDown = binding('moveDown', context);
  context.moveObject = binding('moveObject', context);
  const disabled = control(direction, 'disabled', context); if (!disabled) control(direction, 'onClick', context)();
  return { result, inverse, apply, disabled };
}

describe('illustration object sibling reorder controls', () => {
  it.each([
    { id: 'b', direction: -1 as const, expected: ['a', 'b', 'nested'] },
    { id: 'a', direction: 1 as const, expected: ['nested', 'a', 'b'] },
    { id: 'nested', direction: -1 as const, expected: ['nested', 'a', 'b'] },
    { id: 'nested', direction: 1 as const, expected: ['a', 'b', 'nested'] },
  ])('keeps $id in its transformed parent moving $direction', ({ id, direction, expected }) => {
    const f = fixture(); const before = structuredClone(f.document); const actual = run(f, id, direction);
    expect(actual.disabled).toBe(false); expect(actual.apply).toHaveBeenCalledOnce();
    expect(actual.result!.objects.group).toMatchObject({ childIds: expected, transform: before.objects.group.transform });
    expect((actual.result!.layers[f.layer.id] as core.VectorLayer).objectIds).toEqual(f.layer.objectIds);
    for (const objectId of Object.keys(before.objects)) expect(actual.result!.objects[objectId].transform).toEqual(before.objects[objectId].transform);
    expect(actual.result!.objects.nested).toMatchObject({ childIds: ['nested-child'] }); core.migrateDocument(actual.result);
    const restored = core.applyTransaction(actual.result!, core.CanvasTransactionSchema.parse(actual.inverse));
    expect(content(restored.document as core.IllustrationDocument)).toEqual(content(before));
    expect(content(core.applyTransaction(restored.document, restored.inverse).document as core.IllustrationDocument)).toEqual(content(actual.result!)); expect(f.document).toEqual(before);
  });
  it.each([{ id: 'lower', direction: -1 as const, expected: ['upper', 'lower', 'group'] }, { id: 'upper', direction: 1 as const, expected: ['group', 'upper', 'lower'] }])('skips stored descendants moving root $id', ({ id, direction, expected }) => {
    const f = fixture(); const actual = run(f, id, direction); const result = actual.result!;
    const children = new Set(Object.values(result.objects).flatMap((object) => object.type === 'group' ? object.childIds : []));
    expect([...(result.layers[f.layer.id] as core.VectorLayer).objectIds].reverse().filter((objectId) => !children.has(objectId))).toEqual(expected);
    expect(result.objects.group).toEqual(f.document.objects.group); expect(result.objects.nested).toEqual(f.document.objects.nested); core.migrateDocument(result);
    const restored = core.applyTransaction(result, core.CanvasTransactionSchema.parse(actual.inverse));
    expect(content(restored.document as core.IllustrationDocument)).toEqual(content(f.document));
    expect(content(core.applyTransaction(restored.document, restored.inverse).document as core.IllustrationDocument)).toEqual(content(result));
  });
  it.each([{ id: 'a', direction: -1 as const }, { id: 'b', direction: 1 as const }, { id: 'nested-child', direction: -1 as const }, { id: 'nested-child', direction: 1 as const }, { id: 'upper', direction: -1 as const }, { id: 'lower', direction: 1 as const }])('disables the sibling boundary for $id / $direction', ({ id, direction }) => {
    const actual = run(fixture(), id, direction); expect(actual.disabled).toBe(true); expect(actual.apply).not.toHaveBeenCalled();
  });
});
