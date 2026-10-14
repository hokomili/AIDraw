import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag button post registry admission',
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
  return { props, raw, spans, dom, access, view, render, roving, pages, query, index, source, button, focused, buttons: hooks.values.find(v => v?.current instanceof Map && v.current.get('tag-'+index) === source)!.current as Map<string, HTMLButtonElement>, pending: hooks.values.find(v => Object.prototype.hasOwnProperty.call(v ?? {}, 'current') && v.current === undefined) };
}


const sourceText = readFileSync(new URL('../../src/renderer/components/AnimationTagTimeline.tsx', import.meta.url), 'utf8');
const guarded = sourceText.includes('buttonRefs.current.get(id) === source && isCurrent()');
const routes = ['onFocus', 'onClick', 'onDoubleClick'] as const;
const reasons = ['unmounted', 'spans refreshed'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) { if (reason === 'unmounted') hooks.values.forEach(v => v?.cleanup?.()); else { f.props.spans = structuredClone(f.raw); f.render(); } }
function seed(f: ReturnType<typeof fixture>) { if (!f.pending) throw new Error('Missing pending focus'); f.focused.current=f.source; f.pending.current={ id:'tag-'+(f.index+1), source:f.source, spans:f.props.spans }; f.query.current={query:'ta',at:990}; }
function snapshot(f: ReturnType<typeof fixture>) { return { writes:hooks.writes, focused:f.focused.current, pending:f.pending!.current, query:structuredClone(f.query.current), roving:f.roving.current, pages:f.pages.current }; }
function quiet(f: ReturnType<typeof fixture>, before: ReturnType<typeof snapshot>) { expect(hooks.writes).toBe(before.writes); expect(f.focused.current).toBe(before.focused); expect(f.pending!.current).toBe(before.pending); expect(f.query.current).toEqual(before.query); expect(f.roving.current).toBe(before.roving); expect(f.pages.current).toBe(before.pages); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); }
function acted(f: ReturnType<typeof fixture>, route: typeof routes[number], before: ReturnType<typeof snapshot>, latestSelected: boolean) {
  expect(f.pages.current).toBe(before.pages); expect(f.focused.current).toBe(f.source);
  if(route==='onFocus'){expect(hooks.writes).toBe(before.writes+1);expect(f.roving.current).toBe('tag-'+f.index);expect(f.pending!.current).toBe(before.pending);expect(f.query.current).toEqual(before.query);expect(f.props.onSelect).not.toHaveBeenCalled();expect(f.props.onEdit).not.toHaveBeenCalled();}
  else{expect(hooks.writes).toBe(before.writes);expect(f.roving.current).toBe(before.roving);expect(f.pending!.current).toBeUndefined();expect(f.query.current).toEqual({query:'',at:0});if(route==='onClick'){expect(f.props.onSelect.mock.calls).toEqual([[latestSelected?undefined:'tag-'+f.index]]);expect(f.props.onEdit).not.toHaveBeenCalled();}else{expect(f.props.onEdit.mock.calls).toEqual([['tag-'+f.index]]);expect(f.props.onSelect).not.toHaveBeenCalled();}}
}
function observe(f:ReturnType<typeof fixture>,reads:string[],duringRender:()=>boolean,onLookup:(id:string)=>void=()=>{}){
  const receivers:unknown[]=[],tag=f.raw[f.index].tag,id=tag.id;
  Object.defineProperty(tag,'id',{enumerable:true,get(){reads.push((duringRender()?'render:':'')+'tag.id');return id;}});
  f.buttons.get=function(key:string){reads.push((duringRender()?'render:':'')+'registry.get:'+key);receivers.push(this);const found=Map.prototype.get.call(this,key);onLookup(key);return found;};
  f.dom.hasFocus.mockImplementation(()=>{reads.push((duringRender()?'render:':'')+'document.hasFocus');return true;});
  Object.defineProperty(f.source,'isConnected',{configurable:true,get(){reads.push((duringRender()?'render:':'')+'isConnected');return true;}});
  return receivers;
}
function prefixReads(index:number){return ['tag.id','currentTarget','isConnected','registry.get:tag-'+index];}
function actionReads(route:typeof routes[number],selected:boolean){return route==='onFocus'?['document.hasFocus','currentTarget','tag.id']:route==='onDoubleClick'?['tag.id']:selected?['tag.id']:['tag.id','tag.id'];}
describe('animation tag button post registry admission',()=>{
  it.each(reasons.flatMap(reason=>[false,true].flatMap(selected=>[5,70].flatMap(index=>routes.map(route=>[reason,selected,index,route] as const)))))('declines %s selected %s tag %s during %s registry lookup',(reason,selected,index,route)=>{
    const f=fixture(index,selected),handler=f.button[route],reads:string[]=[];seed(f);let retired=false,rendering=false,after:ReturnType<typeof snapshot>|undefined;
    const receivers=observe(f,reads,()=>rendering,key=>{if(!retired&&!rendering&&key==='tag-'+index){retired=true;rendering=true;retire(f,reason);seed(f);after=snapshot(f);rendering=false;}});
    handler({get currentTarget(){reads.push('currentTarget');return f.source;},defaultPrevented:false});expect(after).toBeDefined();expect(receivers.every(v=>v===f.buttons)).toBe(true);
    expect(reads.filter(v=>!v.startsWith('render:'))).toEqual([...prefixReads(index),...(guarded?[]:route==='onFocus'?['document.hasFocus']:route==='onDoubleClick'?['tag.id']:selected?['tag.id']:['tag.id','tag.id'])]);
    if(guarded||route!=='onClick')quiet(f,after!);else acted(f,route,after!,selected);
  });
  it.each(routes.flatMap(route=>[false,true].flatMap(selected=>[5,70].flatMap(index=>['connected','disconnected','unregistered','throwing'].map(kind=>[route,selected,index,kind] as const)))))('retains current %s selected %s tag %s under %s registry lookup',(route,selected,index,kind)=>{
    const f=fixture(index,selected),reads:string[]=[],fault=new Error('registry');seed(f);const before=snapshot(f);if(kind==='unregistered')f.buttons.delete('tag-'+index);const receivers=observe(f,reads,()=>false,()=>{if(kind==='throwing')throw fault;});
    if(kind==='disconnected')Object.defineProperty(f.source,'isConnected',{get(){reads.push('isConnected');return false;}});
    let caught:unknown;try{f.button[route]({get currentTarget(){reads.push('currentTarget');return f.source;},defaultPrevented:false});}catch(e){caught=e;}
    expect(caught).toBe(kind==='throwing'?fault:undefined);expect(receivers.every(v=>v===f.buttons)).toBe(true);expect(reads).toEqual(kind==='disconnected'?['tag.id','currentTarget','isConnected']:[...prefixReads(index),...(kind==='connected'?actionReads(route,selected):[])]);
    if(kind==='connected')acted(f,route,before,selected);else quiet(f,before);
  });
  it.each(['held','reentrant'].flatMap(kind=>routes.flatMap(route=>[false,true].flatMap(selected=>[5,70].map(index=>[kind,route,selected,index] as const)))))('keeps same spans %s %s selected %s tag %s during registry lookup',(kind,route,selected,index)=>{
    const f=fixture(index,selected),handler=f.button[route],reads:string[]=[];let rendering=false,refreshed=false;const refresh=()=>{rendering=true;f.props.selectedTagId='tag-'+(index+1);f.render();rendering=false;};if(kind==='held')refresh();seed(f);const before=snapshot(f),receivers=observe(f,reads,()=>rendering,()=>{if(kind==='reentrant'&&!refreshed&&!rendering){refreshed=true;refresh();}});
    handler({get currentTarget(){reads.push('currentTarget');return f.source;},defaultPrevented:false});
    expect(f.props.spans).toBe(f.spans);expect(receivers.every(v=>v===f.buttons)).toBe(true);expect(reads.filter(v=>!v.startsWith('render:'))).toEqual([...prefixReads(index),...actionReads(route,false)]);acted(f,route,before,false);
  });
});
