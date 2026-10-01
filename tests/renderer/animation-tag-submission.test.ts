import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { animationTagDraftConflict, planAnimationTagDelete, planAnimationTagEdit } from '../../src/common/animation-tag-edit';
import { animationTagScopeMatches } from '../../src/renderer/animation-tag-timeline';
import { createAnimationTagRangeDraft, resolveAnimationTagRange } from '../../src/renderer/animation-tag-range';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'form' && node.attributes.getText(parsed).includes('submitTag()')) {
    const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onSubmit') as ts.JsxAttribute;
    declarations.set('submitTagForm', (attribute.initializer as ts.JsxExpression).expression!.getText(parsed));
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function callback(name: string, context: Record<string, unknown>): any {
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${declarations.get(name)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return action; })()`, context);
}
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const frame = sprite.frames[sprite.frameIds[0]];
  const second = createId('frame'); sprite.frames[second] = { ...structuredClone(frame), id: second }; sprite.frameIds.push(second);
  const original = { id: createId('tag'), name: 'Original', fromFrameId: frame.id, toFrameId: frame.id, direction: 'forward' as const, color: '#123456' }; sprite.tags = [original];
  const opening = { documentId: document.id, activeAssetId: sprite.id, spriteId: sprite.id, session: {}, original: structuredClone(original), draft: { ...original, name: 'Edited' } };
  const draftRef = { current: opening as any }; const visit = { current: true };
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const result = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; });
  const apply = vi.fn<(label: string, operations: CanvasOperation[], expectedRevision?: number) => Promise<boolean>>(() => result);
  const context: Record<string, any> = { document, sprite, tagDraftState: opening, tagDraftStateRef: draftRef, tagDraft: opening.draft,
    tagSubmissions: { current: new WeakSet() }, readPlaying: () => visit.current ? false : undefined, currentTimelineSprite: () => visit.current ? sprite : undefined,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) },
    setTagDraftState: (value: any) => { draftRef.current = typeof value === 'function' ? value(draftRef.current) : value; },
    beginFrameAction: vi.fn(), apply, notify: vi.fn(), planAnimationTagEdit, planAnimationTagDelete, animationTagScopeMatches, createId, createAnimationTagRangeDraft, resolveAnimationTagRange,
  };
  return { document, sprite, opening, draftRef, visit, context, apply, resolve, reject, change: callback('changeTagDraft', context), submit: callback('submitTag', context) };
}
function applyOperations(document: PixelDocument, operations: CanvasOperation[]) {
  const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Tag edit', createdAt: nowIso(), operations };
  return applyTransaction(document, transaction);
}

function authoredSprite(document: PixelDocument, id: string) { return { ...document.pixelAssets[id], revision: 0, updatedAt: '' }; }

function newTagFixture() {
  const f = fixture(); const opening = { documentId: f.document.id, activeAssetId: f.sprite.id, spriteId: f.sprite.id, session: {}, draft: {
    name: 'New tag', fromFrameId: f.sprite.frameIds[0], toFrameId: f.sprite.frameIds[1], direction: 'forward' as const, color: '#abcdef',
  } };
  f.draftRef.current = opening; Object.assign(f.context, { tagDraftState: opening, tagDraft: opening.draft });
  return { ...f, opening, change: callback('changeTagDraft', f.context), submit: callback('submitTag', f.context) };
}
function addedTagId(f: ReturnType<typeof newTagFixture>, call: number) {
  const operation = f.apply.mock.calls[call][1][0];
  if (operation.kind !== 'pixel.animation.tag.replace' || !operation.tag) throw new Error('Expected compact tag metadata');
  return operation.tag.id;
}

describe('animation tag draft submission', () => {
  it('keeps a retained range Reset stop on its owned opening and makes repeated reset inert', () => {
    const f = fixture(); callback('changeTagRange', f.context)('from', '2'); const reset = callback('resetTagRange', f.context); reset();
    expect(f.draftRef.current.rangeResetUsed).toBe(true); expect(f.draftRef.current.range).toBeUndefined(); expect(f.draftRef.current.draft).toEqual(f.opening.draft);
    const retained = f.draftRef.current; reset(); expect(f.draftRef.current).toBe(retained); expect(f.apply).not.toHaveBeenCalled();
  });
  it('does not carry range Reset retention into a replacement opening or let an old reset change it', () => {
    const f = fixture(); const reset = callback('resetTagRange', f.context); callback('changeTagRange', f.context)('from', '2'); reset();
    const replacement = { ...f.opening, session: {}, range: undefined }; f.draftRef.current = replacement; reset();
    expect(f.draftRef.current).toBe(replacement); expect(f.draftRef.current.rangeResetUsed).toBeUndefined(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('submits the latest numeric range with metadata and restores the original authored sprite on Undo', async () => {
    const f = fixture(); const changeRange = callback('changeTagRange', f.context);
    changeRange('from', '2'); changeRange('to', '2'); f.change({ name: 'Latest range', direction: 'reverse' });
    const pending = f.submit(); expect(f.apply).toHaveBeenCalledOnce();
    const committed = applyOperations(f.document, f.apply.mock.calls[0][1]);
    expect((committed.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ tags: [{ ...f.opening.original, name: 'Latest range', direction: 'reverse', fromFrameId: f.sprite.frameIds[1], toFrameId: f.sprite.frameIds[1] }] });
    expect(authoredSprite(applyTransaction(committed.document, committed.inverse).document as PixelDocument, f.sprite.id)).toEqual(authoredSprite(f.document, f.sprite.id));
    expect(f.document.pixelAssets[f.sprite.id]).toMatchObject({ tags: [f.opening.original] }); f.resolve(true); await pending;
  });

  it('refuses the latest incomplete range and allows a corrected explicit submission', async () => {
    const f = fixture(); const changeRange = callback('changeTagRange', f.context); changeRange('to', ''); await f.submit();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.draftRef.current.range.to).toBe('');
    changeRange('to', '2'); f.resolve(true); await f.submit(); expect(f.apply).toHaveBeenCalledOnce();
  });

  it('retains a stale range through source changes and resets only that range before retry', async () => {
    const f = fixture(); callback('changeTagRange', f.context)('to', '2'); f.change({ name: 'Keep metadata' });
    const changed = structuredClone(f.document); const sprite = changed.pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite'); sprite.frameIds.reverse();
    f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: changed } });
    await f.submit(); expect(f.apply).not.toHaveBeenCalled(); expect(f.draftRef.current.range.to).toBe('2');
    callback('resetTagRange', f.context)(); expect(f.draftRef.current).toMatchObject({ range: undefined, draft: { name: 'Keep metadata' } });
    f.resolve(true); await f.submit(); const operation = f.apply.mock.calls[0][1][0];
    if (operation.kind !== 'pixel.animation.tag.replace') throw new Error('Expected compact tag metadata');
    expect(operation.tag).toMatchObject({ name: 'Keep metadata', fromFrameId: f.opening.original.fromFrameId, toFrameId: f.opening.original.toFrameId });
  });

  it('rejects retired, busy and superseded range controls without changing the owned draft', () => {
    const f = fixture(); const changeRange = callback('changeTagRange', f.context); const reset = callback('resetTagRange', f.context);
    changeRange('to', '2'); const original = f.draftRef.current;
    for (const reason of ['busy', 'superseded', 'retired']) {
      const retained = { ...original, busy: reason === 'busy', session: reason === 'superseded' ? {} : original.session }; f.draftRef.current = retained; f.visit.current = reason !== 'retired';
      changeRange('from', ''); reset(); expect(f.draftRef.current).toBe(retained);
    }
  });

  it('keeps deletion independent of an unfinished numeric range', async () => {
    const f = fixture(); callback('changeTagRange', f.context)('from', ''); f.resolve(true); await f.submit(true);
    expect(f.apply).toHaveBeenCalledOnce(); const operation = f.apply.mock.calls[0][1][0];
    if (operation.kind !== 'pixel.animation.tag.replace') throw new Error('Expected compact tag deletion'); expect(operation.tag).toBeUndefined(); expect(operation.tagId).toBe(f.opening.original.id);
  });

  it('submits the latest combined fields before repaint and restores authored sprite content on Undo', async () => {
    const f = fixture(); f.change({ name: 'Latest' }); f.change({ toFrameId: f.sprite.frameIds[1], direction: 'reverse', color: '#abcdef' });
    const pending = f.submit(); expect(f.apply).toHaveBeenCalledOnce(); const [label, operations, revision] = f.apply.mock.calls[0];
    expect(label).toBe('Edit animation tag'); expect(revision).toBe(f.document.revision);
    const committed = applyOperations(f.document, operations); const result = committed.document as PixelDocument;
    expect(result.pixelAssets[f.sprite.id]).toMatchObject({ tags: [{ ...f.opening.original, name: 'Latest', toFrameId: f.sprite.frameIds[1], direction: 'reverse', color: '#abcdef' }] });
    expect(authoredSprite(applyTransaction(result, committed.inverse).document as PixelDocument, f.sprite.id)).toEqual(authoredSprite(f.document, f.sprite.id));
    f.resolve(true); await pending; expect(f.draftRef.current).toBeUndefined();
  });

  it('validates the newest incomplete draft instead of submitting old valid text', async () => {
    const f = fixture(); f.change({ name: '' }); f.resolve(false); await f.submit(); expect(f.apply).not.toHaveBeenCalled(); expect(f.draftRef.current.draft.name).toBe(''); expect(f.context.notify).toHaveBeenCalled();
  });

  it('closes a latest no-op without creating history', async () => {
    const f = fixture(); f.change({ name: 'Original' }); f.resolve(true); await f.submit(); expect(f.apply).not.toHaveBeenCalled(); expect(f.draftRef.current).toBeUndefined();
  });

  it.each(['closed', 'replaced', 'unmounted'])('refuses a submit whose opening is %s', async (reason) => {
    const f = fixture();
    if (reason === 'closed') callback('closeTagDialog', f.context)();
    if (reason === 'replaced') f.draftRef.current = { ...f.opening, session: {}, draft: { ...f.opening.draft, name: 'New dialog' } };
    if (reason === 'unmounted') f.visit.current = false;
    f.resolve(true); await f.submit(); expect(f.apply).not.toHaveBeenCalled();
  });

  it('serializes submission and retains a refused draft without accepting intervening edits', async () => {
    const f = fixture(); const pending = f.submit(); f.change({ name: 'During commit' }); const repeated = f.submit();
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.draftRef.current.draft.name).toBe('Edited'); f.resolve(false); await Promise.all([pending, repeated]);
    expect(f.draftRef.current.busy).toBe(false); expect(f.context.tagSubmissions.current.has(f.opening.session)).toBe(false);
  });

  it('does not send an old failure into a closed or replaced dialog', async () => {
    const f = fixture(); const pending = f.submit(); f.draftRef.current = { ...f.opening, session: {}, draft: { ...f.opening.draft, name: 'New dialog' } };
    const newer = f.draftRef.current; f.reject(new Error('Old reply lost')); await pending;
    expect(f.context.notify).not.toHaveBeenCalled(); expect(f.draftRef.current).toBe(newer);
  });

  it('retains the owned draft on uncertainty without replaying the operation', async () => {
    const f = fixture(); const pending = f.submit(); f.reject(new Error('Reply lost')); await pending;
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.draftRef.current).toMatchObject({ busy: false, draft: { name: 'Edited' } }); expect(f.context.notify).toHaveBeenCalled();
  });

  it('refuses changed canonical tag sources while retaining the draft', async () => {
    const f = fixture(); f.sprite.tags[0] = { ...f.sprite.tags[0], name: 'Changed elsewhere' }; await f.submit();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.draftRef.current.draft.name).toBe('Edited'); expect(f.context.notify).toHaveBeenCalled();
  });

  it('deletes only the observed exact tag even when draft text has changed', async () => {
    const f = fixture(); const other = { ...f.opening.original, id: createId('tag'), name: 'Neighbor' }; f.sprite.tags.push(other); f.change({ name: 'Unapplied text' });
    const pending = f.submit(true); const committed = applyOperations(f.document, f.apply.mock.calls[0][1]);
    expect((committed.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ tags: [other] }); expect(authoredSprite(applyTransaction(committed.document, committed.inverse).document as PixelDocument, f.sprite.id)).toEqual(authoredSprite(f.document, f.sprite.id));
    f.resolve(true); await pending;
  });

  it('submits a newly valid draft through the actual form despite the previous rendered error', async () => {
    const f = fixture(); f.opening.draft.name = ''; f.change({ name: 'Now valid' }); const submit = vi.fn(f.submit);
    const form = callback('submitTagForm', { ...f.context, tagError: 'Enter a tag name.', submitTag: submit }); const event = { preventDefault: vi.fn() }; form(event);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.apply).toHaveBeenCalledOnce(); f.resolve(true); await submit.mock.results[0].value; expect(f.draftRef.current).toBeUndefined();
  });

  it('does not let an old close control dismiss a newer opening', () => {
    const f = fixture(); const newer = { ...f.opening, session: {} }; f.draftRef.current = newer; callback('closeTagDialog', f.context)(); expect(f.draftRef.current).toBe(newer);
  });

  it('does not clear a newer opening after a successful old commit', async () => {
    const f = fixture(); const pending = f.submit(); const newer = { ...f.opening, session: {} }; f.draftRef.current = newer;
    f.resolve(true); await pending; expect(f.draftRef.current).toBe(newer);
  });

  it('retires old input and open controls with their canvas visit', () => {
    const f = fixture(); f.visit.current = false; f.change({ name: 'Retired input' }); callback('openTagDialog', f.context)();
    expect(f.draftRef.current).toBe(f.opening); expect(f.context.beginFrameAction).not.toHaveBeenCalled();
  });

  it.each(['uncertain reply', 'false reply'])('does not create a second new tag after a committed transaction with %s', async (reason) => {
    const f = newTagFixture(); const pending = f.submit(); const createdId = addedTagId(f, 0);
    const committed = applyOperations(f.document, f.apply.mock.calls[0][1]); Object.assign(f.document, committed.document);
    if (reason === 'uncertain reply') f.reject(new Error('Committed reply lost')); else f.resolve(false);
    await pending; f.apply.mockResolvedValue(true); await f.submit();
    expect(f.apply.mock.calls.length).toBe(1); expect(f.draftRef.current.creationId).toBe(createdId);
    const conflict = callback('tagConflict', { ...f.context, sprite: f.document.pixelAssets[f.sprite.id], tagDraftState: f.draftRef.current, animationTagDraftConflict });
    expect(conflict).toContain('already present');
  });

  it('reuses the new-tag identity after a known refusal while allowing a deliberate draft correction', async () => {
    const f = newTagFixture(); const pending = f.submit(); const createdId = addedTagId(f, 0); f.resolve(false); await pending;
    f.change({ name: 'Corrected new tag' }); f.apply.mockResolvedValue(true); await f.submit();
    expect(f.apply).toHaveBeenCalledTimes(2); expect(addedTagId(f, 1)).toBe(createdId);
    const operation = f.apply.mock.calls[1][1][0]; if (operation.kind !== 'pixel.animation.tag.replace') throw new Error('Expected compact tag metadata');
    expect(operation.tag).toMatchObject({ id: createdId, name: 'Corrected new tag' });
  });

  it('retains creation identity through validation before the first dispatched attempt', async () => {
    const f = newTagFixture(); f.change({ name: '' }); await f.submit(); expect(f.apply).not.toHaveBeenCalled(); const creationId = f.draftRef.current.creationId;
    expect(typeof creationId).toBe('string'); f.change({ name: 'Valid new tag' }); f.resolve(true); await f.submit(); expect(addedTagId(f, 0)).toBe(creationId);
  });

  it('allocates a distinct identity for a deliberately new dialog opening', async () => {
    const f = newTagFixture(); const first = f.submit(); const oldId = addedTagId(f, 0); f.resolve(false); await first;
    const newer = { ...f.opening, session: {} }; f.draftRef.current = newer; f.context.tagDraftState = newer; f.apply.mockResolvedValue(true);
    await callback('submitTag', f.context)(); expect(addedTagId(f, 1)).not.toBe(oldId);
  });
});
