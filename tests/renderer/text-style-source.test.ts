import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, DEFAULT_TEXT_STYLE, MAX_ILLUSTRATION_TEXT_LENGTH, IDENTITY_TRANSFORM, applyTextStyleRange, applyTransaction as reduceTransaction, createId, createIllustrationDocument, nowIso, replaceStyledText, textStyleAt, type CanvasOperation, type CanvasTransaction, type IllustrationDocument, type TextObject } from '@aidraw/core';
import { colorWithRgb } from '../../src/common/palette-color';

const app = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TextInspector')!;
const parent = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ObjectInspector')!;
function binding(name: string) {
  let value!: ts.VariableDeclaration;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(app) === name) value = node; ts.forEachChild(node, visit); };
  visit(parent); return value.initializer!.getText(app);
}
function evaluate(expression: string, context: Record<string, unknown>) {
  return runInNewContext(ts.transpileModule('(' + expression + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
}
function textObject(id: string, layerId: string): TextObject {
  const time = nowIso();
  return { id, layerId, revision: 0, name: 'Typography ' + id, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 0.7, blendMode: 'multiply', transform: { ...IDENTITY_TRANSFORM, x: 7, y: 9 }, type: 'text', text: 'abcdef', width: 100, height: 80, align: 'left', lineHeight: 1.2, ranges: [{ ...DEFAULT_TEXT_STYLE, start: 0, end: 3, color: '#12345680', fontWeight: 400 }, { ...DEFAULT_TEXT_STYLE, start: 3, end: 6, color: '#abcdef00', fontWeight: 600 }] };
}
function membership(document: IllustrationDocument, layerId: string) {
  const layer = document.layers[layerId];
  if (layer.type !== 'vector') throw new Error('Expected the typography fixture vector layer.');
  return layer.objectIds;
}
function renderer(object: TextObject, onReplace: (object: TextObject, label: string) => Promise<boolean>) {
  const values: any[] = [], cleanups = new Map<number, () => void>(), sources = new Map<string, { isConnected: boolean; value: string; checked: boolean; disabled: boolean; selectionStart: number; selectionEnd: number }>();
  let cursor = 0, ordinal = 0;
  const descendants = (node: any): any[] => Array.isArray(node) ? node.flatMap(descendants) : node?.props ? [node, ...descendants(node.props.children)] : [];
  const renderComponent = evaluate(component.getText(app), {
    React: { createElement: (type: unknown, props: any, ...children: unknown[]) => ({ type, props: { ...props, children } }) },
    MapSetupDisclosure: 'text-styling-disclosure', useEditorStore: Object.assign((select: (state: any) => unknown) => select({ workspaceLayoutPreferences: {} }), { getState: () => ({ workspaceLayoutPreferences: {} }) }),
    ConfirmedNumberInput: 'confirmed-number', ConfirmedTextInput: 'confirmed-text', MAX_ILLUSTRATION_TEXT_LENGTH, textStyleAt, applyTextStyleRange, replaceStyledText, colorWithRgb,
    useRef: (initial: unknown) => { const index = cursor++; return values[index] ?? (values[index] = { current: initial }); },
    useState: (initial: unknown) => { const index = cursor++; if (!(index in values)) values[index] = initial; return [values[index], (next: any) => { values[index] = typeof next === 'function' ? next(values[index]) : next; }]; },
    usePointerState: (initial: unknown) => { const index = cursor++; if (!(index in values)) values[index] = { current: initial }; const ref = values[index]; return [ref.current, (next: any) => { ref.current = typeof next === 'function' ? next(ref.current) : next; }, ref]; },
    useLayoutEffect: (setup: () => void | (() => void), deps: unknown[]) => { const index = cursor++, previous = values[index]; if (previous?.length === deps.length && previous.every((v: unknown, i: number) => Object.is(v, deps[i]))) return; values[index] = deps; cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) cleanups.set(index, cleanup); },
  });
  return {
    render: () => { cursor = 0; ordinal = 0; return descendants(renderComponent({ object, onReplace })).map(node => {
      if (!['input', 'select', 'textarea'].includes(String(node.type))) return node;
      const key = String(node.type) + ':' + String(node.props['aria-label'] ?? node.props.type ?? '') + ':' + ordinal++;
      const source = sources.get(key) ?? { isConnected: true, value: '', checked: false, disabled: false, selectionStart: 0, selectionEnd: 0 };
      sources.set(key, source); source.value = String(node.props.value ?? ''); source.checked = Boolean(node.props.checked); source.disabled = Boolean(node.props.disabled);
      if (typeof node.props.ref === 'function') node.props.ref(source);
      return { ...node, props: { ...node.props, source, onSelect: node.type === 'textarea' ? (event: any) => { source.selectionStart = event.currentTarget.selectionStart; source.selectionEnd = event.currentTarget.selectionEnd; return node.props.onSelect({ ...event, currentTarget: source }); } : node.props.onSelect } };
    }); },
    dispose: () => cleanups.forEach(cleanup => cleanup()),
  };
}
type Mode = 'weight' | 'italic' | 'underline' | 'color';
function perform(mode: Mode) {
  const document = createIllustrationDocument(), layer = Object.values(document.layers).find(value => value.type === 'vector');
  if (!layer || layer.type !== 'vector') throw new Error('Expected a typography target vector layer.');
  const object = textObject('style-target', layer.id), sibling = textObject('style-sibling', layer.id);
  document.objects[object.id] = object; document.objects[sibling.id] = sibling; layer.objectIds.push(object.id, sibling.id);
  const before = structuredClone(document); let result!: ReturnType<typeof reduceTransaction>;
  const submit = vi.fn((label: string, operations: CanvasOperation[], documentId: string, revision: number) => {
    result = reduceTransaction(document, { id: createId('tx'), clientOperationId: createId('operation'), documentId, expectedDocumentRevision: revision, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations } as CanvasTransaction);
    return Promise.resolve(true);
  });
  const apply = evaluate(binding('apply'), { document, applyTransaction: submit }), replace = evaluate(binding('replace'), { document, object, apply, useEditorStore: { getState: () => ({ snapshot: { activeDocument: document }, selectedEntityIds: [object.id] }) } });
  const fixture = renderer(object, replace);
  const patch: Parameters<typeof applyTextStyleRange>[3] = mode === 'weight' ? { fontWeight: 700 } : mode === 'italic' ? { fontStyle: 'italic' } : mode === 'underline' ? { underline: true } : style => ({ color: colorWithRgb(style.color, '#876543') });
  const expected = applyTextStyleRange(object, 1, 5, patch);
  try {
    fixture.render().find(node => node.type === 'textarea')!.props.onSelect({ currentTarget: { selectionStart: 1, selectionEnd: 5 } });
    const elements = fixture.render(), checkboxes = elements.filter(node => node.type === 'input' && node.props.type === 'checkbox');
    const control = mode === 'weight' ? elements.find(node => node.type === 'select')!.props : mode === 'italic' ? checkboxes[0].props : mode === 'underline' ? checkboxes[1].props : elements.find(node => node.props['aria-label'] === 'Text range color')!.props;
    control.source.value = mode === 'weight' ? '700' : '#876543'; control.source.checked = true;
    control.onChange({ currentTarget: control.source, target: control.source });
    expect(submit).toHaveBeenCalledOnce();
    expect(submit.mock.calls[0]).toEqual(['Style text range', [{ kind: 'illustration.object.replace', object: expected, expectedRevision: object.revision }], document.id, document.revision]);
    const edited = result.document as IllustrationDocument, target = edited.objects[object.id] as TextObject;
    expect(target.ranges).toEqual(expected.ranges);
    expect(target.text).toBe(object.text);
    expect({ transform: target.transform, width: target.width, height: target.height, align: target.align, lineHeight: target.lineHeight, opacity: target.opacity, blendMode: target.blendMode }).toEqual({ transform: object.transform, width: object.width, height: object.height, align: object.align, lineHeight: object.lineHeight, opacity: object.opacity, blendMode: object.blendMode });
    expect(edited.objects[sibling.id]).toEqual(before.objects[sibling.id]);
    expect(membership(edited, layer.id)).toEqual(membership(before, layer.id));
    const restored = reduceTransaction(edited, result.inverse).document as IllustrationDocument, restoredTarget = restored.objects[object.id] as TextObject;
    expect(restoredTarget.ranges).toEqual((before.objects[object.id] as TextObject).ranges);
    expect({ text: restoredTarget.text, transform: restoredTarget.transform, width: restoredTarget.width, height: restoredTarget.height, align: restoredTarget.align, lineHeight: restoredTarget.lineHeight, opacity: restoredTarget.opacity }).toEqual({ text: object.text, transform: object.transform, width: object.width, height: object.height, align: object.align, lineHeight: object.lineHeight, opacity: object.opacity });
    expect(restored.objects[sibling.id]).toEqual(before.objects[sibling.id]);
    expect(membership(restored, layer.id)).toEqual(membership(before, layer.id));
    expect(document).toEqual(before);
  } finally { fixture.dispose(); }
}
describe('actual typography fields and parent canonical Undo', () => {
  it.each(['weight', 'italic', 'underline', 'color'] as const)('retains partial-range %s through the actual parent and canonical Undo', mode => perform(mode));
});
