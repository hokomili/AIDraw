import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, replaceStyledText, type CanvasOperation, type GroupLayer, type GroupObject, type IllustrationDocument, type IllustrationObject, type TextObject, type VectorLayer } from '@aidraw/core';
import { illustrationTextObjectIsEditable } from '../../src/renderer/canvas/illustration-text-editor';

const subject = process.env.AIDRAW_TEXT_SCENE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted text scene-eligibility subject is required.');
const finalSubject = subject === 'final', timestamp = '2026-10-15T00:00:00.000Z';
const base = (id: string, layerId: string) => ({ id, revision: 0, name: id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, layerId, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: structuredClone(IDENTITY_TRANSFORM) });
function scene() {
  const document = createIllustrationDocument('Text edit scene membership'), layer = Object.values(document.layers).find((item): item is VectorLayer => item.type === 'vector');
  if (!layer) throw new Error('Expected vector layer');
  const text: TextObject = { ...base('caption', layer.id), type: 'text', text: 'Text', width: 160, height: 40, align: 'left', lineHeight: 1.2,
    ranges: [{ start: 0, end: 4, fontFamily: 'sans-serif', fontSize: 16, fontWeight: 400, fontStyle: 'normal', color: '#123456', letterSpacing: 0, underline: false }] };
  document.objects = { [text.id]: text }; layer.objectIds = [text.id]; return { document, layer, text, candidate: text as IllustrationObject };
}
type Scene = ReturnType<typeof scene>;
function objectGroup(s: Scene, target: IllustrationObject = s.text, id = 'object-group'): GroupObject {
  const group: GroupObject = { ...base(id, s.layer.id), type: 'group', childIds: [target.id] }; s.document.objects[id] = group; s.layer.objectIds.push(id); return group;
}
function layerGroup(s: Scene): GroupLayer {
  const group: GroupLayer = { id: 'layer-group', revision: 0, name: 'Layer group', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, type: 'group', visible: true, locked: false, opacity: 1, blendMode: 'normal', childIds: [s.layer.id] };
  s.document.layers[group.id] = group; s.layer.parentId = group.id; s.document.layerIds = s.document.layerIds.map(id => id === s.layer.id ? group.id : id); return group;
}
const changedScenes: Array<{ name: string; arrange: (s: Scene) => void; currentTarget?: boolean }> = [
  { name: 'two visible object parents', currentTarget: true, arrange: s => { objectGroup(s, s.text, 'first-owner'); objectGroup(s, s.text, 'second-owner'); } },
  { name: 'hidden first owner followed by visible owner', currentTarget: true, arrange: s => { objectGroup(s, s.text, 'first-owner').visible = false; objectGroup(s, s.text, 'second-owner'); } },
  { name: 'cross-layer first owner followed by same-layer owner', currentTarget: true, arrange: s => { objectGroup(s, s.text, 'first-owner').layerId = 'another-layer'; objectGroup(s, s.text, 'second-owner'); } },
  { name: 'duplicate child membership in one owner', currentTarget: true, arrange: s => { objectGroup(s).childIds.push(s.text.id); } },
  { name: 'foreign copy with matching ID', arrange: s => { s.candidate = structuredClone(s.text); } },
  { name: 'object absent from the document dictionary', arrange: s => { delete s.document.objects[s.text.id]; } },
  { name: 'object stored under a mismatched key', arrange: s => { delete s.document.objects[s.text.id]; s.document.objects.alias = s.text; } },
  { name: 'object inherited from the dictionary prototype', arrange: s => { s.document.objects = Object.create({ [s.text.id]: s.text }); } },
  { name: 'vector layer key and value ID differ', currentTarget: true, arrange: s => { const id = s.layer.id; s.layer.id = 'different-layer-id'; s.document.layerIds = s.document.layerIds.map(item => item === id ? s.layer.id : item); } },
  { name: 'vector layer inherited from the dictionary prototype', currentTarget: true, arrange: s => { const others = { ...s.document.layers }; delete others[s.layer.id]; s.document.layers = Object.assign(Object.create({ [s.layer.id]: s.layer }), others); } },
  { name: 'layer parent key and value ID differ', currentTarget: true, arrange: s => { const group = layerGroup(s); delete s.document.layers[group.id]; s.document.layers['parent-alias'] = group; s.layer.parentId = 'parent-alias'; } },
  { name: 'object parent stored under a mismatched key', currentTarget: true, arrange: s => { const group = objectGroup(s); delete s.document.objects[group.id]; s.document.objects['parent-alias'] = group; } },
];
const controls: Array<{ name: string; expected: boolean; arrange: (s: Scene) => void }> = [
  { name: 'ordinary root text', expected: true, arrange: () => undefined },
  { name: 'grouped text with a root-only membership list', expected: true, arrange: s => { const group = objectGroup(s); s.layer.objectIds = [group.id]; } },
  { name: 'grouped text with a flat membership list', expected: true, arrange: s => { objectGroup(s); } },
  { name: 'nested visible object groups', expected: true, arrange: s => { objectGroup(s, objectGroup(s), 'outer-group'); } },
  { name: 'visible layer group', expected: true, arrange: s => { layerGroup(s); } },
  { name: 'hidden text', expected: false, arrange: s => { s.text.visible = false; } },
  { name: 'locked text', expected: false, arrange: s => { s.text.locked = true; } },
  { name: 'hidden object ancestor', expected: false, arrange: s => { objectGroup(s).visible = false; } },
  { name: 'locked object ancestor', expected: false, arrange: s => { objectGroup(s).locked = true; } },
  { name: 'hidden vector layer', expected: false, arrange: s => { s.layer.visible = false; } },
  { name: 'locked vector layer', expected: false, arrange: s => { s.layer.locked = true; } },
  { name: 'hidden layer ancestor', expected: false, arrange: s => { layerGroup(s).visible = false; } },
  { name: 'locked layer ancestor', expected: false, arrange: s => { layerGroup(s).locked = true; } },
  { name: 'detached text root', expected: false, arrange: s => { s.layer.objectIds = []; } },
  { name: 'detached layer root', expected: false, arrange: s => { s.document.layerIds = s.document.layerIds.filter(id => id !== s.layer.id); } },
  { name: 'missing layer parent', expected: false, arrange: s => { s.layer.parentId = 'missing'; } },
  { name: 'unlinked layer parent', expected: false, arrange: s => { layerGroup(s).childIds = []; } },
  { name: 'cyclic object ancestry', expected: false, arrange: s => { const inner = objectGroup(s), outer = objectGroup(s, inner, 'outer-group'); inner.childIds.push(outer.id); } },
  { name: 'cyclic layer ancestry', expected: false, arrange: s => { const group = layerGroup(s); group.parentId = s.layer.id; } },
];

