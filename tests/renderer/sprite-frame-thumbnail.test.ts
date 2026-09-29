import type { ReactElement } from 'react';
import { createCanvas } from '@napi-rs/canvas';
import { createPixelDocument, pixelCelForFrame, writePixels } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameThumbnail } from '../../src/renderer/components/SpriteFrameThumbnail';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => {
  return { ...await original<typeof import('react')>(),
    useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useMemo: (factory: () => unknown, deps: unknown[]) => { const index = hooks.cursor++; const prior = hooks.values[index]; if (!prior || deps.some((value, i) => !Object.is(value, prior.deps[i]))) hooks.values[index] = { deps, value: factory() }; return hooks.values[index].value; },
    useEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const prior = hooks.values[index]; if (prior && deps.every((value, i) => Object.is(value, prior.deps[i]))) return; hooks.effects.push(() => { prior?.cleanup?.(); hooks.values[index] = { deps, cleanup: setup() }; }); },
  };
});
const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; vi.unstubAllGlobals(); });
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = Object.values(document.pixelAssets).find((asset) => asset.type === 'sprite')!;
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  sprite.width = 4; sprite.height = 2; document.palette[1].color = '#ff0000'; document.palette[2].color = '#00ff00';
  const frameId = sprite.frameIds[0]; const cel = pixelCelForFrame(sprite, sprite.layerIds[0], frameId)!; writePixels(cel, [1, 2, 1, 2, 2, 1, 2, 1].map((index, i) => ({ x: i % 4, y: Math.floor(i / 4), index })));
  let props = { sprite, palette: document.palette, frameId };
  let next = 0; const frames = new Map<number, () => void>(); vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { frames.set(++next, callback); return next; }); vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const wrapper = {}; const strip = {}; const raster = createCanvas(1, 1); const context = raster.getContext('2d');
  const canvas = { parentElement: wrapper, closest: vi.fn(() => strip), getContext: vi.fn(() => context), get width() { return raster.width; }, set width(value) { raster.width = value; }, get height() { return raster.height; }, set height(value) { raster.height = value; } };
  const observers: Array<{ callback: (entries: any[]) => void; options: any; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  vi.stubGlobal('IntersectionObserver', class { observe = vi.fn(); disconnect = vi.fn(); constructor(callback: (entries: any[]) => void, options: any) { observers.push({ callback, options, observe: this.observe, disconnect: this.disconnect }); } });
  const render = (nextProps = props) => { props = nextProps; hooks.cursor = 0; const element = SpriteFrameThumbnail(props); const canvasElement = element.props.children[0] as ReactElement<any>; canvasElement.props.ref.current = canvas; hooks.effects.splice(0).forEach((effect) => effect()); return { root: element.props, canvas: canvasElement.props }; };
  const visible = (value: boolean, index = observers.length - 1) => observers[index].callback([{ target: wrapper, isIntersecting: value }]);
  const tick = () => { const entry = frames.entries().next().value!; frames.delete(entry[0]); entry[1](); };
  return { props, canvas, context, frames, observers, wrapper, strip, render, visible, tick };
}
describe('sprite timeline frame thumbnails', () => {
  it('observes the visible wrapper, waits for intersection, and paints an aspect-correct small raster', () => {
    const f = fixture(); const initial = f.render(); expect(initial.canvas.hidden).toBe(true); expect([initial.canvas.width, initial.canvas.height]).toEqual([1, 1]); expect(f.observers[0].observe).toHaveBeenCalledExactlyOnceWith(f.wrapper); expect(f.observers[0].options).toEqual({ root: f.strip, rootMargin: '0px 62px' }); expect(f.frames.size).toBe(0);
    f.visible(true); expect(f.frames.size).toBe(1); f.tick(); expect([f.canvas.width, f.canvas.height]).toEqual([52, 26]); expect(f.render().canvas.hidden).toBe(false);
    expect(Array.from(f.context.getImageData(0, 0, 1, 1).data)).toEqual([255, 0, 0, 255]); expect(Array.from(f.context.getImageData(13, 0, 1, 1).data)).toEqual([0, 255, 0, 255]);
  });
  it('retains linked cel art and frame-specific palette, while hiding stale thumbnails until repainted', () => {
    const f = fixture(); f.render(); f.visible(true); f.tick(); const sprite = structuredClone(f.props.sprite); const oldFrame = sprite.frames[f.props.frameId]; const raw = Object.values(sprite.cels)[0]; const linkedFrame = 'linked';
    sprite.frameIds.push(linkedFrame); sprite.frames[linkedFrame] = { ...oldFrame, id: linkedFrame }; sprite.cels.linked = { ...raw, id: 'linked', frameId: linkedFrame, linkedToCelId: raw.id, chunks: {} }; sprite.paletteOverrides[linkedFrame] = structuredClone(f.props.palette); sprite.paletteOverrides[linkedFrame][1].color = '#0000ff';
    expect(f.render({ ...f.props, sprite, frameId: linkedFrame }).canvas.hidden).toBe(true); expect(f.observers[0].disconnect).toHaveBeenCalledOnce(); f.visible(true); f.tick(); expect(f.render().canvas.hidden).toBe(false); expect(Array.from(f.context.getImageData(0, 0, 1, 1).data)).toEqual([0, 0, 255, 255]);
  });
  it('cancels invisible and unmounted work and ignores late observer callbacks', () => {
    const f = fixture(); f.render(); f.visible(true); f.visible(false); expect(f.frames.size).toBe(0); expect(f.canvas.getContext).not.toHaveBeenCalled(); f.visible(true); unmount(); const writes = hooks.writes; f.visible(true); expect(f.frames.size).toBe(0); expect(hooks.writes).toBe(writes);
  });
  it('keeps a clear fallback if the canvas is unavailable without changing artwork', () => {
    const f = fixture(); const before = structuredClone(f.props); f.canvas.getContext.mockReturnValue(null as any); f.render(); f.visible(true); f.tick(); const view = f.render(); expect(view.canvas.hidden).toBe(true); expect(view.root.title).toBe('Frame preview unavailable'); expect(f.props).toEqual(before);
  });
  it('bounds a wide logical sprite thumbnail without creating its nominal raster', () => {
    const f = fixture(); const sprite = { ...f.props.sprite, width: 65_535, height: 1 }; f.render({ ...f.props, sprite }); f.visible(true); f.tick(); expect([f.canvas.width, f.canvas.height]).toEqual([52, 1]); expect(f.render().canvas.hidden).toBe(false);
  });
});
