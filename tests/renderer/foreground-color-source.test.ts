import type { ComponentProps, ReactElement } from 'react';
import { HUMAN_ACTOR, applyTransaction, createId, createIllustrationDocument, createPixelDocument, createPixelTileset, nowIso, type AIDrawDocument, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { ForegroundColorInput } from '../../src/renderer/components/ForegroundColorInput';

type Mode = 'document' | 'sprite override' | 'atlas override';
type Source = { isConnected: boolean };
type Props = ComponentProps<typeof ForegroundColorInput>;
function fixture(mode: Mode, alpha = '80') {
  let document: AIDrawDocument = createPixelDocument('sprite', 'Foreground source');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  document.palette[1].color = '#123456' + alpha;
  const first = sprite.frameIds[0]; sprite.frameIds.push('second'); sprite.frames.second = { ...sprite.frames[first], id: 'second', name: 'Second' };
  if (mode !== 'document') {
    sprite.paletteOverrides[first] = structuredClone(document.palette);
    sprite.paletteOverrides.second = structuredClone(document.palette);
    sprite.paletteOverrides[first][1].color = '#345678' + alpha;
    sprite.paletteOverrides.second[1].color = '#abcdef40';
  }
  if (mode === 'atlas override') { const tileset = createPixelTileset('Atlas', sprite.id); document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id; }
  const inputRef = { current: null as HTMLInputElement | null }, setColor = vi.fn();
  let inverse: CanvasTransaction | undefined;
  const apply = vi.fn<NonNullable<Props['apply']>>(async (label, operations, documentId, documentRevision) => {
    if (document.id !== documentId || document.revision !== documentRevision || document.kind !== 'pixel') return false;
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: documentRevision, operations });
    document = result.document; inverse = result.inverse; return true;
  });
  const props: Props = { document, pixelIndex: 1, primaryColor: '#ffffff', animation: { activeAssetId: sprite.id, activeFrameId: first }, inputRef, setColor, apply };
  let source: Source | undefined, key: string | null | undefined;
  const render = () => {
    props.document = document;
    const input = ForegroundColorInput(props) as ReactElement<any>;
    if (!source || key !== input.key) { if (source) source.isConnected = false; source = { isConnected: true }; key = input.key; }
    inputRef.current = source as unknown as HTMLInputElement;
    const captured = source;
    return { source: captured, change: (rgb: string, eventSource = captured) => input.props.onChange({ target: { value: rgb }, currentTarget: eventSource }) };
  };
  return {
    props, render, apply, setColor, spriteId: sprite.id, first, document: () => document,
    replaceInput: () => { if (source) source.isConnected = false; source = undefined; },
    retire: () => { if (source) source.isConnected = false; inputRef.current = null; },
    illustrate: () => { document = createIllustrationDocument('Other mode'); },
    undo: () => { if (!inverse) throw new Error('Missing inverse'); return applyTransaction(document, inverse).document as PixelDocument; },
  };
}

