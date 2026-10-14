import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag keyboard post page calculation admission',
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
function fixture(selected = true) {
  const spans: PixelAnimationTagSpan[] = Array.from({ length: 130 }, (_, ordinal) => ({ tag: { id: 'tag-' + ordinal, name: ordinal === 64 ? 'Idle' : 'Tag ' + ordinal, fromFrameId: 'frame-0', toFrameId: 'frame-0', direction: 'forward', color: '#123456' }, order: ordinal, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const props = { spans, activeFrameIndex: 0, selectedTagId: selected ? 'tag-127' : undefined, onSelect: vi.fn(), onEdit: vi.fn() };
  const nodes = new Map<string, any>();
  const makeNode = () => { const node: any = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = node; }), scrollIntoView: vi.fn() }; return node; };
  const render = () => {
    hooks.cursor = 0; const tags = new Map<string, any>();
    for (const e of descendants(AnimationTagStrip(props))) if (e.type === 'button' && e.props.onKeyDown) tags.set(String(e.key), e.props);
    for (const [id, button] of tags) { if (!nodes.has(id)) nodes.set(id, makeNode()); button.ref(nodes.get(id)); }
    hooks.effects.splice(0).forEach(effect => effect()); return tags;
  };
  let view = render();
  if (!selected) { const firstNode = nodes.get('tag-0'); dom.activeElement = firstNode; view.get('tag-0').onFocus({ currentTarget: firstNode }); const roving = hooks.values.find(value => value?.state && value.current === 'tag-0'); if (!roving) throw new Error('Missing initial roving state'); roving.current = 'tag-127'; view = render(); }
  const node = nodes.get('tag-127'); dom.activeElement = node; view.get('tag-127').onFocus({ currentTarget: node });
  nodes.forEach(value => { value.focus.mockClear(); value.scrollIntoView.mockClear(); }); dom.hasFocus.mockClear();
  const query = hooks.values.find(value => typeof value?.current?.query === 'string'), pages = hooks.values.find(value => value?.current === false), roving = hooks.values.find(value => value?.state && value.current === 'tag-127');
  if (!query || !pages || !roving) throw new Error('Missing navigation state');
  return { props, dom, nodes, node, view, render, query, pages, roving };
}
const source = readFileSync(new URL('../../src/renderer/components/AnimationTagTimeline.tsx', import.meta.url), 'utf8');
const guarded=source.includes("const nextPage = Math.max(0, Math.min(lastPage, pageIndex + (event.key === 'PageUp' ? -1 : 1)));\n      if (!isCurrent()) return;\n      if (nextPage === pageIndex) return;");
const reasons=['unmounted','spans refreshed'] as const,keys=['PageUp','PageDown'] as const;
type Key=typeof keys[number];
const destinations:Record<Key,string>={PageUp:'tag-63',PageDown:'tag-129'};
function retire(f:ReturnType<typeof fixture>,reason:typeof reasons[number]){if(reason==='unmounted')hooks.values.forEach(v=>v?.cleanup?.());else{f.props.spans=structuredClone(f.props.spans);f.render();}}
function seed(f:ReturnType<typeof fixture>){f.query.current={query:'ta',at:990};}
function snapshot(f:ReturnType<typeof fixture>){return{writes:hooks.writes,query:structuredClone(f.query.current),pages:f.pages.current,roving:f.roving.current};}
function quiet(f:ReturnType<typeof fixture>,before:ReturnType<typeof snapshot>){expect(hooks.writes).toBe(before.writes);expect(f.query.current).toEqual(before.query);expect(f.pages.current).toBe(before.pages);expect(f.roving.current).toBe(before.roving);expect(f.props.onSelect).not.toHaveBeenCalled();expect(f.props.onEdit).not.toHaveBeenCalled();expect([...f.nodes.values()].every(n=>n.focus.mock.calls.length===0&&n.scrollIntoView.mock.calls.length===0)).toBe(true);}
function probe(f:ReturnType<typeof fixture>,key:Key,during?:()=>void,kind='connected',duringRender:()=>boolean=()=>false){
 const reads:string[]=[],fault=new Error('page method'),payloadFault=new Error('page destination payload'),receivers:unknown[]=[],mark=(s:string)=>reads.push((duringRender()?'render:':'')+s),registry=hooks.values.find(v=>v?.current instanceof Map&&v.current.get('tag-127')===f.node)!.current as Map<string,HTMLButtonElement>;
 registry.get=function(id:string){mark('registry.get:'+id);receivers.push(this);return Map.prototype.get.call(this,id);};
 Object.defineProperty(f.node,'isConnected',{configurable:true,get(){mark('isConnected');return true;}});
 Object.defineProperty(f.node,'ownerDocument',{configurable:true,get(){mark('ownerDocument');if(kind==='owner throw')throw fault;return f.dom;}});
 f.dom.hasFocus.mockImplementation(()=>{mark('hasFocus');if(kind==='focus throw')throw fault;return kind!=='background';});
 let active:unknown=kind==='body'?f.dom.body:f.node,armed=false,lateRead=false,keyReads=0,queryValue=f.query.current;
 Object.defineProperty(f.dom,'activeElement',{configurable:true,get(){mark('activeElement');if(kind==='active throw'&&!duringRender())throw fault;return active;},set(value:unknown){active=value;}});
 Object.defineProperty(f.query,'current',{configurable:true,get(){return queryValue;},set(value){if(armed&&!duringRender()){mark('query.write');if(kind==='query throw')throw payloadFault;}queryValue=value;}});
 const span=f.props.spans[key==='PageUp'?63:129],tag=span.tag;
 Object.defineProperty(span,'tag',{configurable:true,get(){if(lateRead){mark('destination.tag');if(!duringRender()&&['destination fault','next tag throw'].includes(kind))throw payloadFault;}return tag;}});
 const prevent=vi.fn(()=>{mark('preventDefault');if(kind==='prevent throw')throw fault;}),stop=vi.fn(()=>{mark('stopPropagation');if(kind==='stop throw')throw fault;});
 const event={get key(){mark('key');keyReads++;if(armed&&!duringRender()&&keyReads>(key==='PageUp'?1:2)){lateRead=true;if(kind==='late key throw')throw payloadFault;during?.();}return key;},shiftKey:kind==='shift',timeStamp:1000,target:f.node,defaultPrevented:false,nativeEvent:{isComposing:false},altKey:false,ctrlKey:false,metaKey:false,preventDefault:prevent,stopPropagation:stop,get currentTarget(){mark('currentTarget');return f.node;}};
 return{event,reads,fault,payloadFault,registry,receivers,prevent,stop,begin:()=>{armed=true;},end:()=>{armed=false;}};
}
function deliver(handler:(event:any)=>void,p:ReturnType<typeof probe>){let caught:unknown;p.begin();try{handler(p.event);}catch(e){caught=e;}finally{p.end();}return caught;}
function accepted(f:ReturnType<typeof fixture>,key:Key,p:ReturnType<typeof probe>,before:ReturnType<typeof snapshot>,expectedQuery={query:'',at:0}){
 expect(p.prevent).toHaveBeenCalledOnce();expect(p.stop).toHaveBeenCalledOnce();expect(f.props.onSelect).not.toHaveBeenCalled();expect(f.props.onEdit).not.toHaveBeenCalled();expect(f.roving.current).toBe(destinations[key]);expect(hooks.writes).toBe(before.writes+2);expect(f.pages.current).toBe(true);expect(f.query.current).toEqual(expectedQuery);expect([...f.nodes.values()].every(n=>n.focus.mock.calls.length===0&&n.scrollIntoView.mock.calls.length===0)).toBe(true);
}
describe('animation tag keyboard post page calculation admission',()=>{
 it.each(reasons.flatMap(reason=>[false,true].flatMap(selected=>keys.flatMap(key=>['destination fault','actions'].map(mode=>[reason,selected,key,mode] as const)))))('declines %s selected %s %s after page calculation before %s',(reason,selected,key,mode)=>{
  const f=fixture(selected),handler=f.view.get('tag-127').onKeyDown;seed(f);let retired=false,rendering=false,after:ReturnType<typeof snapshot>|undefined;
  const p=probe(f,key,()=>{if(!retired){retired=true;rendering=true;retire(f,reason);seed(f);after=snapshot(f);rendering=false;}},mode==='destination fault'?'destination fault':'connected',()=>rendering);
  expect(deliver(handler,p)).toBe(!guarded&&mode==='destination fault'?p.payloadFault:undefined);expect(after).toBeDefined();expect(p.receivers.every(v=>v===p.registry)).toBe(true);expect(p.prevent).toHaveBeenCalledOnce();expect(p.stop).toHaveBeenCalledOnce();
  const reads=p.reads.filter(x=>!x.startsWith('render:')),first=['currentTarget','isConnected','registry.get:tag-127','currentTarget','currentTarget','ownerDocument','hasFocus','currentTarget','ownerDocument','activeElement','currentTarget',...Array.from({length:key==='PageUp'?1:2},()=> 'key'),'currentTarget','ownerDocument','activeElement','hasFocus','preventDefault','stopPropagation','query.write','key'];
  if(guarded){expect(reads).toEqual(first);quiet(f,after!);}else{expect(reads.slice(0,first.length)).toEqual(first);expect(reads[first.length]).toBe('destination.tag');if(mode==='destination fault')quiet(f,after!);else accepted(f,key,p,after!,after!.query);}
 });
 it.each([false,true].flatMap(selected=>keys.flatMap(key=>['connected','background','body','focus throw','owner throw','active throw','prevent throw','stop throw','query throw','late key throw','next tag throw','shift'].map(kind=>[selected,key,kind] as const))))('retains current selected %s %s with %s calculation',(selected,key,kind)=>{
  const f=fixture(selected);seed(f);const before=snapshot(f),p=probe(f,key,undefined,kind);expect(deliver(f.view.get('tag-127').onKeyDown,p)).toBe(['query throw','late key throw','next tag throw'].includes(kind)?p.payloadFault:kind.endsWith('throw')?p.fault:undefined);expect(p.receivers.every(v=>v===p.registry)).toBe(true);
  if(kind==='connected')accepted(f,key,p,before);else{expect(p.prevent.mock.calls.length).toBe(['prevent throw','stop throw','query throw','late key throw','next tag throw'].includes(kind)?1:0);expect(p.stop.mock.calls.length).toBe(['stop throw','query throw','late key throw','next tag throw'].includes(kind)?1:0);quiet(f,['late key throw','next tag throw'].includes(kind)?{...before,query:{query:'',at:0}}:before);}
 });
 it.each(['held','reentrant'].flatMap(kind=>[false,true].flatMap(selected=>keys.map(key=>[kind,selected,key] as const))))('keeps same spans %s selected %s %s through calculation',(kind,selected,key)=>{
  const f=fixture(selected),handler=f.view.get('tag-127').onKeyDown;let rendering=false,refreshed=false;const refresh=()=>{rendering=true;f.props.selectedTagId='tag-126';f.render();rendering=false;};if(kind==='held')refresh();seed(f);const before=snapshot(f),p=probe(f,key,()=>{if(kind==='reentrant'&&!refreshed){refreshed=true;refresh();}},'connected',()=>rendering);expect(deliver(handler,p)).toBeUndefined();expect(f.props.selectedTagId).toBe('tag-126');expect(p.receivers.every(v=>v===p.registry)).toBe(true);accepted(f,key,p,before);
 });
 it.each(reasons.flatMap(reason=>[false,true].flatMap(selected=>keys.map(key=>[reason,selected,key] as const))))('declines already %s selected %s %s before calculation',(reason,selected,key)=>{
  const f=fixture(selected),handler=f.view.get('tag-127').onKeyDown;retire(f,reason);seed(f);const before=snapshot(f),p=probe(f,key,undefined,'late key throw');expect(deliver(handler,p)).toBeUndefined();expect(p.reads).toEqual([]);expect(p.prevent).not.toHaveBeenCalled();expect(p.stop).not.toHaveBeenCalled();quiet(f,before);
 });
});