const canvasSource = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const canvasTree = ts.createSourceFile('IllustrationCanvas.tsx', canvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const handlers = new Map<string, string>();
const locate = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['onCanvasKeyDown', 'beginTextEdit', 'commitTextEdit'].includes(node.name.getText(canvasTree)) && node.initializer) handlers.set(node.name.getText(canvasTree), node.initializer.getText(canvasTree));
  ts.forEachChild(node, locate);
};
locate(canvasTree);
function bind(name: string, context: Record<string, any>): (...args: any[]) => any {
  const source = handlers.get(name); if (!source) throw new Error('Missing actual canvas callback ' + name);
  const programme = ts.transpileModule('const result = (' + source + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS } }).outputText;
  return runInNewContext('(() => {' + programme + '; return result; })()', context);
}
function editing() {
  const s = scene(), state = { snapshot: { activeDocument: s.document }, selectedTool: 'select', selectedEntityIds: [s.text.id], notify: vi.fn() };
  const editRef = { current: undefined as { id: string; object: TextObject; draft: string } | undefined }, closing = { current: false }, mounted = { current: true };
  const pending = vi.fn(), selected = vi.fn(), cancelGesture = vi.fn(async () => undefined), apply = vi.fn<(label: string, operations: CanvasOperation[], expectedRevision: number) => Promise<boolean>>().mockResolvedValue(false), focus = vi.fn(), frames: Array<() => void> = [];
  const publish = vi.fn((value: typeof editRef.current) => { editRef.current = value; });
  const context: Record<string, any> = { document: s.document, useEditorStore: { getState: () => state }, mountedRef: mounted, illustrationTextObjectIsEditable,
    textEditRef: editRef, textEditClosingRef: closing, setTextEditPending: pending, setSelectedId: selected, setTextEdit: publish, cancelGesture, createId: () => 'text-edit-opening',
    structuredClone, replaceStyledText, apply, canvasRef: { current: { focus } }, textEditorRef: { current: { focus } }, window: { requestAnimationFrame: (callback: () => void) => { frames.push(callback); } },
    pathPointsRef: { current: [] }, setPathPoints: vi.fn() };
  context.beginTextEdit = bind('beginTextEdit', context);
  const key = bind('onCanvasKeyDown', context), commit = bind('commitTextEdit', context);
  const event = (overrides: Record<string, unknown> = {}) => {
    const target = { isConnected: true };
    return { key: 'Enter', defaultPrevented: false, nativeEvent: { isComposing: false }, target, currentTarget: target, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
  };
  return { s, state, editRef, closing, mounted, pending, selected, publish, cancelGesture, apply, focus, frames, context, key, commit, event };
}
function deepFreeze(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value); for (const child of Object.values(value)) deepFreeze(child);
}

