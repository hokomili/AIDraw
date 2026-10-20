import { readFileSync, readFileSync as groupedReadFileSync } from 'node:fs';
import { runInNewContext, runInNewContext as groupedRunInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi, beforeEach as groupedBeforeEach, afterEach as groupedAfterEach } from 'vitest';
import { createIllustrationDocument, createPixelDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, generatedEntityName, illustrationKeyframesForObject, nowIso, type CanvasOperation, type GroupObject, type GroupLayer, type ShapeObject, type VectorLayer } from '@aidraw/core';
import { selectionWorldBounds, scaleSelection, rotateSelection } from '../../src/common/selection-transform';
import { snapObjectTransform } from '../../src/common/snapping';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { planIllustrationSelectionNudge } from '../../src/common/illustration-selection-nudge';
import { pixelSelectionNudgeOffset } from '../../src/renderer/shortcuts';
import { animationTimeLabel } from '../../src/common/animation-time-label';
import { DOMMatrix as GroupedDOMMatrix, DOMPoint as GroupedDOMPoint, Path2D as GroupedPath2D } from "@napi-rs/canvas";
import { createGroupedIllustrationTransformPlan, groupedIllustrationSelectionBounds, illustrationSelectionUsesGroups, illustrationSelectionOwnsObject, transformGroupedIllustrationSelection } from "../../src/renderer/canvas/illustration-group-transform";

