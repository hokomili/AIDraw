import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, replaceStyledText, type TextObject } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { illustrationTextObjectIsEditable } from '../../src/renderer/canvas/illustration-text-editor';

const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing text handler ' + name);
  if (name === 'beginTextEdit') {
    context.gestureRef ??= { current: undefined };
    context.cancelGesture ??= handler('cancelGesture', context);
  }
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
function fixture() {
  const document = createIllustrationDocument('Inline text'); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const time = nowIso();
  const object: TextObject = { id: 'caption', type: 'text', name: 'Caption', layerId: layer.id, revision: 0, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, text: 'Old text', width: 90, height: 30, align: 'left', lineHeight: 1.2, ranges: [{ start: 0, end: 8, fontFamily: 'Arial', fontSize: 12, fontWeight: 400, fontStyle: 'normal', color: '#123456', letterSpacing: 0 }] };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const promise = new Promise<boolean>((done, fail) => { resolve = done; reject = fail; });
  const closing = { current: false }; const session = { id: 'opening-one', object, draft: 'Changed text' }; const current = { current: session as typeof session | undefined }; const notify = vi.fn(); const focus = vi.fn(); const frames: Array<() => void> = [];
  const apply = vi.fn(() => promise); const state = { snapshot: { activeDocument: document }, notify };
  const context: Record<string, unknown> = { document, textEdit: session, textEditRef: current, textEditClosingRef: closing, mountedRef: { current: true }, setTextEditPending: vi.fn(), setGesture: vi.fn(), setSelectedId: vi.fn(), createId, structuredClone, replaceStyledText, apply,
    setTextEdit: (next: typeof session | undefined) => { current.current = next; context.textEdit = next; }, canvasRef: { current: { focus } }, textEditorRef: { current: { focus } },
    useEditorStore: { getState: () => state }, illustrationTextObjectIsEditable: vi.fn(() => true), window: { requestAnimationFrame: (callback: () => void) => { frames.push(callback); } },
  };
  for (const name of ['beginTextEdit', 'cancelTextEdit', 'commitTextEdit', 'updateTextDraft', 'onTextEditorKeyDown']) context[name] = handler(name, context);
  return { context, closing, current, notify, focus, frames, apply, resolve, reject, object, state, document, commit: context.commitTextEdit as (focus?: boolean) => Promise<void>, begin: (target: TextObject) => {
    const published = structuredClone(state.snapshot.activeDocument);
    published.objects[target.id] = structuredClone(target);
    const targetLayer = published.layers[target.layerId];
    if (targetLayer?.type === 'vector' && !targetLayer.objectIds.includes(target.id)) targetLayer.objectIds.push(target.id);
    state.snapshot.activeDocument = published;
    (context.beginTextEdit as (object: TextObject) => void)(target);
  } };
}

