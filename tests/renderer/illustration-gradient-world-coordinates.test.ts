import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { DOMMatrix, DOMPoint, Path2D, createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, createPixelDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, illustrationObjectAtTime, migrateDocument, nowIso, type CanvasOperation, type GroupObject, type IllustrationObject, type PathObject, type PointSample, type ShapeObject, type Transform, type VectorLayer } from '@aidraw/core';
import { hitTestAll, createIllustrationObjectWorldFrames, worldToLocal } from '../../src/renderer/canvas/illustration-hit-test';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';

const subject=process.env.AIDRAW_GRADIENT_WORLD_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted gradient source is required.');
const finalSubject=subject==='final',timestamp='2026-10-15T00:00:00.000Z';
beforeEach(()=>{vi.stubGlobal('DOMMatrix',DOMMatrix);vi.stubGlobal('DOMPoint',DOMPoint);vi.stubGlobal('Path2D',Path2D);});
afterEach(()=>vi.unstubAllGlobals());
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();let previewBody='',unmountBody='';
function locate(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name)expressions.set(n.name.text,n.getText(tree));if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer)expressions.set(n.name.text,n.initializer.getText(tree));if(ts.isIfStatement(n)&&n.expression.getText(tree)==="gesture.kind === 'gradient'")previewBody=n.thenStatement.getText(tree);if(ts.isArrowFunction(n)&&ts.isBlock(n.body)&&n.body.getText(tree).includes('mountedRef.current = false;')&&n.body.getText(tree).includes('pendingLock'))unmountBody=n.body.getText(tree);ts.forEachChild(n,locate);}
locate(tree);
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
function bind(name:string,context:Record<string,any>){const text=expressions.get(name);if(!text)throw new Error('Missing actual source '+name);return expression(text,context);}
const applyTransform=bind('applyObjectTransform',{});
const base=(id:string,layerId:string)=>({id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:{...IDENTITY_TRANSFORM,x:40,y:60}});
type Arrangement='root'|'translated'|'rotated'|'scaled'|'skewed'|'nested';
function scene(arrangement:Arrangement='root',path=false){
 const document=createIllustrationDocument('Gradient frame source'),layer=Object.values(document.layers).find((l):l is VectorLayer=>l.type==='vector');if(!layer)throw new Error('Expected vector layer');
 const style={fill:{kind:'solid' as const,color:'#777777'},stroke:{paint:{kind:'none' as const},width:0,opacity:1,lineCap:'round' as const,lineJoin:'round' as const,dash:[]}};
 const object:ShapeObject|PathObject=path?{...base('target',layer.id),type:'path',pathData:'M0 0H100V100H0Z',closed:true,fillRule:'nonzero',...style}:{...base('target',layer.id),type:'shape',shape:'rectangle',width:100,height:100,cornerRadius:0,...style};
 document.objects={[object.id]:object};layer.objectIds=[object.id];const parents:GroupObject[]=[];
 const group=(id:string,transform:Partial<Transform>)=>{const child=parents.at(-1)?.id??object.id,value:GroupObject={...base(id,layer.id),type:'group',childIds:[child],transform:{...IDENTITY_TRANSFORM,...transform}};document.objects={[id]:value,...document.objects};parents.push(value);layer.objectIds=[id];};
 if(arrangement!=='root')group('inner',{x:240,y:160,...(arrangement==='rotated'?{rotation:35}:arrangement==='scaled'?{scaleX:1.8,scaleY:0.65}:arrangement==='skewed'?{skewX:24,skewY:-12}:{})});
 if(arrangement==='nested'){parents[0].transform={...parents[0].transform,rotation:28,scaleX:1.4,scaleY:0.8};group('outer',{x:180,y:120,rotation:-17,skewX:13,scaleX:0.85,scaleY:1.2});}
 return{document,layer,object,parents:parents.reverse()};
}
type Scene=ReturnType<typeof scene>;
function pose(s:Scene,object:IllustrationObject,transform:Partial<Transform>,visible=true){const id='pose-'+object.id,value={id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,objectId:object.id,timeMs:500,transform:{...object.transform,...transform},opacity:object.opacity,visible,easing:'linear' as const};s.document.animation.keyframeIds.push(id);s.document.animation.keyframes[id]=value;}
const point=(x:number,y:number):PointSample=>({x,y,pressure:0.5});
function world(s:Scene,x:number,y:number,timeMs?:number){const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;for(const object of[...s.parents,s.object])applyTransform(context,timeMs===undefined?object:illustrationObjectAtTime(s.document,object,timeMs));const p=context.getTransform().transformPoint(new DOMPoint(x,y));return point(p.x,p.y);}
interface LockReply{acquired:boolean;lockId?:string}
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function editing(arrangement:Arrangement='root',path=false,timeMs?:number,radial=false){
 const s=scene(arrangement,path),listeners=new Set<()=>void>(),state:Record<string,any>={snapshot:{activeDocument:s.document},selectedTool:'gradient',selectedEntityIds:[s.object.id],secondaryColor:'#1122ee',canvasAnimation:timeMs===undefined?undefined:{playing:false,illustrationTimeMs:timeMs},notify:vi.fn()},publish=(changes:Record<string,any>={})=>{Object.assign(state,changes);for(const listener of [...listeners])listener();};
 state.setCanvasAnimation=vi.fn((value:any)=>publish({canvasAnimation:value}));
 const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:vi.fn(),getContext:()=>createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D};
 const backend=vi.fn<(label:string,ops:CanvasOperation[],documentId?:string,revision?:number)=>Promise<boolean>>().mockResolvedValue(true),acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<LockReply>>().mockResolvedValue({acquired:true,lockId:'gradient-lock'}),release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined),gestureRef={current:undefined as any},owner={current:undefined as any},mountedRef={current:true};
 const context:Record<string,any>={tool:'gradient',document:s.document,nodeRenderTimeMs:timeMs,color:'#ee1100',canvasRef:{current:canvas},mountedRef,gestureRef,transformEditSourceRef:owner,view:{scale:4},toWorld:(event:any)=>event.point,setGesture:(value:any)=>{gestureRef.current=value;},setSelectedId:vi.fn((id?:string)=>publish({selectedEntityIds:id?[id]:[]})),hitTestAll,worldToLocal,createIllustrationObjectWorldFrames,createIllustrationSelectionEligibility,structuredClone,useCallback:(f:any)=>f,onPointerMove:vi.fn(),applyToActiveDocument:backend,useEditorStore:{getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};}},window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},publishedViewport:{current:undefined},setCanvasViewport:vi.fn(),pendingGesture:gestureRef};
 for(const name of['apply','hitTest','retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])context[name]=bind(name,context);
 const down=bind('onPointerDown',context),finish=bind('finishGesture',context),cancel=bind('cancelGesture',context),event=(p:PointSample,overrides:Record<string,unknown>={})=>({point:p,currentTarget:canvas,target:canvas,pointerId:7,button:0,buttons:1,defaultPrevented:false,altKey:radial,ctrlKey:false,metaKey:false,shiftKey:false,...overrides}),start=()=>world(s,20,30,timeMs),end=()=>world(s,80,70,timeMs);
 const begin=()=>{down(event(start()));if(gestureRef.current)gestureRef.current={...gestureRef.current,end:end()};return gestureRef.current;},run=()=>{begin();return gestureRef.current?finish(event(end())):Promise.resolve();},drain=()=>new Promise<void>(resolve=>setImmediate(resolve)),refresh=()=>{context.document=state.snapshot.activeDocument;context.nodeRenderTimeMs=state.canvasAnimation?.illustrationTimeMs;};
 const preview=(gesture:any)=>{const drawing={strokeStyle:'',fillStyle:'',lineWidth:0,beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),arc:vi.fn(),fill:vi.fn()};expression('()=>'+previewBody,{...context,gesture,context:drawing})();return drawing;};
 const unmount=()=>expression('()=>'+unmountBody,context)();
 return{s,state,publish,canvas,backend,acquire,release,gestureRef,owner,mountedRef,context,down,finish,cancel,event,start,end,begin,run,drain,refresh,preview,unmount,listeners};
}
type Editing=ReturnType<typeof editing>;

