import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { DOMMatrix, DOMPoint, Path2D, createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, createPixelDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, migrateDocument, nowIso, type CanvasOperation, type ImageObject, type PointSample, type Transform, type VectorLayer } from '@aidraw/core';
import { createIllustrationObjectWorldFrames, hitTestAll, objectMatrix, worldToLocal } from '../../src/renderer/canvas/illustration-hit-test';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { cropImageObject, normalizedDisplayCrop } from '../../src/common/image-crop';

const subject=process.env.AIDRAW_CROP_SOURCE_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted crop source is required.');
const finalSubject=subject==='final',timestamp='2026-10-20T00:00:00.000Z';
beforeEach(()=>{vi.stubGlobal('DOMMatrix',DOMMatrix);vi.stubGlobal('DOMPoint',DOMPoint);vi.stubGlobal('Path2D',Path2D);});
afterEach(()=>vi.unstubAllGlobals());
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();let previewBody='',unmountBody='';
function locate(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name)expressions.set(n.name.text,n.getText(tree));if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer)expressions.set(n.name.text,n.initializer.getText(tree));if(ts.isIfStatement(n)&&n.expression.getText(tree)==="gesture.kind === 'crop'")previewBody=n.thenStatement.getText(tree);if(ts.isArrowFunction(n)&&ts.isBlock(n.body)&&n.body.getText(tree).includes('mountedRef.current = false;')&&n.body.getText(tree).includes('pendingLock'))unmountBody=n.body.getText(tree);ts.forEachChild(n,locate);}
locate(tree);
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
function bind(name:string,context:Record<string,any>){const text=expressions.get(name);if(!text)throw new Error('Missing actual crop source '+name);return expression(text,context);}
const applyTransform=bind('applyObjectTransform',{});
function scene(transform:Partial<Transform>={},cropped=false){
 const document=createIllustrationDocument('Crop lifetime'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');
 const object:ImageObject={id:'crop-image',revision:0,name:'Crop image',createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal',transform:{...IDENTITY_TRANSFORM,x:40,y:60,...transform},type:'image',assetId:'image-asset',width:120,height:80,sourceWidth:240,sourceHeight:160,filters:[],...(cropped?{crop:{x:10,y:20,width:200,height:120}}:{})};
 document.assets[object.assetId]={id:object.assetId,name:'Embedded test metadata',mimeType:'image/png',byteLength:0,sha256:'0'.repeat(64),source:'embedded'};document.objects={[object.id]:object};layer.objectIds=[object.id];return{document,layer,object};
}
const point=(x:number,y:number):PointSample=>({x,y,pressure:0.5});
function world(object:ImageObject,x:number,y:number){const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;applyTransform(context,object);const value=context.getTransform().transformPoint(new DOMPoint(x,y));return point(value.x,value.y);}
interface LockReply{acquired:boolean;lockId?:string}
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function editing(transform:Partial<Transform>={},cropped=false,timeMs?:number,constrain=false){
 const s=scene(transform,cropped),listeners=new Set<()=>void>(),state:Record<string,any>={snapshot:{activeDocument:s.document},selectedTool:'crop',selectedEntityIds:[s.object.id],canvasAnimation:timeMs===undefined?undefined:{playing:false,illustrationTimeMs:timeMs},notify:vi.fn()},publish=(changes:Record<string,any>={})=>{Object.assign(state,changes);for(const listener of [...listeners])listener();};state.setCanvasAnimation=vi.fn((value:any)=>publish({canvasAnimation:value}));
 const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:vi.fn(),getContext:()=>createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D};
 const backend=vi.fn<(label:string,ops:CanvasOperation[],documentId?:string,revision?:number)=>Promise<boolean>>().mockResolvedValue(true),acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<LockReply>>().mockResolvedValue({acquired:true,lockId:'crop-lock'}),release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined),gestureRef={current:undefined as any},owner={current:undefined as any},mountedRef={current:true};
 const context:Record<string,any>={tool:'crop',document:s.document,nodeRenderTimeMs:timeMs,canvasRef:{current:canvas},mountedRef,gestureRef,transformEditSourceRef:owner,view:{scale:4},toWorld:(event:any)=>event.point,setGesture:(value:any)=>{gestureRef.current=value;},setSelectedId:vi.fn((id?:string)=>publish({selectedEntityIds:id?[id]:[]})),hitTestAll,createIllustrationObjectWorldFrames,objectMatrix,worldToLocal,cropImageObject,normalizedDisplayCrop,createIllustrationSelectionEligibility,Path2D,structuredClone,useCallback:(value:any)=>value,onPointerMove:vi.fn(),applyToActiveDocument:backend,useEditorStore:{getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};}},window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},publishedViewport:{current:undefined},setCanvasViewport:vi.fn(),pendingGesture:gestureRef,selectionNudgePendingRef:{current:undefined}};
 for(const name of['apply','hitTest','retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])context[name]=bind(name,context);
 const down=bind('onPointerDown',context),finish=bind('finishGesture',context),cancel=bind('cancelGesture',context),event=(p:PointSample,overrides:Record<string,unknown>={})=>({point:p,currentTarget:canvas,target:canvas,pointerId:7,button:0,buttons:1,defaultPrevented:false,altKey:false,ctrlKey:false,metaKey:false,shiftKey:constrain,...overrides}),start=()=>world(s.object,20,10),end=()=>world(s.object,100,70),begin=()=>{down(event(start()));if(gestureRef.current)gestureRef.current={...gestureRef.current,end:end(),constrain};return gestureRef.current;},run=()=>{begin();return gestureRef.current?finish(event(end())):Promise.resolve();},drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
 const preview=(gesture:any)=>{const drawing={fillStyle:'',strokeStyle:'',lineWidth:0,save:vi.fn(),transform:vi.fn(),fill:vi.fn(),strokeRect:vi.fn(),fillRect:vi.fn(),setLineDash:vi.fn(),restore:vi.fn()};expression('()=>'+previewBody,{...context,gesture,context:drawing})();return drawing;},unmount=()=>expression('()=>'+unmountBody,context)();
 return{s,state,publish,canvas,backend,acquire,release,gestureRef,owner,mountedRef,context,down,finish,cancel,event,start,end,begin,run,drain,preview,unmount,listeners};
}
type Editing=ReturnType<typeof editing>;
function appliedCrop(f:Editing){
 expect(f.backend).toHaveBeenCalledOnce();const[label,ops,id]=f.backend.mock.calls[0];expect(label).toBe('Crop image');expect(id).toBe(f.s.document.id);expect(ops).toHaveLength(1);const op=ops[0];if(op.kind!=='illustration.object.replace'||op.object.type!=='image')throw new Error('Expected image crop replacement');expect(op.expectedRevision).toBe(f.s.object.revision);expect(op.object.assetId).toBe(f.s.object.assetId);return op.object;
}
function roundTrip(f:Editing){
 const tx=CanvasTransactionSchema.parse({id:createId('tx'),clientOperationId:createId('op'),documentId:f.s.document.id,actor:HUMAN_ACTOR,label:'Crop image',createdAt:nowIso(),operations:f.backend.mock.calls[0][1]}),result=applyTransaction(f.s.document,tx);migrateDocument(structuredClone(result.document));const restored=applyTransaction(result.document,CanvasTransactionSchema.parse(result.inverse)).document;migrateDocument(structuredClone(restored));if(restored.kind!=='illustration')throw new Error('Expected illustration Undo');const object=restored.objects[f.s.object.id];if(object.type!=='image')throw new Error('Expected original image');expect(object.width).toBe(f.s.object.width);expect(object.height).toBe(f.s.object.height);expect(object.transform).toEqual(f.s.object.transform);expect(object.crop).toEqual(f.s.object.crop);expect(restored.assets).toEqual(f.s.document.assets);return result;
}

const changes:{name:string;oldDispatch:boolean;change:(f:Editing)=>void}[]=[
 {name:'document revision',oldDispatch:true,change:f=>{f.s.document.revision++;f.publish();}},
 {name:'object revision',oldDispatch:true,change:f=>{f.s.object.revision++;f.publish();}},
 {name:'selection-array replacement',oldDispatch:true,change:f=>f.publish({selectedEntityIds:[]})},
 {name:'timeline change',oldDispatch:true,change:f=>f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}})},
 {name:'removed target',oldDispatch:true,change:f=>{delete f.s.document.objects[f.s.object.id];f.publish();}},
 {name:'hidden target',oldDispatch:true,change:f=>{f.s.object.visible=false;f.publish();}},
 {name:'locked target',oldDispatch:true,change:f=>{f.s.object.locked=true;f.publish();}},
 {name:'hidden vector layer',oldDispatch:true,change:f=>{f.s.layer.visible=false;f.publish();}},
 {name:'locked vector layer',oldDispatch:true,change:f=>{f.s.layer.locked=true;f.publish();}},
 {name:'detached vector layer',oldDispatch:true,change:f=>{f.s.document.layerIds=f.s.document.layerIds.filter(id=>id!==f.s.layer.id);f.publish();}},
 {name:'same-ID revised document',oldDispatch:true,change:f=>f.publish({snapshot:{activeDocument:{...f.s.document,revision:f.s.document.revision+1}}})},
 {name:'tool change',oldDispatch:false,change:f=>f.publish({selectedTool:'select'})},
 {name:'disconnected canvas',oldDispatch:false,change:f=>{f.canvas.isConnected=false;f.publish();}},
 {name:'unmounted owner',oldDispatch:false,change:f=>{f.mountedRef.current=false;f.publish();}},
 {name:'different document',oldDispatch:false,change:f=>f.publish({snapshot:{activeDocument:{...f.s.document,id:'other-document'}}})},
 {name:'different document kind',oldDispatch:false,change:f=>f.publish({snapshot:{activeDocument:createPixelDocument('sprite')}})},
];
describe('actual image crop source ownership with controlled lock/backend replies',()=>{
 for(const transform of[{}, {rotation:90}, {scaleX:1.5,scaleY:0.75,skewX:12}] as Partial<Transform>[])for(const cropped of[false,true])for(const constrain of[false,true]){
  it('retains crop geometry and source bounds '+JSON.stringify(transform)+' existing crop '+cropped+' constrain '+constrain,async()=>{
   const f=editing(transform,cropped,undefined,constrain),before=JSON.stringify(f.s.document);await f.run();const object=appliedCrop(f),height=constrain?80/1.5:60,base=cropped?{x:10,y:20,width:200,height:120}:{x:0,y:0,width:240,height:160};
   expect(object.width).toBeCloseTo(80,3);expect(object.height).toBeCloseTo(height,3);expect(object.sourceWidth).toBe(240);expect(object.sourceHeight).toBe(160);expect(object.crop?.x).toBeCloseTo(base.x+base.width/6,3);expect(object.crop?.y).toBeCloseTo(base.y+base.height/8,3);expect(object.crop?.width).toBeCloseTo(base.width*2/3,3);expect(object.crop?.height).toBeCloseTo(base.height*height/80,3);expect({...object.transform,x:0,y:0}).toEqual({...f.s.object.transform,x:0,y:0});expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:f.s.document.id,objectIds:[f.s.object.id]});expect(f.release).toHaveBeenCalledExactlyOnceWith('crop-lock');expect(f.listeners.size).toBe(0);expect(f.owner.current).toBeUndefined();expect(JSON.stringify(f.s.document)).toBe(before);
  });
 }
 for(const cropped of[false,true])it('keeps strict core validation, migration and Undo with existing crop '+cropped,async()=>{
  const f=editing({},cropped),before=JSON.stringify(f.s.document);await f.run();const object=appliedCrop(f);expect(object.width).toBeCloseTo(80,3);expect(object.height).toBeCloseTo(60,3);const result=roundTrip(f);expect(result.document.revision).toBe(f.s.document.revision+1);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('[change] forwards the captured document revision with the crop request',async()=>{
  const f=editing();f.s.document.revision=12;await f.run();appliedCrop(f);expect(f.backend.mock.calls[0][3]).toBe(finalSubject?12:undefined);
 });
 for(const phase of['held','awaiting lock'] as const)for(const spec of changes){
  it((spec.oldDispatch?'[change] ':'')+phase+' crop after '+spec.name,async()=>{
   const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValue(lock.promise);f.begin();const pending=phase==='awaiting lock'?f.finish(f.event(f.end())):undefined;spec.change(f);lock.resolve({acquired:true,lockId:'crop-lock'});if(pending)await pending;else if(f.gestureRef.current)await f.finish(f.event(f.end()));await f.drain();
   expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:Number(spec.oldDispatch));if(f.gestureRef.current)await f.cancel();expect(f.release).toHaveBeenCalledExactlyOnceWith('crop-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
  });
 }
 for(const cycle of['document revision','object revision','selection','timeline'] as const){
  it('[change] a '+cycle+' cycle permanently retires a held crop',async()=>{
   const f=editing(),lock=deferred<LockReply>(),selection=f.state.selectedEntityIds;f.acquire.mockReturnValue(lock.promise);f.begin();const capturedSelection=f.state.selectedEntityIds;
   if(cycle==='document revision'){f.s.document.revision++;f.publish();f.s.document.revision--;f.publish();}
   if(cycle==='object revision'){f.s.object.revision++;f.publish();f.s.object.revision--;f.publish();}
   if(cycle==='selection'){f.publish({selectedEntityIds:selection});f.publish({selectedEntityIds:capturedSelection});}
   if(cycle==='timeline'){f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});f.publish({canvasAnimation:undefined});}
   lock.resolve({acquired:true,lockId:'crop-lock'});if(f.gestureRef.current)await f.finish(f.event(f.end()));await f.drain();expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('crop-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
  });
 }
 it('[change] same-time animation-state replacement retires a pending crop',async()=>{
  const f=editing({},false,500),lock=deferred<LockReply>();f.acquire.mockReturnValue(lock.promise);f.begin();const pending=f.finish(f.event(f.end()));f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});lock.resolve({acquired:true,lockId:'crop-lock'});await pending;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledOnce();expect(f.listeners.size).toBe(0);
 });
 for(const time of[Number.NaN,Number.POSITIVE_INFINITY,Number.NEGATIVE_INFINITY]){
  it('[change] refuses non-finite rendered crop time '+String(time)+' before selection or a lock',async()=>{
   const f=editing({},false,time);await f.run();expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.context.setSelectedId).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledTimes(finalSubject?0:1);
  });
 }
 it('[change] refuses a current time different from the rendered time before transient selection',async()=>{
  const f=editing();f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});await f.run();expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.context.setSelectedId).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledTimes(finalSubject?0:1);
 });
 it('retains the existing playing-to-paused pointer handoff',async()=>{
  const f=editing({},false,500);f.publish({canvasAnimation:{playing:true,illustrationTimeMs:500}});await f.run();appliedCrop(f);expect(f.state.setCanvasAnimation).toHaveBeenCalledOnce();expect(f.state.canvasAnimation.playing).toBe(false);expect(f.release).toHaveBeenCalledOnce();
 });
 it('[change] retires stale crop preview painting after document revision changes',async()=>{
  const f=editing(),held=f.begin();expect(f.preview(held).strokeRect).toHaveBeenCalledTimes(5);f.s.document.revision++;f.publish();expect(f.preview(held).strokeRect).toHaveBeenCalledTimes(finalSubject?0:5);await f.cancel();await f.drain();expect(f.release).toHaveBeenCalledOnce();expect(f.backend).not.toHaveBeenCalled();
 });
 for(const cleanup of['cancel','unmount'] as const)it(cleanup+' releases the held crop lock without applying',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValue(lock.promise);const held=f.begin();const pending=cleanup==='cancel'?f.cancel():undefined;if(cleanup==='unmount')f.unmount();lock.resolve({acquired:true,lockId:'crop-lock'});if(pending)await pending;await f.drain();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('crop-lock');expect(f.gestureRef.current).toBe(cleanup==='unmount'?held:undefined);expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);if(finalSubject)expect(f.preview(held).strokeRect).not.toHaveBeenCalled();
 });
 it('refuses an unacquired lock without releasing a foreign lock ID',async()=>{
  const f=editing();f.acquire.mockResolvedValue({acquired:false,lockId:'foreign-lock'});await f.run();expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('settles a rejected acquisition without an owned release or retained source',async()=>{
  const f=editing();f.acquire.mockRejectedValue(new Error('crop acquisition rejected'));await expect(f.run()).rejects.toThrow('crop acquisition rejected');expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 for(const failure of['apply','release'] as const)it(failure+' rejection still settles this crop source',async()=>{
  const f=editing();if(failure==='apply')f.backend.mockRejectedValue(new Error('crop apply rejected'));else f.release.mockRejectedValue(new Error('crop release rejected'));await expect(f.run()).rejects.toThrow('crop '+failure+' rejected');expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledExactlyOnceWith('crop-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('a stationary crop remains a no-op and releases its lock',async()=>{
  const f=editing();f.begin();f.gestureRef.current.end=f.gestureRef.current.start;await f.finish(f.event(f.start()));expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledOnce();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('duplicate completion cannot duplicate an edit or lock release',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValue(lock.promise);f.begin();const first=f.finish(f.event(f.end()));await f.finish(f.event(f.end()));lock.resolve({acquired:true,lockId:'crop-lock'});await first;expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledOnce();
 });
 it('[change] a later crop retires the older pending crop without clearing its successor',async()=>{
  const f=editing(),oldLock=deferred<LockReply>(),newLock=deferred<LockReply>();f.acquire.mockReturnValueOnce(oldLock.promise).mockReturnValueOnce(newLock.promise);f.begin();const old=f.finish(f.event(f.end()));const newer=f.begin(),successor=f.owner.current;oldLock.resolve({acquired:true,lockId:'old-crop'});await old;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.gestureRef.current).toBe(newer);if(finalSubject)expect(f.owner.current).toBe(successor);newLock.resolve({acquired:true,lockId:'new-crop'});await f.finish(f.event(f.end()));expect(f.backend).toHaveBeenCalledTimes(finalSubject?1:2);expect(f.release.mock.calls.map(call=>call[0])).toEqual(['old-crop','new-crop']);expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('accepts frozen canonical image data without mutating it',async()=>{
  const f=editing(),before=JSON.stringify(f.s.document);Object.freeze(f.s.object.transform);Object.freeze(f.s.object);Object.freeze(f.s.document.objects);await f.run();appliedCrop(f);expect(JSON.stringify(f.s.document)).toBe(before);expect(f.release).toHaveBeenCalledOnce();
 });
 for(const refusal of['default prevented','disconnected source','non-crop current tool'] as const)it(refusal+' leaves crop input untouched',async()=>{
  const f=editing();if(refusal==='disconnected source')f.canvas.isConnected=false;if(refusal==='non-crop current tool')f.state.selectedTool='select';f.down(f.event(f.start(),refusal==='default prevented'?{defaultPrevented:true}:{}));expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();expect(f.context.setSelectedId).not.toHaveBeenCalled();expect(f.gestureRef.current).toBeUndefined();
 });
});
