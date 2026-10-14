import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag button blur post source comparison admission',
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useState: (initial: any) => {
    const i = hooks.cursor++, slot = hooks.values[i] ?? (hooks.values[i] = { state: true, current: typeof initial === 'function' ? initial() : initial });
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
function fixture(index = 5, selected = true) {
  const raw: PixelAnimationTagSpan[] = Array.from({ length: 130 }, (_, ordinal) => ({ tag: { id: 'tag-' + ordinal, name: 'Tag ' + ordinal, fromFrameId: 'frame-0', toFrameId: 'frame-0', direction: 'forward', color: '#123456' }, order: ordinal, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const access = { active: false, reads: [] as string[], fail: false, fault: new Error('stale page spans') };
  const spans = new Proxy(raw, { get(target, key, receiver) {
    if (access.active && (key === 'length' || /^(?:0|64|128)$/.test(String(key)))) {
      access.reads.push(key === 'length' ? 'spans.length' : 'spans[' + String(key) + ']');
      if (access.fail) throw access.fault;
    }
    return Reflect.get(target, key, receiver);
  } });
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const props = { spans, activeFrameIndex: 0, selectedTagId: selected ? 'tag-' + index : undefined, onSelect: vi.fn(), onEdit: vi.fn() };
  const render = () => { hooks.cursor = 0; const all = descendants(AnimationTagStrip(props)); hooks.effects.splice(0).forEach(effect => effect()); return {
    tags: all.filter(element => element.type === 'button' && element.props.onKeyDown),
    button: (direction: string) => all.find(element => element.props['aria-label'] === direction + ' animation tags')!.props,
  }; };
  let view = render();
  const roving = hooks.values.find(value => value?.state && typeof value.current === 'string'), pages = hooks.values.find(value => value?.state && typeof value.current === 'boolean'), query = hooks.values.find(value => typeof value?.current?.query === 'string');
  if (!roving || !pages || !query) throw new Error('Missing browsing state');
  if (!selected) { roving.current = 'tag-' + index; view = render(); }
  query.current = { query: 'ta', at: 990 };
  const source: any = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn(), ownerDocument: dom }; const button = view.tags.find(e => String(e.key) === 'tag-' + index)!.props; button.ref(source); const focused = hooks.values.find(v => v?.current === null); if (!focused) throw new Error('Missing focused button ref');
  return { props, raw, spans, dom, access, view, render, roving, pages, query, index, source, button, focused, pending: hooks.values.find(v => Object.prototype.hasOwnProperty.call(v ?? {}, 'current') && v.current === undefined) };
}


const sourceText = readFileSync(new URL('../../src/renderer/components/AnimationTagTimeline.tsx', import.meta.url), 'utf8');
const guarded = sourceText.includes('if (focusedButton.current === event.currentTarget && isCurrent())') && sourceText.includes('if (pendingFocus.current?.source === event.currentTarget && isCurrent())');
const reasons = ['unmounted', 'spans refreshed'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) { if (reason === 'unmounted') hooks.values.forEach(v => v?.cleanup?.()); else { f.props.spans = structuredClone(f.raw); f.render(); } }
function seed(f: ReturnType<typeof fixture>) { if (!f.pending) throw new Error('Missing pending focus'); f.focused.current=f.source; f.pending.current={ id:'tag-'+(f.index+1), source:f.source, spans:f.props.spans }; }
function snapshot(f: ReturnType<typeof fixture>) { return { writes:hooks.writes, focused:f.focused.current, pending:f.pending!.current, query:structuredClone(f.query.current), roving:f.roving.current, pages:f.pages.current }; }
function quiet(f: ReturnType<typeof fixture>, before: ReturnType<typeof snapshot>) { expect(hooks.writes).toBe(before.writes); expect(f.focused.current).toBe(before.focused); expect(f.pending!.current).toBe(before.pending); expect(f.query.current).toEqual(before.query); expect(f.roving.current).toBe(before.roving); expect(f.pages.current).toBe(before.pages); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); }
describe('animation tag button blur post source comparison admission', () => {
  it.each(reasons.flatMap(reason => [false,true].flatMap(selected => [5,70].flatMap(index => ['focused','pending'].map(trigger => [reason,selected,index,trigger] as const)))))('declines %s selected %s tag %s during %s source comparison', (reason,selected,index,trigger) => {
    const f=fixture(index,selected),handler=f.button.onBlur,reads:string[]=[];seed(f);let retired=false,after:ReturnType<typeof snapshot>|undefined,targets=0;
    Object.defineProperty(f.source,'isConnected',{get(){reads.push('isConnected');return true;}});
    const event={get currentTarget(){reads.push('currentTarget');targets++;if(!retired&&targets===(trigger==='focused'?2:3)){retired=true;retire(f,reason);seed(f);after=snapshot(f);}return f.source;}};
    handler(event);expect(after).toBeDefined();
    const trace=reason==='spans refreshed'?(trigger==='focused'?['currentTarget','isConnected','currentTarget','isConnected','currentTarget']:['currentTarget','isConnected','currentTarget','currentTarget','isConnected']):['currentTarget','isConnected','currentTarget','currentTarget'];
    expect(reads).toEqual(trace);if(guarded)quiet(f,after!);else{expect(f.focused.current).toBe(trigger==='focused'?null:after!.focused);expect(f.pending!.current).toBeUndefined();expect(hooks.writes).toBe(after!.writes);}
  });
  it.each([false,true].flatMap(selected => [5,70].flatMap(index => ['matching','other','disconnected','throwFocused','throwPending'].map(kind => [selected,index,kind] as const))))('retains current selected %s tag %s under %s source comparison', (selected,index,kind) => {
    const f=fixture(index,selected),reads:string[]=[],fault=new Error('source comparison');seed(f);const before=snapshot(f),target=kind==='other'?{}:f.source;let targets=0;
    Object.defineProperty(target,'isConnected',{get(){reads.push('isConnected');return kind!=='disconnected';}});
    const event={get currentTarget(){reads.push('currentTarget');targets++;if((kind==='throwFocused'&&targets===2)||(kind==='throwPending'&&targets===3))throw fault;return target;}};
    let caught:unknown;try{f.button.onBlur(event);}catch(e){caught=e;}
    expect(caught).toBe(kind==='throwFocused'||kind==='throwPending'?fault:undefined);expect(reads).toEqual(kind==='disconnected'?['currentTarget','isConnected']:kind==='throwFocused'?['currentTarget','isConnected','currentTarget']:['currentTarget','isConnected','currentTarget','currentTarget']);
    expect(f.focused.current).toBe(kind==='matching'||kind==='throwPending'?null:before.focused);expect(f.pending!.current).toBe(kind==='matching'?undefined:before.pending);expect(hooks.writes).toBe(before.writes);expect(f.query.current).toEqual(before.query);expect(f.roving.current).toBe(before.roving);expect(f.pages.current).toBe(before.pages);expect(f.props.onSelect).not.toHaveBeenCalled();expect(f.props.onEdit).not.toHaveBeenCalled();
  });
  it.each(['held','reentrant'].flatMap(kind => [false,true].flatMap(selected => [5,70].map(index => [kind,selected,index] as const))))('keeps same spans %s selected %s tag %s during source comparison', (kind,selected,index) => {
    const f=fixture(index,selected),handler=f.button.onBlur,reads:string[]=[],refresh=()=>{f.props.selectedTagId='tag-'+(index+1);f.render();};if(kind==='held')refresh();seed(f);const before=snapshot(f);let targets=0;
    Object.defineProperty(f.source,'isConnected',{get(){reads.push('isConnected');return true;}});
    const event={get currentTarget(){reads.push('currentTarget');targets++;if(kind==='reentrant'&&targets===2){refresh();seed(f);}return f.source;}};handler(event);
    expect(reads).toEqual(['currentTarget','isConnected','currentTarget','currentTarget']);expect(f.focused.current).toBeNull();expect(f.pending!.current).toBeUndefined();expect(hooks.writes).toBe(before.writes);expect(f.query.current).toEqual(before.query);expect(f.props.spans).toBe(f.spans);expect(f.props.onSelect).not.toHaveBeenCalled();expect(f.props.onEdit).not.toHaveBeenCalled();
  });
});
