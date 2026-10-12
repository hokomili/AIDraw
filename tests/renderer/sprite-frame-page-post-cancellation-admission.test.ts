import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'frame page post cancellation admission',
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: any) => {
    const i = hooks.cursor++, slot = hooks.values[i] ?? (hooks.values[i] = { current: typeof initial === 'function' ? initial() : initial });
    return [slot.current, (value: any) => { hooks.writes++; slot.current = typeof value === 'function' ? value(slot.current) : value; }];
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const i = hooks.cursor++, previous = hooks.values[i];
    if (previous?.deps.length === deps.length && previous.deps.every((v: unknown, n: number) => Object.is(v, deps[n]))) return;
    hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[i] = { deps: [...deps], cleanup: setup() }; });
  },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; hooks.effects = []; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture(index = 5, editPending = false) {
  const sprite = createPixelSprite('Long sprite', 4, 4), first = sprite.frames[sprite.frameIds[0]], palette = createPixelDocument().palette;
  sprite.frameIds = Array.from({ length: 130 }, (_, ordinal) => 'frame-' + ordinal);
  sprite.frames = Object.fromEntries(sprite.frameIds.map(id => [id, { ...structuredClone(first), id }]));
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const props = { sprite, palette, memberships: [], editPending, activeFrameId: sprite.frameIds[index], onSelect: vi.fn(), onEditProperties: vi.fn(), onAdd: vi.fn() };
  const render = () => { hooks.cursor = 0; const all = descendants(SpriteFrameStrip(props)); hooks.effects.splice(0).forEach(effect => effect()); return { all, button: (direction: string) => all.find(element => element.props['aria-label'] === direction + ' animation frames')!.props }; };
  const view = render(), pages = hooks.values.find(value => value?.current === false); if (!pages) throw new Error('Missing pages-used state');
  return { props, dom, view, render, pages };
}
const source = readFileSync(new URL('../../src/renderer/components/SpriteFrameStrip.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (id && isCurrent() && !event?.defaultPrevented) { if (!isCurrent()) return; setPagesUsed(true); select(id); }');
const routes = [[5, 'Next', 'frame-64'], [70, 'Previous', 'frame-0'], [70, 'Next', 'frame-128'], [129, 'Previous', 'frame-64']] as const;
const reasons = ['unmounted', 'sprite refreshed'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) { if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.()); else { f.props.sprite = structuredClone(f.props.sprite); f.render(); } }
function probe(read: () => boolean) { let cancellationReads = 0, targetReads = 0; return { event: { get defaultPrevented() { cancellationReads++; return read(); }, get currentTarget() { targetReads++; throw new Error('Unexpected page target read'); } }, counts: () => ({ cancellationReads, targetReads }) }; }
function unchanged(f: ReturnType<typeof fixture>, writes: number, pages = false) { expect(hooks.writes).toBe(writes); expect(f.pages.current).toBe(pages); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled(); }
describe('sprite frame page post cancellation admission', () => {
  it.each(reasons.flatMap(reason => routes.flatMap(([index, direction, destination]) => [false, true].map(pending => [reason, index, direction, pending, destination] as const))))('retires %s after frame %s %s cancellation with pending %s toward %s', (reason, index, direction, pending) => {
    const f = fixture(index, pending), handler = f.view.button(direction).onClick; let writes = hooks.writes;
    const p = probe(() => { retire(f, reason); writes = hooks.writes; return false; }); handler(p.event);
    expect(p.counts()).toEqual({ cancellationReads: 1, targetReads: 0 }); expect(hooks.writes).toBe(writes + (guarded ? 0 : 1)); expect(f.pages.current).toBe(!guarded);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
  it.each(routes.flatMap(([index, direction, destination]) => [false, true].flatMap(pending => ['ordinary', 'canceled', 'throwing', 'missing'].map(kind => [index, direction, destination, pending, kind] as const))))('preserves current frame %s %s toward %s with pending %s and %s event', (index, direction, destination, pending, kind) => {
    const f = fixture(index, pending), writes = hooks.writes, fault = new Error('page cancellation'); const p = probe(() => { if (kind === 'throwing') throw fault; return kind === 'canceled'; });
    let thrown: unknown; try { f.view.button(direction).onClick(kind === 'missing' ? undefined : p.event); } catch (error) { thrown = error; }
    const delivered = kind === 'ordinary' || kind === 'missing'; expect(thrown).toBe(kind === 'throwing' ? fault : undefined); expect(p.counts()).toEqual({ cancellationReads: kind === 'missing' ? 0 : 1, targetReads: 0 });
    expect(hooks.writes).toBe(writes + (delivered ? 1 : 0)); expect(f.pages.current).toBe(delivered); if (delivered) expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(destination); else expect(f.props.onSelect).not.toHaveBeenCalled();
    expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
  it.each(reasons.flatMap(reason => routes.flatMap(([index, direction]) => [false, true].flatMap(pending => ['canceled', 'throwing'].map(kind => [reason, index, direction, pending, kind] as const)))))('keeps %s frame %s %s with pending %s under %s cancellation', (reason, index, direction, pending, kind) => {
    const f = fixture(index, pending), handler = f.view.button(direction).onClick, fault = new Error('retiring page cancellation'); let writes = hooks.writes;
    const p = probe(() => { retire(f, reason); writes = hooks.writes; if (kind === 'throwing') throw fault; return true; });
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    expect(thrown).toBe(kind === 'throwing' ? fault : undefined); expect(p.counts()).toEqual({ cancellationReads: 1, targetReads: 0 }); unchanged(f, writes);
  });
  it.each(reasons.flatMap(reason => routes.flatMap(([index, direction]) => [false, true].map(pending => [reason, index, direction, pending] as const))))('declines already %s frame %s %s with pending %s before cancellation', (reason, index, direction, pending) => {
    const f = fixture(index, pending), handler = f.view.button(direction).onClick; retire(f, reason); const writes = hooks.writes, p = probe(() => { throw new Error('Inactive cancellation read'); }); handler(p.event);
    expect(p.counts()).toEqual({ cancellationReads: 0, targetReads: 0 }); unchanged(f, writes);
  });
  it.each(routes.flatMap(([index, direction, destination]) => [false, true].flatMap(pending => ['held', 'reentrant'].map(kind => [index, direction, destination, pending, kind] as const))))('keeps same-sprite frame %s %s toward %s with pending %s after %s render', (index, direction, destination, pending, kind) => {
    const f = fixture(index, pending), handler = f.view.button(direction).onClick; const refresh = () => { f.props.activeFrameId = f.props.sprite.frameIds[(index + 1) % f.props.sprite.frameIds.length]; f.render(); };
    if (kind === 'held') refresh(); const writes = hooks.writes, p = probe(() => { if (kind === 'reentrant') refresh(); return false; }); handler(p.event);
    expect(p.counts()).toEqual({ cancellationReads: 1, targetReads: 0 }); expect(hooks.writes).toBe(writes + 1); expect(f.pages.current).toBe(true); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(destination);
    expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
  it.each([[0, 'Previous'], [129, 'Next']].flatMap(([index, direction]) => [false, true].map(pending => [index as number, direction as string, pending] as const)))('keeps boundary frame %s %s with pending %s before cancellation', (index, direction, pending) => {
    const f = fixture(index, pending), writes = hooks.writes, p = probe(() => { throw new Error('Boundary cancellation read'); }); f.view.button(direction).onClick(p.event);
    expect(p.counts()).toEqual({ cancellationReads: 0, targetReads: 0 }); unchanged(f, writes);
  });
  it.each(routes.flatMap(([index, direction, destination]) => [false, true].map(pending => [index, direction, destination, pending] as const)))('keeps missing destination for frame %s %s toward %s with pending %s before cancellation', (index, direction, destination, pending) => {
    const f = fixture(index, pending), handler = f.view.button(direction).onClick; delete f.props.sprite.frameIds[Number(destination.slice(6))]; const writes = hooks.writes, p = probe(() => { throw new Error('Missing-destination cancellation read'); }); handler(p.event);
    expect(p.counts()).toEqual({ cancellationReads: 0, targetReads: 0 }); unchanged(f, writes);
  });
});