describe('inline illustration text action ownership (source callbacks)', () => {
  it('does not close a newer text edit when the previous save reply arrives', async () => {
    const f = fixture(); const pending = f.commit(); f.begin({ ...f.object, id: 'new-caption', text: 'New draft' }); const newer = f.current.current;
    f.resolve(true); await pending; expect(f.current.current).toBe(newer); expect(f.closing.current).toBe(false);
  });
  it('retains a failed draft and releases submission ownership after a rejected reply', async () => {
    const f = fixture(); const original = f.current.current; const pending = f.commit().catch(() => undefined); f.reject(new Error('Lost reply')); await pending;
    expect(f.current.current).toBe(original); expect(f.closing.current).toBe(false); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning');
  });

  it('holds the submitted draft across repeated events and accepts edits after a refusal', async () => {
    const f = fixture(); const original = f.current.current; const pending = f.commit();
    (f.context.updateTextDraft as (draft: string) => void)('Typed during submission'); await f.commit(); expect(f.current.current).toBe(original); expect(f.apply).toHaveBeenCalledOnce();
    f.resolve(false); await pending; (f.context.updateTextDraft as (draft: string) => void)('Explicit retry draft'); expect(f.current.current?.draft).toBe('Explicit retry draft'); expect(f.closing.current).toBe(false);
    expect(source.includes('readOnly={textEditPending}')).toBe(true); expect(source.includes('aria-busy={textEditPending}')).toBe(true);
  });

  it('reads the latest draft synchronously when blur commits before a renderer refresh', async () => {
    const f = fixture(); (f.context.updateTextDraft as (draft: string) => void)('Latest local text'); const pending = f.commit();
    expect(f.apply).toHaveBeenCalledWith('Edit text on canvas', [expect.objectContaining({ object: expect.objectContaining({ text: 'Latest local text' }), expectedRevision: f.object.revision })], f.document.revision);
    f.resolve(true); await pending; expect(f.current.current).toBeUndefined();
  });

  it.each(['new-opening', 'cancel', 'unmount'] as const)('retires failed-save focus recovery after %s', async (change) => {
    const f = fixture(); const pending = f.commit(); f.resolve(false); await pending; expect(f.frames).toHaveLength(1);
    if (change === 'new-opening') f.begin({ ...f.object, text: 'Another opening' });
    if (change === 'cancel') (f.context.cancelTextEdit as () => void)();
    if (change === 'unmount') (f.context.mountedRef as { current: boolean }).current = false;
    f.focus.mockClear(); f.frames.forEach((callback) => callback()); expect(f.focus).not.toHaveBeenCalled();
  });

  it('does not unlock or close a newer pending save when an older reply arrives', async () => {
    const f = fixture(); let finishSecond!: (value: boolean) => void; f.apply.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishSecond = resolve; }));
    const first = f.commit(); f.begin({ ...f.object, text: 'New source' }); (f.context.updateTextDraft as (draft: string) => void)('New changed draft'); const second = f.commit(); const newer = f.current.current;
    finishSecond(true); await first; expect(f.current.current).toBe(newer); expect(f.closing.current).toBe(true);
    f.resolve(false); await second; expect(f.current.current).toBe(newer); expect(f.closing.current).toBe(false);
  });

  it('refuses another document or ineligible text without applying and keeps the draft', async () => {
    for (const reason of ['document', 'locked']) {
      const f = fixture(); const before = f.current.current;
      if (reason === 'document') f.state.snapshot.activeDocument = { ...f.document, id: 'different-document' };
      else (f.context.illustrationTextObjectIsEditable as ReturnType<typeof vi.fn>).mockReturnValue(false);
      await f.commit(); expect(f.apply).not.toHaveBeenCalled(); expect(f.current.current).toBe(before); expect(f.closing.current).toBe(false);
    }
  });

  it.each(['defaultPrevented', 'isComposing'] as const)('leaves text-editor Escape and commit keys alone when %s', (flag) => {
    const f = fixture(); const run = f.context.onTextEditorKeyDown as (event: unknown) => void;
    for (const key of ['Escape', 'Enter']) {
      const event = { key, ctrlKey: true, defaultPrevented: flag === 'defaultPrevented', nativeEvent: { isComposing: flag === 'isComposing' }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      run(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.current.current).toBeDefined(); expect(f.apply).not.toHaveBeenCalled();
    }
  });

  it('commits one canonical styled replacement and restores exact text/ranges through Undo', async () => {
    const f = fixture(); const before = structuredClone(f.object); let result: ReturnType<typeof applyTransaction> | undefined;
    const apply = vi.fn(async (label, operations, revision) => {
      result = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('human-op'), documentId: f.document.id, expectedDocumentRevision: revision, label, operations, actor: HUMAN_ACTOR, createdAt: nowIso() });
      f.state.snapshot.activeDocument = result.document as typeof f.document; return true;
    });
    f.context.apply = apply; await f.commit(); expect(apply).toHaveBeenCalledOnce(); expect((result!.document as typeof f.document).objects[f.object.id]).toMatchObject({ text: 'Changed text' }); expect(f.current.current).toBeUndefined();
    const undone = applyTransaction(result!.document, result!.inverse).document as typeof f.document; const restored = undone.objects[f.object.id];
    // Undo restores authored content; it remains a canonical edit with updated metadata.
    expect(restored).toEqual({ ...before, revision: restored.revision, updatedAt: restored.updatedAt });
  });
});