const groupedCanvasSource=groupedReadFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),groupedCanvasTree=ts.createSourceFile('grouped-canvas.tsx',groupedCanvasSource,99,true,ts.ScriptKind.TSX);let groupedResultSource='';
function locateGroupedResult(node:ts.Node){if(ts.isFunctionDeclaration(node)&&node.name?.text==='groupedGestureResult')groupedResultSource=node.getText(groupedCanvasTree);ts.forEachChild(node,locateGroupedResult);}locateGroupedResult(groupedCanvasTree);
groupedBeforeEach(()=>{if(typeof DOMMatrix==='undefined')vi.stubGlobal('DOMMatrix',GroupedDOMMatrix);if(typeof DOMPoint==='undefined')vi.stubGlobal('DOMPoint',GroupedDOMPoint);if(typeof Path2D==='undefined')vi.stubGlobal('Path2D',GroupedPath2D);});
groupedAfterEach(()=>vi.unstubAllGlobals());
function groupedTransformContext(context:Record<string,any>){Object.assign(context,{createGroupedIllustrationTransformPlan,groupedIllustrationSelectionBounds,illustrationSelectionUsesGroups,illustrationSelectionOwnsObject,transformGroupedIllustrationSelection});if(groupedResultSource&&typeof context.groupedGestureResult!=='function'){const code=ts.transpileModule('const value=('+groupedResultSource+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;context.groupedGestureResult=groupedRunInNewContext('(()=>{'+code+';return value;})()',context);}return context;}


const subject=process.env.AIDRAW_SELECTION_TRANSFORM_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted selection transform source is required.');
const finalSubject=subject==='final',timestamp='2026-10-15T00:00:00.000Z';
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();
let previewBody='',displayedExpression='',unmountBody='';
function locate(n:ts.Node){
 if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer){expressions.set(n.name.text,n.initializer.getText(tree));if(n.name.text==='displayedObjects')displayedExpression=n.initializer.getText(tree);}
 if(ts.isFunctionDeclaration(n)&&n.name)expressions.set(n.name.text,n.getText(tree));
 if(ts.isIfStatement(n)&&n.expression.getText(tree).includes("gesture.kind === 'move'")&&n.thenStatement.getText(tree).includes('const previews =')&&n.thenStatement.getText(tree).includes('context.globalAlpha = 0.72'))previewBody=n.thenStatement.getText(tree);
 if(ts.isArrowFunction(n)&&ts.isBlock(n.body)&&n.body.getText(tree).includes('mountedRef.current = false;')&&n.body.getText(tree).includes('pendingLock'))unmountBody=n.body.getText(tree);
 ts.forEachChild(n,locate);
}
locate(tree);
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{
 const code=ts.transpileModule('const result=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;
 return runInNewContext('(()=>{'+code+';return result;})()',groupedTransformContext(context));
}
function bind(name:string,context:Record<string,any>):(...args:any[])=>any{const value=expressions.get(name);if(!value)throw new Error('Missing actual source '+name);return expression(value,context);}
const base=(id:string,layerId:string)=>({id,revision:0,name:id,layerId,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:structuredClone(IDENTITY_TRANSFORM)});
function scene(){
 const document=createIllustrationDocument('Transform source ownership'),layer=Object.values(document.layers).find((l):l is VectorLayer=>l.type==='vector');
 if(!layer)throw new Error('Expected vector layer');document.snapSettings.tolerance=0;
 const object:ShapeObject={...base('one',layer.id),type:'shape',shape:'rectangle',width:20,height:10,cornerRadius:0,transform:{...IDENTITY_TRANSFORM,x:40,y:60},fill:{kind:'solid',color:'#123456'},stroke:{paint:{kind:'none'},width:0,opacity:1,lineCap:'round',lineJoin:'round',dash:[]}};
 document.objects={[object.id]:object};layer.objectIds=[object.id];return{document,layer,object};
}
type Scene=ReturnType<typeof scene>;
function objectGroup(s:Scene,id='parent'):GroupObject{const group:GroupObject={...base(id,s.layer.id),type:'group',childIds:[s.object.id]};s.document.objects[id]=group;s.layer.objectIds=[id];return group;}
function layerGroup(s:Scene):GroupLayer{const group:GroupLayer={id:'layer-parent',revision:0,name:'Layer parent',createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,type:'group',visible:true,locked:false,opacity:1,blendMode:'normal',childIds:[s.layer.id]};s.document.layers[group.id]=group;s.layer.parentId=group.id;s.document.layerIds=s.document.layerIds.map(id=>id===s.layer.id?group.id:id);return group;}
type Route='move'|'scale'|'rotate';
interface LockReply{acquired:boolean;lockId?:string}
function editing(route:Route='move',timeMs?:number){
 const s=scene(),initialSelection=[s.object.id],listeners=new Set<()=>void>(),state:Record<string,any>={snapshot:{activeDocument:s.document},selectedTool:'select',selectedEntityIds:initialSelection,canvasAnimation:timeMs===undefined?undefined:{playing:false,illustrationTimeMs:timeMs},notify:vi.fn()};
 const publish=(change:Record<string,any>={})=>{Object.assign(state,change);for(const listener of [...listeners])listener();};
 state.setCanvasAnimation=vi.fn((value:any)=>publish({canvasAnimation:value}));
 const backend=vi.fn<(label:string,operations:CanvasOperation[],documentId?:string,revision?:number)=>Promise<boolean>>().mockResolvedValue(true);
 const acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<LockReply>>().mockResolvedValue({acquired:true,lockId:'owned-transform'});
 const release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined);
 const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:vi.fn(),getContext:()=>null};
 const mountedRef={current:true},gestureRef={current:undefined as any},owner={current:undefined as any},nudgePending={current:undefined},nudge=vi.fn<(label:string,operations:CanvasOperation[],confirmed:()=>void)=>Promise<boolean>>().mockResolvedValue(true);
 const handle=vi.fn(()=>route==='move'?undefined:route==='scale'?'south-east':'rotate'),hits=vi.fn(()=>route==='move'?[s.object]:[]);
 const setGesture=vi.fn((value:any)=>{gestureRef.current=typeof value==='function'?value(gestureRef.current):value;});
 const selected=vi.fn((id?:string)=>publish({selectedEntityIds:id?[id]:[]}));
 const context:Record<string,any>={document:s.document,selectedIds:initialSelection,nodeRenderTimeMs:timeMs,tool:'select',view:{scale:4},mountedRef,gestureRef,transformEditSourceRef:owner,canvasRef:{current:canvas},setGesture,selectedObjects:[s.object],selectionNudgePendingRef:nudgePending,textEditRef:{current:undefined},pathCommitPendingRef:{current:false},pathPointsRef:{current:[]},
  useCallback:(f:any)=>f,useEditorStore:{getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};}},
  applyToActiveDocument:backend,window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},toWorld:(event:any)=>event.point,hitTestAll:hits,hitSelectionHandle:handle,selectionWorldBounds,scaleSelection,rotateSelection,snapObjectTransform,structuredClone,createIllustrationSelectionEligibility,
  setSelectedId:selected,toggleSelectedId:vi.fn((id:string)=>publish({selectedEntityIds:state.selectedEntityIds.includes(id)?state.selectedEntityIds.filter((x:string)=>x!==id):[...state.selectedEntityIds,id]})),onPointerMove:vi.fn(),illustrationKeyframesForObject,nowIso,createId,generatedEntityName,HUMAN_ACTOR,animationTimeLabel,
  planIllustrationSelectionNudge,illustrationSelectionNudgeOffset:pixelSelectionNudgeOffset,nudgeSelection:nudge,setPathPoints:vi.fn(),setCanvasViewport:vi.fn(),pendingGesture:gestureRef,publishedViewport:{current:undefined}};
 context.apply=bind('apply',context);context.transformedGestureObjects=bind('transformedGestureObjects',context);
 if(finalSubject)for(const name of['retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])context[name]=bind(name,context);
 const down=bind('onPointerDown',context),finish=bind('finishGesture',context),cancel=bind('cancelGesture',context),key=bind('onCanvasNudgeKeyDownCapture',context);
 const point=(x:number,y:number)=>({x,y,pressure:0.5,time:0}),start=route==='move'?point(50,65):route==='scale'?point(60,70):point(50,53),end=route==='move'?point(62,82):route==='scale'?point(72,80):point(67,65);
 const event=(p=start,overrides:Record<string,unknown>={})=>({point:p,button:0,buttons:1,pointerId:7,target:canvas,currentTarget:canvas,defaultPrevented:false,altKey:false,ctrlKey:false,metaKey:false,shiftKey:false,...overrides});
 const drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
 const begin=()=>{down(event());if(gestureRef.current)gestureRef.current={...gestureRef.current,end};return gestureRef.current;};
 const startFinish=()=>{begin();return gestureRef.current?finish(event(end)):drain();};
 const refresh=()=>{context.selectedIds=state.selectedEntityIds;context.document=state.snapshot.activeDocument;context.nodeRenderTimeMs=state.canvasAnimation?.illustrationTimeMs;};
 const preview=(gesture:any)=>{const draw=vi.fn(),drawing={globalAlpha:1,setLineDash:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn()},values={...context,gesture,document:s.document,selectedObjects:[s.object],context:drawing,drawObject:draw,imageCacheRef:{current:new Map()}};
  expression('()=>'+previewBody,values)();return{draw,displayed:expression('()=>('+displayedExpression+')',values)()};};
 const unmount=()=>{if(!unmountBody)throw new Error('Missing actual cleanup');expression('()=>'+unmountBody,context)();};
 const arrow=()=>{const e:any={key:'ArrowRight',nativeEvent:{key:'ArrowRight',defaultPrevented:false,isComposing:false,altKey:false,ctrlKey:false,metaKey:false,shiftKey:false},target:canvas,currentTarget:canvas,defaultPrevented:false,preventDefault:vi.fn(),stopPropagation:vi.fn()};key(e);return e;};
 return{s,state,publish,listeners,backend,acquire,release,canvas,mountedRef,gestureRef,owner,nudgePending,nudge,handle,hits,selected,setGesture,context,down,finish,cancel,key,event,start,end,drain,begin,startFinish,refresh,preview,unmount,arrow};
}
const routes:Route[]=['move','scale','rotate'];

function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
type Editing=ReturnType<typeof editing>;
function expectReplacement(f:Editing,route:Route){
 const[label,operations,id,revision]=f.backend.mock.calls[0];expect(label).toBe(route==='move'?'Move object':route==='scale'?'Scale object':'Rotate object');expect(id).toBe(f.s.document.id);expect(revision).toBe(finalSubject?f.s.document.revision:undefined);expect(operations).toHaveLength(1);
 const op=operations[0];if(op.kind!=='illustration.object.replace')throw new Error('Expected replacement');expect(op.expectedRevision).toBe(0);
 if(route==='move'){expect(op.object.transform.x).toBe(52);expect(op.object.transform.y).toBe(77);}
 if(route==='scale'){expect(op.object.transform.scaleX).toBe(1.6);expect(op.object.transform.scaleY).toBe(2);expect(op.object.transform.x).toBe(40);expect(op.object.transform.y).toBe(60);}
 if(route==='rotate'){expect(op.object.transform.rotation).toBe(90);expect(op.object.transform.x).toBeCloseTo(55,10);expect(op.object.transform.y).toBeCloseTo(55,10);}
}
const lateChanges:Array<{name:string;change:(f:Editing)=>void;parentApplies:boolean}>=[
 {name:'document revision',change:f=>{f.s.document.revision++;f.publish();},parentApplies:true},
 {name:'object revision',change:f=>{f.s.object.revision++;f.publish();},parentApplies:true},
 {name:'equal IDs in a new selection array',change:f=>f.publish({selectedEntityIds:[f.s.object.id]}),parentApplies:true},
 {name:'a different selection',change:f=>f.publish({selectedEntityIds:[]}),parentApplies:true},
 {name:'hidden parent object',change:f=>{objectGroup(f.s).visible=false;f.publish();},parentApplies:true},
 {name:'locked parent object',change:f=>{objectGroup(f.s).locked=true;f.publish();},parentApplies:true},
 {name:'hidden vector layer',change:f=>{f.s.layer.visible=false;f.publish();},parentApplies:true},
 {name:'locked layer group',change:f=>{layerGroup(f.s).locked=true;f.publish();},parentApplies:true},
 {name:'detached object',change:f=>{f.s.layer.objectIds=[];f.publish();},parentApplies:true},
 {name:'removed object',change:f=>{delete f.s.document.objects[f.s.object.id];f.publish();},parentApplies:true},
 {name:'tool away and back',change:f=>{f.publish({selectedTool:'node'});f.publish({selectedTool:'select'});},parentApplies:true},
 {name:'document away and back',change:f=>{f.publish({snapshot:{activeDocument:createPixelDocument('sprite')}});f.publish({snapshot:{activeDocument:f.s.document}});},parentApplies:true},
 {name:'selection away and back to the identical reference',change:f=>{const ids=f.state.selectedEntityIds;f.publish({selectedEntityIds:[]});f.publish({selectedEntityIds:ids});},parentApplies:true},
 {name:'animation object away and back',change:f=>{const animation=f.state.canvasAnimation;f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});f.publish({canvasAnimation:animation});},parentApplies:true},
 {name:'tool remains changed',change:f=>f.publish({selectedTool:'node'}),parentApplies:false},
 {name:'document remains changed',change:f=>f.publish({snapshot:{activeDocument:createPixelDocument('sprite')}}),parentApplies:false},
];
const protectedStarts:Array<{name:string;change:(f:Editing)=>void}>=[
 {name:'hidden object parent',change:f=>{objectGroup(f.s).visible=false;}},
 {name:'locked object parent',change:f=>{objectGroup(f.s).locked=true;}},
 {name:'hidden layer parent',change:f=>{layerGroup(f.s).visible=false;}},
 {name:'locked layer parent',change:f=>{layerGroup(f.s).locked=true;}},
 {name:'hidden vector layer',change:f=>{f.s.layer.visible=false;}},
 {name:'locked vector layer',change:f=>{f.s.layer.locked=true;}},
 {name:'detached object',change:f=>{f.s.layer.objectIds=[];}},
 {name:'detached layer',change:f=>{f.s.document.layerIds=[];}},
];
describe('actual selection transform callbacks with controlled store, locks and backend',()=>{
 for(const route of routes){
  it(route+' keeps ordinary geometry, labels and one owned lock release',async()=>{
   const f=editing(route),before=JSON.stringify(f.s.document);await f.startFinish();expect(f.backend).toHaveBeenCalledOnce();expectReplacement(f,route);expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:f.s.document.id,objectIds:[f.s.object.id]});expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-transform');expect(JSON.stringify(f.s.document)).toBe(before);expect(f.listeners.size).toBe(0);
  });
  it('[change] '+route+' submits the captured document revision',async()=>{
   const f=editing(route);f.s.document.revision=12;await f.startFinish();expect(f.backend).toHaveBeenCalledOnce();expect(f.backend.mock.calls[0][3]).toBe(finalSubject?12:undefined);expect(f.release).toHaveBeenCalledOnce();
  });
  it(route+' records a keyframe at the admitted displayed time',async()=>{
   const f=editing(route,250),before=JSON.stringify(f.s.document);await f.startFinish();expect(f.backend).toHaveBeenCalledOnce();const[label,ops,id,revision]=f.backend.mock.calls[0];expect(label).toBe((route==='move'?'Move':route==='scale'?'Scale':'Rotate')+' object at 250 ms');expect(id).toBe(f.s.document.id);expect(revision).toBe(finalSubject?0:undefined);expect(ops).toHaveLength(1);const op=ops[0];if(op.kind!=='illustration.animation.keyframe.upsert')throw new Error('Expected keyframe');expect(op.keyframe.timeMs).toBe(250);expect(op.keyframe.objectId).toBe(f.s.object.id);expect(JSON.stringify(f.s.document)).toBe(before);expect(f.release).toHaveBeenCalledOnce();expect(f.listeners.size).toBe(0);
  });
  it(route+' pauses playback before binding its gesture',async()=>{
   const f=editing(route,250);f.publish({canvasAnimation:{playing:true,illustrationTimeMs:250}});await f.startFinish();expect(f.state.setCanvasAnimation).toHaveBeenCalledOnce();expect(f.state.canvasAnimation.playing).toBe(false);expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledOnce();
  });
  for(const change of lateChanges){
   const changed=change.parentApplies;
   it((changed?'[change] ':'')+route+' lock wait observes '+change.name,async()=>{
    const f=editing(route),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const result=f.startFinish();change.change(f);lock.resolve({acquired:true,lockId:'late-owned'});await result;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:Number(change.parentApplies));expect(f.release).toHaveBeenCalledExactlyOnceWith('late-owned');expect(f.listeners.size).toBe(0);
   });
  }
  it('[change] '+route+' refuses a scrub while waiting rather than retargeting a keyframe',async()=>{
   const f=editing(route,250),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const result=f.startFinish();f.publish({canvasAnimation:{playing:false,illustrationTimeMs:500}});lock.resolve({acquired:true,lockId:'scrub-lock'});await result;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);if(!finalSubject){const op=f.backend.mock.calls[0][1][0];if(op.kind!=='illustration.animation.keyframe.upsert')throw new Error('Expected legacy retarget');expect(op.keyframe.timeMs).toBe(500);}expect(f.release).toHaveBeenCalledExactlyOnceWith('scrub-lock');
  });
  it('[change] '+route+' cannot revive after an in-place time change is published and restored',async()=>{
   const f=editing(route,250),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const result=f.startFinish();f.state.canvasAnimation.illustrationTimeMs=500;f.publish();f.state.canvasAnimation.illustrationTimeMs=250;f.publish();lock.resolve({acquired:true,lockId:'cycled-time'});await result;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('cycled-time');
  });
  it('[change] '+route+' retires a held preview when the selection changes',async()=>{
   const f=editing(route);const gesture=f.begin();expect(gesture).toBeDefined();const before=f.preview(gesture);expect(before.draw).toHaveBeenCalledOnce();f.publish({selectedEntityIds:[]});await f.drain();const after=f.preview(gesture);expect(after.draw).toHaveBeenCalledTimes(finalSubject?0:1);expect(after.displayed[0].transform).toEqual(finalSubject?f.s.object.transform:before.displayed[0].transform);expect(f.backend).not.toHaveBeenCalled();if(finalSubject){expect(f.gestureRef.current).toBeUndefined();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-transform');expect(f.listeners.size).toBe(0);}
  });
  it('[change] '+route+' source retirement does not release a lock twice',async()=>{
   const f=editing(route),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const gesture=f.begin();f.publish({selectedEntityIds:[]});const cancelled=f.cancel();lock.resolve({acquired:true,lockId:'retired-held'});await cancelled;await f.drain();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('retired-held');if(finalSubject){expect(gesture.transformEditSource.retired).toBe(true);expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);}
  });
  it('[change] '+route+' cancellation also retires completion already waiting for its lock',async()=>{
   const f=editing(route),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const result=f.startFinish();await f.cancel();lock.resolve({acquired:true,lockId:'cancel-pending'});await result;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('cancel-pending');expect(f.listeners.size).toBe(0);
  });
  it(route+' cancellation releases an ordinary held gesture exactly once',async()=>{
   const f=editing(route);f.begin();await f.cancel();expect(f.gestureRef.current).toBeUndefined();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-transform');expect(f.listeners.size).toBe(0);
  });
  it(route+' unmount refuses a pending completion and releases its owned reply',async()=>{
   const f=editing(route),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const result=f.startFinish();f.unmount();lock.resolve({acquired:true,lockId:'unmounted-finish'});await result;expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('unmounted-finish');expect(f.listeners.size).toBe(0);
  });
  it(route+' unmount releases a held lock and closes its subscription',async()=>{
   const f=editing(route);f.begin();f.unmount();await f.drain();expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-transform');expect(f.listeners.size).toBe(0);
  });
  it('[change] '+route+' old completion cannot submit or retire a successor gesture',async()=>{
   const f=editing(route),first=deferred<LockReply>(),second=deferred<LockReply>();f.acquire.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);const old=f.startFinish();f.refresh();const next=f.begin(),nextSource=f.owner.current;first.resolve({acquired:true,lockId:'old-lock'});await old;expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.gestureRef.current).toBe(next);if(finalSubject){expect(f.owner.current).toBe(nextSource);expect(nextSource.retired).toBe(false);expect(f.listeners.size).toBe(1);}const done=f.finish(f.event(f.end));second.resolve({acquired:true,lockId:'next-lock'});await done;expect(f.backend).toHaveBeenCalledTimes(finalSubject?1:2);expect(f.release.mock.calls.map(c=>c[0])).toEqual(['old-lock','next-lock']);expect(f.listeners.size).toBe(0);
  });
  it('[change] '+route+' admitted arrow nudge supersedes a completion waiting for a lock',async()=>{
   const f=editing(route),lock=deferred<LockReply>();f.acquire.mockReturnValueOnce(lock.promise);const result=f.startFinish();f.refresh();const event=f.arrow();expect(event.preventDefault).toHaveBeenCalledOnce();expect(f.nudge).toHaveBeenCalledOnce();lock.resolve({acquired:true,lockId:'nudge-superseded'});await result;await f.drain();expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('nudge-superseded');expect(f.listeners.size).toBe(0);
  });
  it(route+' held pointer gesture keeps an arrow from starting a second edit',async()=>{
   const f=editing(route);f.begin();f.refresh();const event=f.arrow();expect(event.preventDefault).toHaveBeenCalledOnce();expect(f.nudge).not.toHaveBeenCalled();await f.finish(f.event(f.end));expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledOnce();
  });
  it(route+' preserves a rejected lock without a backend attempt',async()=>{
   const f=editing(route);f.acquire.mockResolvedValueOnce({acquired:false});await f.startFinish();expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
  });
  it(route+' closes its source on a lock acquisition error',async()=>{
   const f=editing(route),error=new Error('acquire failure');f.acquire.mockRejectedValueOnce(error);await expect(f.startFinish()).rejects.toBe(error);expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
  });
  it(route+' releases its lock if apply rejects',async()=>{
   const f=editing(route),error=new Error('apply failure');f.backend.mockRejectedValueOnce(error);await expect(f.startFinish()).rejects.toBe(error);expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-transform');expect(f.listeners.size).toBe(0);
  });
  it(route+' closes its source even if release rejects',async()=>{
   const f=editing(route),error=new Error('release failure');f.release.mockRejectedValueOnce(error);await expect(f.startFinish()).rejects.toBe(error);expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-transform');expect(f.listeners.size).toBe(0);
  });
  for(const protection of protectedStarts)if(route!=='move'){
   it('[change] '+route+' handle refuses '+protection.name+' before locking',async()=>{
    const f=editing(route);protection.change(f);await f.startFinish();expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.listeners.size).toBe(0);
   });
  }
 }
 it('stationary move remains a no-op while releasing its lock',async()=>{
  const f=editing();f.begin();f.gestureRef.current.end=f.gestureRef.current.start;await f.finish(f.event(f.start));expect(f.backend).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-transform');expect(f.listeners.size).toBe(0);
 });
 it('[change] stale displayed animation time refuses before acquiring a transform lock',async()=>{
  const f=editing();f.publish({canvasAnimation:{playing:false,illustrationTimeMs:250}});await f.startFinish();expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);
 });
 it('default-prevented pointer down leaves selection and lock ownership untouched',()=>{
  const f=editing();f.down(f.event(f.start,{defaultPrevented:true}));expect(f.acquire).not.toHaveBeenCalled();expect(f.selected).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
 it('pointer down from a disconnected canvas has no transform effects',()=>{
  const f=editing();f.canvas.isConnected=false;f.down(f.event());expect(f.acquire).not.toHaveBeenCalled();expect(f.selected).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
 });
});