describe('foreground RGB input source ownership', () => {
  for (const mode of ['document', 'sprite override', 'atlas override'] as const) {
    it.each(['slot', 'input replacement', 'unmount', 'detached input', 'unregistered input'] as const)(`refuses a retired %s source in ${mode}`, (retirement) => {
      const f = fixture(mode), old = f.render();
      if (retirement === 'slot') { f.props.pixelIndex = 2; f.render(); }
      else if (retirement === 'input replacement') { f.replaceInput(); f.render(); }
      else if (retirement === 'unmount') f.retire();
      else if (retirement === 'detached input') old.source.isConnected = false;
      const before = structuredClone(f.document()); old.change('#876543', retirement === 'unregistered input' ? { isConnected: true } : undefined);
      expect(f.apply).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); expect(f.document()).toEqual(before);
    });
    it(`refuses a detached ${mode} input when no external ref was provided`, () => {
      const f = fixture(mode); f.props.inputRef = undefined; const old = f.render(); old.source.isConnected = false; old.change('#876543');
      expect(f.apply).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled();
    });
    it(`does not dispatch the retired ${mode} input after changing document mode`, () => {
      const f = fixture(mode), old = f.render(); f.illustrate(); f.render(); const before = structuredClone(f.document()); old.change('#876543');
      expect(f.apply).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); expect(f.document()).toEqual(before);
    });
    it.each(['', '00', '80'])(`keeps current ${mode} RGB alpha %j and exact Undo`, (alpha) => {
      const f = fixture(mode, alpha), before = structuredClone(f.document()) as PixelDocument;
      f.render().change('#876543'); expect(f.apply).toHaveBeenCalledOnce(); expect(f.setColor).not.toHaveBeenCalled();
      const changed = f.document() as PixelDocument, originalSprite = before.pixelAssets[f.spriteId], changedSprite = changed.pixelAssets[f.spriteId];
      if (originalSprite.type !== 'sprite' || changedSprite.type !== 'sprite') throw new Error('Expected sprites');
      if (mode === 'document') { expect(changed.palette[1].color).toBe('#876543' + alpha); expect(changed.pixelAssets).toEqual(before.pixelAssets); }
      else { expect(changedSprite.paletteOverrides[f.first][1].color).toBe('#876543' + alpha); expect(changed.palette).toEqual(before.palette); expect(changedSprite.cels).toEqual(originalSprite.cels); expect(changedSprite.frames).toEqual(originalSprite.frames); expect(changedSprite.paletteOverrides.second).toEqual(originalSprite.paletteOverrides.second); }
      expect(f.undo().palette).toEqual(before.palette); expect(f.undo().pixelAssets[f.spriteId]).toMatchObject({ cels: originalSprite.cels, paletteOverrides: originalSprite.paletteOverrides });
    });
    it(`keeps current ${mode} index-zero RGB transparent and undoable`, () => {
      const f = fixture(mode), before = structuredClone(f.document()) as PixelDocument; f.props.pixelIndex = 0; f.render().change('#876543');
      expect(f.apply).toHaveBeenCalledOnce(); const operations = f.apply.mock.calls[0][1], operation = operations[0];
      expect(operation.kind === 'pixel.palette.replace' ? operation.palette[0].color : operation.kind === 'pixel.frame.palette.replace' ? operation.paletteOverride?.[0].color : undefined).toBe('#87654300');
      expect(f.undo().palette).toEqual(before.palette);
    });
    it(`omits unchanged current ${mode} RGB`, () => {
      const f = fixture(mode); f.render().change(mode === 'document' ? '#123456' : '#345678'); expect(f.apply).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled();
    });
  }
  it.each(['sprite override', 'atlas override'] as const)('retires a %s field when playback selects the other frame', (mode) => {
    const f = fixture(mode), old = f.render(); f.props.animation = { activeAssetId: f.spriteId, activeFrameId: 'second' }; f.render(); const before = structuredClone(f.document()); old.change('#876543');
    expect(f.apply).not.toHaveBeenCalled(); expect(f.document()).toEqual(before);
  });
  it('keeps the document-palette input while a frame changes without an override', () => {
    const f = fixture('document'), old = f.render(); f.props.animation = { activeAssetId: f.spriteId, activeFrameId: 'second' }; const current = f.render();
    expect(current.source).toBe(old.source); old.change('#876543'); expect(f.apply).toHaveBeenCalledOnce(); expect((f.document() as PixelDocument).palette[1].color).toBe('#87654380');
  });
  it.each(['detached', 'unregistered'] as const)('refuses a %s illustration foreground input', (retirement) => {
    const f = fixture('document'); f.illustrate(); const input = f.render(); if (retirement === 'detached') input.source.isConnected = false;
    input.change('#876543', retirement === 'unregistered' ? { isConnected: true } : undefined); expect(f.setColor).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('keeps the current illustration foreground choice outside canonical editing', () => {
    const f = fixture('document'); f.illustrate(); const before = structuredClone(f.document()); f.render().change('#876543');
    expect(f.setColor).toHaveBeenCalledExactlyOnceWith('#876543'); expect(f.apply).not.toHaveBeenCalled(); expect(f.document()).toEqual(before);
  });
});