const textKey = (key: string, flags: Record<string, unknown> = {}) => ({ key, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
describe('inline illustration text keyboard modifier ownership', () => {
  it.each([
    ['Escape', { altKey: true }], ['Escape', { ctrlKey: true }], ['Escape', { metaKey: true }], ['Escape', { shiftKey: true }],
    ['Enter', { altKey: true, ctrlKey: true }], ['Enter', { altKey: true, metaKey: true }], ['Enter', { ctrlKey: true, metaKey: true }], ['Enter', { ctrlKey: true, shiftKey: true }], ['Enter', { metaKey: true, shiftKey: true }],
  ] as const)('preserves the draft and key for foreign %s modifiers %j', (key, flags) => {
    const f = fixture(), before = f.current.current, document = JSON.stringify(f.document), input = textKey(key, flags);
    (f.context.onTextEditorKeyDown as (event: unknown) => void)(input);
    expect(f.current.current).toBe(before); expect(f.closing.current).toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.focus).not.toHaveBeenCalled();
    expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled(); expect(JSON.stringify(f.document)).toBe(document);
  });
  it.each([false, true])('retains native multiline Enter with Shift=%s', shiftKey => {
    const f = fixture(), before = f.current.current, input = textKey('Enter', { shiftKey });
    (f.context.onTextEditorKeyDown as (event: unknown) => void)(input);
    expect(f.current.current).toBe(before); expect(f.closing.current).toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.focus).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it('retains ordinary Escape draft cancellation and canvas focus without applying', () => {
    const f = fixture(), input = textKey('Escape'); (f.context.onTextEditorKeyDown as (event: unknown) => void)(input);
    expect(f.current.current).toBeUndefined(); expect(f.closing.current).toBe(true); expect(f.apply).not.toHaveBeenCalled(); expect(f.focus).toHaveBeenCalledOnce(); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce();
  });
  it.each(['ctrlKey', 'metaKey'])('commits and undoes exact styled content through ordinary %s+Enter', async flag => {
    const f = fixture(), before = structuredClone(f.object), input = textKey('Enter', { [flag]: true }); let result: ReturnType<typeof applyTransaction> | undefined;
    const apply = vi.fn(async (label, operations, revision) => {
      result = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('human-op'), documentId: f.document.id, expectedDocumentRevision: revision, label, operations, actor: HUMAN_ACTOR, createdAt: nowIso() }); f.state.snapshot.activeDocument = result.document as typeof f.document; return true;
    });
    const commit = f.context.commitTextEdit as (restoreFocus?: boolean) => Promise<void>; let submission: Promise<void> | undefined;
    f.context.commitTextEdit = (restoreFocus?: boolean) => { submission = commit(restoreFocus); return submission; };
    f.context.apply = apply; (f.context.onTextEditorKeyDown as (event: unknown) => void)(input);
    if (!submission) throw new Error('The keyboard callback did not start its commit'); await submission;
    expect(apply).toHaveBeenCalledOnce(); expect((result!.document as typeof f.document).objects[f.object.id]).toMatchObject({ text: 'Changed text' }); expect(f.current.current).toBeUndefined(); expect(f.closing.current).toBe(false); expect(f.focus).toHaveBeenCalledOnce(); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce();
    const undone = applyTransaction(result!.document, result!.inverse).document as typeof f.document, restored = undone.objects[f.object.id]; expect(restored).toEqual({ ...before, revision: restored.revision, updatedAt: restored.updatedAt });
  });
});


function canvasTextOpeningFixture() {
  const f = fixture(); f.current.current = undefined; f.context.textEdit = undefined;
  Object.assign(f.context, { pathPointsRef: { current: [] }, tool: 'select', selectedIds: [f.object.id], illustrationTextObjectIsEditable });
  Object.defineProperties(f.state, {
    selectedTool: { get: () => f.context.tool },
    selectedEntityIds: { get: () => f.context.selectedIds },
  });
  return { ...f, run: handler('onCanvasKeyDown', f.context) };
}
describe('canvas illustration text opening modifier ownership', () => {
  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])('preserves %s Enter without opening or canceling canvas work', flag => {
    const f = canvasTextOpeningFixture(), before = JSON.stringify(f.document), input = textKey('Enter', { [flag]: true }); f.run(input);
    expect(f.current.current).toBeUndefined(); expect(f.context.setGesture).not.toHaveBeenCalled(); expect(f.context.setSelectedId).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(JSON.stringify(f.document)).toBe(before); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it('opens the selected editable text through ordinary Enter without applying', () => {
    const f = canvasTextOpeningFixture(), before = JSON.stringify(f.document), input = textKey('Enter'); f.run(input);
    expect(f.current.current?.draft).toBe(f.object.text); expect(f.current.current?.object).toEqual(f.object); expect(f.context.setGesture).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.context.setSelectedId).toHaveBeenCalledExactlyOnceWith(f.object.id); expect(f.apply).not.toHaveBeenCalled(); expect(JSON.stringify(f.document)).toBe(before); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(['tool', 'empty', 'multiple', 'locked', 'hidden'] as const)('retains Enter when the text-opening gate is %s', gate => {
    const f = canvasTextOpeningFixture();
    if (gate === 'tool') f.context.tool = 'brush'; else if (gate === 'empty') f.context.selectedIds = []; else if (gate === 'multiple') f.context.selectedIds = [f.object.id, 'another-selection']; else if (gate === 'locked') f.object.locked = true; else f.object.visible = false;
    const before = JSON.stringify(f.document), input = textKey('Enter'); f.run(input);
    expect(f.current.current).toBeUndefined(); expect(f.context.setGesture).not.toHaveBeenCalled(); expect(f.context.setSelectedId).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(JSON.stringify(f.document)).toBe(before); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(['defaultPrevented', 'isComposing'] as const)('preserves %s Enter', flag => {
    const f = canvasTextOpeningFixture(), input = textKey('Enter', flag === 'defaultPrevented' ? { defaultPrevented: true } : { nativeEvent: { isComposing: true } }); f.run(input);
    expect(f.current.current).toBeUndefined(); expect(f.context.setGesture).not.toHaveBeenCalled(); expect(f.context.setSelectedId).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
});
