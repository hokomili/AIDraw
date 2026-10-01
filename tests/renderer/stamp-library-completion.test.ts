import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createPixelDocument, createPixelTilemap, createPixelTileset, createId, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { parseStampLibraryJson, prepareStampLibraryImport, serializePixelStampLibrary, serializeTileStampLibrary } from '../../src/common/stamp-library-interchange';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../src/common/pixel-selection-action';

const parsed = ts.createSourceFile('PixelCanvas.tsx', readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: 'onApply' | 'onClose', context: Record<string, any>) {
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'StampLibraryDialog') {
      const attribute = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === name) as ts.JsxAttribute | undefined;
      if (attribute?.initializer && ts.isJsxExpression(attribute.initializer)) expression = attribute.initializer.expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(parsed); expect(expression).not.toBe('');
  return runInNewContext(`(${ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.replace(/;\s*$/, '')})`, context);
}
function fixture(kind: 'pixel' | 'tile' = 'pixel') {
  const document = createPixelDocument('project', 'Stamp completion'), sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const map = createPixelTilemap('Map'), tileset = createPixelTileset('Atlas', sprite.id, 8, 8, 1, 1); map.tilesetIds = [tileset.id];
  for (const asset of [map, tileset]) { document.assetIds.push(asset.id); document.pixelAssets[asset.id] = asset; }
  document.stamps = [{ id: 'old', name: 'Old', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, index: 1 }] }];
  document.tileStamps = [{ id: 'old-tile', name: 'Old tile', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, gid: tileset.firstGid }] }];
  if (kind === 'tile') document.activeAssetId = map.id;
  const source = structuredClone(document); source.stamps[0] = { ...source.stamps[0], id: 'new', name: 'New' }; source.tileStamps[0] = { ...source.tileStamps[0], id: 'new-tile', name: 'New tile' };
  const bundle = parseStampLibraryJson(kind === 'pixel' ? serializePixelStampLibrary(source) : serializeTileStampLibrary(source, map));
  const plan = prepareStampLibraryImport(document, bundle, 'append', { map: kind === 'tile' ? map : undefined, makeId: () => 'imported' });
  const state = { snapshot: { activeDocument: document }, selectedTool: 'stamp', selectedEntityId: undefined as string | undefined };
  let opening = 'visit', intent = 0, epoch = 0;
  const selection = [] as { x: number; y: number }[], selectionRef = { current: selection };
  const openingRef = { current: opening as string | undefined }, pendingRef = { current: undefined as string | undefined };
  const listeners = new Set<() => void>(), emit = () => { for (const listener of listeners) listener(); };
  const replies: { resolve(value: boolean): void; reject(error: Error): void }[] = [];
  const apply = vi.fn<(label: string, operations: CanvasOperation[], id?: string, revision?: number) => Promise<boolean>>(() => new Promise<boolean>((resolve, reject) => replies.push({ resolve, reject })));
  const setActiveStampId = vi.fn(() => { intent++; }), setActiveTileStampId = vi.fn(() => { intent++; });
  const beginStampAction = () => {
    const visit = ++intent;
    const action: PixelSelectionAction = { context: { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: document.activeAssetId, frameId: kind === 'pixel' ? sprite.frameIds[0] : undefined, entityId: undefined, tool: 'stamp' }, selection, epoch: ++epoch };
    return (committed = false) => visit === intent && pixelSelectionActionMatches(action, { epoch, selection: selectionRef.current, context: { documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: kind === 'pixel' ? sprite.frameIds[0] : undefined, entityId: state.selectedEntityId, tool: state.selectedTool } }, committed);
  };
  const setStampLibraryOpen = vi.fn((next: string | undefined) => { openingRef.current = next; });
  const context = () => ({ document, tilemap: kind === 'tile' ? map : undefined, stampLibraryOpen: opening, stampLibraryOpeningRef: openingRef, stampLibraryImportPendingRef: pendingRef, beginStampAction, applyToActiveDocument: apply, setActiveStampId, setActiveTileStampId, setStampLibraryOpen, useEditorStore: { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } }, Error });
  const run = (draft = plan) => callback('onApply', context())(draft) as Promise<boolean>;
  const change = (patch: Partial<typeof state>) => { Object.assign(state, patch); emit(); };
  const setActive = (active: PixelDocument) => change({ snapshot: { activeDocument: active } });
  let inverse: CanvasTransaction | undefined;
  const commit = () => {
    const [label, operations, id, revision] = apply.mock.calls.at(-1)!;
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: id!, expectedDocumentRevision: revision, label, actor: HUMAN_ACTOR, createdAt: nowIso(), operations });
    inverse = result.inverse; setActive(result.document as PixelDocument); return result.document as PixelDocument;
  };
  const refuseAll = () => replies.forEach(reply => reply.resolve(false));
  return { document, map, plan, state, openingRef, pendingRef, listeners, apply, run, change, setActive, commit, refuseAll, replies, setActiveStampId, setActiveTileStampId, selectionRef, setStampLibraryOpen, close: () => callback('onClose', context())(), closeCallback: () => callback('onClose', context()), supersede: () => { intent++; }, newOpening: () => { opening = 'successor'; openingRef.current = opening; intent++; }, cancelGesture: () => { epoch++; }, undo: () => applyTransaction(state.snapshot.activeDocument, inverse!).document as PixelDocument };
}
const untouched = (f: ReturnType<typeof fixture>) => { expect(f.setActiveStampId).not.toHaveBeenCalled(); expect(f.setActiveTileStampId).not.toHaveBeenCalled(); };

