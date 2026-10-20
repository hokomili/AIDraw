
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createPixelDocument, createPixelSprite, createPixelTilemap, pixelCelForFrame, pixelFramePaletteOverride, readPixel, type AIDrawDocument } from '@aidraw/core';
import { captureGridSelection } from '../../src/common/grid-selection';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import type { PixelSelectionClipboardReadResult } from '../../src/common/contracts';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), effects: string[] = [];
const visit = (node: ts.Node) => {
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes("window.addEventListener('focus', refreshClipboardAvailability)")) effects.push(node.arguments[0].getText(parsed));
  ts.forEachChild(node, visit);
};
visit(parsed); if (effects.length !== 1) throw new Error('Expected one clipboard availability effect');
const compiled = ts.transpileModule(`(${effects[0]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
type Status = PixelSelectionClipboardReadResult['status'];
type Answer = Status | 'rejected';
const answers: Answer[] = ['valid', 'png', 'invalid', 'absent', 'incompatible', 'rejected'];
const available = (answer: Answer) => answer === 'valid' || answer === 'png';
function fixture() {
  const listeners = new Set<() => void>(), writes: boolean[] = [], reads: Array<{ resolve: (value: { status: Status }) => void; reject: (error: Error) => void }> = [];
  let value = false;
  const clipboardAvailabilityEpochRef = { current: 0 };
  const setClipboardAvailable = (next: boolean) => { writes.push(next); value = next; };
  const install = (scope: 'sprite' | 'finite-map' | 'infinite-map' = 'sprite', localClipboard = false) => {
    const setup = runInNewContext(compiled, {
      tilemap: scope === 'sprite' ? undefined : { id: 'map', infinite: scope === 'infinite-map' }, localSelectionClipboard: localClipboard ? { kind: 'tile' } : undefined,
      setClipboardAvailable, clipboardAvailabilityEpochRef,
      window: { aidraw: { readPixelSelectionClipboard: () => {
        let resolve!: (result: { status: Status }) => void, reject!: (error: Error) => void;
        const pending = new Promise<{ status: Status }>((yes, no) => { resolve = yes; reject = no; }); reads.push({ resolve, reject }); return pending;
      } }, addEventListener: (_kind: string, callback: () => void) => listeners.add(callback), removeEventListener: (_kind: string, callback: () => void) => listeners.delete(callback) },
    }) as () => (() => void) | undefined;
    const cleanup = setup(); return { cleanup: cleanup ?? (() => undefined), saved: [...listeners].at(-1) };
  };
  const settle = async (index: number, answer: Answer) => { if (answer === 'rejected') reads[index].reject(new Error('Unavailable clipboard')); else reads[index].resolve({ status: answer }); await Promise.resolve(); };
  return { listeners, writes, reads, install, settle, clipboardAvailabilityEpochRef, setClipboardAvailable, value: () => value, focus: () => { for (const listener of listeners) listener(); } };
}

describe('pixel clipboard availability refresh ownership', () => {
  it.each(answers.flatMap(older => answers.map(latest => ({ older, latest }))))('ignores superseded $older after latest $latest', async ({ older, latest }) => {
    const f = fixture(), current = f.install(); f.focus(); await f.settle(1, latest); await f.settle(0, older);
    expect(f.reads).toHaveLength(2); expect(f.writes).toEqual([available(latest)]); expect(f.value()).toBe(available(latest)); current.cleanup();
  });
  it.each(answers)('ignores superseded %s while the latest refresh remains pending', async (answer) => {
    const f = fixture(), current = f.install(); f.focus(); await f.settle(0, answer);
    expect(f.writes).toEqual([]); expect(f.value()).toBe(false); await f.settle(1, 'png'); expect(f.writes).toEqual([true]); current.cleanup();
  });
  it.each(answers)('accepts current %s availability', async (answer) => {
    const f = fixture(), current = f.install(); expect(f.reads).toHaveLength(1); await f.settle(0, answer);
    expect(f.writes).toEqual([available(answer)]); expect(f.value()).toBe(available(answer)); current.cleanup();
  });
  it.each(answers)('accepts a later current %s focus refresh', async (answer) => {
    const f = fixture(), current = f.install(); await f.settle(0, 'png'); f.focus(); await f.settle(1, answer);
    expect(f.reads).toHaveLength(2); expect(f.writes).toEqual([true, available(answer)]); expect(f.value()).toBe(available(answer)); current.cleanup();
  });
  it.each((['replacement', 'unmount'] as const).flatMap(retirement => answers.map(answer => ({ retirement, answer }))))('ignores a retired $answer result after $retirement', async ({ retirement, answer }) => {
    const f = fixture(), previous = f.install(); previous.cleanup(); const current = retirement === 'replacement' ? f.install() : undefined;
    expect(f.listeners.has(previous.saved!)).toBe(false); expect(f.listeners.size).toBe(current ? 1 : 0); await f.settle(0, answer);
    expect(f.writes).toEqual([]); expect(f.value()).toBe(false); if (current) { await f.settle(1, 'png'); expect(f.writes).toEqual([true]); } current?.cleanup();
  });
  it.each(['replacement', 'unmount'] as const)('rejects retired refresh invocation after %s', (retirement) => {
    const f = fixture(), previous = f.install(); previous.cleanup(); const current = retirement === 'replacement' ? f.install() : undefined, count = f.reads.length;
    previous.saved!(); expect(f.reads).toHaveLength(count); expect(f.writes).toEqual([]); expect(f.listeners.size).toBe(current ? 1 : 0); current?.cleanup();
  });
  it.each((['finite-map', 'infinite-map'] as const).flatMap(scope => [false, true].map(localClipboard => ({ scope, localClipboard }))))('keeps $scope local clipboard=$localClipboard independent of system reads', ({ scope, localClipboard }) => {
    const f = fixture(), current = f.install(scope, localClipboard); expect(f.reads).toEqual([]); expect(f.listeners.size).toBe(0); expect(f.writes).toEqual([localClipboard]); expect(f.value()).toBe(localClipboard); current.cleanup();
  });
});

let copyExpression = '';
const visitCopy = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'copyLocalSelection' && node.initializer) copyExpression = node.initializer.getText(parsed); ts.forEachChild(node, visitCopy); };
visitCopy(parsed); if (!copyExpression) throw new Error('Missing production pixel copy callback');
const compiledCopy = ts.transpileModule(`(${copyExpression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const ownerScopes: string[] = [];
const visitOwner = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'createSpriteFrameActionGuard') ownerScopes.push(node.arguments[0].getText(parsed)); ts.forEachChild(node, visitOwner); };
visitOwner(parsed); if (ownerScopes.length !== 1) throw new Error('Expected one pixel frame owner predicate');
const compiledOwner = ts.transpileModule(`(${ownerScopes[0]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function copyFixture(mode: 'sprite' | 'project' = 'sprite') {
  const f = fixture(), document = createPixelDocument(mode), sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite fixture');
  const mountedRef = { current: true }; let liveDocument: AIDrawDocument | undefined = document;
  const publicationRequests: Array<{ fragment: unknown; resolve: () => void; reject: (error: Error) => void }> = [], notify = vi.fn();
  const context: Record<string, unknown> = {
    document, sprite, tilemap: undefined, selection: [{ x: 0, y: 0 }], activeFrameId: sprite.frameIds[0], selectedEntityId: sprite.layerIds[0],
    editableSpriteLayer, celFor: pixelCelForFrame, pixelFramePaletteOverride, captureGridSelection, readPixel,
    setClipboardAvailable: f.setClipboardAvailable, clipboardAvailabilityEpochRef: f.clipboardAvailabilityEpochRef, mountedRef, useEditorStore: { getState: () => ({ snapshot: { activeDocument: liveDocument } }) }, notify, Error,
    window: { aidraw: { writePixelSelectionClipboard: (fragment: unknown) => new Promise<void>((resolve, reject) => { publicationRequests.push({ fragment, resolve: () => resolve(), reject }); }) } },
  };
  const frameActions = createSpriteFrameActionGuard(runInNewContext(compiledOwner, context) as () => boolean); frameActions.attach(); context.frameActions = frameActions;
  const copy = runInNewContext(compiledCopy, context) as () => Promise<boolean>;
  return { ...f, document, context, copy, publicationRequests, notify, frameActions, mountedRef, setLiveDocument: (current: AIDrawDocument | undefined) => { liveDocument = current; } };
}
describe('pixel copy publication availability ownership', () => {
  it.each(answers)('retires the earlier %s probe after confirmed Copy', async (answer) => {
    const f = copyFixture(), current = f.install(), before = structuredClone(f.document), copying = f.copy();
    expect(f.publicationRequests).toHaveLength(1); f.publicationRequests[0].resolve(); expect(await copying).toBe(true); expect(f.writes).toEqual([true]);
    await f.settle(0, answer); expect(f.writes).toEqual([true]); expect(f.value()).toBe(true); expect(f.document).toEqual(before); expect(f.publicationRequests).toHaveLength(1); current.cleanup();
  });
  it.each(answers)('retires the %s probe started during Copy when publication completes', async (answer) => {
    const f = copyFixture(), current = f.install(); await f.settle(0, 'png'); const copying = f.copy(); f.focus();
    expect(f.publicationRequests).toHaveLength(1); f.publicationRequests[0].resolve(); expect(await copying).toBe(true); expect(f.writes).toEqual([true, true]);
    await f.settle(1, answer); expect(f.writes).toEqual([true, true]); expect(f.value()).toBe(true); expect(f.publicationRequests).toHaveLength(1); current.cleanup();
  });
  it.each(answers)('accepts a new current %s probe after confirmed Copy', async (answer) => {
    const f = copyFixture(), current = f.install(), copying = f.copy(); f.publicationRequests[0].resolve(); expect(await copying).toBe(true); f.focus(); await f.settle(1, answer);
    expect(f.writes).toEqual([true, available(answer)]); expect(f.value()).toBe(available(answer)); expect(f.publicationRequests).toHaveLength(1); expect(f.notify).toHaveBeenCalledWith(expect.any(String), 'success'); current.cleanup();
  });
  it.each(answers)('keeps the current %s probe eligible when Copy fails', async (answer) => {
    const f = copyFixture(), current = f.install(), before = structuredClone(f.document), copying = f.copy(); f.publicationRequests[0].reject(new Error('Clipboard publication failed'));
    expect(await copying).toBe(false); expect(f.writes).toEqual([]); await f.settle(0, answer); expect(f.writes).toEqual([available(answer)]); expect(f.value()).toBe(available(answer)); expect(f.document).toEqual(before); expect(f.notify).toHaveBeenCalledWith(expect.any(String), 'warning'); current.cleanup();
  });
  it.each(['empty-selection', 'missing-sprite'] as const)('preserves current availability after %s Copy refusal', async (reason) => {
    const f = copyFixture(), current = f.install(); if (reason === 'empty-selection') f.context.selection = []; else f.context.sprite = undefined;
    expect(await f.copy()).toBe(false); expect(f.publicationRequests).toEqual([]); expect(f.writes).toEqual([]); await f.settle(0, 'png'); expect(f.writes).toEqual([true]); current.cleanup();
  });
});

const retirements = ['unmounted', 'missing-document', 'other-document', 'other-sprite', 'tilemap'] as const;
type Retirement = typeof retirements[number];
function retireCopySource(f: ReturnType<typeof copyFixture>, reason: Retirement) {
  if (reason === 'unmounted') { f.mountedRef.current = false; return undefined; }
  if (reason === 'missing-document') { f.setLiveDocument(undefined); return undefined; }
  if (reason === 'other-document') { f.setLiveDocument(createPixelDocument('sprite')); return f.install(); }
  const asset = reason === 'other-sprite' ? createPixelSprite('Other sprite', 2, 2) : createPixelTilemap('Other map');
  f.setLiveDocument({ ...f.document, activeAssetId: asset.id, assetIds: [...f.document.assetIds, asset.id], pixelAssets: { ...f.document.pixelAssets, [asset.id]: asset } });
  return f.install(reason === 'tilemap' ? 'finite-map' : 'sprite');
}
describe('pixel copy source completion ownership', () => {
  it.each(retirements)('ignores confirmed publication feedback after %s', async (reason) => {
    const f = copyFixture('project'), previous = f.install(), before = structuredClone(f.document), copying = f.copy();
    previous.cleanup(); const current = retireCopySource(f, reason), writes = [...f.writes], value = f.value(), epoch = f.clipboardAvailabilityEpochRef.current;
    expect(f.frameActions.isCurrent()).toBe(false); expect(f.publicationRequests).toHaveLength(1); f.publicationRequests[0].resolve();
    expect(await copying).toBe(true); expect(f.writes).toEqual(writes); expect(f.value()).toBe(value); expect(f.clipboardAvailabilityEpochRef.current).toBe(epoch);
    expect(f.notify).not.toHaveBeenCalled(); expect(f.document).toEqual(before); expect(f.publicationRequests).toHaveLength(1); current?.cleanup();
  });
  it.each(retirements)('ignores failed publication feedback after %s', async (reason) => {
    const f = copyFixture('project'), previous = f.install(), before = structuredClone(f.document), copying = f.copy();
    previous.cleanup(); const current = retireCopySource(f, reason), writes = [...f.writes], value = f.value(), epoch = f.clipboardAvailabilityEpochRef.current;
    expect(f.frameActions.isCurrent()).toBe(false); expect(f.publicationRequests).toHaveLength(1); f.publicationRequests[0].reject(new Error('Clipboard publication failed'));
    expect(await copying).toBe(false); expect(f.writes).toEqual(writes); expect(f.value()).toBe(value); expect(f.clipboardAvailabilityEpochRef.current).toBe(epoch);
    expect(f.notify).not.toHaveBeenCalled(); expect(f.document).toEqual(before); expect(f.publicationRequests).toHaveLength(1); current?.cleanup();
  });
  it.each(answers)('keeps the replacement sprite %s probe eligible after retired Copy', async (answer) => {
    const f = copyFixture('project'), previous = f.install(), copying = f.copy(); previous.cleanup(); const current = retireCopySource(f, 'other-sprite');
    const epoch = f.clipboardAvailabilityEpochRef.current; expect(f.frameActions.isCurrent()).toBe(false); expect(f.reads).toHaveLength(2); f.publicationRequests[0].resolve();
    expect(await copying).toBe(true); expect(f.writes).toEqual([]); expect(f.notify).not.toHaveBeenCalled(); expect(f.clipboardAvailabilityEpochRef.current).toBe(epoch);
    await f.settle(1, answer); expect(f.writes).toEqual([available(answer)]); expect(f.value()).toBe(available(answer)); expect(f.publicationRequests).toHaveLength(1); current?.cleanup();
  });
  it.each(['confirmed', 'failed'] as const)('retains current %s Copy after same-source action supersession', async (result) => {
    const f = copyFixture('project'), current = f.install(), before = structuredClone(f.document), copying = f.copy(); f.frameActions.supersede();
    expect(f.frameActions.isCurrent()).toBe(true); expect(f.publicationRequests).toHaveLength(1);
    if (result === 'confirmed') f.publicationRequests[0].resolve(); else f.publicationRequests[0].reject(new Error('Clipboard publication failed'));
    expect(await copying).toBe(result === 'confirmed'); expect(f.writes).toEqual(result === 'confirmed' ? [true] : []);
    expect(f.notify).toHaveBeenCalledTimes(1); expect(f.notify).toHaveBeenCalledWith(expect.any(String), result === 'confirmed' ? 'success' : 'warning');
    await f.settle(0, 'png'); expect(f.writes).toEqual([true]); expect(f.value()).toBe(true); expect(f.document).toEqual(before); current.cleanup();
  });
});

function selectionCallback(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing production selection callback ' + name);
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function pasteReadFixture() {
  const f = copyFixture('project'), context = f.context, gestureEpochRef = { current: 4 }, selectionRef = { current: context.selection as { x: number; y: number }[] };
  const choices = { selectedEntityId: context.selectedEntityId, selectedTool: 'select' }, store = context.useEditorStore as { getState(): { snapshot: { activeDocument: AIDrawDocument | undefined } } };
  const acquireHumanLock = vi.fn(), applySelectionAction = vi.fn(), setSelection = vi.fn(), read = vi.fn();
  let resolve!: (result: PixelSelectionClipboardReadResult) => void, reject!: (error: Error) => void;
  const pending = new Promise<PixelSelectionClipboardReadResult>((yes, no) => { resolve = yes; reject = no; }); read.mockReturnValue(pending);
  Object.assign(context, { tool: 'select', gestureEpochRef, selectionRef, pixelSelectionActionMatches, cursor: undefined, acquireHumanLock, applySelectionAction, setSelection,
    pauseFramePlayback: vi.fn(), cancelGesture: () => { gestureEpochRef.current += 1; return Promise.resolve(); },
    useEditorStore: { getState: () => ({ ...store.getState(), ...choices }) },
    window: { aidraw: { readPixelSelectionClipboard: read, acquireHumanLock, releaseHumanLock: vi.fn() } },
  });
  context.readGestureContext = selectionCallback('readGestureContext', context);
  context.beginSelectionAction = selectionCallback('beginSelectionAction', context);
  context.selectionActionCurrent = selectionCallback('selectionActionCurrent', context);
  const paste = selectionCallback('pasteLocalSelection', context) as () => Promise<void>;
  return { ...f, gestureEpochRef, selectionRef, choices, read, resolve, reject, paste, acquireHumanLock, applySelectionAction, setSelection };
}
const readRetirements = [...retirements, 'new-selection', 'new-gesture', 'new-revision', 'new-tool'] as const;
describe('pixel paste read failure ownership', () => {
  it.each(readRetirements)('keeps a retired %s read failure quiet', async (reason) => {
    const f = pasteReadFixture(), before = structuredClone(f.document), pasting = f.paste(); expect(f.read).toHaveBeenCalledOnce();
    if (reason === 'new-selection') f.selectionRef.current = [{ x: 1, y: 1 }];
    else if (reason === 'new-gesture') f.gestureEpochRef.current += 1;
    else if (reason === 'new-revision') f.setLiveDocument({ ...f.document, revision: f.document.revision + 1 });
    else if (reason === 'new-tool') f.choices.selectedTool = 'pencil';
    else retireCopySource(f, reason)?.cleanup();
    f.reject(new Error('Unavailable clipboard')); await pasting;
    expect(f.notify).not.toHaveBeenCalled(); expect(f.acquireHumanLock).not.toHaveBeenCalled(); expect(f.applySelectionAction).not.toHaveBeenCalled(); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it.each(['current', 'same-source-supersession'] as const)('reports a %s read failure once without mutation or retry', async (scope) => {
    const f = pasteReadFixture(), before = structuredClone(f.document), pasting = f.paste(); if (scope === 'same-source-supersession') f.frameActions.supersede();
    f.reject(new Error('Unavailable clipboard')); await pasting; expect(f.read).toHaveBeenCalledExactlyOnceWith({ documentId: f.document.id, expectedDocumentRevision: f.document.revision, spriteId: f.document.activeAssetId, frameId: f.context.activeFrameId, celId: pixelCelForFrame(f.document.pixelAssets[f.document.activeAssetId] as Parameters<typeof pixelCelForFrame>[0], f.context.selectedEntityId as string, f.context.activeFrameId as string)!.id, origin: { x: 0, y: 0 } });
    expect(f.notify).toHaveBeenCalledExactlyOnceWith('The system clipboard could not be read safely.', 'warning'); expect(f.acquireHumanLock).not.toHaveBeenCalled(); expect(f.applySelectionAction).not.toHaveBeenCalled(); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it('retains current absent-clipboard feedback without locking or mutation', async () => {
    const f = pasteReadFixture(), pasting = f.paste(); f.resolve({ status: 'absent', message: 'Empty system clipboard' }); await pasting;
    expect(f.read).toHaveBeenCalledOnce(); expect(f.notify).toHaveBeenCalledExactlyOnceWith('Empty system clipboard', 'warning'); expect(f.acquireHumanLock).not.toHaveBeenCalled(); expect(f.applySelectionAction).not.toHaveBeenCalled(); expect(f.setSelection).not.toHaveBeenCalled();
  });
});
