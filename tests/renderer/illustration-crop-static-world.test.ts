import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { DOMMatrix, DOMPoint, Path2D, createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, migrateDocument, nowIso, type CanvasOperation, type GroupObject, type ImageObject, type PointSample, type Transform, type VectorLayer } from '@aidraw/core';
import { createIllustrationObjectWorldFrames, hitTestAll, objectMatrix, worldToLocal } from '../../src/renderer/canvas/illustration-hit-test';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { cropImageObject, normalizedDisplayCrop } from '../../src/common/image-crop';

const subject=process.env.AIDRAW_CROP_STATIC_WORLD_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted static crop frame is required.');
const finalSubject=subject==='final',timestamp='2026-10-20T00:00:00.000Z';
beforeEach(()=>{vi.stubGlobal('DOMMatrix',DOMMatrix);vi.stubGlobal('DOMPoint',DOMPoint);vi.stubGlobal('Path2D',Path2D);});
afterEach(()=>vi.unstubAllGlobals());
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();let previewBody='',unmountBody='';
function locate(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name)expressions.set(n.name.text,n.getText(tree));if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer)expressions.set(n.name.text,n.initializer.getText(tree));if(ts.isIfStatement(n)&&n.expression.getText(tree)==="gesture.kind === 'crop'")previewBody=n.thenStatement.getText(tree);if(ts.isArrowFunction(n)&&ts.isBlock(n.body)&&n.body.getText(tree).includes('mountedRef.current = false;')&&n.body.getText(tree).includes('pendingLock'))unmountBody=n.body.getText(tree);ts.forEachChild(n,locate);}
locate(tree);
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
function bind(name:string,context:Record<string,any>){const text=expressions.get(name);if(!text)throw new Error('Missing actual crop source '+name);return expression(text,context);}
const applyTransform=bind('applyObjectTransform',{});
function scene(transform:Partial<Transform>={},cropped=false,chain:Partial<Transform>[]=[]){
 const document=createIllustrationDocument('Crop lifetime'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');
 const object:ImageObject={id:'crop-image',revision:0,name:'Crop image',createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal',transform:{...IDENTITY_TRANSFORM,x:40,y:60,...transform},type:'image',assetId:'image-asset',width:120,height:80,sourceWidth:240,sourceHeight:160,filters:[],...(cropped?{crop:{x:10,y:20,width:200,height:120}}:{})};
 document.assets[object.assetId]={id:object.assetId,name:'Embedded test metadata',mimeType:'image/png',byteLength:0,sha256:'0'.repeat(64),source:'embedded'};document.objects={[object.id]:object};const groups:GroupObject[]=[];let childId=object.id;for(let i=chain.length-1;i>=0;i--){const group:GroupObject={id:'crop-parent-'+i,revision:0,name:'Crop parent '+i,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal',transform:{...IDENTITY_TRANSFORM,...chain[i]},type:'group',childIds:[childId]};document.objects[group.id]=group;groups.unshift(group);childId=group.id;}layer.objectIds=[childId];return{document,layer,object,groups};
}
const point=(x:number,y:number):PointSample=>({x,y,pressure:0.5});
function world(object:ImageObject,x:number,y:number,groups:GroupObject[]=[]){const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;for(const group of groups)applyTransform(context,group);applyTransform(context,object);const value=context.getTransform().transformPoint(new DOMPoint(x,y));return point(value.x,value.y);}
interface LockReply{acquired:boolean;lockId?:string}
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function editing(transform:Partial<Transform>={},cropped=false,timeMs?:number,constrain=false,chain:Partial<Transform>[]=[]){
 const s=scene(transform,cropped,chain),listeners=new Set<()=>void>(),state:Record<string,any>={snapshot:{activeDocument:s.document},selectedTool:'crop',selectedEntityIds:[s.object.id],canvasAnimation:timeMs===undefined?undefined:{playing:false,illustrationTimeMs:timeMs},notify:vi.fn()},publish=(changes:Record<string,any>={})=>{Object.assign(state,changes);for(const listener of [...listeners])listener();};state.setCanvasAnimation=vi.fn((value:any)=>publish({canvasAnimation:value}));
 const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:vi.fn(),getContext:()=>createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D};
 const backend=vi.fn<(label:string,ops:CanvasOperation[],documentId?:string,revision?:number)=>Promise<boolean>>().mockResolvedValue(true),acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<LockReply>>().mockResolvedValue({acquired:true,lockId:'crop-lock'}),release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined),gestureRef={current:undefined as any},owner={current:undefined as any},mountedRef={current:true};
 const context:Record<string,any>={tool:'crop',document:s.document,nodeRenderTimeMs:timeMs,canvasRef:{current:canvas},mountedRef,gestureRef,transformEditSourceRef:owner,view:{scale:4},toWorld:(event:any)=>event.point,setGesture:(value:any)=>{gestureRef.current=value;},setSelectedId:vi.fn((id?:string)=>publish({selectedEntityIds:id?[id]:[]})),hitTestAll,createIllustrationObjectWorldFrames,objectMatrix,worldToLocal,cropImageObject,normalizedDisplayCrop,createIllustrationSelectionEligibility,Path2D,structuredClone,useCallback:(value:any)=>value,onPointerMove:vi.fn(),applyToActiveDocument:backend,useEditorStore:{getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};}},window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},publishedViewport:{current:undefined},setCanvasViewport:vi.fn(),pendingGesture:gestureRef,selectionNudgePendingRef:{current:undefined}};
 for(const name of['apply','hitTest','retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])context[name]=bind(name,context);
 const down=bind('onPointerDown',context),finish=bind('finishGesture',context),cancel=bind('cancelGesture',context),event=(p:PointSample,overrides:Record<string,unknown>={})=>({point:p,currentTarget:canvas,target:canvas,pointerId:7,button:0,buttons:1,defaultPrevented:false,altKey:false,ctrlKey:false,metaKey:false,shiftKey:constrain,...overrides}),start=()=>world(s.object,20,10,s.groups),end=()=>world(s.object,100,70,s.groups),begin=()=>{down(event(start()));if(gestureRef.current)gestureRef.current={...gestureRef.current,end:end(),constrain};return gestureRef.current;},run=()=>{begin();return gestureRef.current?finish(event(end())):Promise.resolve();},drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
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


const scenarios:{name:string;chain:Partial<Transform>[]}[]=[{"name":"translated parent","chain":[{"x":300,"y":200}]},{"name":"rotated parent","chain":[{"x":400,"y":300,"rotation":90}]},{"name":"scaled parent","chain":[{"x":300,"y":200,"scaleX":1.5,"scaleY":0.75}]},{"name":"skewed parent","chain":[{"x":300,"y":200,"skewX":18,"skewY":-8}]},{"name":"mirrored parent","chain":[{"x":400,"y":300,"scaleX":-1}]},{"name":"rotated scaled parent","chain":[{"x":450,"y":350,"rotation":25,"scaleX":1.7,"scaleY":0.6}]},{"name":"nested parents","chain":[{"x":300,"y":200,"rotation":15,"scaleX":1.2},{"x":40,"y":30,"rotation":-20,"skewX":12}]},{"name":"nested mirror","chain":[{"x":500,"y":300,"scaleX":-1},{"x":40,"y":30,"rotation":40,"scaleY":1.2}]}];
function composedMatrix(f:Editing){const c=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;for(const group of f.s.groups)applyTransform(c,group);applyTransform(c,f.s.object);return c.getTransform();}
function expectPoint(actual:PointSample,expected:PointSample){expect(actual.x).toBeCloseTo(expected.x,3);expect(actual.y).toBeCloseTo(expected.y,3);}
describe('static image crop coordinates through authored object groups',()=>{
 for(const spec of scenarios)for(const constrain of[false,true])it('[change] crops the drawn image through '+spec.name+' constrain '+constrain,async()=>{
  const f=editing({},false,undefined,constrain,spec.chain),before=JSON.stringify(f.s.document);await f.run();expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:f.s.document.id,objectIds:[f.s.object.id]});
  if(finalSubject){const object=appliedCrop(f),height=constrain?80/1.5:60;expect(object.width).toBeCloseTo(80,3);expect(object.height).toBeCloseTo(height,3);expect(object.crop?.x).toBeCloseTo(40,3);expect(object.crop?.y).toBeCloseTo(20,3);expect(object.crop?.width).toBeCloseTo(160,3);expect(object.crop?.height).toBeCloseTo(height*2,3);expectPoint(world(object,0,0,f.s.groups),f.start());expectPoint(world(object,80,height,f.s.groups),world(f.s.object,100,10+height,f.s.groups));expect(f.backend.mock.calls[0][3]).toBe(f.s.document.revision);}
  else expect(f.backend).not.toHaveBeenCalled();
  expect(f.release).toHaveBeenCalledExactlyOnceWith('crop-lock');expect(f.listeners.size).toBe(0);expect(f.owner.current).toBeUndefined();expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const spec of scenarios)it('[change] paints crop preview in the actual composed frame for '+spec.name,async()=>{
  const f=editing({},false,undefined,false,spec.chain),held=f.begin(),drawing=f.preview(held),expected=finalSubject?composedMatrix(f):{a:1,b:0,c:0,d:1,e:40,f:60};
  expect(drawing.transform).toHaveBeenCalledOnce();for(const[i,key]of(['a','b','c','d','e','f'] as const).entries())expect(drawing.transform.mock.calls[0][i]).toBeCloseTo(expected[key],3);
  const rect=drawing.strokeRect.mock.calls[0];if(finalSubject){expect(rect[0]).toBeCloseTo(20,3);expect(rect[1]).toBeCloseTo(10,3);expect(rect[2]).toBeCloseTo(80,3);expect(rect[3]).toBeCloseTo(60,3);}else{expect(rect[2]).toBe(0);expect(rect[3]).toBe(0);}expect(drawing.strokeRect).toHaveBeenCalledTimes(5);await f.cancel();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledOnce();expect(f.listeners.size).toBe(0);
 });
 for(const transform of[{}, {rotation:90}] as Partial<Transform>[])it('retains ordinary ungrouped crop geometry '+JSON.stringify(transform),async()=>{
  const f=editing(transform);await f.run();const object=appliedCrop(f);expect(object.width).toBeCloseTo(80,3);expect(object.height).toBeCloseTo(60,3);expectPoint(world(object,0,0),f.start());expect(f.release).toHaveBeenCalledOnce();expect(f.owner.current).toBeUndefined();
 });
 for(const cropped of[false,true])it('[change] grouped crop keeps validation, migration and Undo with existing crop '+cropped,async()=>{
  const f=editing({},cropped,undefined,false,scenarios.at(-1)!.chain),before=JSON.stringify(f.s.document);await f.run();if(finalSubject){appliedCrop(f);const result=roundTrip(f);if(result.document.kind!=='illustration')throw new Error('Expected illustration result');for(const group of f.s.groups)expect(result.document.objects[group.id]).toEqual(group);}else expect(f.backend).not.toHaveBeenCalled();expect(JSON.stringify(f.s.document)).toBe(before);expect(f.release).toHaveBeenCalledOnce();
 });
 for(const time of[0,500])it('retains the finite-time legacy crop path at '+time+' ms',async()=>{
  const f=editing({},false,time,false,scenarios[0].chain),held=f.begin(),drawing=f.preview(held);expect(drawing.transform).toHaveBeenCalledExactlyOnceWith(1,0,0,1,40,60);await f.finish(f.event(f.end()));expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledOnce();expect(f.listeners.size).toBe(0);
 });
 for(const phase of['held','awaiting lock'] as const)it('retires a '+phase+' crop after ancestor document revision changes',async()=>{
  const f=editing({},false,undefined,false,scenarios[0].chain),lock=deferred<LockReply>();f.acquire.mockReturnValue(lock.promise);f.begin();const pending=phase==='awaiting lock'?f.finish(f.event(f.end())):undefined;f.s.groups[0].transform.x+=10;f.s.document.revision++;f.publish();lock.resolve({acquired:true,lockId:'crop-lock'});if(pending)await pending;else if(f.gestureRef.current)await f.finish(f.event(f.end()));await f.drain();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('crop-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('a singular static ancestor remains a no-op and settles its lock',async()=>{
  const f=editing({},false,undefined,false,[{x:300,y:200,scaleX:0}]);await f.run();expect(f.acquire).toHaveBeenCalledOnce();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledOnce();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('[change] a singular static ancestor does not paint invalid crop coordinates',async()=>{
  const f=editing({},false,undefined,false,[{x:300,y:200,scaleX:0}]),held=f.begin();expect(f.preview(held).strokeRect).toHaveBeenCalledTimes(finalSubject?0:5);await f.cancel();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledOnce();expect(f.listeners.size).toBe(0);
 });
 it('[change] a same-revision canonical snapshot clone keeps static crop preview and completion',async()=>{
  const f=editing({},false,undefined,false,scenarios[0].chain),held=f.begin();f.publish({snapshot:{activeDocument:structuredClone(f.s.document)}});const drawing=f.preview(held);expect(drawing.transform.mock.calls[0][4]).toBeCloseTo(finalSubject?340:40,3);await f.finish(f.event(f.end()));expect(f.backend).toHaveBeenCalledTimes(finalSubject?1:0);expect(f.release).toHaveBeenCalledOnce();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
});