describe('illustration text scene ownership', () => {
  it.each(changedScenes)('[change] refuses $name', ({ arrange }) => {
    const s = scene(); arrange(s); const before = JSON.stringify(s.document), objects = s.document.objects, layers = s.document.layers;
    expect(illustrationTextObjectIsEditable(s.document, s.candidate)).toBe(!finalSubject);
    expect(JSON.stringify(s.document)).toBe(before); expect(s.document.objects).toBe(objects); expect(s.document.layers).toBe(layers);
  });
  it.each(controls)('retains $name', ({ arrange, expected }) => {
    const s = scene(); arrange(s); const before = JSON.stringify(s.document);
    expect(illustrationTextObjectIsEditable(s.document, s.candidate)).toBe(expected); expect(JSON.stringify(s.document)).toBe(before);
  });
  it.each(['__proto__', 'constructor', 'toString'])('allows own opaque text ID %s', id => {
    const s = scene(); delete s.document.objects[s.text.id]; s.text.id = id;
    Object.defineProperty(s.document.objects, id, { value: s.text, enumerable: true, configurable: true, writable: true }); s.layer.objectIds = [id];
    expect(illustrationTextObjectIsEditable(s.document, s.text)).toBe(true); expect(Object.hasOwn(s.document.objects, id)).toBe(true);
  });
  it('reads a deeply frozen valid snapshot without rewriting it', () => {
    const s = scene(); objectGroup(s); layerGroup(s); const before = JSON.stringify(s.document); deepFreeze(s.document);
    expect(illustrationTextObjectIsEditable(s.document, s.text)).toBe(true); expect(JSON.stringify(s.document)).toBe(before); expect(Object.isFrozen(s.text)).toBe(true);
  });
  it('uses a fresh scene query after protection changes', () => {
    const s = scene(); expect(illustrationTextObjectIsEditable(s.document, s.text)).toBe(true); s.layer.locked = true;
    expect(illustrationTextObjectIsEditable(s.document, s.text)).toBe(false); s.layer.locked = false; expect(illustrationTextObjectIsEditable(s.document, s.text)).toBe(true);
  });
  it('declines missing or non-text candidates before reading the document', () => {
    let reads = 0; const document = new Proxy({}, { get() { reads++; throw new Error('Unexpected scene read'); } }) as IllustrationDocument;
    const group: GroupObject = { ...base('not-text', 'not-layer'), type: 'group', childIds: [] };
    expect(illustrationTextObjectIsEditable(document, undefined)).toBe(false); expect(illustrationTextObjectIsEditable(document, group)).toBe(false); expect(reads).toBe(0);
  });
});
describe('actual canvas text callbacks with real editability (controlled renderer and apply reply)', () => {
  it.each(changedScenes.filter(row => row.currentTarget))('[change] declines Enter for $name', ({ arrange }) => {
    const f = editing(); arrange(f.s); const before = JSON.stringify(f.s.document), event = f.event(); f.key(event);
    expect(f.editRef.current !== undefined).toBe(!finalSubject); expect(f.selected).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.cancelGesture).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
    expect(event.preventDefault).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it.each(changedScenes.filter(row => row.currentTarget))('[change] independently refuses beginTextEdit for $name', ({ arrange }) => {
    const f = editing(); arrange(f.s); const before = JSON.stringify(f.s.document); f.context.beginTextEdit(f.s.text);
    expect(f.publish).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.pending).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.selected).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
    expect(f.apply).not.toHaveBeenCalled(); expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it.each(changedScenes.filter(row => row.currentTarget))('[change] keeps an existing draft before an apply call for $name', async ({ arrange }) => {
    const f = editing(), session = { id: 'existing-text-opening', object: structuredClone(f.s.text), draft: 'Updated caption' }; f.editRef.current = session; arrange(f.s);
    const before = JSON.stringify(f.s.document); await f.commit();
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.state.notify).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.editRef.current).toBe(session); expect(f.closing.current).toBe(false); expect(f.pending.mock.calls.map(row => row[0])).toEqual([true, false]); expect(f.frames).toHaveLength(1); expect(JSON.stringify(f.s.document)).toBe(before);
    if (finalSubject) expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('Your draft is still open'), 'warning');
  });
  it('opens current valid text through the actual focused Enter route without applying artwork', () => {
    const f = editing(), before = JSON.stringify(f.s.document), event = f.event(); f.key(event);
    expect(f.editRef.current).toMatchObject({ draft: 'Text', object: f.s.text }); expect(f.editRef.current!.object).not.toBe(f.s.text); expect(f.selected).toHaveBeenCalledExactlyOnceWith(f.s.text.id);
    expect(f.cancelGesture).toHaveBeenCalledOnce(); expect(f.apply).not.toHaveBeenCalled(); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it('retains the valid revision-bound apply route under a controlled accepted reply', async () => {
    const f = editing(), session = { id: 'existing-text-opening', object: structuredClone(f.s.text), draft: 'Updated caption' }; f.editRef.current = session; f.apply.mockResolvedValue(true);
    const before = JSON.stringify(f.s.document); await f.commit();
    expect(f.apply).toHaveBeenCalledExactlyOnceWith('Edit text on canvas', [{ kind: 'illustration.object.replace', object: replaceStyledText(session.object, session.draft), expectedRevision: session.object.revision }], f.s.document.revision);
    expect(f.editRef.current).toBeUndefined(); expect(f.state.notify).not.toHaveBeenCalled(); expect(f.frames).toHaveLength(0); expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it.each(['defaultPrevented', 'isComposing'])('retains %s Enter without reading scene ownership', reason => {
    const f = editing(), event = f.event(reason === 'defaultPrevented' ? { defaultPrevented: true } : { nativeEvent: { isComposing: true } }); f.key(event);
    expect(f.editRef.current).toBeUndefined(); expect(f.pending).not.toHaveBeenCalled(); expect(f.selected).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
