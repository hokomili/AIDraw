import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import * as core from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { buildPolishedGoldMaterial } from '@common/material-presets';
import { splitPathAtNode } from '@common/path-nodes';
import { joinPathObjects } from '@common/path-topology';
import { planIllustrationObjectDuplicate } from '@common/illustration-duplicate';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let maskCallback = ''; let splitCallback = ''; let duplicateCallback = '';
function collect(node: ts.Node) {
  if (ts.isJsxOpeningElement(node) && node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'className' && attribute.initializer?.getText(parsed) === '"mask-author-button"')) {
    const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onClick') as ts.JsxAttribute;
    maskCallback = (attribute.initializer as ts.JsxExpression).expression!.getText(parsed);
  }
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'splitSelectedPath') splitCallback = node.initializer!.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'duplicateObject') duplicateCallback = node.initializer!.getText(parsed);
  ts.forEachChild(node, collect);
}
collect(parsed);
const compile = (callback: string) => ts.transpileModule(`(${callback})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const hostSource = readFileSync(new URL('../../src/main/mcp-host.ts', import.meta.url), 'utf8');
const host = ts.createSourceFile('mcp-host.ts', hostSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const hostParts: string[] = [];
for (const statement of host.statements) {
  if (ts.isFunctionDeclaration(statement) && ['expandAgentCanvasOperation', 'semanticPath'].includes(statement.name?.text ?? '')) hostParts.push(statement.getText(host));
  if (ts.isVariableStatement(statement) && statement.declarationList.declarations.some((entry) => ['ExpectedRevisionsSchema', 'IllustrationPathSplitSchema', 'IllustrationPathJoinSchema'].includes(entry.name.getText(host)))) hostParts.push(statement.getText(host));
}
const agentPlanner = runInNewContext(`(() => { ${ts.transpileModule(hostParts.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return expandAgentCanvasOperation; })()`, { ...core, z, structuredClone, splitPathAtNode, joinPathObjects });

function fixture(name: string) {
  const document = core.createIllustrationDocument();
  const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!;
  layer.name = name;
  const timestamp = core.nowIso();
  const object: core.PathObject = {
    id: 'source-path', revision: 0, name, createdAt: timestamp, updatedAt: timestamp, createdBy: core.HUMAN_ACTOR.id,
    layerId: layer.id, visible: true, locked: false, opacity: 0.75, blendMode: 'normal',
    transform: { ...core.IDENTITY_TRANSFORM, x: 30, y: 40 }, type: 'path',
    pathData: 'M 0 0 L 40 0 L 80 40', closed: false, fillRule: 'nonzero',
    fill: { kind: 'none' }, stroke: { paint: { kind: 'solid', color: '#ff8800' }, width: 3, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] },
  };
  document.objects[object.id] = object;
  if (layer.type !== 'vector') throw new Error('Expected vector layer');
  layer.objectIds.push(object.id);
  core.migrateDocument(structuredClone(document));
  return { document, layer, object };
}

function artwork(document: core.IllustrationDocument) {
  const contents = (records: Record<string, core.IllustrationLayer | core.IllustrationObject>) =>
    Object.fromEntries(Object.entries(records).map(([id, content]) => [id, Object.fromEntries(Object.entries(content).filter(([key]) => key !== 'revision' && key !== 'updatedAt'))]));
  return { layerIds: document.layerIds, layers: contents(document.layers), objects: contents(document.objects) };
}
function commit(document: core.IllustrationDocument, operations: core.CanvasOperation[]) {
  const before = structuredClone(document);
  const transaction = core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId: document.id, actor: core.HUMAN_ACTOR, createdAt: core.nowIso(), label: 'Create illustration content', operations });
  const result = core.applyTransaction(document, transaction);
  core.migrateDocument(structuredClone(result.document));
  const restored = core.applyTransaction(result.document, core.CanvasTransactionSchema.parse(result.inverse)).document as core.IllustrationDocument;
  core.migrateDocument(structuredClone(restored));
  expect(artwork(restored)).toEqual(artwork(before));
  expect(document).toEqual(before);
  return result.document as core.IllustrationDocument;
}
function expectName(name: string) {
  expect(name.length).toBeLessThanOrEqual(200);
  expect(Buffer.from(name).toString('utf8')).toBe(name);
}
const cases = [
  { label: 'maximum ASCII', name: 'A'.repeat(200) },
  { label: 'maximum Unicode', name: '🎨'.repeat(100) },
  { label: 'offset Unicode boundary', name: `A${'🎨'.repeat(99)}Z` },
  { label: 'ordinary control', name: 'Silhouette' },
];

describe('generated illustration names retain canonical admission and Undo', () => {
  it.each(cases)('applies an editable gold stack to $label', ({ name }) => {
    const f = fixture(name); const material = buildPolishedGoldMaterial(f.document, f.object);
    const result = commit(f.document, material.operations);
    const group = result.layers[material.groupLayerId]; const base = result.objects[f.object.id];
    expectName(group.name); expectName(base.name);
    expect(group.name.startsWith('Polished Gold · ')).toBe(true); expect(base.name.endsWith(' · Gold base')).toBe(true);
    expect(base).toMatchObject({ pathData: f.object.pathData, transform: f.object.transform, layerId: material.materialLayerId });
    expect(material.selectedObjectIds.slice(1).every((id) => result.objects[id].maskObjectId === base.id)).toBe(true);
    expect(f.object.name).toBe(name);
    if (name === 'Silhouette') { expect(group.name).toBe('Polished Gold · Silhouette'); expect(base.name).toBe('Silhouette · Gold base'); }
  });

  it.each(cases)('creates an editable layer mask for $label', ({ name }) => {
    const f = fixture(name); let result: core.IllustrationDocument | undefined;
    runInNewContext(compile(maskCallback), { ...core, structuredClone, document: f.document, selectedLayer: f.layer,
      apply: (_label: string, operations: core.CanvasOperation[]) => { result = commit(f.document, operations); return true; },
    })();
    expect(result).toBeDefined();
    const mask = result!.layers[result!.layers[f.layer.id].maskLayerId!];
    expectName(mask.name); expect(mask.name.endsWith(' mask')).toBe(true); expect(mask.visible).toBe(false);
    if (mask.type !== 'vector') throw new Error('Expected vector mask');
    expect(result!.objects[mask.objectIds[0]]).toMatchObject({ type: 'shape', width: f.document.artboard.width, height: f.document.artboard.height });
    expect(result!.layers[f.layer.id].name).toBe(name); expect(result!.objects[f.object.id]).toEqual(f.object);
    if (name === 'Silhouette') expect(mask.name).toBe('Silhouette mask');
  });

  it.each(cases)('splits an open path named $label', async ({ name }) => {
    const f = fixture(name); let result: core.IllustrationDocument | undefined; const notify = vi.fn(); const setSelected = vi.fn();
    await runInNewContext(compile(splitCallback), { ...core, structuredClone, document: f.document, object: f.object, parentGroup: undefined,
      splitPathAtNode, pathSplitMinimum: 1, pathSplitMaximum: 1, selectedSplitNode: 1, notify, setSelected,
      applySelection: async (_label: string, operations: core.CanvasOperation[], select: () => void) => { result = commit(f.document, operations); select(); return true; },
    })();
    expect(notify).not.toHaveBeenCalled(); expect(result).toBeDefined();
    const secondary = Object.values(result!.objects).find((object) => object.id !== f.object.id)!;
    expectName(secondary.name); expect(secondary.name.endsWith(' part 2')).toBe(true);
    const split = splitPathAtNode(f.object.pathData, 1);
    expect(result!.objects[f.object.id]).toMatchObject({ name, pathData: split.primaryPathData, closed: false });
    expect(secondary).toMatchObject({ pathData: split.secondaryPathData, closed: false, transform: f.object.transform, stroke: f.object.stroke });
    expect(setSelected).toHaveBeenCalledExactlyOnceWith([f.object.id, secondary.id]);
    if (name === 'Silhouette') expect(secondary.name).toBe('Silhouette part 2');
  });

  it.each(cases)('duplicates a native object named $label', ({ name }) => {
    const f = fixture(name); let result: core.IllustrationDocument | undefined; const setSelectedObjects = vi.fn();
    runInNewContext(compile(duplicateCallback), { ...core, structuredClone, document: f.document, setSelectedObjects, planIllustrationObjectDuplicate,
      applySelection: (_label: string, operations: core.CanvasOperation[], select: () => void) => { result = commit(f.document, operations); select(); return true; },
    })(f.object);
    const copy = Object.values(result!.objects).find((object) => object.id !== f.object.id)!;
    expectName(copy.name); expect(copy.name.endsWith(' copy')).toBe(true);
    expect(copy).toMatchObject({ pathData: f.object.pathData, transform: f.object.transform, stroke: f.object.stroke });
    expect(result!.objects[f.object.id]).toEqual(f.object); expect(setSelectedObjects).toHaveBeenCalledExactlyOnceWith([copy.id]);
    if (name === 'Silhouette') expect(copy.name).toBe('Silhouette copy');
  });

  it.each(cases)('plans an agent split for $label through canonical admission', async ({ name }) => {
    const f = fixture(name);
    const operations = await agentPlanner(f.document, { kind: 'illustration.path.split', objectId: f.object.id, nodeIndex: 1, newObjectId: 'agent-tail', expectedRevision: f.object.revision }, undefined, core.HUMAN_ACTOR, f.document.assets, {}, {});
    const result = commit(f.document, operations); const secondary = result.objects['agent-tail'];
    expectName(secondary.name); expect(secondary.name.endsWith(' part 2')).toBe(true);
    const split = splitPathAtNode(f.object.pathData, 1);
    expect(result.objects[f.object.id]).toMatchObject({ name, pathData: split.primaryPathData, closed: false });
    expect(secondary).toMatchObject({ pathData: split.secondaryPathData, transform: f.object.transform, stroke: f.object.stroke });
    if (name === 'Silhouette') expect(secondary.name).toBe('Silhouette part 2');
  });

  it.each([
    ...cases.map((entry) => ({ ...entry, secondaryName: entry.name })),
    { label: 'long first and short second', name: 'A'.repeat(200), secondaryName: 'Tip' },
    { label: 'short first and long second', name: 'Tip', secondaryName: '🎨'.repeat(100) },
  ])('joins $label names without losing either path or its Undo', async ({ name, secondaryName }) => {
    const f = fixture(name); const secondary = { ...structuredClone(f.object), id: 'other-path', name: secondaryName, transform: { ...f.object.transform, x: 110, y: 80 } };
    f.document.objects[secondary.id] = secondary; f.layer.objectIds.push(secondary.id);
    const operations = await agentPlanner(f.document, { kind: 'illustration.path.join', primaryObjectId: f.object.id, secondaryObjectId: secondary.id, endpoints: 'end-start', expectedRevisions: { [f.object.id]: 0, [secondary.id]: 0 } }, undefined, core.HUMAN_ACTOR, f.document.assets, {}, {});
    const result = commit(f.document, operations); const joined = result.objects[f.object.id];
    expectName(joined.name); const [first, second] = joined.name.split(' + ');
    expect(first).toBeTruthy(); expect(second).toBeTruthy();
    expect(name.startsWith(first.replace(/…$/u, ''))).toBe(true); expect(secondaryName.startsWith(second.replace(/…$/u, ''))).toBe(true);
    if (name.length < 100) expect(first).toBe(name); if (secondaryName.length < 100) expect(second).toBe(secondaryName);
    expect(joined).toMatchObject({ pathData: 'M 0 0 L 40 0 L 80 40 L 120 40 L 160 80', transform: f.object.transform, stroke: f.object.stroke });
    expect(result.objects[secondary.id]).toBeUndefined(); expect(f.object.name).toBe(name);
    if (name === 'Silhouette') expect(joined.name).toBe('Silhouette + Silhouette');
  });
});
