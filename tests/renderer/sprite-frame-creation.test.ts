import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, nowIso, pixelCelName, pixelRawCelForFrame, reorderPixelFrame, pixelFramePaletteOverride, setPixelFramePaletteOverride, type CanvasOperation, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { planSpriteFrameCelLink } from '../../src/common/sprite-frame-cel-link';
import { paletteColorWithRgb } from '../../src/common/palette-color';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) expressions.set(node.name.getText(parsed), node.initializer.getText(parsed));
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(name: string, context: Record<string, any>): any {
  const expression = expressions.get(name);
  if (!expression) throw new Error(`Missing source callback ${name}`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return action; })()`, context);
}
type Action = 'add' | 'linked' | 'duplicate';
function fixture() {
  const initial = createPixelDocument('sprite');
  const state = { snapshot: { activeDocument: initial }, selectedEntityId: (initial.pixelAssets[initial.activeAssetId] as PixelSprite).layerIds[0] };
  let selection = (initial.pixelAssets[initial.activeAssetId] as PixelSprite).frameIds[0];
  const mountedRef = { current: true }; const frameCreationRef = { current: undefined as any };
  const requests: Array<{ operations: CanvasOperation[]; resolve(value: boolean): void; reject(error: Error): void }> = [];
  const apply = vi.fn((_label: string, operations: CanvasOperation[]) => new Promise<boolean>((resolve, reject) => requests.push({ operations, resolve, reject })));
  const notify = vi.fn(); const cancelGesture = vi.fn(); const pauseFramePlayback = vi.fn();
  let frameActions: ReturnType<typeof createSpriteFrameActionGuard> | undefined; let scope: string | undefined;
  const render = () => {
    const document = state.snapshot.activeDocument; const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
    const context: Record<string, any> = { document, sprite, activeFrameId: selection, mountedRef, frameCreationRef,
      setFrameCreation: (value: unknown) => { frameCreationRef.current = value; }, frameCreation: frameCreationRef.current,
      useEditorStore: { getState: () => state }, useMemo: (callback: () => unknown) => callback(), createSpriteFrameActionGuard,
      apply, notify, cancelGesture, pauseFramePlayback, setFrameId: (id: string) => { selection = id; },
      nowIso, createId, HUMAN_ACTOR, pixelCelName, celFor: pixelRawCelForFrame, duplicatePixelFrame, reorderPixelFrame,
      readFrameId: () => selection, pixelIndex: 1, structuredClone, pixelFramePaletteOverride, setPixelFramePaletteOverride, paletteColorWithRgb, planSpriteFrameCelLink,
    };
    const nextScope = JSON.stringify([document.id, document.activeAssetId, sprite.id]);
    if (scope !== nextScope) { frameActions?.detach(); scope = nextScope; frameActions = evaluate('frameActions', context); frameActions!.attach(); }
    context.frameActions = frameActions;
    for (const name of ['beginFrameAction', 'isCurrentFrameSource', 'beginFrameCreation', 'selectFrame', 'addFrame', 'duplicateFrame', 'deleteFrame', 'moveFrame', 'toggleCelLink', 'togglePaletteOverride', 'changeOverrideColor']) {
      if (expressions.has(name)) context[name] = evaluate(name, context);
    }
    return { run: (action: Action) => action === 'duplicate' ? context.duplicateFrame() as Promise<void> : context.addFrame(action === 'linked') as Promise<void>,
      select: context.selectFrame as (id: string) => void,
      action: (name: string, ...args: unknown[]) => context[name](...args) as Promise<void>,
      pending: expressions.has('frameCreationPending') ? evaluate('frameCreationPending', context) : false,
    };
  };
  const commit = (index: number) => {
    const request = requests[index];
    try {
      const applied = applyTransaction(state.snapshot.activeDocument, CanvasTransactionSchema.parse({ id: createId('tx'), clientOperationId: createId('op'),
        documentId: state.snapshot.activeDocument.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Create frame', operations: request.operations }));
      state.snapshot.activeDocument = applied.document as PixelDocument; request.resolve(true); return applied;
    } catch { request.resolve(false); return undefined; }
  };
  return { state, initial, requests, apply, notify, render, commit, selection: () => selection,
    unmount: () => { mountedRef.current = false; frameActions?.detach(); },
  };
}

describe('sprite frame creation confirmation', () => {
  it.each(['duplicateFrame', 'deleteFrame', 'moveFrame', 'toggleCelLink', 'togglePaletteOverride', 'changeOverrideColor'])('retires %s immediately when another frame is selected', async (name) => {
    const f = fixture(); const original = f.selection(); const first = f.render().run('add'); f.commit(0); await first;
    const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    sprite.paletteOverrides[f.selection()] = structuredClone(f.initial.palette);
    const old = f.render(); old.select(original); const stale = old.action(name, name === 'changeOverrideColor' ? '#abcdef' : -1);
    const dispatched = f.apply.mock.calls.length;
    if (f.requests[1]) f.requests[1].resolve(false);
    await stale;
    expect(dispatched).toBe(1); expect(f.selection()).toBe(original);
  });
  it.each(['deleteFrame', 'moveFrame'])('keeps fresh %s usable with canonical Undo', async (name) => {
    const f = fixture(); const first = f.render().run('add'); f.commit(0); await first;
    const before = f.state.snapshot.activeDocument;
    const pending = f.render().action(name, -1); const applied = f.commit(1); expect(applied).toBeDefined(); await pending;
    const restored = applyTransaction(f.state.snapshot.activeDocument, CanvasTransactionSchema.parse(applied!.inverse)).document as PixelDocument;
    expect((restored.pixelAssets[before.activeAssetId] as PixelSprite).frameIds).toEqual((before.pixelAssets[before.activeAssetId] as PixelSprite).frameIds);
  });

  it.each([['add', 'duplicate'], ['duplicate', 'linked'], ['linked', 'add']] as const)('keeps the successful %s selection when %s is requested before its reply', async (first, second) => {
    const f = fixture(); const view = f.render(); const request = view.run(first); const repeat = view.run(second);
    expect.soft(f.apply).toHaveBeenCalledTimes(1);
    const added = f.requests[0].operations[0]; if (added.kind !== 'pixel.frame.add') throw new Error('Expected frame add');
    const applied = f.commit(0); expect(applied).toBeDefined();
    if (f.requests[1]) expect(f.commit(1)).toBeUndefined();
    await Promise.all([request, repeat]);
    expect(f.selection()).toBe(added.frame.id);
    const sprite = f.state.snapshot.activeDocument.pixelAssets[f.initial.activeAssetId] as PixelSprite;
    expect(sprite.frameIds).toHaveLength(2);
    const restored = applyTransaction(f.state.snapshot.activeDocument, CanvasTransactionSchema.parse(applied!.inverse)).document as PixelDocument;
    expect((restored.pixelAssets[sprite.id] as PixelSprite).frameIds).toEqual((f.initial.pixelAssets[sprite.id] as PixelSprite).frameIds);
  });

  it('allows another creation from the confirmed fresh sprite and retains manual selection', async () => {
    const f = fixture(); const original = f.selection(); const view = f.render(); const first = view.run('add');
    expect(f.render().pending).toBe(true); view.select(original); f.commit(0); await first;
    expect(f.selection()).toBe(original); expect(f.render().pending).toBe(false);
    const second = f.render().run('duplicate'); f.commit(1); await second;
    expect(f.selection()).not.toBe(original); expect(f.render().pending).toBe(false);
  });

  it.each(['refused', 'rejected'] as const)('releases %s requests for an explicit retry without selecting anything', async (result) => {
    const f = fixture(); const original = f.selection(); const view = f.render(); const pending = view.run('duplicate');
    if (result === 'refused') { f.requests[0].resolve(false); await pending; }
    else { const check = expect(pending).rejects.toThrow('lost response'); f.requests[0].reject(new Error('lost response')); await check; }
    expect(f.selection()).toBe(original); expect(f.render().pending).toBe(false); expect(f.apply).toHaveBeenCalledOnce();
    const retry = f.render().run('add'); expect(f.apply).toHaveBeenCalledTimes(2); f.commit(1); await retry;
    expect(f.selection()).not.toBe(original);
  });

  it.each(['source', 'asset', 'document', 'unmount'] as const)('refuses saved creation controls after %s changes before another render', async (change) => {
    const f = fixture(); const view = f.render();
    if (change === 'source') f.state.snapshot.activeDocument = structuredClone(f.initial);
    if (change === 'asset') f.state.snapshot.activeDocument = { ...f.initial, activeAssetId: 'missing' };
    if (change === 'document') f.state.snapshot.activeDocument = createPixelDocument('sprite');
    if (change === 'unmount') f.unmount();
    await view.run('add'); await view.run('duplicate');
    expect(f.apply).not.toHaveBeenCalled();
  });

  it('keeps a returned visit usable and prevents an old reply releasing its successor', async () => {
    const f = fixture(); const original = f.selection(); const oldView = f.render(); const old = oldView.run('add');
    f.state.snapshot.activeDocument = createPixelDocument('sprite'); expect(f.render().pending).toBe(false);
    f.state.snapshot.activeDocument = f.initial; const returned = f.render();
    await oldView.run('duplicate'); expect(f.apply).toHaveBeenCalledOnce();
    const current = returned.run('linked'); expect(f.apply).toHaveBeenCalledTimes(2);
    f.requests[0].resolve(true); await old;
    expect(f.selection()).toBe(original); expect(f.render().pending).toBe(true);
    await returned.run('duplicate'); expect(f.apply).toHaveBeenCalledTimes(2);
    f.commit(1); await current; expect(f.render().pending).toBe(false); expect(f.selection()).not.toBe(original);
  });

  it('refuses old source callbacks after confirmation even before fresh controls render', async () => {
    const f = fixture(); const view = f.render(); const first = view.run('add'); f.commit(0); await first;
    await view.run('duplicate'); expect(f.apply).toHaveBeenCalledOnce();
  });
});