describe('stamp library parent dispatch and completion ownership', () => {
  it('dispatches the reviewed document and revision explicitly', async () => {
    const f = fixture(), attempt = f.run(); expect(f.apply.mock.calls[0]).toEqual(['Import reusable pixel stamp library', f.plan.operations, f.document.id, 0]);
    f.refuseAll(); expect(await attempt).toBe(false); expect(f.pendingRef.current).toBeUndefined(); expect(f.listeners.size).toBe(0);
  });
  it.each(['document', 'revision', 'asset', 'tool'])('refuses live %s drift before repaint', async reason => {
    const f = fixture();
    if (reason === 'tool') f.change({ selectedTool: 'eraser' });
    else f.setActive({ ...f.document, ...(reason === 'document' ? { id: 'other' } : reason === 'revision' ? { revision: 1 } : { activeAssetId: f.map.id }) });
    const attempt = f.run(); f.refuseAll(); expect(await attempt).toBe(false); expect(f.apply).not.toHaveBeenCalled(); untouched(f);
  });
  it.each(['document', 'revision'])('refuses a reviewed plan with another %s', async reason => {
    const f = fixture(), attempt = f.run({ ...f.plan, ...(reason === 'document' ? { expectedDocumentId: 'other' } : { expectedDocumentRevision: 1 }) });
    f.refuseAll(); expect(await attempt).toBe(false); expect(f.apply).not.toHaveBeenCalled();
  });
  it('refuses a reviewed tile plan for another map', async () => {
    const f = fixture('tile'), attempt = f.run({ ...f.plan, expectedMapId: 'other' }); f.refuseAll(); expect(await attempt).toBe(false); expect(f.apply).not.toHaveBeenCalled();
  });
  it('refuses a retired opening before dispatch', async () => {
    const f = fixture(); f.newOpening(); const old = f.closeCallback(); f.openingRef.current = 'later'; const attempt = f.run(); f.refuseAll();
    expect(await attempt).toBe(false); expect(f.apply).not.toHaveBeenCalled(); old(); expect(f.openingRef.current).toBe('later');
  });
  it('serializes retained parent submissions before repaint', async () => {
    const f = fixture(), first = f.run(), second = f.run(); f.refuseAll(); expect(await first).toBe(false); expect(await second).toBe(false);
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.pendingRef.current).toBeUndefined(); expect(f.listeners.size).toBe(0);
  });
  it.each(['document', 'asset', 'tool', 'entity'])('remembers departure and return of %s before completion', async reason => {
    const f = fixture(), attempt = f.run();
    if (reason === 'tool') { f.change({ selectedTool: 'eraser' }); f.change({ selectedTool: 'stamp' }); }
    else if (reason === 'entity') { f.change({ selectedEntityId: 'other' }); f.change({ selectedEntityId: undefined }); }
    else { f.setActive({ ...f.document, ...(reason === 'document' ? { id: 'other' } : { activeAssetId: f.map.id }) }); f.setActive(f.document); }
    f.commit(); f.replies[0].resolve(true); expect(await attempt).toBe(true); untouched(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['stamp', 'selection', 'gesture'])('preserves a newer %s choice after canonical completion', async reason => {
    const f = fixture(), attempt = f.run(); if (reason === 'stamp') f.supersede(); else if (reason === 'selection') f.selectionRef.current = []; else f.cancelGesture();
    f.commit(); f.replies[0].resolve(true); expect(await attempt).toBe(true); untouched(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['closed', 'unmounted'])('contains confirmed completion after its opening is %s', async reason => {
    const f = fixture(), attempt = f.run(); f.openingRef.current = reason === 'closed' ? 'successor' : undefined;
    f.commit(); f.replies[0].resolve(true); expect(await attempt).toBe(true); untouched(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['pixel', 'tile'] as const)('selects an owned confirmed %s import and retains exact library Undo', async kind => {
    const f = fixture(kind), attempt = f.run(), imported = f.commit(); f.replies[0].resolve(true); expect(await attempt).toBe(true);
    expect(kind === 'pixel' ? f.setActiveStampId : f.setActiveTileStampId).toHaveBeenCalledExactlyOnceWith('imported'); expect(f.listeners.size).toBe(0);
    expect(imported.stamps).toEqual(kind === 'pixel' ? [...f.document.stamps, { ...f.document.stamps[0], id: 'imported', name: 'New' }] : f.document.stamps);
    expect(imported.tileStamps).toEqual(kind === 'tile' ? [...f.document.tileStamps, { ...f.document.tileStamps[0], id: 'imported', name: 'New tile' }] : f.document.tileStamps);
    const restored = f.undo(); expect(restored.stamps).toEqual(f.document.stamps); expect(restored.tileStamps).toEqual(f.document.tileStamps); expect(restored.pixelAssets).toEqual(f.document.pixelAssets); expect(restored.revision).toBe(2);
  });
  it('retains an owned imported ID before canonical publication', async () => {
    const f = fixture(), attempt = f.run(); f.replies[0].resolve(true); expect(await attempt).toBe(true); expect(f.setActiveStampId).toHaveBeenCalledExactlyOnceWith('imported'); expect(f.listeners.size).toBe(0);
  });
  it('contains a later canonical edit before completion', async () => {
    const f = fixture(), attempt = f.run(), next = f.commit(); f.setActive({ ...next, revision: next.revision + 1, stamps: [] });
    f.replies[0].resolve(true); expect(await attempt).toBe(true); untouched(f); expect(f.listeners.size).toBe(0);
  });
  it('disposes refusal and permits one deliberate retry', async () => {
    const f = fixture(), first = f.run(); f.replies[0].resolve(false); expect(await first).toBe(false); untouched(f); expect(f.listeners.size).toBe(0);
    const second = f.run(); f.replies[1].resolve(false); expect(await second).toBe(false); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.pendingRef.current).toBeUndefined();
  });
  it('disposes uncertainty and preserves its exception for the dialog', async () => {
    const f = fixture(), attempt = f.run(), asserted = expect(attempt).rejects.toThrow('Reply lost'); f.replies[0].reject(new Error('Reply lost')); await asserted;
    untouched(f); expect(f.listeners.size).toBe(0); expect(f.pendingRef.current).toBeUndefined();
  });
  it('releases pending observation after a synchronous dispatch exception', async () => {
    const f = fixture(); f.apply.mockImplementationOnce(() => { throw new Error('Dispatch unavailable'); }); await expect(f.run()).rejects.toThrow('Dispatch unavailable');
    expect(f.listeners.size).toBe(0); expect(f.pendingRef.current).toBeUndefined();
  });
  it('does not let an older settlement release a successor pending request', async () => {
    const f = fixture(), first = f.run(); f.newOpening(); const second = f.run(); expect(f.apply).toHaveBeenCalledTimes(2);
    f.replies[0].resolve(false); expect(await first).toBe(false); expect(f.pendingRef.current).toBe('successor');
    const duplicate = f.run(); f.refuseAll(); expect(await second).toBe(false); expect(await duplicate).toBe(false); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.pendingRef.current).toBeUndefined(); expect(f.listeners.size).toBe(0);
  });
  it('does not let a retired close clear a successor', () => {
    const f = fixture(), close = f.closeCallback(); f.newOpening(); close(); expect(f.openingRef.current).toBe('successor');
  });
});
