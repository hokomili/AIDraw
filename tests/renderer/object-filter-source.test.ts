import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEXT_STYLE, HUMAN_ACTOR, IDENTITY_TRANSFORM, applyTransaction, createId, createIllustrationDocument, nowIso, type CanvasOperation, type CanvasTransaction, type IllustrationDocument, type TextObject } from '@aidraw/core';

const app = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ObjectFilterStack')!;
const parent = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ObjectInspector')!;
const types = ['brightness', 'contrast', 'saturation', 'hue', 'blur'] as const;
type FilterType = typeof types[number];
type FilterFixtureDocument = IllustrationDocument & { layers: Record<string, IllustrationDocument['layers'][string] & { objectIds?: string[] }> };
function fixtureDocument(document: IllustrationDocument, layerId: string): FilterFixtureDocument {
  if (document.layers[layerId]?.type !== 'vector') throw new Error('Expected the object-filter fixture target vector layer.');
  return document as FilterFixtureDocument;
}
function binding(name: string) {
  let result!: ts.VariableDeclaration;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(app) === name) result = node; ts.forEachChild(node, visit); };
  visit(parent); return result.initializer!.getText(app);
}
function evaluate(value: string, context: Record<string, unknown>) {
  return runInNewContext(ts.transpileModule('(' + value + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
}
function textObject(id: string, layerId: string): TextObject {
  const time = nowIso();
  return { id, layerId, revision: 0, name: 'Filter target ' + id, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 0.7, blendMode: 'multiply', transform: { ...IDENTITY_TRANSFORM, x: 7, y: 9 }, type: 'text', text: 'Asset', width: 100, height: 80, align: 'left', lineHeight: 1.2, ranges: [{ ...DEFAULT_TEXT_STYLE, start: 0, end: 5, color: '#12345680', fontWeight: 700 }], filters: types.map((type, index) => ({ type, value: type === 'hue' ? 15 : type === 'blur' ? 2 : index / 10 })) };
}
function renderer(object: TextObject, onReplace: (object: TextObject, label: string) => void) {
  const values: any[] = [], cleanups = new Map<number, () => void>(), sources = new Map<string, { isConnected: boolean; value: string; disabled: boolean }>();
  let cursor = 0, ordinal = 0;
  const createElement = (type: unknown, props: any, ...children: unknown[]) => {
    if (type === 'input' || type === 'select' || type === 'button') {
      const key = String(type) + ':' + String(props['aria-label'] ?? props.title ?? '') + ':' + ordinal++;
      const source = sources.get(key) ?? { isConnected: true, value: String(props.value ?? ''), disabled: Boolean(props.disabled) };
      sources.set(key, source); source.value = String(props.value ?? ''); source.disabled = Boolean(props.disabled);
      if (typeof props.ref === 'function') props.ref(source);
      props = { ...props, source };
    }
    return { type, props: { ...props, children } };
  };
  const renderComponent = evaluate(component.getText(app), {
    React: { createElement }, ArrowUp: 'span', ArrowDown: 'span', Trash2: 'span',
    useRef: (initial: unknown) => { const index = cursor++; return values[index] ?? (values[index] = { current: initial }); },
    useState: (initial: unknown) => { const index = cursor++; if (!(index in values)) values[index] = initial; return [values[index], (next: unknown) => { values[index] = next; }]; },
    useLayoutEffect: (setup: () => void | (() => void), deps: unknown[]) => {
      const index = cursor++, previous = values[index];
      if (previous?.length === deps.length && previous.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
      values[index] = deps; cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) cleanups.set(index, cleanup);
    },
  });
  const descendants = (node: any): any[] => Array.isArray(node) ? node.flatMap(descendants) : node?.props ? [node, ...descendants(node.props.children)] : [];
  return { render: () => { cursor = 0; ordinal = 0; return descendants(renderComponent({ object, onReplace })); }, dispose: () => cleanups.forEach(cleanup => cleanup()) };
}
function perform(mode: 'field' | 'add' | 'earlier' | 'later' | 'remove' | 'clear', type: FilterType = 'brightness') {
  const document = createIllustrationDocument(), layer = Object.values(document.layers).find(value => value.type === 'vector')!;
  const object = textObject('filter-target', layer.id), sibling = textObject('filter-sibling', layer.id);
  document.objects[object.id] = object; document.objects[sibling.id] = sibling; layer.objectIds.push(object.id, sibling.id);
  const before = fixtureDocument(structuredClone(document), layer.id); let result!: ReturnType<typeof applyTransaction>;
  const submit = vi.fn((label: string, operations: CanvasOperation[], documentId: string, revision: number) => {
    result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('operation'), documentId, expectedDocumentRevision: revision, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations } as CanvasTransaction);
  });
  const apply = evaluate(binding('apply'), { document, applyTransaction: submit }), replace = evaluate(binding('replace'), { document, object, apply, useEditorStore: { getState: () => ({ snapshot: { activeDocument: document }, selectedEntityIds: [object.id] }) } });
  const fixture = renderer(object, replace), expected = structuredClone(object.filters!); let control: any; let label: string;
  const event = (props: any) => ({ currentTarget: props.source, target: props.source, defaultPrevented: false, detail: 1 });
  try {
    if (mode === 'field') {
      const value = type === 'hue' ? 97 : type === 'blur' ? 7.5 : 0.45;
      control = fixture.render().find(node => node.props['aria-label'] === type + ' filter value')!.props;
      control.source.value = String(value); control.onChange(event(control)); expected[types.indexOf(type)].value = value; label = 'Change ' + type + ' filter';
    } else if (mode === 'add') {
      const select = fixture.render().find(node => node.props['aria-label'] === 'New object filter')!.props;
      select.source.value = type; select.onChange(event(select));
      control = fixture.render().find(node => node.type === 'button' && node.props.children.includes('+ Add'))!.props; control.onClick(event(control));
      expected.push({ type, value: type === 'hue' ? 15 : type === 'blur' ? 2 : 0.15 }); label = 'Add ' + type + ' filter';
    } else {
      const elements = fixture.render();
      if (mode === 'earlier' || mode === 'later') {
        const index = mode === 'earlier' ? 1 : 0;
        control = elements.filter(node => node.props.title === (mode === 'earlier' ? 'Move filter earlier' : 'Move filter later'))[index].props;
        [expected[0], expected[1]] = [expected[1], expected[0]]; label = 'Reorder object filters';
      } else if (mode === 'remove') { control = elements.filter(node => node.props.title === 'Remove filter')[2].props; expected.splice(2, 1); label = 'Remove saturation filter'; }
      else { control = elements.find(node => node.type === 'button' && node.props.children.includes('Clear'))!.props; expected.splice(0); label = 'Clear object filters'; }
      control.onClick(event(control));
    }
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]).toEqual([label!, [{ kind: 'illustration.object.replace', object: { ...object, filters: expected }, expectedRevision: object.revision }], document.id, document.revision]);
    const edited = fixtureDocument(result.document as IllustrationDocument, layer.id), target = edited.objects[object.id] as TextObject;
    expect(target.filters).toEqual(expected);
    expect({ text: target.text, ranges: target.ranges, transform: target.transform, width: target.width, height: target.height, opacity: target.opacity, blendMode: target.blendMode }).toEqual({ text: object.text, ranges: object.ranges, transform: object.transform, width: object.width, height: object.height, opacity: object.opacity, blendMode: object.blendMode });
    expect(edited.objects[sibling.id]).toEqual(before.objects[sibling.id]);
    expect(edited.layers[layer.id].objectIds).toEqual(before.layers[layer.id].objectIds);
    const restored = fixtureDocument(applyTransaction(edited, result.inverse).document as IllustrationDocument, layer.id), restoredTarget = restored.objects[object.id] as TextObject;
    expect(restoredTarget.filters).toEqual(before.objects[object.id].filters);
    expect({ text: restoredTarget.text, ranges: restoredTarget.ranges, transform: restoredTarget.transform, opacity: restoredTarget.opacity }).toEqual({ text: object.text, ranges: object.ranges, transform: object.transform, opacity: object.opacity });
    expect(restored.objects[sibling.id]).toEqual(before.objects[sibling.id]);
    expect(restored.layers[layer.id].objectIds).toEqual(before.layers[layer.id].objectIds);
    expect(document).toEqual(before);
  } finally { fixture.dispose(); }
}
describe('actual object filter controls and parent canonical Undo', () => {
  it.each(types)('changes %s through the actual parent and canonical Undo', type => perform('field', type));
  it.each(['brightness', 'hue', 'blur'] as const)('adds %s through the actual parent and canonical Undo', type => perform('add', type));
  it.each(['earlier', 'later'] as const)('reorders %s through the actual parent and canonical Undo', mode => perform(mode));
  it.each(['remove', 'clear'] as const)('retains %s through the actual parent and canonical Undo', mode => perform(mode));
});