function expectGradient(f:Editing,expectedStart:{x:number;y:number},expectedEnd:{x:number;y:number},radial=false){
 const[label,ops,id,revision]=f.backend.mock.calls[0];expect(label).toBe('Edit gradient');expect(id).toBe(f.s.document.id);expect(revision).toBe(finalSubject?f.s.document.revision:undefined);expect(ops).toHaveLength(1);
 const op=ops[0];if(op.kind!=='illustration.object.replace'||op.object.type!=='shape'&&op.object.type!=='path')throw new Error('Expected gradient object replacement');const fill=op.object.fill;if(fill.kind!=='linear-gradient'&&fill.kind!=='radial-gradient')throw new Error('Expected gradient');
 expect(fill.kind).toBe(radial?'radial-gradient':'linear-gradient');expect(fill.x1).toBeCloseTo(expectedStart.x,3);expect(fill.y1).toBeCloseTo(expectedStart.y,3);expect(fill.x2).toBeCloseTo(expectedEnd.x,3);expect(fill.y2).toBeCloseTo(expectedEnd.y,3);expect(fill.stops).toEqual([{offset:0,color:'#ee1100'},{offset:1,color:'#1122ee'}]);expect(op.object.transform).toEqual(f.s.object.transform);expect(op.expectedRevision).toBe(f.s.object.revision);return op.object;
}
function roundTrip(f:Editing){
 const operations=f.backend.mock.calls[0][1],tx=CanvasTransactionSchema.parse({id:createId('tx'),clientOperationId:createId('op'),documentId:f.s.document.id,actor:HUMAN_ACTOR,label:'Edit gradient',createdAt:nowIso(),operations}),result=applyTransaction(f.s.document,tx);migrateDocument(structuredClone(result.document));const restored=applyTransaction(result.document,CanvasTransactionSchema.parse(result.inverse)).document;migrateDocument(structuredClone(restored));if(restored.kind!=='illustration')throw new Error('Expected illustration Undo');const object=restored.objects[f.s.object.id];if(!object||object.type!=='shape'&&object.type!=='path')throw new Error('Expected original object');expect(object.fill).toEqual(f.s.object.fill);expect(object.transform).toEqual(f.s.object.transform);expect(restored.animation).toEqual(f.s.document.animation);return result;
}
const arrangements:Arrangement[]=['root','translated','rotated','scaled','skewed','nested'];
describe('actual gradient callbacks with world-frame geometry and controlled source ownership',()=>{
 for(const arrangement of arrangements)for(const path of[false,true])for(const radial of[false,true]){
  it((arrangement==='root'?'':'[change] ')+arrangement+' '+(path?'path':'shape')+' '+(radial?'radial':'linear')+' endpoints match the drawn frame',async()=>{
   const f=editing(arrangement,path,undefined,radial),before=JSON.stringify(f.s.document);await f.run();expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:f.s.document.id,objectIds:[f.s.object.id]});expect(f.backend).toHaveBeenCalledOnce();const start=finalSubject?{x:20,y:30}:worldToLocal(f.s.object,f.start()),end=finalSubject?{x:80,y:70}:worldToLocal(f.s.object,f.end());expectGradient(f,start,end,radial);expect(f.release).toHaveBeenCalledExactlyOnceWith('gradient-lock');expect(f.listeners.size).toBe(0);expect(JSON.stringify(f.s.document)).toBe(before);
  });
 }
 for(const path of[false,true])for(const radial of[false,true]){
  it((path?'path':'shape')+' '+(radial?'radial':'linear')+' keeps core validation, migration and in-memory Undo',async()=>{
   const f=editing('root',path,undefined,radial),before=JSON.stringify(f.s.document);await f.run();expect(f.backend).toHaveBeenCalledOnce();expectGradient(f,{x:20,y:30},{x:80,y:70},radial);const result=roundTrip(f);expect(result.document.revision).toBe(f.s.document.revision+1);expect(JSON.stringify(f.s.document)).toBe(before);
  });
 }
 it('[change] submits the captured document revision with its gradient',async()=>{
  const f=editing();f.s.document.revision=12;await f.run();expect(f.backend).toHaveBeenCalledOnce();expect(f.backend.mock.calls[0][3]).toBe(finalSubject?12:undefined);
 });
 for(const arrangement of['root','translated','nested'] as Arrangement[])for(const path of[false,true])for(const radial of[false,true]){
  it('[change] '+arrangement+' displayed pose selects and edits '+(path?'path':'shape')+' '+(radial?'radial':'linear')+' local endpoints',async()=>{
   const f=editing(arrangement,path,500,radial);pose(f.s,f.s.object,{x:440,y:360,rotation:12});for(const parent of f.s.parents)pose(f.s,parent,{x:parent.transform.x+500,y:parent.transform.y+400,rotation:parent.transform.rotation+10});const before=JSON.stringify(f.s.document);await f.run();expect(f.acquire).toHaveBeenCalledTimes(finalSubject?1:0);expect(f.backend).toHaveBeenCalledTimes(finalSubject?1:0);if(finalSubject)expectGradient(f,{x:20,y:30},{x:80,y:70},radial);expect(f.release).toHaveBeenCalledTimes(finalSubject?1:0);expect(f.listeners.size).toBe(0);expect(JSON.stringify(f.s.document)).toBe(before);
  });
 }
 it('pauses playback before binding the existing displayed gradient frame',async()=>{
  const f=editing('root',false,500);f.publish({canvasAnimation:{playing:true,illustrationTimeMs:500}});await f.run();expect(f.state.setCanvasAnimation).toHaveBeenCalledOnce();expect(f.state.canvasAnimation.playing).toBe(false);expect(f.backend).toHaveBeenCalledOnce();expectGradient(f,{x:20,y:30},{x:80,y:70});expect(f.release).toHaveBeenCalledOnce();
 });

 const late:Array<{name:string;change:(f:Editing)=>void;parentApplies:boolean}>=[
  {name:'document revision',change:f=>{f.s.document.revision++;f.publish();},parentApplies:true},
  {name:'object revision',change:f=>{f.s.object.revision++;f.publish();},parentApplies:true},
  {name:'same IDs in a new selection array',change:f=>f.publish({selectedEntityIds:[f.s.object.id]}),parentApplies:true},
  {name:'selection away and back to its original reference',change:f=>{const ids=f.state.selectedEntityIds;f.publish({selectedEntityIds:[]});f.publish({selectedEntityIds:ids});},parentApplies:true},
  {name:'tool away and back',change:f=>{f.publish({selectedTool:'node'});f.publish({selectedTool:'gradient'});},parentApplies:true},
  {name:'document away and back',change:f=>{f.publish({snapshot:{activeDocument:createPixelDocument('sprite')}});f.publish({snapshot:{activeDocument:f.s.document}});},parentApplies:true},
  {name:'animation state away and back',change:f=>{const animation=f.state.canvasAnimation;f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});f.publish({canvasAnimation:animation});},parentApplies:true},
  {name:'locked target',change:f=>{f.s.object.locked=true;f.publish();},parentApplies:true},
  {name:'hidden target',change:f=>{f.s.object.visible=false;f.publish();},parentApplies:true},
  {name:'locked vector layer',change:f=>{f.s.layer.locked=true;f.publish();},parentApplies:true},
  {name:'detached target',change:f=>{f.s.layer.objectIds=[];f.publish();},parentApplies:true},
  {name:'removed target',change:f=>{delete f.s.document.objects[f.s.object.id];f.publish();},parentApplies:true},
  {name:'tool remains changed',change:f=>f.publish({selectedTool:'node'}),parentApplies:false},
  {name:'document remains changed',change:f=>f.publish({snapshot:{activeDocument:createPixelDocument('sprite')}}),parentApplies:false},
 ];
 for(const path of[false,true])for(const change of late){
  it((change.parentApplies?'[change] ':'')+(path?'path':'shape')+' pending lock observes '+change.name,async()=>{
   const f=editing('root',path),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const done=f.run();change.change(f);lock.resolve({acquired:true,lockId:'late-gradient'});await done;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:Number(change.parentApplies));expect(f.release).toHaveBeenCalledExactlyOnceWith('late-gradient');expect(f.listeners.size).toBe(0);
  });
 }
 it('[change] in-place time change cannot revive after the original value is restored',async()=>{
  const f=editing('root',false,500),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const done=f.run();f.state.canvasAnimation.illustrationTimeMs=700;f.publish();f.state.canvasAnimation.illustrationTimeMs=500;f.publish();lock.resolve({acquired:true,lockId:'cycled-time'});await done;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('cycled-time');expect(f.listeners.size).toBe(0);
 });
 it('[change] replacement animation state at the same time retires the original action',async()=>{
  const f=editing('root',false,500),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const done=f.run();f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});lock.resolve({acquired:true,lockId:'same-time'});await done;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('same-time');
 });
 it('[change] a successor gradient keeps its ownership when the older lock replies',async()=>{
  const f=editing(),first=deferred<LockReply>(),second=deferred<LockReply>();f.acquire.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);const old=f.run();f.refresh();const next=f.begin(),owner=f.owner.current;first.resolve({acquired:true,lockId:'old-gradient'});await old;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.gestureRef.current).toBe(next);if(finalSubject){expect(f.owner.current).toBe(owner);expect(owner.retired).toBe(false);expect(f.listeners.size).toBe(1);}const done=f.finish(f.event(f.end()));second.resolve({acquired:true,lockId:'new-gradient'});await done;expect(f.backend).toHaveBeenCalledTimes(finalSubject?1:2);expect(f.release.mock.calls.map(call=>call[0])).toEqual(['old-gradient','new-gradient']);expect(f.listeners.size).toBe(0);
 });
 it('[change] cancellation retires a completion already waiting for its lock',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const done=f.run();await f.cancel();lock.resolve({acquired:true,lockId:'cancel-pending'});await done;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('cancel-pending');expect(f.listeners.size).toBe(0);
 });
 it('held gradient cancellation releases once without changing the document',async()=>{
  const f=editing(),before=JSON.stringify(f.s.document);f.begin();await f.cancel();expect(f.gestureRef.current).toBeUndefined();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('gradient-lock');expect(f.listeners.size).toBe(0);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('unmount releases an ordinary held gradient and closes its subscription',async()=>{
  const f=editing();f.begin();f.unmount();await f.drain();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('gradient-lock');expect(f.listeners.size).toBe(0);
 });
 it('unmount prevents pending delivery and releases the later owned reply',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const done=f.run();f.unmount();lock.resolve({acquired:true,lockId:'unmounted-gradient'});await done;expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('unmounted-gradient');expect(f.listeners.size).toBe(0);
 });
 it('[change] a retired held preview cannot paint again or release twice',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const gesture=f.begin(),before=f.preview(gesture);expect(before.moveTo).toHaveBeenCalledExactlyOnceWith(gesture.start.x,gesture.start.y);expect(before.lineTo).toHaveBeenCalledExactlyOnceWith(gesture.end.x,gesture.end.y);expect(before.arc).toHaveBeenCalledTimes(2);f.publish({selectedEntityIds:[]});const after=f.preview(gesture);expect(after.arc).toHaveBeenCalledTimes(finalSubject?0:2);const cancelled=f.cancel();lock.resolve({acquired:true,lockId:'retired-preview'});await cancelled;await f.drain();expect(f.release).toHaveBeenCalledExactlyOnceWith('retired-preview');expect(f.backend).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
 it('lock refusal closes the action without applying or releasing an unowned reply',async()=>{
  const f=editing();f.acquire.mockResolvedValueOnce({acquired:false});await f.run();expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
 it('acquisition error closes its source without a backend attempt',async()=>{
  const f=editing(),error=new Error('acquire failure');f.acquire.mockRejectedValueOnce(error);await expect(f.run()).rejects.toBe(error);expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
 it('apply error still releases the owned lock exactly once',async()=>{
  const f=editing(),error=new Error('apply failure');f.backend.mockRejectedValueOnce(error);await expect(f.run()).rejects.toBe(error);expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledExactlyOnceWith('gradient-lock');expect(f.listeners.size).toBe(0);
 });
 it('release error still retires the completed gradient source',async()=>{
  const f=editing(),error=new Error('release failure');f.release.mockRejectedValueOnce(error);await expect(f.run()).rejects.toBe(error);expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledExactlyOnceWith('gradient-lock');expect(f.listeners.size).toBe(0);
 });

 for(const arrangement of['root','translated'] as Arrangement[])for(const path of[false,true]){
  it('[change] '+arrangement+' '+(path?'path':'shape')+' singular frame refuses before acquiring a gradient lock',async()=>{
   const f=editing(arrangement,path);if(f.s.parents.length)f.s.parents[0].transform.scaleX=0;else f.s.object.transform.scaleX=0;await f.run().catch(()=>undefined);expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);if(finalSubject){expect(f.backend).not.toHaveBeenCalled();expect(f.context.setSelectedId).not.toHaveBeenCalled();}expect(f.listeners.size).toBe(0);
  });
 }
 it('[change] stale rendered timeline time refuses before target selection',async()=>{
  const f=editing();f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});await f.run();expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.context.setSelectedId).toHaveBeenCalledTimes(finalSubject?0:1);
 });
 for(const time of[Number.NaN,Number.POSITIVE_INFINITY,Number.NEGATIVE_INFINITY]){
  it('[change] non-finite rendered time '+String(time)+' refuses before acquiring a lock',async()=>{
   const f=editing();f.publish({canvasAnimation:{playing:false,illustrationTimeMs:time}});f.context.nodeRenderTimeMs=time;const start=world(f.s,20,30),end=world(f.s,80,70);f.down(f.event(start));if(f.gestureRef.current){f.gestureRef.current.end=end;await f.finish(f.event(end));}expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.listeners.size).toBe(0);
  });
 }
 for(const property of['locked','visible'] as const){
  it('protected target '+property+' cannot start a gradient',async()=>{
   const f=editing();f.s.object[property]=property==='locked';await f.run();expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
  });
 }
 it('frozen canonical target remains immutable after a gradient operation',async()=>{
  const f=editing(),before=JSON.stringify(f.s.document);Object.freeze(f.s.object.transform);Object.freeze(f.s.object);await f.run();expect(f.backend).toHaveBeenCalledOnce();expectGradient(f,{x:20,y:30},{x:80,y:70});expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('stationary click preserves the existing zero-length gradient route',async()=>{
  const f=editing();f.begin();f.gestureRef.current.end=f.gestureRef.current.start;await f.finish(f.event(f.start()));expect(f.backend).toHaveBeenCalledOnce();expectGradient(f,{x:20,y:30},{x:20,y:30});expect(f.release).toHaveBeenCalledExactlyOnceWith('gradient-lock');
 });
 it('default-prevented pointer down does not select or lock a target',()=>{
  const f=editing();f.down(f.event(f.start(),{defaultPrevented:true}));expect(f.context.setSelectedId).not.toHaveBeenCalled();expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();
 });
 it('disconnected canvas cannot start a gradient',()=>{
  const f=editing();f.canvas.isConnected=false;f.down(f.event(f.start()));expect(f.context.setSelectedId).not.toHaveBeenCalled();expect(f.acquire).not.toHaveBeenCalled();
 });
 it('disconnection while waiting refuses delivery and releases its reply',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const done=f.run();f.canvas.isConnected=false;lock.resolve({acquired:true,lockId:'disconnected'});await done;expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('disconnected');expect(f.listeners.size).toBe(0);
 });
});
