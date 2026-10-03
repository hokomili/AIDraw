import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, pixelFramePaletteOverride, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { paletteColorWithRgb } from '../../src/common/palette-color';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(); let field = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input' && node.attributes.getText(parsed).includes('aria-label="Active frame palette color"')) field = node.getText(parsed);
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText} return value; })()`, context);
}
function fixture(alpha = '80') {
  let document = createPixelDocument('sprite', 'Frame palette source');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const frameId = sprite.frameIds[0]; sprite.frames.second = { ...sprite.frames[frameId], id: 'second', name: 'Second' }; sprite.frameIds.push('second');
  sprite.paletteOverrides[frameId] = structuredClone(document.palette); sprite.paletteOverrides[frameId][1].color = '#123456' + alpha;
  sprite.paletteOverrides.second = structuredClone(document.palette); sprite.paletteOverrides.second[1].color = '#abcdef40';
  let liveFrameId = frameId, pending = false, scopeActive = true, inverse: CanvasTransaction | undefined;
  const ownedRef = evaluate(declarations.get('framePaletteColorRef') ?? '({ current: null })', { useRef: (initial: unknown) => ({ current: initial }) });
  const complete = vi.fn(), beginFrameEdit = vi.fn(() => pending ? undefined : { complete });
  const replies: Promise<boolean>[] = [];
  const apply = vi.fn<(label: string, operations: CanvasOperation[], revision?: number) => Promise<boolean>>((label, operations, revision): Promise<boolean> => {
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel result'); document = result.document; inverse = result.inverse;
    const reply = Promise.resolve(true); replies.push(reply); return reply;
  });
  let input: { isConnected: boolean } | undefined, key: string | null | undefined;
  const render = (index = 1) => {
    const asset = document.pixelAssets[sprite.id]; if (asset.type !== 'sprite') throw new Error('Expected current sprite');
    const context: Record<string, any> = {
      document, sprite: asset, activeFrameId: liveFrameId, pixelIndex: index, activePaletteOverride: pixelFramePaletteOverride(asset, liveFrameId),
      framePaletteColorRef: ownedRef, framePaletteColorFocus: {}, frameEditPending: pending, pixelFramePaletteOverride, paletteColorWithRgb, structuredClone, beginFrameEdit, apply,
      React: { createElement }, readFrameId: () => liveFrameId, frameActions: { isCurrent: () => scopeActive }, useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) },
    };
    context.currentTimelineSprite = evaluate(declarations.get('currentTimelineSprite')!, context);
    context.isCurrentFrameSource = evaluate(declarations.get('isCurrentFrameSource')!, context);
    context.changeOverrideColor = evaluate(declarations.get('changeOverrideColor')!, context);
    const element = evaluate(field, context) as ReactElement<any>;
    if (!input || key !== element.key) { if (input) input.isConnected = false; input = { isConnected: true }; key = element.key; }
    (element.props.ref ?? ownedRef).current = input;
    const captured = input;
    return { source: captured, change: async (rgb: string, eventSource = captured) => { element.props.onChange({ currentTarget: eventSource, target: { value: rgb } }); await Promise.all(replies); await Promise.resolve(); } };
  };
  return {
    render, apply, beginFrameEdit, complete, frameId, spriteId: sprite.id, document: () => document,
    replaceInput: () => { if (input) input.isConnected = false; input = undefined; },
    unmount: () => { if (input) input.isConnected = false; ownedRef.current = null; },
    setPending: () => { pending = true; },
    moveFrame: () => { liveFrameId = 'second'; },
    retireCanonicalSource: () => { document = structuredClone(document); document.revision += 1; },
    retireScope: () => { scopeActive = false; },
    undo: () => { if (!inverse) throw new Error('Missing inverse'); return applyTransaction(document, inverse).document as PixelDocument; },
  };
}

describe('frame palette RGB input source ownership', () => {
  for (const alpha of ['', '00', '80']) {
    it.each(['slot', 'input replacement', 'unmount', 'detached', 'unregistered'] as const)(`refuses a retired %s field with alpha ${alpha || 'opaque RGB'}`, async (retirement) => {
      const f = fixture(alpha), old = f.render();
      if (retirement === 'slot') f.render(2);
      else if (retirement === 'input replacement') { f.replaceInput(); f.render(); }
      else if (retirement === 'unmount') f.unmount();
      else if (retirement === 'detached') old.source.isConnected = false;
      const before = structuredClone(f.document()); await old.change('#876543', retirement === 'unregistered' ? { isConnected: true } : undefined);
      expect(f.apply).not.toHaveBeenCalled(); expect(f.beginFrameEdit).not.toHaveBeenCalled(); expect(f.document()).toEqual(before);
    });
    it(`keeps current frame RGB alpha ${alpha || 'opaque RGB'} and exact Undo`, async () => {
      const f = fixture(alpha), before = structuredClone(f.document()); await f.render().change('#876543');
      expect(f.apply).toHaveBeenCalledOnce(); expect(f.beginFrameEdit).toHaveBeenCalledOnce(); expect(f.complete).toHaveBeenCalledOnce();
      const asset = f.document().pixelAssets[f.spriteId], original = before.pixelAssets[f.spriteId]; if (asset.type !== 'sprite' || original.type !== 'sprite') throw new Error('Expected sprite');
      expect(asset.paletteOverrides[f.frameId][1].color).toBe('#876543' + alpha); expect(asset.paletteOverrides.second).toEqual(original.paletteOverrides.second);
      expect(asset.cels).toEqual(original.cels); expect(asset.frames).toEqual(original.frames); expect(f.document().palette).toEqual(before.palette);
      const restored = f.undo(); expect(restored.pixelAssets[f.spriteId]).toMatchObject({ paletteOverrides: original.paletteOverrides, cels: original.cels });
    });
  }
  it('keeps current slot-zero RGB transparent and undoable', async () => {
    const f = fixture(), before = structuredClone(f.document()); await f.render(0).change('#876543');
    const asset = f.document().pixelAssets[f.spriteId]; if (asset.type !== 'sprite') throw new Error('Expected sprite');
    expect(asset.paletteOverrides[f.frameId][0].color).toBe('#87654300'); expect(f.undo().pixelAssets[f.spriteId]).toMatchObject({ paletteOverrides: (before.pixelAssets[f.spriteId] as typeof asset).paletteOverrides });
  });
  it('omits an unchanged current RGB event', async () => { const f = fixture(); await f.render().change('#123456'); expect(f.apply).not.toHaveBeenCalled(); expect(f.beginFrameEdit).not.toHaveBeenCalled(); });
  it.each(['pending', 'frame', 'canonical source', 'scope'] as const)('retains the existing %s refusal for a connected field', async (retirement) => {
    const f = fixture(), old = f.render();
    if (retirement === 'pending') f.setPending(); else if (retirement === 'frame') f.moveFrame(); else if (retirement === 'canonical source') f.retireCanonicalSource(); else f.retireScope();
    expect(old.source.isConnected).toBe(true); const before = structuredClone(f.document()); await old.change('#876543');
    expect(f.apply).not.toHaveBeenCalled(); expect(f.document()).toEqual(before);
  });
});
