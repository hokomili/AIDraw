import type { ComponentProps, ReactElement } from 'react';
import { createIllustrationDocument, createPixelDocument, createPixelTileset, type AIDrawDocument, type CanvasOperation } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { ForegroundColorInput } from '../../src/renderer/components/ForegroundColorInput';

type Mode = 'document palette' | 'sprite override' | 'atlas override' | 'illustration';
type Retirement = 'detached' | 'unregistered' | 'replaced';
type Delivery = 'retained' | 'current' | 'none';
type Props = ComponentProps<typeof ForegroundColorInput>;
const parent = process.env.AIDRAW_FOREGROUND_RGB_READ_ADMISSION_SUBJECT === 'parent';
const modes: Mode[] = ['document palette', 'sprite override', 'atlas override', 'illustration'];
const retirements: Retirement[] = ['detached', 'unregistered', 'replaced'];
const deliveries: Delivery[] = ['retained', 'current', 'none'];
function fixture(mode: Mode) {
  let document: AIDrawDocument = createPixelDocument('sprite', 'RGB read source');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  document.palette[1].color = '#12345680';
  const frameId = sprite.frameIds[0];
  if (mode === 'sprite override' || mode === 'atlas override') { sprite.paletteOverrides[frameId] = structuredClone(document.palette); sprite.paletteOverrides[frameId][1].color = '#34567840'; }
  if (mode === 'atlas override') { const tileset = createPixelTileset('Atlas', sprite.id); document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id; }
  if (mode === 'illustration') document = createIllustrationDocument('Foreground illustration');
  const source = { isConnected: true }, inputRef = { current: source as unknown as HTMLInputElement }, setColor = vi.fn(), apply = vi.fn<Props['apply']>(async () => true);
  const props: Props = { document, primaryColor: '#123456', pixelIndex: 1, animation: { activeAssetId: sprite.id, activeFrameId: frameId }, inputRef, setColor, apply };
  const render = () => ForegroundColorInput(props) as ReactElement<any>;
  const before = structuredClone(document);
  return { props, source, inputRef, setColor, apply, render, before, document };
}
function retire(f: ReturnType<typeof fixture>, retirement: Retirement) {
  if (retirement === 'detached') f.source.isConnected = false;
  else if (retirement === 'unregistered') f.inputRef.current = null as unknown as HTMLInputElement;
  else f.inputRef.current = { isConnected: true } as unknown as HTMLInputElement;
}
function state(f: ReturnType<typeof fixture>) { return { apply: f.apply.mock.calls, setColor: f.setColor.mock.calls, document: f.document }; }

describe('foreground RGB current read admission', () => {
  for (const mode of modes) for (const retirement of retirements) it.each(deliveries)(`keeps quiet ${mode} ${retirement} %s delivery`, delivery => {
    const f = fixture(mode), retained = f.render().props.onChange;
    retire(f, retirement);
    const current = f.render().props.onChange, callback = delivery === 'retained' ? retained : current;
    if (delivery !== 'none') callback({ currentTarget: f.source, target: { value: '#876543' } });
    expect(state(f)).toEqual({ apply: [], setColor: [], document: f.before });
  });
  for (const mode of modes) it.each(deliveries)(`keeps current ${mode} %s repaint proposal`, delivery => {
    const f = fixture(mode), retained = f.render().props.onChange, current = f.render().props.onChange;
    if (delivery !== 'none') (delivery === 'retained' ? retained : current)({ currentTarget: f.source, target: { value: '#876543' } });
    const expected: CanvasOperation[] = [];
    if (mode !== 'illustration') {
      const document = f.document;
      if (document.kind !== 'pixel') throw new Error('Expected pixel');
      const active = document.pixelAssets[document.activeAssetId], sprite = active.type === 'tileset' && active.spriteAssetId ? document.pixelAssets[active.spriteAssetId] : active;
      if (sprite.type !== 'sprite') throw new Error('Expected sprite');
      const frameId = sprite.frameIds[0], override = sprite.paletteOverrides[frameId], palette = structuredClone(override ?? document.palette);
      palette[1].color = '#876543' + (override ? '40' : '80');
      expected.push(override ? { kind: 'pixel.frame.palette.replace', spriteId: sprite.id, frameId, expectedRevision: sprite.revision, paletteOverride: palette } : { kind: 'pixel.palette.replace', palette });
    }
    expect(state(f)).toEqual({ apply: delivery === 'none' || mode === 'illustration' ? [] : [['Update foreground palette color', expected, f.document.id, f.document.revision]], setColor: delivery !== 'none' && mode === 'illustration' ? [['#876543']] : [], document: f.before });
  });
  for (const mode of modes) for (const retirement of retirements) it.each(['target', 'value'] as const)(`declines retained ${mode} ${retirement} %s getter before source admission`, getter => {
    const f = fixture(mode), callback = f.render().props.onChange; retire(f, retirement); const reads: string[] = [];
    const event: any = { currentTarget: f.source };
    if (getter === 'target') Object.defineProperty(event, 'target', { get: () => { reads.push('target'); throw new Error('retired RGB read'); } });
    else { const target = {}; Object.defineProperty(target, 'value', { get: () => { reads.push('value'); throw new Error('retired RGB read'); } }); event.target = target; }
    if (parent) expect(() => callback(event)).toThrow('retired RGB read'); else expect(() => callback(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []);
    expect(state(f)).toEqual({ apply: [], setColor: [], document: f.before });
  });
  for (const mode of modes) it.each(['target', 'value'] as const)(`keeps current ${mode} %s getter failure visible`, getter => {
    const f = fixture(mode), callback = f.render().props.onChange, reads: string[] = [], event: any = { currentTarget: f.source };
    if (getter === 'target') Object.defineProperty(event, 'target', { get: () => { reads.push('target'); throw new Error('current RGB read'); } });
    else { const target = {}; Object.defineProperty(target, 'value', { get: () => { reads.push('value'); throw new Error('current RGB read'); } }); event.target = target; }
    expect(() => callback(event)).toThrow('current RGB read'); expect(reads).toEqual([getter]);
    expect(state(f)).toEqual({ apply: [], setColor: [], document: f.before });
  });
});
