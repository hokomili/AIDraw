import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createId, createPixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { captureSpriteFrameRangeTiming, planSpriteFrameRangeTiming } from '../../src/common/sprite-frame-range-timing';

const parsed = ts.createSourceFile('PixelCanvas.tsx', readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>();
function visit(node: ts.Node) { if (ts.isVariableDeclaration(node) && node.initializer) expressions.set(node.name.getText(parsed), node.initializer.getText(parsed)); ts.forEachChild(node, visit); }
visit(parsed);
function callback(name: string, context: Record<string, any>): any {
  const expression = expressions.get(name); if (!expression) throw new Error(`Missing callback ${name}`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return action; })()`, context);
}
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frames[sprite.frameIds[0]];
  for (let i = 1; i < 4; i++) { const id = createId('frame'); sprite.frameIds.push(id); sprite.frames[id] = { ...first, id }; }
  sprite.tags = [{ id: 'walk', name: 'Walk', fromFrameId: sprite.frameIds[1], toFrameId: sprite.frameIds[2], color: '#123456', direction: 'reverse' }];
  let live = document; let current = true;
  const context: Record<string, any> = {
    document, sprite, activeFrameId: sprite.frameIds[1], selectedTagId: 'walk', createId, captureSpriteFrameRangeTiming, planSpriteFrameRangeTiming, Error,
    frameActions: { isCurrent: () => current, supersede: vi.fn() }, currentTimelineSprite: () => current ? sprite : undefined, readPlaying: () => false,
    frameEditRef: { current: undefined }, frameTimingOpeningRef: { current: undefined }, mountedRef: { current: true },
    cancelGesture: vi.fn(), pauseFramePlayback: vi.fn(), notify: vi.fn(), beginFrameAction: vi.fn(() => () => true), isCurrentFrameSource: () => current,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) }, apply: vi.fn(async () => true),
  };
  context.setFrameTimingOpening = vi.fn((value) => { context.frameTimingOpeningRef.current = value; });
  context.setFrameEdit = (value: unknown) => { context.frameEditRef.current = value; };
  const render = () => {
    context.frameTimingOpen = context.frameTimingOpeningRef.current;
    const scoped = { ...context };
    scoped.beginFrameEdit = callback('beginFrameEdit', scoped);
    scoped.closeFrameRangeTiming = callback('closeFrameRangeTiming', scoped);
    return { open: callback('openFrameRangeTiming', scoped), close: scoped.closeFrameRangeTiming, save: callback('changeFrameRangeTiming', scoped) };
  };
  return { context, sprite, render, setLive: (value: typeof document) => { live = value; }, retire: () => { current = false; } };
}

describe('frame range timing opening ownership', () => {
  it('starts at the selected exact tag, then uses all frames when no tag is selected', () => {
    const f = fixture(); f.render().open(); const opening = f.context.frameTimingOpeningRef.current;
    expect(opening.initial).toEqual({ fromIndex: 1, toIndex: 2, durationMs: 100 });
    f.render().open(); expect(f.context.frameTimingOpeningRef.current).toBe(opening);
    f.render().close(); f.context.selectedTagId = undefined; f.render().open();
    expect(f.context.frameTimingOpeningRef.current.initial).toEqual({ fromIndex: 0, toIndex: 3, durationMs: 100 });
  });
  it('ignores old Save/Cancel callbacks after a fresh opening and after a visit ends', async () => {
    const f = fixture(); f.render().open(); const old = f.render(); old.close(); f.render().open(); const successor = f.context.frameTimingOpeningRef.current;
    old.close(); expect(await old.save({ fromIndex: 0, toIndex: 3, durationMs: 200 })).toBe(false);
    expect(f.context.frameTimingOpeningRef.current).toBe(successor); expect(f.context.apply).not.toHaveBeenCalled();
    f.retire(); f.render().close(); expect(await f.render().save({ fromIndex: 0, toIndex: 3, durationMs: 200 })).toBe(false);
    expect(f.context.apply).not.toHaveBeenCalled();
  });
  it('serializes pending saves and preserves a successor after late confirmation', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void; f.context.apply.mockImplementation(() => new Promise<boolean>((yes) => { resolve = yes; }));
    f.render().open(); const old = f.render(); const saving = old.save({ fromIndex: 0, toIndex: 3, durationMs: 200 });
    expect(await old.save({ fromIndex: 0, toIndex: 3, durationMs: 300 })).toBe(false); expect(f.context.apply).toHaveBeenCalledOnce();
    old.close(); f.render().open(); expect(f.context.frameTimingOpeningRef.current).toBeUndefined(); // Pending frame edit blocks reopening.
    const successor = { ...f.context.frameTimingOpen, id: 'successor', pending: false }; f.context.frameTimingOpeningRef.current = successor;
    resolve(true); expect(await saving).toBe(true); expect(f.context.frameTimingOpeningRef.current).toBe(successor); expect(f.context.frameEditRef.current).toBeUndefined();
  });
  it('keeps a refused draft and refuses live order drift before dispatch', async () => {
    const f = fixture(); f.render().open(); const opening = f.context.frameTimingOpeningRef.current;
    f.context.apply.mockResolvedValue(false); expect(await f.render().save({ fromIndex: 0, toIndex: 3, durationMs: 200 })).toBe(false);
    expect(f.context.frameTimingOpeningRef.current).toBe(opening); expect(opening.pending).toBe(false);
    const changed = structuredClone(f.context.document); (changed.pixelAssets[f.sprite.id] as PixelSprite).frameIds.reverse(); f.setLive(changed);
    expect(await f.render().save({ fromIndex: 0, toIndex: 3, durationMs: 200 })).toBe(false); expect(f.context.apply).toHaveBeenCalledOnce(); expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('frame order changed'), 'warning');
  });
});
