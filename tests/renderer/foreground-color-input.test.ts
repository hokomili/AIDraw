import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, createPixelDocument, createPixelTileset, type CanvasOperation } from '@aidraw/core';
import { ForegroundColorInput } from '../../src/renderer/components/ForegroundColorInput';

function fixture() {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return { document, sprite };
}

describe('foreground color follows indexed paint', () => {
  it.each([false, true])('retains imported alpha during an RGB edit (override=%s)', (withOverride) => {
    const { document, sprite } = fixture(); const frameId = sprite.frameIds[0];
    if (withOverride) sprite.paletteOverrides[frameId] = structuredClone(document.palette);
    (withOverride ? sprite.paletteOverrides[frameId] : document.palette)[1].color = '#11223380';
    const apply = vi.fn<(label: string, operations: CanvasOperation[]) => Promise<boolean>>(async () => true);
    const input = ForegroundColorInput({ document, pixelIndex: 1, primaryColor: '#ffffff', apply, setColor: vi.fn() }) as ReactElement<{ onChange(event: { target: { value: string }; currentTarget: { isConnected: boolean } }): void }>;
    input.props.onChange({ currentTarget: { isConnected: true }, target: { value: '#112233' } }); expect(apply).not.toHaveBeenCalled();
    input.props.onChange({ currentTarget: { isConnected: true }, target: { value: '#abcdef' } });
    const operation = apply.mock.calls[0][1][0];
    const color = operation.kind === 'pixel.palette.replace' ? operation.palette[1].color : operation.kind === 'pixel.frame.palette.replace' ? operation.paletteOverride?.[1].color : undefined;
    expect(color).toBe('#abcdef80');
  });

  it.each([300, Number.NaN])('uses the first paint color when a retained index is unavailable (%s)', (pixelIndex) => {
    const { document } = fixture(); const apply = vi.fn(async () => true);
    const input = ForegroundColorInput({ document, pixelIndex, primaryColor: '#ffffff', apply, setColor: vi.fn() }) as ReactElement<{ value: string; disabled: boolean; onChange(event: { target: { value: string }; currentTarget: { isConnected: boolean } }): void }>;
    expect(input.props.value).toBe(document.palette[1].color); expect(input.props.disabled).toBe(false);
    input.props.onChange({ currentTarget: { isConnected: true }, target: { value: '#0080ff' } }); expect(apply).toHaveBeenCalledOnce();
  });
  it('uses the painted sprite palette while editing an atlas tileset', () => {
    const { document, sprite } = fixture();
    const tileset = createPixelTileset('Atlas', sprite.id);
    document.pixelAssets[tileset.id] = tileset;
    document.activeAssetId = tileset.id;
    const frameId = sprite.frameIds[0];
    sprite.paletteOverrides[frameId] = structuredClone(document.palette);
    sprite.paletteOverrides[frameId][1].color = '#0080ff';
    const markup = renderToStaticMarkup(createElement(ForegroundColorInput, {
      document, pixelIndex: 1, primaryColor: '#ffffff', animation: { activeAssetId: sprite.id, activeFrameId: frameId }, apply: async () => true, setColor: () => undefined,
    }));
    expect(markup).toContain('value="#0080ff"');
  });

  it('renders canonical palette edits and undo independently of cached RGB state', () => {
    const { document } = fixture();
    const apply = vi.fn(async () => true);
    const setColor = vi.fn();
    const render = () => renderToStaticMarkup(createElement(ForegroundColorInput, { document, pixelIndex: 1, primaryColor: '#0080ff', apply, setColor }));
    const original = document.palette[1].color;
    expect(render()).toContain(`value="${original.slice(0, 7)}"`);
    document.palette[1].color = '#0080ff';
    expect(render()).toContain('value="#0080ff"');
    document.palette[1].color = original;
    expect(render()).toContain(`value="${original.slice(0, 7)}"`);
    expect(apply).not.toHaveBeenCalled();
    expect(setColor).not.toHaveBeenCalled();
  });

  it('tracks the active frame override and ignores stale asset/frame identities', () => {
    const { document, sprite } = fixture();
    const first = sprite.frameIds[0];
    sprite.frames.second = { ...sprite.frames[first], id: 'second' };
    sprite.frameIds.push('second');
    sprite.paletteOverrides.second = structuredClone(document.palette);
    sprite.paletteOverrides.second[1].color = '#0080ff';
    const render = (activeAssetId: string, activeFrameId: string) => renderToStaticMarkup(createElement(ForegroundColorInput, {
      document, pixelIndex: 1, primaryColor: '#ffffff', animation: { activeAssetId, activeFrameId }, apply: async () => true, setColor: () => undefined,
    }));
    expect(render(sprite.id, 'second')).toContain('value="#0080ff"');
    expect(render(sprite.id, first)).toContain(`value="${document.palette[1].color.slice(0, 7)}"`);
    expect(render('stale-asset', 'second')).toContain(`value="${document.palette[1].color.slice(0, 7)}"`);
    expect(render(sprite.id, 'missing')).toContain(`value="${document.palette[1].color.slice(0, 7)}"`);
  });

  it.each([false, true])('edits the actual selected palette with revision protection, override=%s', (withOverride) => {
    const { document, sprite } = fixture();
    const frameId = sprite.frameIds[0];
    if (withOverride) sprite.paletteOverrides[frameId] = structuredClone(document.palette);
    const before = structuredClone(document);
    const apply = vi.fn<(label: string, operations: CanvasOperation[], documentId?: string, documentRevision?: number) => Promise<boolean>>(async () => true);
    const setColor = vi.fn();
    const input = ForegroundColorInput({ document, pixelIndex: 1, primaryColor: '#ffffff', animation: { activeAssetId: sprite.id, activeFrameId: frameId }, apply, setColor }) as ReactElement<{ onChange(event: { target: { value: string }; currentTarget: { isConnected: boolean } }): void }>;
    input.props.onChange({ currentTarget: { isConnected: true }, target: { value: '#0080ff' } });
    expect(apply).toHaveBeenCalledTimes(1);
    const [, operations, documentId, revision] = apply.mock.calls[0];
    expect([documentId, revision]).toEqual([document.id, document.revision]);
    expect(operations).toHaveLength(1);
    const operation = operations[0];
    if (withOverride) {
      expect(operation.kind).toBe('pixel.frame.palette.replace');
      if (operation.kind !== 'pixel.frame.palette.replace') throw new Error('Expected frame palette replacement');
      expect(operation.expectedRevision).toBe(sprite.revision);
      expect(operation.frameId).toBe(frameId); expect(operation.spriteId).toBe(sprite.id);
      expect(operation.paletteOverride?.[1].color).toBe('#0080ff');
    } else {
      expect(operation.kind).toBe('pixel.palette.replace');
      if (operation.kind !== 'pixel.palette.replace') throw new Error('Expected palette replacement');
      expect(operation.palette[1].color).toBe('#0080ff');
    }
    expect(document).toEqual(before);
    expect(setColor).not.toHaveBeenCalled();
  });

  it('keeps illustration RGB choice outside indexed palette transactions', () => {
    const setColor = vi.fn();
    const apply = vi.fn(async () => true);
    const input = ForegroundColorInput({ document: createIllustrationDocument(), pixelIndex: 1, primaryColor: '#123456', setColor, apply }) as ReactElement<{ value: string; onChange(event: { target: { value: string }; currentTarget: { isConnected: boolean } }): void }>;
    expect(input.props.value).toBe('#123456');
    input.props.onChange({ currentTarget: { isConnected: true }, target: { value: '#0080ff' } });
    expect(setColor).toHaveBeenCalledWith('#0080ff');
    expect(apply).not.toHaveBeenCalled();
  });
});
