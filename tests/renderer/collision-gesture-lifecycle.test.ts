import type { ReactElement } from 'react';
import { createPixelDocument, type CollisionShape } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollisionShapeEditor } from '../../src/renderer/components/CollisionShapeEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return previous.callback; hooks.values[index] = { deps: [...deps], callback }; return callback; },
  useMemo: (factory: () => unknown) => factory(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useEffect: () => undefined,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
type Commit = (shapes: CollisionShape[], label: string) => Promise<boolean>;
function fixture() {
  const shape: CollisionShape = { id: 'shape', type: 'rectangle', x: 1, y: 1, width: 6, height: 6, properties: { kept: true } };
  let resolve!: (result: { acquired: boolean; lockId?: string }) => void; let reject!: (error: Error) => void;
  const acquire = vi.fn(() => new Promise<{ acquired: boolean; lockId?: string }>((done, fail) => { resolve = done; reject = fail; })); const release = vi.fn(async () => undefined);
  vi.stubGlobal('window', { aidraw: { acquireHumanLock: acquire, releaseHumanLock: release } });
  const props = { pending: undefined as boolean | undefined, documentId: 'document', tilesetId: 'tileset', sourceKey: 'revision-1/tile-0', palette: createPixelDocument().palette, sourceX: 0, sourceY: 0, width: 16, height: 16, shapes: [shape], selectedIds: [shape.id], onSelect: vi.fn<(ids: string[]) => void>(), onCommit: vi.fn<Commit>(async () => true), onError: vi.fn() } satisfies Parameters<typeof CollisionShapeEditor>[0];
  const target = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 192, height: 192 }), setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn(), focus: vi.fn() };
  const event = (x = 3, y = 3, pointerId = 1) => ({ button: 0, pointerId, clientX: x * 12, clientY: y * 12, currentTarget: target, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const render = () => { hooks.cursor = 0; return descendants(CollisionShapeEditor(props)).find((entry) => entry.type === 'canvas')!.props; };
  return { props, shape, target, acquire, release, event, render, reject: (error: Error) => reject(error), grant: (acquired = true) => resolve({ acquired, lockId: acquired ? 'lease' : undefined }) };
}

describe('collision canvas gesture ownership', () => {
  it('commits an ordinary move once and releases its lock', async () => {
    const f = fixture(); const before = structuredClone(f.props.shapes); f.render().onPointerDown(f.event()); const view = f.render(); view.onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith([{ ...f.shape, x: 3, y: 2 }], 'Move collision'); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.props.shapes).toEqual(before);
  });
  it('finishes even when pointer up arrives before the first repaint', async () => {
    const f = fixture(); const view = f.render(); view.onPointerDown(f.event()); view.onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(f.props.onCommit).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it('cancels a gesture when the source tile or revision changes', async () => {
    const f = fixture(); f.render().onPointerDown(f.event()); f.render(); const original = f.props.onCommit;
    f.props.sourceKey = 'revision-2/tile-1'; f.props.onCommit = vi.fn<Commit>(async () => true); f.render().onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(original).not.toHaveBeenCalled(); expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it('releases a delayed lock after unmount without committing', async () => {
    const f = fixture(); f.render().onPointerDown(f.event()); hooks.cleanups.forEach((cleanup) => cleanup()); f.grant(); await settle();
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it('cancels before repaint and consumes duplicate pointer-up events once', async () => {
    const f = fixture(); const view = f.render(); view.onPointerDown(f.event()); view.onPointerCancel(f.event(5, 4)); view.onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it('does not acquire another lock while a gesture owns the canvas', () => {
    const f = fixture(); const view = f.render(); view.onPointerDown(f.event()); view.onPointerDown(f.event(4, 4, 2)); expect(f.acquire).toHaveBeenCalledOnce(); f.grant();
  });
  it('ignores a different pointer and consumes pointer up only once', async () => {
    const f = fixture(); const view = f.render(); view.onPointerDown(f.event()); view.onPointerUp(f.event(5, 4, 2)); expect(f.target.releasePointerCapture).not.toHaveBeenCalled();
    view.onPointerUp(f.event(5, 4)); view.onPointerUp(f.event(5, 4)); f.grant(); await settle(); expect(f.props.onCommit).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledOnce();
  });
  it.each(['Escape', 'lost capture', 'selection change', 'no movement'])('retires %s without a write and releases a delayed lock', async (condition) => {
    const f = fixture(); const view = f.render(); view.onPointerDown(f.event());
    if (condition === 'Escape') view.onKeyDown({ key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    if (condition === 'lost capture') view.onLostPointerCapture(f.event());
    if (condition === 'selection change') { f.props.selectedIds = []; f.render(); }
    if (condition === 'no movement') view.onPointerUp(f.event());
    f.grant(); await settle(); expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it.each(['denied', 'rejected acquisition', 'rejected commit'])('contains a %s and releases any granted lock', async (condition) => {
    const f = fixture(); if (condition === 'rejected commit') f.props.onCommit.mockRejectedValue(new Error('reply lost'));
    const view = f.render(); view.onPointerDown(f.event());
    if (condition === 'rejected acquisition') { f.reject(new Error('lock failed')); await settle(); }
    view.onPointerUp(f.event(5, 4)); if (condition !== 'rejected acquisition') f.grant(condition !== 'denied'); await settle();
    expect(f.props.onError).toHaveBeenCalledOnce(); expect(f.props.onCommit).toHaveBeenCalledTimes(condition === 'rejected commit' ? 1 : 0); expect(f.release).toHaveBeenCalledTimes(condition === 'rejected commit' ? 1 : 0);
  });
  it('retains the lock until an already dispatched commit settles after a source change', async () => {
    const f = fixture(); let finish!: (value: boolean) => void; f.props.onCommit.mockImplementation(() => new Promise<boolean>((done) => { finish = done; }));
    const view = f.render(); view.onPointerDown(f.event()); view.onPointerUp(f.event(5, 4)); f.grant(); await settle(); expect(f.props.onCommit).toHaveBeenCalledOnce();
    const escape = { key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() }; view.onKeyDown(escape); expect(escape.preventDefault).not.toHaveBeenCalled();
    f.props.sourceKey = 'other'; f.render(); expect(f.release).not.toHaveBeenCalled(); finish(true); await settle(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it.each(['insert', 'delete'] as const)('serializes and source-binds a point %s', async (kind) => {
    const f = fixture(); f.props.shapes = [{ ...f.shape, type: 'polygon', points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }] }];
    const view = f.render(); const event = kind === 'insert' ? { ...f.event(4, 1), altKey: true } : { ...f.event(1, 1), ctrlKey: true };
    view.onPointerDown(event); view.onPointerDown(event); expect(f.acquire).toHaveBeenCalledOnce(); f.grant(); await settle();
    expect(f.props.onCommit).toHaveBeenCalledOnce(); expect(f.props.onCommit.mock.calls[0][0][0].points).toHaveLength(kind === 'insert' ? 5 : 3); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it('retires a delayed point edit when its selection changes', async () => {
    const f = fixture(); f.props.shapes = [{ ...f.shape, type: 'polygon', points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }] }];
    f.render().onPointerDown({ ...f.event(1, 1), ctrlKey: true }); f.props.selectedIds = []; f.render(); f.grant(); await settle();
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it('admits its own selection update when starting a drag on an unselected shape', async () => {
    const f = fixture(); f.props.selectedIds = []; f.props.onSelect.mockImplementation((ids) => { f.props.selectedIds = ids; });
    f.render().onPointerDown(f.event()); f.render().onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith([{ ...f.shape, x: 3, y: 2 }], 'Move collision'); expect(f.release).toHaveBeenCalledOnce();
  });
  it('keeps every selected shape and its properties in a group move', async () => {
    const f = fixture(); const other = { ...f.shape, id: 'other', x: 10, y: 9, properties: { kept: false } }; f.props.shapes.push(other); f.props.selectedIds.push(other.id);
    const view = f.render(); view.onPointerDown(f.event()); view.onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith([{ ...f.shape, x: 3, y: 2 }, { ...other, x: 12, y: 10 }], 'Move 2 collisions'); expect(f.release).toHaveBeenCalledOnce();
  });
  it('releases the lock without writing if the canvas loses its geometry before pointer up', async () => {
    const f = fixture(); const view = f.render(); view.onPointerDown(f.event()); f.target.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 }); view.onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
});


describe('collision canvas incoming structural admission', () => {
  it('blocks an old pointer callback before focus, selection, capture or lock acquisition after pending commits', () => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render(); old.onPointerDown(f.event());
    expect(f.acquire).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.target.setPointerCapture).not.toHaveBeenCalled(); expect(f.props.onError).not.toHaveBeenCalled();
  });
  it('exposes pending canvas availability without removing its keyboard stop', () => {
    const f = fixture(); f.props.pending = true; const view = f.render(); expect(view.tabIndex).toBe(0); expect(view['aria-disabled']).toBe(true); expect(view['aria-busy']).toBe(true);
  });
  it.each(['lock-first', 'pending-first'] as const)('retires an uncommitted drag under %s, releases once and never revives it', async order => {
    const f = fixture(); const before = structuredClone(f.props.shapes); const old = f.render(); old.onPointerDown(f.event()); old.onPointerMove(f.event(4, 4));
    if (order === 'lock-first') { f.grant(); await settle(); }
    f.props.pending = true; f.render(); old.onPointerUp(f.event(5, 4)); if (order === 'pending-first') f.grant(); await settle();
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.target.releasePointerCapture).toHaveBeenCalledOnce(); expect(f.props.onError).not.toHaveBeenCalled(); expect(f.props.shapes).toEqual(before);
    f.props.pending = false; f.render(); old.onPointerUp(f.event(5, 4)); await settle(); expect(f.props.onCommit).not.toHaveBeenCalled();
    const fresh = f.render(); fresh.onPointerDown(f.event()); fresh.onPointerUp(f.event(5, 4)); f.grant(); await settle(); expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith([{ ...f.shape, x: 3, y: 2 }], 'Move collision'); expect(f.release).toHaveBeenCalledTimes(2);
  });
  it.each(['insert', 'delete'] as const)('retires a delayed point %s before commit and releases its acquired lock', async kind => {
    const f = fixture(); f.props.shapes = [{ ...f.shape, type: 'polygon', points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }] }]; const before = structuredClone(f.props.shapes);
    const old = f.render(); old.onPointerDown(kind === 'insert' ? { ...f.event(4, 1), altKey: true } : { ...f.event(1, 1), ctrlKey: true }); f.props.pending = true; f.render(); f.grant(); await settle();
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.props.onError).not.toHaveBeenCalled(); expect(f.props.shapes).toEqual(before);
  });
  it('retains an already dispatched commit and its lock through shared pending until the reply', async () => {
    const f = fixture(); let finish!: (value: boolean) => void; f.props.onCommit.mockImplementation(() => new Promise<boolean>(done => { finish = done; })); const old = f.render(); old.onPointerDown(f.event()); old.onPointerUp(f.event(5, 4)); f.grant(); await settle(); expect(f.props.onCommit).toHaveBeenCalledOnce();
    f.props.pending = true; const pending = f.render(); pending.onPointerDown(f.event()); expect(f.acquire).toHaveBeenCalledOnce(); expect(f.release).not.toHaveBeenCalled();
    finish(true); await settle(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith([{ ...f.shape, x: 3, y: 2 }], 'Move collision'); expect(f.props.onError).not.toHaveBeenCalled();
  });
  it('retains ordinary cancellation without a write while pending is omitted', async () => {
    const f = fixture(); const old = f.render(); old.onPointerDown(f.event()); old.onPointerCancel(f.event(5, 4)); f.grant(); await settle(); expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.props.onError).not.toHaveBeenCalled();
  });
});

const releaseRoutes = ['move', 'resize', 'point move', 'point insert', 'point delete', 'cancel'] as const;
type ReleaseRoute = typeof releaseRoutes[number];
function collisionReleaseDeferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
async function waitingCollisionRelease(route: ReleaseRoute) {
  const f = fixture(), released = collisionReleaseDeferred<undefined>(), entered = collisionReleaseDeferred<void>();
  if (route.startsWith('point')) f.props.shapes = [{ ...f.shape, type: 'polygon', points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }] }];
  const before = structuredClone(f.props.shapes), report = f.props.onError;
  f.release.mockImplementation(() => { entered.resolve(); return released.promise; });
  const view = f.render();
  if (route === 'point insert') view.onPointerDown({ ...f.event(4, 1), altKey: true });
  else if (route === 'point delete') view.onPointerDown({ ...f.event(1, 1), ctrlKey: true });
  else {
    const start = route === 'resize' ? f.event(7, 7) : route === 'point move' ? f.event(1, 1) : f.event(); view.onPointerDown(start);
    if (route === 'cancel') view.onPointerCancel(f.event(5, 4));
    else view.onPointerUp(route === 'resize' ? f.event(9, 8) : route === 'point move' ? f.event(3, 2) : f.event(5, 4));
  }
  f.grant(); await entered.promise; return { f, before, report, released };
}
describe('collision release visit ownership', () => {
  it.each(releaseRoutes.flatMap(route => (['other-source', 'visit-return', 'unmounted'] as const).map(retirement => ({ route, retirement }))))('keeps $route release uncertainty quiet after $retirement', async ({ route, retirement }) => {
    const { f, before, report, released } = await waitingCollisionRelease(route), key = f.props.sourceKey;
    if (retirement === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
    else { f.props.sourceKey = 'other/revision-2'; f.props.onError = vi.fn(); f.render(); if (retirement === 'visit-return') { f.props.sourceKey = key; f.render(); } }
    released.reject(new Error('Lost cleanup reply')); await settle();
    expect(report).not.toHaveBeenCalled(); expect(f.props.onError).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.props.onCommit).toHaveBeenCalledTimes(route === 'cancel' ? 0 : 1); expect(f.props.shapes).toEqual(before);
  });
  it.each(releaseRoutes)('retains current %s release uncertainty exactly once', async (route) => {
    const { f, before, report, released } = await waitingCollisionRelease(route); released.reject(new Error('Lost cleanup reply')); await settle();
    expect(report).toHaveBeenCalledExactlyOnceWith('The collision edit lock could not be released.'); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.props.onCommit).toHaveBeenCalledTimes(route === 'cancel' ? 0 : 1); expect(f.props.shapes).toEqual(before);
  });
  it.each(['selection', 'pending'] as const)('retains current-source cleanup uncertainty after changed %s', async (choice) => {
    const { f, before, report, released } = await waitingCollisionRelease('move'); if (choice === 'selection') f.props.selectedIds = []; else f.props.pending = true; f.render(); released.reject(new Error('Lost cleanup reply')); await settle();
    expect(report).toHaveBeenCalledExactlyOnceWith('The collision edit lock could not be released.'); expect(f.props.onCommit).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease'); expect(f.props.shapes).toEqual(before);
  });
});
