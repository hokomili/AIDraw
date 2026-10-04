import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileAnimationFrameManager } from '../../src/renderer/components/TileAnimationEditor';
import { CollisionShapeManager } from '../../src/renderer/components/CollisionShapeManager';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.updates++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup };
    if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.updates = 0; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  if (!value?.props) return [];
  return [value, ...descendants(value.props.children)];
}
const key = (value: string, overrides: Record<string, unknown> = {}) => ({ key: value, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const confirmedSources = new Map<string, { isConnected: boolean; value: string }>();
afterEach(() => { confirmedSources.forEach(source => { source.isConnected = false; }); confirmedSources.clear(); });
function bindConfirmedInput(props: any) {
  const label = String(props['aria-label'] ?? 'Confirmed input');
  const source = confirmedSources.get(label) ?? { isConnected: true, value: String(props.value ?? '') }; confirmedSources.set(label, source);
  if (typeof props.ref === 'function') props.ref(source); else if (props.ref) props.ref.current = source;
  const forwarded = { ...props, onChange: (event: any) => { source.value = String(event.currentTarget?.value ?? event.target?.value ?? source.value); props.onChange({ ...event, currentTarget: source }); } };
  if (props.onBlur) forwarded.onBlur = (event: any = {}) => props.onBlur({ ...event, currentTarget: source });
  if (props.onKeyDown) forwarded.onKeyDown = (event: any) => props.onKeyDown({ ...event, currentTarget: source });
  return forwarded;
}
function fixture(kind: 'animation' | 'collision-x' | 'collision-y' | 'collision-width' | 'collision-height' | 'wang-probability' = 'animation') {
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const onChange = vi.fn(() => new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }));
  const render = (durationMs = 100, commit: (...args: any[]) => Promise<boolean> = onChange, externalPending = false) => {
    const fieldValues = hooks.values; hooks.values = []; hooks.cursor = 0;
    const manager = kind === 'animation'
      ? TileAnimationFrameManager({ tileId: 0, animation: [{ tileId: 0, durationMs }], tileCount: 2, preview: null, canDropFrame: () => false, onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn(), onChange: commit })
      : kind === 'wang-probability'
        ? WangTerrainSetEditor({ set: { id: 'terrain', name: 'Terrain', type: 'mixed', colors: [{ id: 7, name: 'Grass', color: '#12345680', probability: durationMs, tileId: 0 }], tiles: [] }, children: null, onRename: vi.fn(), onChangeType: vi.fn(), onChangeColor: commit, onDeleteColor: vi.fn() })
        : CollisionShapeManager({ tileId: 0, pending: externalPending, shapes: [{ id: 'hit-box', type: 'rectangle', x: durationMs, y: 0, width: durationMs, height: 10, properties: {} }], selectedIds: [], fallbackWidth: 16, fallbackHeight: 16, children: null, onSelect: vi.fn(), onChange: commit, onInvalid: vi.fn(), onDelete: vi.fn(), onDeleteSelected: vi.fn() });
    hooks.values = fieldValues;
    const field = descendants(manager).find((entry) => kind === 'animation' ? typeof entry.type === 'function' && entry.props.title === 'Duration (ms)' : entry.props['aria-label'] === (kind === 'wang-probability' ? 'Wang color 7 probability' : `Collision shape 1, ID hit-box, ${kind === 'collision-x' ? 'X' : kind === 'collision-y' ? 'Y' : kind === 'collision-height' ? 'height' : 'width'}`))!;
    hooks.cursor = 0; const tree = typeof field.type === 'function' ? (field.type as (props: any) => ReactElement<any>)(field.props) : field; const elements = descendants(tree);
    return { input: bindConfirmedInput(elements.find((entry) => entry.type === 'input')!.props), error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  return { onChange, render, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}
function enterDraft(f: ReturnType<typeof fixture>, value: string) { f.render().input.onChange({ currentTarget: { value } }); return f.render(); }

describe('tile-animation numeric drafts', () => {
  it('retains the submitted value while pending/refused, excludes overlap and clears only on confirmation', async () => {
    const f = fixture(); const view = enterDraft(f, '250'); view.input.onBlur(); view.input.onKeyDown(key('Enter'));
    expect(f.render().input.value).toBe('250'); expect(f.onChange).toHaveBeenCalledOnce();
    view.input.onChange({ currentTarget: { value: '400' } }); expect(f.render().input.value).toBe('250'); expect(f.render().input.readOnly).toBe(true);
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('250'); expect(f.render().error).toMatch(/draft.*retained/i);
    f.render().input.onKeyDown(key('Enter')); f.resolve(true); await flush(); expect(f.render(250).input.value).toBe(250); expect(f.render(250).error).toBeUndefined();
  });

  it.each(['Enter', 'Escape'])('leaves handled, composing and modified %s with the input owner', (value) => {
    const f = fixture();
    for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const view = enterDraft(f, '250'); const event = key(value, flags); view.input.onKeyDown(event);
      expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().input.value).toBe('250'); expect(event.preventDefault).not.toHaveBeenCalled();
    }
  });

  it('keeps the callback captured at edit start across newer canonical values', async () => {
    const f = fixture(); enterDraft(f, '250'); const newerCommit = vi.fn(async () => true);
    f.render(500, newerCommit).input.onBlur(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith([{ tileId: 0, durationMs: 250 }], 'Edit animated tile timing'); expect(newerCommit).not.toHaveBeenCalled();
    f.resolve(false); await flush(); expect(f.render(500, newerCommit).input.value).toBe('250');
    const event = key('Escape'); f.render(500, newerCommit).input.onKeyDown(event); expect(f.render(500, newerCommit).input.value).toBe(500); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it('contains uncertainty and ignores completion after unmount', async () => {
    const f = fixture(); enterDraft(f, '250').input.onBlur(); f.reject(); await flush();
    expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().input.value).toBe('250'); expect(f.onChange).toHaveBeenCalledOnce();
    f.render().input.onBlur(); hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates; f.resolve(true); await flush(); expect(hooks.updates).toBe(updates);
  });

  it('preserves numeric normalization, no-op clearing, plain Escape and native Tab', async () => {
    const f = fixture(); const noop = enterDraft(f, '0100'); noop.input.onBlur(); await flush(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().input.value).toBe(100);
    const view = enterDraft(f, '100000'); const tab = key('Tab'); view.input.onKeyDown(tab); expect(tab.preventDefault).not.toHaveBeenCalled();
    view.input.onKeyDown(key('Enter')); expect(f.onChange).toHaveBeenCalledExactlyOnceWith([{ tileId: 0, durationMs: 60000 }], 'Edit animated tile timing'); f.resolve(false); await flush();
    f.render().input.onKeyDown(key('Escape')); expect(f.render().input.value).toBe(100);
  });
});

describe('collision numeric drafts', () => {
  it('allows complete signed fractional coordinates before committing one patch and retains refusal', async () => {
    const f = fixture('collision-x'); enterDraft(f, ''); expect(f.onChange).not.toHaveBeenCalled();
    const view = enterDraft(f, '-12.5'); expect(f.onChange).not.toHaveBeenCalled(); view.input.onBlur();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith('hit-box', { x: -12.5 }, 'Move collision'); f.resolve(false); await flush();
    expect(f.render().input.value).toBe('-12.5'); expect(f.render().error).toMatch(/draft.*retained/i);
  });

  it('normalizes collision dimensions to their minimum only at confirmation submission', async () => {
    const f = fixture('collision-width'); const view = enterDraft(f, '0.25'); expect(f.onChange).not.toHaveBeenCalled(); view.input.onKeyDown(key('Enter'));
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith('hit-box', { width: 1 }, 'Resize collision'); f.resolve(true); await flush(); expect(f.render(1).input.value).toBe(1);
  });
});

describe('Wang probability drafts', () => {
  it('retains intermediate probability text and submits one complete fraction until confirmed', async () => {
    const f = fixture('wang-probability'); enterDraft(f, ''); expect(f.onChange).not.toHaveBeenCalled();
    const view = enterDraft(f, '0.25'); expect(f.onChange).not.toHaveBeenCalled(); expect(view.input.step).toBe(0.05);
    view.input.onKeyDown(key('Enter')); view.input.onBlur();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(0, { probability: 0.25 }, 'Change Wang probability');
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('0.25'); expect(f.render().error).toMatch(/draft.*retained/i);
    f.render().input.onBlur(); f.resolve(true); await flush(); expect(f.render(0.25).input.value).toBe(0.25);
  });
});


const collisionGeometryFields = ['collision-x', 'collision-y', 'collision-width', 'collision-height'] as const;
describe('collision numeric incoming admission', () => {
  it.each(collisionGeometryFields)('%s retains an existing draft and blocks old change/blur/Enter/Escape during incoming pending', async kind => {
    const f = fixture(kind); const old = enterDraft(f, '25'); const pending = f.render(100, f.onChange, true); const updates = hooks.updates;
    expect(pending.input.disabled).not.toBe(true); expect(pending.input.readOnly).toBe(true); expect(pending.input['aria-busy']).toBe(true);
    old.input.onChange({ currentTarget: { value: '99' } }); old.input.onBlur(); old.input.onKeyDown(key('Enter')); old.input.onKeyDown(key('Escape'));
    expect(f.onChange).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(f.render(100, f.onChange, true).input.value).toBe('25');
    const released = f.render(); released.input.onKeyDown(key('Enter')); expect(f.onChange).toHaveBeenCalledOnce();
    const field = kind.slice('collision-'.length); expect(f.onChange).toHaveBeenCalledWith('hit-box', { [field]: 25 }, field === 'x' || field === 'y' ? 'Move collision' : 'Resize collision');
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('25'); expect(f.render().error).toMatch(/draft.*retained/i);
  });
  it.each(collisionGeometryFields)('%s preserves ordinary exact submission, own pending and refusal', async kind => {
    const f = fixture(kind); enterDraft(f, '25').input.onKeyDown(key('Enter')); const field = kind.slice('collision-'.length);
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith('hit-box', { [field]: 25 }, field === 'x' || field === 'y' ? 'Move collision' : 'Resize collision');
    const pending = f.render(); expect(pending.input.readOnly).toBe(true); expect(pending.input.disabled).not.toBe(true); pending.input.onBlur(); expect(f.onChange).toHaveBeenCalledOnce();
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('25'); expect(f.render().error).toMatch(/draft.*retained/i);
  });
});
