import { readFileSync, readFileSync as groupedReadFileSync } from 'node:fs';
import { runInNewContext, runInNewContext as groupedRunInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi, beforeEach as groupedBeforeEach, afterEach as groupedAfterEach } from 'vitest';
import { applyTransaction, CanvasTransactionSchema, createIllustrationDocument, createPixelDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, generatedEntityName, illustrationKeyframesForObject, migrateDocument, nowIso, type CanvasOperation, type ShapeObject, type VectorLayer } from '@aidraw/core';
import { selectionWorldBounds, scaleSelection, rotateSelection } from '../../src/common/selection-transform';
import { snapObjectTransform } from '../../src/common/snapping';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { animationTimeLabel } from '../../src/common/animation-time-label';
import { DOMMatrix as GroupedDOMMatrix, DOMPoint as GroupedDOMPoint, Path2D as GroupedPath2D } from "@napi-rs/canvas";
import { createGroupedIllustrationTransformPlan, groupedIllustrationSelectionBounds, illustrationSelectionUsesGroups, illustrationSelectionOwnsObject, transformGroupedIllustrationSelection } from "../../src/renderer/canvas/illustration-group-transform";

const groupedCanvasSource=groupedReadFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),groupedCanvasTree=ts.createSourceFile('grouped-canvas.tsx',groupedCanvasSource,99,true,ts.ScriptKind.TSX);let groupedResultSource='';
function locateGroupedResult(node:ts.Node){if(ts.isFunctionDeclaration(node)&&node.name?.text==='groupedGestureResult')groupedResultSource=node.getText(groupedCanvasTree);ts.forEachChild(node,locateGroupedResult);}locateGroupedResult(groupedCanvasTree);
groupedBeforeEach(()=>{if(typeof DOMMatrix==='undefined')vi.stubGlobal('DOMMatrix',GroupedDOMMatrix);if(typeof DOMPoint==='undefined')vi.stubGlobal('DOMPoint',GroupedDOMPoint);if(typeof Path2D==='undefined')vi.stubGlobal('Path2D',GroupedPath2D);});
groupedAfterEach(()=>vi.unstubAllGlobals());
function groupedTransformContext(context:Record<string,any>){Object.assign(context,{createGroupedIllustrationTransformPlan,groupedIllustrationSelectionBounds,illustrationSelectionUsesGroups,illustrationSelectionOwnsObject,transformGroupedIllustrationSelection});if(groupedResultSource&&typeof context.groupedGestureResult!=='function'){const code=ts.transpileModule('const value=('+groupedResultSource+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;context.groupedGestureResult=groupedRunInNewContext('(()=>{'+code+';return value;})()',context);}return context;}


const subject=process.env.AIDRAW_MULTI_DRAG_SELECTION_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted multi-drag selection subject is required.');
const finalSubject=subject==='final',timestamp='2026-10-20T00:00:00.000Z';
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();
function locate(node:ts.Node){if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.initializer)expressions.set(node.name.text,node.initializer.getText(tree));if(ts.isFunctionDeclaration(node)&&node.name)expressions.set(node.name.text,node.getText(tree));ts.forEachChild(node,locate);}
locate(tree);
const storeSource=readFileSync(new URL('../../src/renderer/store.ts',import.meta.url),'utf8'),storeTree=ts.createSourceFile('store.ts',storeSource,99,true,ts.ScriptKind.TS),setters=new Map<string,string>();
function locateSetter(node:ts.Node){if(ts.isPropertyAssignment(node)&&ts.isIdentifier(node.name)&&['setSelectedEntity','setSelectedEntities','toggleSelectedEntity'].includes(node.name.text))setters.set(node.name.text,node.initializer.getText(storeTree));ts.forEachChild(node,locateSetter);}
locateSetter(storeTree);
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',groupedTransformContext(context));}
function bind(name:string,context:Record<string,any>){const value=expressions.get(name);if(!value)throw new Error('Missing actual canvas source '+name);return expression(value,context);}
function setter(name:string,context:Record<string,any>){const value=setters.get(name);if(!value)throw new Error('Missing actual selection setter '+name);return expression(value,context);}
function scene(count=2){
 const document=createIllustrationDocument('Multi-drag selection'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');document.snapSettings.tolerance=0;
 const objects:ShapeObject[]=Array.from({length:count+1},(_,index):ShapeObject=>({id:'shape-'+index,revision:index,name:'Shape '+index,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal',transform:{...IDENTITY_TRANSFORM,x:40+index*60,y:60},type:'shape',shape:'rectangle',width:20,height:10,cornerRadius:0,fill:{kind:'solid',color:'#123456'},stroke:{paint:{kind:'none'},width:0,opacity:1,lineCap:'round',lineJoin:'round',dash:[]}}));document.objects=Object.fromEntries(objects.map(object=>[object.id,object]));layer.objectIds=objects.map(object=>object.id);return{document,layer,objects};
}
type Route='move'|'scale'|'rotate';
interface LockReply{acquired:boolean;lockId?:string}
function editing(count=2,clicked=0,timeMs?:number,route:Route='move'){
 const s=scene(count),listeners=new Set<()=>void>(),state:Record<string,any>={snapshot:{activeDocument:s.document},selectedTool:'select',selectedEntityIds:[],canvasAnimation:timeMs===undefined?undefined:{playing:false,illustrationTimeMs:timeMs},notify:vi.fn()},publish=(change:Record<string,any>={})=>{Object.assign(state,change);for(const listener of [...listeners])listener();},set=(change:Record<string,any>|((state:Record<string,any>)=>Record<string,any>))=>publish(typeof change==='function'?change(state):change);
 const actualSingle=setter('setSelectedEntity',{set}),actualMultiple=setter('setSelectedEntities',{set}),actualToggle=setter('toggleSelectedEntity',{set,get:()=>state}),initialSelection=s.objects.slice(0,count).map(object=>object.id);actualMultiple(initialSelection);state.setCanvasAnimation=vi.fn((value:any)=>publish({canvasAnimation:value}));
 const selected=vi.fn((id?:string)=>actualSingle(id)),toggle=vi.fn((id:string)=>actualToggle(id)),backend=vi.fn<(label:string,operations:CanvasOperation[],documentId?:string,revision?:number)=>Promise<boolean>>().mockResolvedValue(true),acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<LockReply>>().mockResolvedValue({acquired:true,lockId:'multi-drag-lock'}),release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined);
 const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:vi.fn(),getContext:()=>null},mountedRef={current:true},gestureRef={current:undefined as any},owner={current:undefined as any},handle=vi.fn(()=>route==='scale'?'south-east':route==='rotate'?'rotate':undefined),hits=vi.fn(()=>route==='move'?[s.objects[clicked]]:[]),setGesture=vi.fn((value:any)=>{gestureRef.current=typeof value==='function'?value(gestureRef.current):value;});
 const context:Record<string,any>={document:s.document,selectedIds:initialSelection,nodeRenderTimeMs:timeMs,tool:'select',view:{scale:4},mountedRef,gestureRef,transformEditSourceRef:owner,canvasRef:{current:canvas},setGesture,selectionNudgePendingRef:{current:undefined},textEditRef:{current:undefined},pathCommitPendingRef:{current:false},pathPointsRef:{current:[]},useCallback:(value:any)=>value,useEditorStore:{getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>listeners.delete(listener);}},applyToActiveDocument:backend,window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},toWorld:(event:any)=>event.point,hitTestAll:hits,hitSelectionHandle:handle,selectionWorldBounds,scaleSelection,rotateSelection,snapObjectTransform,structuredClone,createIllustrationSelectionEligibility,setSelectedId:selected,toggleSelectedId:toggle,onPointerMove:vi.fn(),illustrationKeyframesForObject,nowIso,createId,generatedEntityName,HUMAN_ACTOR,animationTimeLabel,setPathPoints:vi.fn(),setCanvasViewport:vi.fn(),pendingGesture:gestureRef,publishedViewport:{current:undefined}};
 for(const name of['apply','transformedGestureObjects','retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])context[name]=bind(name,context);
 const down=bind('onPointerDown',context),finish=bind('finishGesture',context),cancel=bind('cancelGesture',context),start={x:50+clicked*60,y:65,pressure:0.5},end={x:start.x+12,y:start.y+17,pressure:0.5},event=(point=start,overrides:Record<string,unknown>={})=>({point,button:0,buttons:1,pointerId:7,target:canvas,currentTarget:canvas,defaultPrevented:false,altKey:false,ctrlKey:false,metaKey:false,shiftKey:false,...overrides}),drain=()=>new Promise<void>(resolve=>setImmediate(resolve)),begin=(overrides:Record<string,unknown>={})=>{down(event(start,overrides));if(gestureRef.current)gestureRef.current={...gestureRef.current,end};return gestureRef.current;};
 return{s,state,publish,listeners,actualMultiple,selected,toggle,initialSelection,backend,acquire,release,canvas,mountedRef,gestureRef,owner,handle,hits,context,down,finish,cancel,event,start,end,drain,begin};
}
type Editing=ReturnType<typeof editing>;
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return{promise,resolve};}
function expectSelection(f:Editing,clicked:number){expect(f.state.selectedEntityIds).toEqual(finalSubject?f.initialSelection:[f.s.objects[clicked].id]);expect(f.state.selectedEntityIds===f.initialSelection).toBe(finalSubject);expect(f.state.selectedEntityId).toBe(finalSubject?f.initialSelection.at(-1):f.s.objects[clicked].id);expect(f.selected).toHaveBeenCalledTimes(finalSubject?0:1);}
function applied(f:Editing){expect(f.backend).toHaveBeenCalledOnce();const[label,operations,id,revision]=f.backend.mock.calls[0];expect(label).toBe('Move '+f.initialSelection.length+' objects'+(f.context.nodeRenderTimeMs===undefined?'':' at '+f.context.nodeRenderTimeMs+' ms'));expect(id).toBe(f.s.document.id);expect(revision).toBe(f.s.document.revision);expect(operations).toHaveLength(f.initialSelection.length);return operations;}

describe('actual Select move admission preserves an existing multi-selection',()=>{
 for(const count of[2,3,5])for(const clicked of[...new Set([0,Math.floor(count/2),count-1])])for(const time of[undefined,0,500])it('[change] retains '+count+' IDs when dragging selected index '+clicked+' at time '+String(time),async()=>{
  const f=editing(count,clicked,time),before=JSON.stringify(f.s.document),gesture=f.begin();expect(gesture?.kind).toBe('move');expectSelection(f,clicked);expect(gesture.originalObjects.map((object:ShapeObject)=>object.id)).toEqual(f.initialSelection);expect(gesture.transformEditSource.selection).toBe(f.state.selectedEntityIds);expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:f.s.document.id,objectIds:f.initialSelection});await f.cancel();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('multi-drag-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const time of[undefined,0,500])it('[change] retains multi-selection through existing move commit operations at '+String(time),async()=>{
  const f=editing(2,0,time),before=JSON.stringify(f.s.document);f.begin();await f.finish(f.event(f.end));expectSelection(f,0);const operations=applied(f);
  for(const[index,op]of operations.entries()){const transform=op.kind==='illustration.object.replace'?op.object.transform:op.kind==='illustration.animation.keyframe.upsert'?op.keyframe.transform:undefined;expect(transform).toMatchObject({x:52+index*60,y:77});if(time===undefined){expect(op.kind).toBe('illustration.object.replace');if(op.kind!=='illustration.object.replace')throw new Error('Expected static replacement');expect(op.expectedRevision).toBe(f.s.objects[index].revision);}else{expect(op.kind).toBe('illustration.animation.keyframe.upsert');if(op.kind==='illustration.animation.keyframe.upsert'){expect(op.keyframe.objectId).toBe(f.s.objects[index].id);expect(op.keyframe.timeMs).toBe(time);}}}
  const transaction=CanvasTransactionSchema.parse({id:createId('tx'),clientOperationId:createId('op'),documentId:f.s.document.id,actor:HUMAN_ACTOR,label:f.backend.mock.calls[0][0],createdAt:nowIso(),operations}),result=applyTransaction(f.s.document,transaction);migrateDocument(structuredClone(result.document));const restored=applyTransaction(result.document,CanvasTransactionSchema.parse(result.inverse)).document;migrateDocument(structuredClone(restored));if(restored.kind!=='illustration')throw new Error('Expected illustration Undo');for(const object of f.s.objects)expect(restored.objects[object.id].transform).toEqual(object.transform);for(const object of f.s.objects)expect(illustrationKeyframesForObject(restored,object.id)).toEqual(illustrationKeyframesForObject(f.s.document,object.id));
  expect(f.release).toHaveBeenCalledExactlyOnceWith('multi-drag-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const cleanup of['cancel','stationary finish'] as const)it('[change] retains multi-selection after '+cleanup,async()=>{
  const f=editing();f.begin();if(cleanup==='cancel')await f.cancel();else{f.gestureRef.current.end=f.start;await f.finish(f.event(f.start));}expectSelection(f,0);expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledOnce();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('[change] reads a frozen selected-ID array without replacing it during move admission',async()=>{
  const f=editing();Object.freeze(f.initialSelection);f.begin();expectSelection(f,0);await f.cancel();expect(f.initialSelection).toEqual(['shape-0','shape-1']);expect(f.release).toHaveBeenCalledOnce();
 });
 it('[change] keeps selection when the owned lock request is refused',async()=>{
  const f=editing();f.acquire.mockResolvedValue({acquired:false,lockId:'foreign-lock'});f.begin();await f.finish(f.event(f.end));expectSelection(f,0);expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('[change] keeps selection and settles its owned source after backend rejection',async()=>{
  const f=editing();f.backend.mockRejectedValue(new Error('move rejected'));f.begin();await expect(f.finish(f.event(f.end))).rejects.toThrow('move rejected');expectSelection(f,0);expect(f.release).toHaveBeenCalledExactlyOnceWith('multi-drag-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 it('[change] keeps selection while awaiting the controlled lock reply',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValue(lock.promise);f.begin();const pending=f.finish(f.event(f.end));expectSelection(f,0);lock.resolve({acquired:true,lockId:'multi-drag-lock'});await pending;applied(f);expectSelection(f,0);expect(f.release).toHaveBeenCalledOnce();expect(f.listeners.size).toBe(0);
 });
 const retire:{name:string;change:(f:Editing)=>void}[]=[
  {name:'equal IDs in a replacement selection array',change:f=>f.actualMultiple([...f.initialSelection])},
  {name:'document revision change',change:f=>{f.s.document.revision++;f.publish();}},
  {name:'selected target revision change',change:f=>{f.s.objects[0].revision++;f.publish();}},
  {name:'tool change',change:f=>f.publish({selectedTool:'pen'})},
  {name:'different document kind',change:f=>f.publish({snapshot:{activeDocument:createPixelDocument('sprite')}})},
  {name:'disconnected source canvas',change:f=>{f.canvas.isConnected=false;f.publish();}},
 ];
 for(const spec of retire)it(spec.name+' still retires a pending move',async()=>{
  const f=editing(),lock=deferred<LockReply>();f.acquire.mockReturnValue(lock.promise);f.begin();const pending=f.finish(f.event(f.end));spec.change(f);lock.resolve({acquired:true,lockId:'multi-drag-lock'});await pending;expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('multi-drag-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);
 });
 for(const route of['single selected object','unselected object','background'] as const)it(route+' retains the existing single-selection setter route',async()=>{
  const f=route==='single selected object'?editing(1):route==='unselected object'?editing(2,2):editing();if(route==='background')f.hits.mockReturnValue([]);const gesture=f.begin();expect(f.selected).toHaveBeenCalledOnce();expect(f.state.selectedEntityIds).toEqual(route==='background'?[]:[f.s.objects[route==='unselected object'?2:0].id]);expect(f.state.selectedEntityIds).not.toBe(f.initialSelection);if(gesture)await f.cancel();else expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
 for(const route of['scale','rotate'] as const)it(route+' handle admission retains its existing multi-selection',async()=>{
  const f=editing(2,0,undefined,route),gesture=f.begin();expect(gesture?.kind).toBe(route);expect(f.selected).not.toHaveBeenCalled();expect(f.state.selectedEntityIds).toBe(f.initialSelection);await f.cancel();expect(f.release).toHaveBeenCalledOnce();expect(f.listeners.size).toBe(0);
 });
 it('Shift toggle keeps its existing selection action and avoids a move lock',()=>{
  const f=editing();f.begin({shiftKey:true});expect(f.toggle).toHaveBeenCalledExactlyOnceWith(f.s.objects[0].id);expect(f.state.selectedEntityIds).toEqual([f.s.objects[1].id]);expect(f.selected).not.toHaveBeenCalled();expect(f.acquire).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
 it('Alt hit cycling keeps its existing single-target action and avoids a move lock',()=>{
  const f=editing();f.hits.mockReturnValue([f.s.objects[0],f.s.objects[2]]);f.begin({altKey:true});expect(f.selected).toHaveBeenCalledExactlyOnceWith(f.s.objects[2].id);expect(f.state.selectedEntityIds).toEqual([f.s.objects[2].id]);expect(f.acquire).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
 for(const refusal of['default prevented','disconnected canvas'] as const)it(refusal+' does not change selection or start a move',()=>{
  const f=editing();if(refusal==='disconnected canvas')f.canvas.isConnected=false;f.begin(refusal==='default prevented'?{defaultPrevented:true}:{});expect(f.selected).not.toHaveBeenCalled();expect(f.state.selectedEntityIds).toBe(f.initialSelection);expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();
 });
});
