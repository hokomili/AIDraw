import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, effects: [] as Array<() => void> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'tag keyboard post focus route continuation admission',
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
  const pending = hooks.values.find(value => value && Object.hasOwn(value, 'current') && value.current === undefined && !value.state); if (!pending) throw new Error('Missing pending focus ref');
  return { props, dom, nodes, node, view, render, query, pages, roving, pending };
}
const source=readFileSync(new URL('../../src/renderer/components/AnimationTagTimeline.tsx',import.meta.url),'utf8');
const stages=['shift','query','classification'] as const;type Stage=typeof stages[number];
const markers:Record<Stage,string>={shift:"if (event.shiftKey) return;\n      if (!isCurrent()) return;",query:"nextIndex = match.index;\n    }\n    if (!isCurrent()) return;",classification:"if (event.key === 'F2') {\n      if (!isCurrent()) return;"};
const guarded=(stage:Stage)=>source.includes(markers[stage]),reasons=['unmounted','spans refreshed'] as const;
function retire(f:ReturnType<typeof fixture>,reason:typeof reasons[number]){if(reason==='unmounted')hooks.values.forEach(v=>v?.cleanup?.());else{f.props.spans=structuredClone(f.props.spans);f.render();}}
function seed(f:ReturnType<typeof fixture>){f.query.current={query:'ta',at:990};}
function snapshot(f:ReturnType<typeof fixture>){return{writes:hooks.writes,query:structuredClone(f.query.current),pages:f.pages.current,roving:f.roving.current,pending:f.pending.current};}
function quiet(f:ReturnType<typeof fixture>,before:ReturnType<typeof snapshot>,edits=0){expect(hooks.writes).toBe(before.writes);expect(f.query.current).toEqual(before.query);expect(f.pages.current).toBe(before.pages);expect(f.roving.current).toBe(before.roving);expect(f.pending.current).toBe(before.pending);expect(f.props.onSelect).not.toHaveBeenCalled();expect(f.props.onEdit.mock.calls.length).toBe(edits);expect([...f.nodes.values()].every(n=>n.focus.mock.calls.length===0&&n.scrollIntoView.mock.calls.length===0)).toBe(true);}
function probe(f:ReturnType<typeof fixture>,stage:Stage='query',during?:()=>void,kind='connected',duringRender:()=>boolean=()=>false){
 const reads:string[]=[],fault=new Error('route method'),payloadFault=new Error('route payload'),pendingFault=new Error('route pending write'),receivers:unknown[]=[],mark=(s:string)=>reads.push((duringRender()?'render:':'')+s),registry=hooks.values.find(v=>v?.current instanceof Map&&v.current.get('tag-127')===f.node)!.current as Map<string,HTMLButtonElement>;
 registry.get=function(id:string){mark('registry.get:'+id);receivers.push(this);return Map.prototype.get.call(this,id);};
 Object.defineProperty(f.node,'isConnected',{configurable:true,get(){mark('isConnected');return true;}});
 Object.defineProperty(f.node,'ownerDocument',{configurable:true,get(){mark('ownerDocument');if(kind==='owner throw')throw fault;return f.dom;}});
 f.dom.hasFocus.mockImplementation(()=>{mark('hasFocus');if(kind==='focus throw')throw fault;return kind!=='background';});
 let active:unknown=kind==='body'?f.dom.body:f.node,armed=false,keyReads=0,queryWrites=0,queryValue=f.query.current,pendingValue=f.pending.current;
 Object.defineProperty(f.dom,'activeElement',{configurable:true,get(){mark('activeElement');if(kind==='active throw'&&!duringRender())throw fault;return active;},set(value:unknown){active=value;}});
 Object.defineProperty(f.query,'current',{configurable:true,get(){return queryValue;},set(value){if(armed&&!duringRender()){mark('query.write');queryWrites++;if(kind==='query throw'||(kind==='later fault'&&stage==='shift'))throw payloadFault;}queryValue=value;if(armed&&!duringRender()&&queryWrites===1&&stage==='query')during?.();}});
 Object.defineProperty(f.pending,'current',{configurable:true,get(){return pendingValue;},set(value){if(armed&&!duringRender()){mark('pending.write');if(kind==='pending throw')throw pendingFault;}pendingValue=value;}});
 f.props.onEdit.mockImplementation(()=>{mark('edit');if(kind==='edit throw')throw fault;});
 const prevent=vi.fn(()=>{mark('preventDefault');if(kind==='prevent throw'||(kind==='later fault'&&stage==='classification'))throw fault;}),stop=vi.fn(()=>{mark('stopPropagation');if(kind==='stop throw')throw fault;});
 const event={get key(){mark('key');keyReads++;if(armed&&!duringRender()&&keyReads===5){if(stage==='classification')during?.();if(kind==='late key throw'||(kind==='later fault'&&stage==='query'))throw payloadFault;}return 'F2';},get shiftKey(){mark('shiftKey');if(kind==='shift throw')throw fault;if(armed&&!duringRender()&&stage==='shift')during?.();return kind==='shifted';},timeStamp:1000,target:f.node,defaultPrevented:false,nativeEvent:{isComposing:false},altKey:false,ctrlKey:false,metaKey:false,preventDefault:prevent,stopPropagation:stop,get currentTarget(){mark('currentTarget');return f.node;}};
 return{event,reads,fault,payloadFault,pendingFault,registry,receivers,prevent,stop,begin:()=>{armed=true;},end:()=>{armed=false;}};
}
function deliver(handler:(event:any)=>void,p:ReturnType<typeof probe>){let caught:unknown;p.begin();try{handler(p.event);}catch(e){caught=e;}finally{p.end();}return caught;}
function accepted(f:ReturnType<typeof fixture>,p:ReturnType<typeof probe>,before:ReturnType<typeof snapshot>){expect(p.prevent).toHaveBeenCalledOnce();expect(p.stop).toHaveBeenCalledOnce();expect(f.props.onEdit).toHaveBeenCalledWith('tag-127');quiet(f,{...before,query:{query:'',at:0},pending:undefined},1);}
describe('animation tag keyboard post focus route continuation admission',()=>{
 it.each(stages.flatMap(stage=>reasons.flatMap(reason=>[false,true].flatMap(selected=>['later fault','actions'].map(mode=>[stage,reason,selected,mode] as const)))))('declines stage %s %s selected %s before %s',(stage,reason,selected,mode)=>{
  const f=fixture(selected),handler=f.view.get('tag-127').onKeyDown;seed(f);let retired=false,rendering=false,after:ReturnType<typeof snapshot>|undefined;
  const p=probe(f,stage,()=>{if(!retired){retired=true;rendering=true;retire(f,reason);seed(f);after=snapshot(f);rendering=false;}},mode==='later fault'?'later fault':'connected',()=>rendering),g=guarded(stage);
  expect(deliver(handler,p)).toBe(!g&&mode==='later fault'?(stage==='classification'?p.fault:p.payloadFault):undefined);expect(after).toBeDefined();expect(p.receivers.every(v=>v===p.registry)).toBe(true);
  const reads=p.reads.filter(x=>!x.startsWith('render:')),first=['currentTarget','isConnected','registry.get:tag-127','currentTarget','currentTarget','ownerDocument','hasFocus','currentTarget','ownerDocument','activeElement','currentTarget','key','key','key','key','shiftKey',...(stage==='shift'?[]:['query.write']),...(stage==='classification'?['key']:[])],tail=g?[]:mode==='later fault'?[stage==='shift'?'query.write':stage==='query'?'key':'preventDefault']:[...(stage==='shift'?['query.write','key']:stage==='query'?['key']:[]),'preventDefault','stopPropagation'];
  expect(reads).toEqual([...first,...tail]);expect(p.prevent.mock.calls.length).toBe(!g&&(mode==='actions'||stage==='classification')?1:0);expect(p.stop.mock.calls.length).toBe(!g&&mode==='actions'?1:0);quiet(f,!g&&mode==='actions'&&stage==='shift'?{...after!,query:{query:'',at:0}}:after!);
 });
 it.each([false,true].flatMap(selected=>['connected','shifted','background','body','focus throw','prevent throw','stop throw','query throw','shift throw','late key throw','pending throw','edit throw'].map(kind=>[selected,kind] as const)))('retains current selected %s with %s route',(selected,kind)=>{
  const f=fixture(selected);seed(f);const before=snapshot(f),p=probe(f,'query',undefined,kind);expect(deliver(f.view.get('tag-127').onKeyDown,p)).toBe(kind==='pending throw'?p.pendingFault:['query throw','late key throw'].includes(kind)?p.payloadFault:kind.endsWith('throw')?p.fault:undefined);expect(p.receivers.every(v=>v===p.registry)).toBe(true);
  if(['connected','edit throw'].includes(kind))accepted(f,p,before);else{expect(p.prevent.mock.calls.length).toBe(['prevent throw','stop throw','pending throw'].includes(kind)?1:0);expect(p.stop.mock.calls.length).toBe(['stop throw','pending throw'].includes(kind)?1:0);quiet(f,['prevent throw','stop throw','late key throw','pending throw'].includes(kind)?{...before,query:{query:'',at:0}}:before);}
 });
 it.each(stages.flatMap(stage=>['held','reentrant'].flatMap(kind=>[false,true].map(selected=>[stage,kind,selected] as const))))('keeps same spans stage %s %s selected %s',(stage,kind,selected)=>{
  const f=fixture(selected),handler=f.view.get('tag-127').onKeyDown;let rendering=false,refreshed=false;const refresh=()=>{rendering=true;f.props.selectedTagId='tag-126';f.render();rendering=false;};if(kind==='held')refresh();seed(f);const before=snapshot(f),p=probe(f,stage,()=>{if(kind==='reentrant'&&!refreshed){refreshed=true;refresh();}},'connected',()=>rendering);expect(deliver(handler,p)).toBeUndefined();expect(f.props.selectedTagId).toBe('tag-126');expect(p.receivers.every(v=>v===p.registry)).toBe(true);accepted(f,p,before);
 });
 it.each(reasons.flatMap(reason=>[false,true].map(selected=>[reason,selected] as const)))('declines already %s selected %s before route',(reason,selected)=>{
  const f=fixture(selected),handler=f.view.get('tag-127').onKeyDown;retire(f,reason);seed(f);const before=snapshot(f),p=probe(f,'query',undefined,'late key throw');expect(deliver(handler,p)).toBeUndefined();expect(p.reads).toEqual([]);expect(p.prevent).not.toHaveBeenCalled();expect(p.stop).not.toHaveBeenCalled();quiet(f,before);
 });
});
