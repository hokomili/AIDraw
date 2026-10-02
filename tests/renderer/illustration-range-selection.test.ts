import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, createIllustrationDocument, migrateDocument, nowIso, type GroupObject, type ShapeObject } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'IllustrationLayers')!;
let expression = '';
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'selectObject') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);

function fixture(displayed: string[], anchor = 'upper', selectedObjects: string[] = []) {
  const document = createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!;
  const time = nowIso();
  const base = (id: string) => ({ id, name: id, revision: 0, layerId: layer.id, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { ...IDENTITY_TRANSFORM } });
  for (const id of ['child-a', 'lower', 'child-b', 'upper']) {
    const shape: ShapeObject = { ...base(id), type: 'shape', shape: 'rectangle', width: 12, height: 12, cornerRadius: 0, fill: { kind: 'solid', color: '#123456' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
    document.objects[id] = shape;
  }
  const group: GroupObject = { ...base('group'), type: 'group', childIds: ['child-a', 'child-b'] };
  document.objects.group = group; layer.objectIds = ['child-a', 'lower', 'child-b', 'group', 'upper'];
  document.layers.other = { ...layer, id: 'other', name: 'Other', objectIds: ['foreign'] }; document.layerIds.push('other');
  document.objects.foreign = { ...document.objects.upper, id: 'foreign', layerId: 'other' };
  migrateDocument(document);
  const objectListRef = { current: { querySelectorAll: vi.fn(() => displayed.map((id) => ({ dataset: { objectId: id } }))) } };
  const selectionAnchor = { current: anchor }; const setSelectedObjects = vi.fn(); const toggleSelectedObject = vi.fn();
  const context = { document, objectListRef, selectionAnchor, selectedObjects, setSelectedObjects, toggleSelectedObject, outlinerSearch: { current: { query: 'de', at: 1000 } } };
  const select = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
  return { ...context, layer, select: (id: string, event: Record<string, boolean | undefined> = { shiftKey: true }) => select(event, id, layer) };
}

describe('illustration outliner range selection', () => {
  it.each([
    { name: 'expanded groups', rows: ['upper', 'group', 'child-a', 'child-b', 'lower'], anchor: 'upper', target: 'child-a', expected: ['upper', 'group', 'child-a'] },
    { name: 'collapsed groups', rows: ['upper', 'group', 'lower'], anchor: 'upper', target: 'lower', expected: ['upper', 'group', 'lower'] },
    { name: 'filtered rows', rows: ['group', 'child-a'], anchor: 'group', target: 'child-a', expected: ['group', 'child-a'] },
    { name: 'reverse ranges', rows: ['upper', 'group', 'child-a', 'child-b', 'lower'], anchor: 'child-a', target: 'upper', expected: ['upper', 'group', 'child-a'] },
  ])('selects only the displayed range for $name', ({ rows, anchor, target, expected }) => {
    const f = fixture(rows, anchor); const before = structuredClone(f.document); f.select(target);
    expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith(expected); expect(f.document).toEqual(before); expect(f.selectionAnchor.current).toBe(target);
    expect(f.outlinerSearch.current).toEqual({ query: '', at: 0 });
  });
  it.each(['ctrlKey', 'metaKey'])('adds a displayed range under %s without adding filtered objects', (modifier) => {
    const f = fixture(['group', 'child-a'], 'group', ['lower']);
    f.select('child-a', { shiftKey: true, [modifier]: true });
    expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith(['lower', 'group', 'child-a']);
  });
  it('uses only the clicked target when the prior anchor is no longer displayed', () => {
    const f = fixture(['upper', 'group', 'lower'], 'child-b'); f.select('upper');
    expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith(['upper']);
  });
  it('keeps range selection within the clicked vector layer and authored objects', () => {
    const f = fixture(['upper', 'foreign', 'constructor', 'missing', 'group', 'lower']); f.select('group');
    expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith(['upper', 'group']);
  });
  it.each([{}, { ctrlKey: true }, { metaKey: true }])('retains plain and additive-click behavior (%j)', (event) => {
    const f = fixture(['upper', 'group', 'lower']); f.select('lower', event);
    if ('ctrlKey' in event || 'metaKey' in event) expect(f.toggleSelectedObject).toHaveBeenCalledExactlyOnceWith('lower');
    else expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith(['lower']);
    expect(f.objectListRef.current.querySelectorAll).not.toHaveBeenCalled(); expect(f.selectionAnchor.current).toBe('lower');
  });
});
