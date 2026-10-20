import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { DOMMatrix, DOMPoint, Path2D, createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasTransactionSchema, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, generatedEntityName, generatedTransactionLabel, illustrationAtTime, illustrationKeyframesForObject, illustrationObjectAtTime, migrateDocument, normalizeIllustrationObjectForReplacement, nowIso, type CanvasOperation, type GroupObject, type IllustrationDocument, type IllustrationObject, type ShapeObject, type VectorLayer } from '@aidraw/core';
import { createGroupedIllustrationTransformPlan, groupedIllustrationSelectionBounds, illustrationSelectionUsesGroups, illustrationSelectionOwnsObject, transformGroupedIllustrationSelection } from '../../src/renderer/canvas/illustration-group-transform';
import { hitTestAll } from '../../src/renderer/canvas/illustration-hit-test';
import { approximateLocalObjectBounds, illustrationGroupRequiresIsolation, illustrationObjectHasTransform } from '../../src/common/illustration-geometry';
import { selectionWorldBounds, scaleSelection, rotateSelection, type WorldBounds } from '../../src/common/selection-transform';
import { snapObjectTransform } from '../../src/common/snapping';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { animationTimeLabel } from '../../src/common/animation-time-label';

const subject=process.env.AIDRAW_GROUP_TRANSFORM_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted grouped transform subject is required.');
const finalSubject=subject==='final',timestamp='2026-10-20T00:00:00.000Z';
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();let previewSource='',controlsSource='';
function locate(node:ts.Node){
 if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.initializer)expressions.set(node.name.text,node.initializer.getText(tree));
 if(ts.isFunctionDeclaration(node)&&node.name)expressions.set(node.name.text,node.getText(tree));
 if(ts.isIfStatement(node)&&node.expression.getText(tree)==="tool === 'select'"&&node.thenStatement.getText(tree).includes('drawSelectionControls'))controlsSource=node.getText(tree);
 if(ts.isIfStatement(node)&&node.expression.getText(tree)==="gesture.kind === 'move' || gesture.kind === 'scale' || gesture.kind === 'rotate'"&&node.thenStatement.getText(tree).includes('context.globalAlpha = 0.72'))previewSource=node.getText(tree);
 ts.forEachChild(node,locate);
}
locate(tree);if(!previewSource||!controlsSource)throw new Error('Missing actual grouped preview/control branch');
const storeSource=readFileSync(new URL('../../src/renderer/store.ts',import.meta.url),'utf8'),storeTree=ts.createSourceFile('store.ts',storeSource,99,true,ts.ScriptKind.TS),setters=new Map<string,string>();
function locateStore(node:ts.Node){if(ts.isPropertyAssignment(node)&&ts.isIdentifier(node.name)&&['apply','setSelectedEntity','setSelectedEntities','toggleSelectedEntity'].includes(node.name.text))setters.set(node.name.text,node.initializer.getText(storeTree));ts.forEachChild(node,locateStore);}locateStore(storeTree);
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
function bind(name:string,context:Record<string,any>){const value=expressions.get(name);if(!value)throw new Error('Missing actual source '+name);return expression(value,context);}
function setter(name:string,context:Record<string,any>){const value=setters.get(name);if(!value)throw new Error('Missing actual store source '+name);return expression(value,context);}
const actualTransform=bind('applyObjectTransform',{});
beforeEach(()=>{vi.stubGlobal('DOMMatrix',DOMMatrix);vi.stubGlobal('DOMPoint',DOMPoint);vi.stubGlobal('Path2D',Path2D);});
afterEach(()=>vi.unstubAllGlobals());
type Route='move'|'scale'|'rotate';
type Choice='child'|'group'|'parent and child'|'mixed'|'root'|'two roots';
function scene(animated=false,variant='nested',hold=false){
 const document=createIllustrationDocument('Grouped transform'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');document.artboard.width=640;document.artboard.height=480;document.guides=[];document.snapSettings.tolerance=0;
 const base={createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal' as const};
 const shape=(id:string,x:number,y:number,revision:number):ShapeObject=>({...base,id,revision,name:id,type:'shape',shape:'rectangle',width:40,height:24,cornerRadius:0,transform:{...IDENTITY_TRANSFORM,x,y,rotation:13,scaleX:1.1,scaleY:0.9,skewX:4,skewY:-2},fill:{kind:'solid',color:'#123456'},stroke:{paint:{kind:'none'},width:0,opacity:1,lineCap:'round',lineJoin:'round',dash:[]}});
 const child=shape('child',20,30,2),sibling=shape('sibling',85,25,3),root=shape('root-shape',450,260,1),other=shape('other-root',500,330,4);
 const inner:GroupObject={...base,id:'inner',revision:7,name:'Inner group',type:'group',childIds:[child.id,sibling.id],transform:{...IDENTITY_TRANSFORM,x:30,y:15,rotation:-27,scaleX:0.8,scaleY:1.2,skewX:-7,skewY:4}};
 const outer:GroupObject={...base,id:'outer',revision:9,name:'Outer group',type:'group',childIds:[inner.id],transform:{...IDENTITY_TRANSFORM,x:220,y:140,rotation:24,scaleX:1.5,scaleY:0.8,skewX:8,skewY:-3}};
 if(variant==='mirror'){outer.transform.scaleX=-1.25;outer.transform.x=400;inner.transform.scaleY=-0.9;}
 if(variant==='one parent'){outer.transform={...IDENTITY_TRANSFORM};}
 document.objects=Object.fromEntries([child,sibling,inner,outer,root,other].map(object=>[object.id,object]));layer.objectIds=[outer.id,root.id,other.id];document.animation.durationMs=1000;
 if(animated)for(const object of[outer,inner,child])for(const timeMs of[0,1000]){const id='key-'+object.id+'-'+timeMs;document.animation.keyframeIds.push(id);document.animation.keyframes[id]={id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,objectId:object.id,timeMs,transform:{...object.transform,x:object.transform.x+(timeMs===0?10:35),y:object.transform.y+(timeMs===0?-5:20),rotation:object.transform.rotation+(timeMs===0?8:-12)},visible:true,opacity:1,easing:hold?'hold':'linear'};}
 return{document,layer,child,sibling,inner,outer,root,other};
}
function idsFor(s:ReturnType<typeof scene>,choice:Choice){return choice==='child'?[s.child.id]:choice==='group'?[s.inner.id]:choice==='parent and child'?[s.child.id,s.inner.id]:choice==='mixed'?[s.root.id,s.child.id]:choice==='two roots'?[s.root.id,s.other.id]:[s.root.id];}
function leafIds(s:ReturnType<typeof scene>,choice:Choice){return choice==='group'||choice==='parent and child'?[s.child.id,s.sibling.id]:choice==='mixed'?[s.root.id,s.child.id]:choice==='two roots'?[s.root.id,s.other.id]:choice==='root'?[s.root.id]:[s.child.id];}
function nativeWorld(document:IllustrationDocument,id:string,timeMs?:number,outer?:(context:CanvasRenderingContext2D)=>void){
 const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;if(outer)outer(context);
 const parents=new Map<string,IllustrationObject>();for(const object of Object.values(document.objects))if(object.type==='group')for(const child of object.childIds)parents.set(child,object);
 const chain:IllustrationObject[]=[],seen=new Set<string>();let object=document.objects[id];while(object&&!seen.has(object.id)){seen.add(object.id);chain.unshift(object);object=parents.get(object.id)!;}
 for(const value of chain)actualTransform(context,timeMs===undefined?value:illustrationObjectAtTime(document,value,timeMs));const m=context.getTransform();return[m.a,m.b,m.c,m.d,m.e,m.f];
}
function nativeBounds(document:IllustrationDocument,ids:string[],timeMs?:number):WorldBounds{
 const points=ids.flatMap(id=>{const object=document.objects[id],b=approximateLocalObjectBounds(object),m=nativeWorld(document,id,timeMs);return[[b.x,b.y],[b.x+b.width,b.y],[b.x+b.width,b.y+b.height],[b.x,b.y+b.height]].map(([x,y])=>({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]}));});
 const x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));return{x,y,width:Math.max(...points.map(p=>p.x))-x,height:Math.max(...points.map(p=>p.y))-y};
}
function nativeOuter(route:Route,bounds:WorldBounds,delta={x:17,y:-11},uniform=false){
 if(route==='move')return(context:CanvasRenderingContext2D)=>context.translate(delta.x,delta.y);
 if(route==='scale')return(context:CanvasRenderingContext2D)=>{context.translate(bounds.x,bounds.y);context.scale(1.4,uniform?1.4:0.75);context.translate(-bounds.x,-bounds.y);};
 return(context:CanvasRenderingContext2D)=>{const x=bounds.x+bounds.width/2,y=bounds.y+bounds.height/2;context.translate(x,y);context.rotate((uniform?30:28)*Math.PI/180);context.translate(-x,-y);};
}
function expectMatrix(actual:number[],expected:number[]){expect(actual).toHaveLength(6);for(let i=0;i<6;i++)expect(actual[i]).toBeCloseTo(expected[i],3);}
function matrixMatches(actual:number[]|undefined,expected:number[]){return Boolean(actual&&actual.every((value,index)=>Math.abs(value-expected[index])<0.002));}

function editing(route:Route='move',choice:Choice='child',timeMs?:number,variant='nested',uniform=false,hold=false){
 const s=scene(timeMs!==undefined,variant,hold),initialSelection=idsFor(s,choice),affected=leafIds(s,choice),bounds=nativeBounds(s.document,affected,timeMs),listeners=new Set<()=>void>();
 const state:Record<string,any>={snapshot:{activeDocument:s.document},selectedTool:'select',selectedEntityIds:[],canvasAnimation:timeMs===undefined?undefined:{playing:false,illustrationTimeMs:timeMs},notify:vi.fn()};
 const publish=(change:Record<string,any>={})=>{Object.assign(state,change);for(const listener of[...listeners])listener();},set=(change:Record<string,any>|((state:Record<string,any>)=>Record<string,any>))=>publish(typeof change==='function'?change(state):change);
 state.setCanvasAnimation=vi.fn((value:any)=>publish({canvasAnimation:value}));
 const actualMultiple=setter('setSelectedEntities',{set}),actualSingle=setter('setSelectedEntity',{set}),actualToggle=setter('toggleSelectedEntity',{set,get:()=>state});actualMultiple(initialSelection);
 const storeHost={getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>listeners.delete(listener);}};
 let result:ReturnType<typeof applyTransaction>|undefined,transaction:ReturnType<typeof CanvasTransactionSchema.parse>|undefined;
 const ipc=vi.fn(async(input:unknown)=>{transaction=CanvasTransactionSchema.parse(input);result=applyTransaction(s.document,transaction);return{status:'committed'};});
 const acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<{acquired:boolean;lockId?:string}>>().mockResolvedValue({acquired:true,lockId:'group-lock'}),release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined);
 const api={applyTransaction:ipc,acquireHumanLock:acquire,releaseHumanLock:release};
 const actualApply=setter('apply',{get:()=>state,useEditorStore:storeHost,window:{aidraw:api},normalizeIllustrationObjectForReplacement,createId,HUMAN_ACTOR,generatedTransactionLabel,nowIso});
 const backend=vi.fn<(label:string,operations:CanvasOperation[],documentId?:string,revision?:number)=>Promise<boolean>>((...args)=>actualApply(...args));
 const selected=vi.fn((id?:string)=>actualSingle(id)),toggle=vi.fn((id:string)=>actualToggle(id));
 const hitContext=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;
 const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:vi.fn(),getContext:()=>hitContext},mountedRef={current:true},gestureRef={current:undefined as any},owner={current:undefined as any};
 const setGesture=vi.fn((value:any)=>{gestureRef.current=typeof value==='function'?value(gestureRef.current):value;}),handle=vi.fn(()=>route==='scale'?'south-east':route==='rotate'?'rotate':undefined),hits=vi.fn(hitTestAll);
 const displayed=timeMs===undefined?s.document:illustrationAtTime(s.document,timeMs);
 const context:Record<string,any>={document:displayed,selectedIds:initialSelection,nodeRenderTimeMs:timeMs,tool:'select',view:{scale:1},mountedRef,gestureRef,transformEditSourceRef:owner,canvasRef:{current:canvas},setGesture,selectionNudgePendingRef:{current:undefined},textEditRef:{current:undefined},pathCommitPendingRef:{current:false},pathPointsRef:{current:[]},useCallback:(value:any)=>value,useEditorStore:storeHost,applyToActiveDocument:backend,window:{aidraw:api},toWorld:(event:any)=>event.point,hitTestAll:hits,hitSelectionHandle:handle,selectionWorldBounds,scaleSelection,rotateSelection,snapObjectTransform,structuredClone,createIllustrationSelectionEligibility,createGroupedIllustrationTransformPlan,groupedIllustrationSelectionBounds,illustrationSelectionUsesGroups,illustrationSelectionOwnsObject,transformGroupedIllustrationSelection,setSelectedId:selected,toggleSelectedId:toggle,onPointerMove:vi.fn(),illustrationKeyframesForObject,nowIso,createId,generatedEntityName,HUMAN_ACTOR,animationTimeLabel,setPathPoints:vi.fn(),setCanvasViewport:vi.fn(),pendingGesture:gestureRef,publishedViewport:{current:undefined}};
 for(const name of['apply','groupedGestureResult','transformedGestureObjects','retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])if(expressions.has(name))context[name]=bind(name,context);
 const down=bind('onPointerDown',context),finish=bind('finishGesture',context),cancel=bind('cancelGesture',context),outer=nativeOuter(route,bounds,undefined,uniform),first=affected[0],point=nativeWorld(s.document,first,timeMs),local=approximateLocalObjectBounds(s.document.objects[first]),center={x:point[0]*(local.x+local.width/2)+point[2]*(local.y+local.height/2)+point[4],y:point[1]*(local.x+local.width/2)+point[3]*(local.y+local.height/2)+point[5]};
 let start={...center,pressure:0.5},end={x:center.x+17,y:center.y-11,pressure:0.5};
 if(route==='scale'){start={x:bounds.x+bounds.width,y:bounds.y+bounds.height,pressure:0.5};end={x:bounds.x+bounds.width*1.4,y:bounds.y+bounds.height*0.75,pressure:0.5};}
 if(route==='rotate'){const x=bounds.x+bounds.width/2,y=bounds.y+bounds.height/2,r=bounds.height/2+28;start={x,y:y-r,pressure:0.5};end={x:x+Math.sin(28*Math.PI/180)*r,y:y-Math.cos(28*Math.PI/180)*r,pressure:0.5};}
 const event=(point=start,overrides:Record<string,unknown>={})=>({point,button:0,buttons:1,pointerId:7,target:canvas,currentTarget:canvas,defaultPrevented:false,altKey:false,ctrlKey:false,metaKey:false,shiftKey:uniform,...overrides});
 const begin=(overrides:Record<string,unknown>={})=>{down(event(start,overrides));if(gestureRef.current)gestureRef.current={...gestureRef.current,end};return gestureRef.current;};
 return{s,state,publish,listeners,actualMultiple,initialSelection,affected,bounds,displayed,context,canvas,mountedRef,gestureRef,owner,selected,toggle,setGesture,handle,hits,backend,ipc,acquire,release,down,finish,cancel,event,start,end,outer,begin,route,choice,timeMs,uniform,get result(){return result;},get transaction(){return transaction;}};
}
type Editing=ReturnType<typeof editing>;
function semanticFrames(document:IllustrationDocument,id:string){return illustrationKeyframesForObject(document,id).map(({id,timeMs,transform,opacity,visible,easing})=>({id,timeMs,transform,opacity,visible,easing}));}
function expectSettled(f:Editing){expect(f.release).toHaveBeenCalledExactlyOnceWith('group-lock');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);}
function assertUndo(f:Editing){
 const result=f.result;if(!result)throw new Error('Expected committed core result');if(result.document.kind!=='illustration')throw new Error('Expected illustration commit');migrateDocument(structuredClone(result.document));
 const undone=applyTransaction(result.document,CanvasTransactionSchema.parse(result.inverse)).document;migrateDocument(structuredClone(undone));if(undone.kind!=='illustration')throw new Error('Expected illustration Undo');
 for(const object of Object.values(f.s.document.objects)){expect(undone.objects[object.id].transform).toEqual(object.transform);expect(semanticFrames(undone,object.id)).toEqual(semanticFrames(f.s.document,object.id));}
 return result.document;
}

function painting(f:Editing,document=f.context.document as IllustrationDocument,referenceOnly?:ReadonlySet<string>){
 const canvas=createCanvas(document.artboard.width,document.artboard.height),drawing=canvas.getContext('2d') as unknown as CanvasRenderingContext2D,matrices:{id:string;matrix:number[]}[]=[],controls=vi.fn();
 const displayed=referenceOnly?structuredClone(document):document;
 if(referenceOnly)for(const object of Object.values(displayed.objects))if(!referenceOnly.has(object.id))object.visible=false;
 const context:Record<string,any>={...f.context,document:displayed,selectedIds:f.state.selectedEntityIds,gesture:f.gestureRef.current,context:drawing,replayMasks:{objectIds:new Set<string>(),strokeIds:new Set<string>()},objectChildren:new Set(Object.values(displayed.objects).flatMap(object=>object.type==='group'?object.childIds:[])),surface:()=>createCanvas(displayed.artboard.width,displayed.artboard.height),illustrationObjectHasTransform,illustrationGroupRequiresIsolation,applyObjectTransform:actualTransform,objectFilter:()=> 'none',adjustmentFilter:()=> 'none',transformedObjectPath:()=>undefined,imageCacheRef:{current:new Map()},paintPreviews:new Map(),paintTileCachePlan:()=>undefined,renderRasterStroke:vi.fn(),Path2D,drawSelectionControls:controls,window:{...f.context.window,document:{createElement:()=>createCanvas(displayed.artboard.width,displayed.artboard.height)}}};
 context.drawObject=(target:CanvasRenderingContext2D,object:IllustrationObject)=>{
  if(object.type==='group')return;
  target.save();actualTransform(target,object);const m=target.getTransform();matrices.push({id:object.id,matrix:[m.a,m.b,m.c,m.d,m.e,m.f]});
  const bounds=approximateLocalObjectBounds(object);target.fillStyle='#123456';target.fillRect(bounds.x,bounds.y,bounds.width,bounds.height);target.restore();
 };
 for(const name of['drawObjectEntry','drawLayer'])context[name]=bind(name,context);
 if(referenceOnly){drawing.globalAlpha=0.72;expression('()=>{for(const layerId of document.layerIds)drawLayer(layerId);}',context)();}
 else expression('()=>{let groupedTransformPreview;context.save();if(gesture){'+previewSource+'}context.restore();'+controlsSource+'}',context)();
 return{canvas,matrices,controls,pixels:new Uint8Array(drawing.getImageData(0,0,canvas.width,canvas.height).data)};
}
function pixelDifferences(a:Uint8Array,b:Uint8Array){expect(a.length).toBe(b.length);let differences=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i])differences++;return differences;}
function expectedSelectionWorld(f:Editing,id:string){return nativeWorld(f.s.document,id,f.timeMs,f.outer);}
function committedWorldsMatch(f:Editing,document:IllustrationDocument){return f.affected.every(id=>matrixMatches(nativeWorld(document,id,f.timeMs),expectedSelectionWorld(f,id)));}
function canonicalOperations(f:Editing){const transaction=f.transaction;if(!transaction)throw new Error('Expected store/IPC transaction');expect(f.ipc).toHaveBeenCalledOnce();expect(transaction.documentId).toBe(f.s.document.id);expect(transaction.expectedDocumentRevision).toBe(f.s.document.revision);return transaction.operations;}
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return{promise,resolve};}

describe('grouped Select gestures use one composed world result',()=>{
 for(const variant of['nested','mirror','one parent'])for(const route of['move','scale','rotate'] as const)for(const time of[undefined,0,500])it('[change] '+route+'s a child in '+variant+' at '+String(time),async()=>{
  const f=editing(route,'child',time,variant),before=JSON.stringify(f.s.document),gesture=f.begin();expect(gesture?.kind).toBe(route);
  const preview=painting(f);await f.finish(f.event(f.end));const document=assertUndo(f);expect(committedWorldsMatch(f,document)).toBe(finalSubject);
  if(finalSubject){for(const id of f.affected)expectMatrix(preview.matrices.find(row=>row.id===id)!.matrix,nativeWorld(document,id,time));const controls=preview.controls.mock.calls[0]?.[1];expect(controls).toBeDefined();const expected=nativeBounds(document,f.affected,time);for(const key of['x','y','width','height'] as const)expect(controls[key]).toBeCloseTo(expected[key],3);}
  canonicalOperations(f);expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const choice of['group','parent and child','mixed'] as const)for(const route of['move','scale','rotate'] as const)for(const time of[undefined,500])it('[change] '+route+' owns '+choice+' at '+String(time),async()=>{
  const f=editing(route,choice,time),before=JSON.stringify(f.s.document);f.begin();const preview=painting(f);await f.finish(f.event(f.end));const document=assertUndo(f),operations=canonicalOperations(f);
  expect(committedWorldsMatch(f,document)).toBe(finalSubject);
  if(finalSubject){
   const targets=choice==='mixed'?[f.s.root.id,f.s.child.id]:[f.s.inner.id];expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:f.s.document.id,objectIds:targets});
   expect(operations.map(op=>op.kind==='illustration.object.replace'?op.object.id:op.kind==='illustration.animation.keyframe.upsert'?op.keyframe.objectId:undefined)).toEqual(targets);
   expect(f.state.selectedEntityIds).toEqual(f.initialSelection);expect(f.state.selectedEntityIds).toBe(f.initialSelection);
   for(const op of operations)if(op.kind==='illustration.object.replace')expect(op.expectedRevision).toBe(f.s.document.objects[op.object.id].revision);
   for(const id of f.affected)expectMatrix(preview.matrices.find(row=>row.id===id)!.matrix,nativeWorld(document,id,time));
  }
  expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const route of['scale','rotate'] as const)it('[change] constrained grouped '+route+' preserves the world anchor',async()=>{
  const f=editing(route,'group',500,'mirror',true);f.begin();const preview=painting(f);await f.finish(f.event(f.end));const document=assertUndo(f);expect(committedWorldsMatch(f,document)).toBe(finalSubject);if(finalSubject)for(const id of f.affected)expectMatrix(preview.matrices.find(row=>row.id===id)!.matrix,nativeWorld(document,id,500));expectSettled(f);
 });
 for(const route of['move','scale','rotate'] as const)for(const time of[undefined,0,500,499.25,499.75])it('retains ordinary root '+route+' at '+String(time),async()=>{
  const f=editing(route,'root',time),before=JSON.stringify(f.s.document);f.begin();const preview=painting(f);await f.finish(f.event(f.end));const document=assertUndo(f),operations=canonicalOperations(f);expect(operations).toHaveLength(1);
  const op=operations[0],transform=op.kind==='illustration.object.replace'?op.object.transform:op.kind==='illustration.animation.keyframe.upsert'?op.keyframe.transform:undefined;expect(transform).toBeDefined();
  if(route==='move'){expect(transform!.x).toBeCloseTo(f.s.root.transform.x+17,6);expect(transform!.y).toBeCloseTo(f.s.root.transform.y-11,6);}
  if(route==='scale'){expect(transform!.rotation).toBe(f.s.root.transform.rotation);expect(transform!.skewX).toBe(f.s.root.transform.skewX);expect(transform!.skewY).toBe(f.s.root.transform.skewY);expect(transform!.scaleX).toBeCloseTo(f.s.root.transform.scaleX*1.4,3);expect(transform!.scaleY).toBeCloseTo(f.s.root.transform.scaleY*0.75,3);}
  if(time!==undefined){expect(op.kind).toBe('illustration.animation.keyframe.upsert');if(op.kind==='illustration.animation.keyframe.upsert')expect(op.keyframe.timeMs).toBe(Math.round(time));expect(f.state.canvasAnimation.illustrationTimeMs).toBe(time);}
  expectMatrix(preview.matrices.find(row=>row.id===f.s.root.id)!.matrix,nativeWorld(document,f.s.root.id,time));expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const route of['move','scale','rotate'] as const)for(const time of[499.25,499.75])it('[change] refuses fractional grouped '+route+' at '+time+' before ownership or mutation',async()=>{
  const f=editing(route,'group',time,'nested',false,true),before=JSON.stringify(f.s.document),selection=f.state.selectedEntityIds,animation=f.state.canvasAnimation;const gesture=f.begin();
  if(finalSubject){expect(gesture).toBeUndefined();expect(f.setGesture).not.toHaveBeenCalled();expect(f.acquire).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();expect(f.state.notify).toHaveBeenCalledExactlyOnceWith('Grouped transforms require a whole-millisecond timeline position.','warning');expect(f.state.selectedEntityIds).toBe(selection);expect(f.state.canvasAnimation).toBe(animation);expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);}
  else{expect(gesture).toBeDefined();await f.cancel();expect(f.release).toHaveBeenCalledOnce();}
  expect(f.ipc).not.toHaveBeenCalled();expect(JSON.stringify(f.s.document)).toBe(before);
 });
});

describe('grouped world snapping and preview composition',()=>{
 for(const kind of['guide','object','grid','pixel'] as const)for(const time of[undefined,500])it('[change] snaps grouped geometry to '+kind+' in canvas coordinates at '+String(time),async()=>{
  const f=editing('move','child',time),b=f.bounds;
  f.s.document.snapSettings={...f.s.document.snapSettings,artboard:false,objects:kind==='object',guides:kind==='guide',grid:kind==='grid',pixel:kind==='pixel',gridSize:16,tolerance:kind==='pixel'?1:kind==='grid'?8:3};
  const x=b.x+b.width+19,y=b.y-12;
  if(kind==='guide')f.s.document.guides=[{id:'guide-x',orientation:'vertical',position:x,color:'#abcdef',locked:false},{id:'guide-y',orientation:'horizontal',position:y,color:'#abcdef',locked:false}];
  if(kind==='object')f.s.root.transform={...IDENTITY_TRANSFORM,x,y:400};
  f.context.document=time===undefined?f.s.document:illustrationAtTime(f.s.document,time);
  const before=JSON.stringify(f.s.document);f.begin();const preview=painting(f);await f.finish(f.event(f.end));const document=assertUndo(f),bounds=nativeBounds(document,[f.s.child.id],time);
  let snapped:boolean;
  if(kind==='guide')snapped=Math.abs(bounds.x+bounds.width-x)<0.002&&Math.abs(bounds.y-y)<0.002;
  else if(kind==='object')snapped=Math.abs(bounds.x+bounds.width-x)<0.002;
  else{const size=kind==='grid'?16:1,xs=[bounds.x,bounds.x+bounds.width/2,bounds.x+bounds.width],ys=[bounds.y,bounds.y+bounds.height/2,bounds.y+bounds.height];snapped=xs.some(value=>Math.abs(value-Math.round(value/size)*size)<0.002)&&ys.some(value=>Math.abs(value-Math.round(value/size)*size)<0.002);}
  expect(snapped).toBe(finalSubject);if(finalSubject)expectMatrix(preview.matrices.find(row=>row.id===f.s.child.id)!.matrix,nativeWorld(document,f.s.child.id,time));
  canonicalOperations(f);expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const choice of['child','group'] as const)for(const time of[undefined,500])it('[change] previews '+choice+' through isolated ancestors at '+String(time),async()=>{
  const f=editing('move',choice,time);f.s.outer.opacity=0.6;f.s.inner.opacity=0.5;f.s.layer.opacity=0.7;
  for(const key of Object.values(f.s.document.animation.keyframes)){if(key.objectId===f.s.outer.id)key.opacity=0.6;if(key.objectId===f.s.inner.id)key.opacity=0.5;}
  f.context.document=time===undefined?f.s.document:illustrationAtTime(f.s.document,time);const before=JSON.stringify(f.s.document),objects=idsFor(f.s,choice).map(id=>f.s.document.objects[id]),plan=createGroupedIllustrationTransformPlan(f.s.document,objects,time);if(!plan)throw new Error('Expected reference group plan');
  f.begin();const preview=painting(f);await f.finish(f.event(f.end));const document=assertUndo(f),displayed=time===undefined?document:illustrationAtTime(document,time),reference=painting(f,displayed,plan.previewIds);
  expect(pixelDifferences(preview.pixels,reference.pixels)===0).toBe(finalSubject);expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
});
describe('grouped transform refusal and lifetime',()=>{
 for(const route of['move','scale','rotate'] as const)it('[change] refuses '+route+' under a singular parent before locking',async()=>{
  const f=editing(route,'child');f.s.outer.transform={...IDENTITY_TRANSFORM,x:220,y:140,rotation:24,scaleX:0};
  const m=nativeWorld(f.s.document,f.s.child.id),b=approximateLocalObjectBounds(f.s.child),x=b.x+b.width/2,y=b.y+b.height/2;
  f.start.x=m[0]*x+m[2]*y+m[4];f.start.y=m[1]*x+m[3]*y+m[5];f.end.x=f.start.x+17;f.end.y=f.start.y-11;
  const before=JSON.stringify(f.s.document),gesture=f.begin();
  if(finalSubject){expect(gesture).toBeUndefined();expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);}
  else{expect(gesture).toBeDefined();await f.cancel();expect(f.release).toHaveBeenCalledOnce();}
  expect(f.ipc).not.toHaveBeenCalled();expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('[change] refuses an out-of-range grouped endpoint and releases its acquired lock',async()=>{
  const f=editing('move','child'),before=JSON.stringify(f.s.document);f.end.x=100000000;f.begin();
  if(finalSubject){await f.finish(f.event(f.end));expect(f.backend).not.toHaveBeenCalled();expect(f.state.notify).toHaveBeenCalledExactlyOnceWith('This selection cannot be transformed safely.','warning');}
  else{await expect(f.finish(f.event(f.end))).rejects.toThrow();expect(f.backend).toHaveBeenCalledOnce();}
  expect(f.ipc).not.toHaveBeenCalled();expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('reads a frozen canonical source without mutation',async()=>{
  const f=editing('rotate','parent and child',500),before=JSON.stringify(f.s.document);
  const freeze=(value:unknown)=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){for(const entry of Object.values(value))freeze(entry);Object.freeze(value);}};freeze(f.s.document);
  f.begin();await f.finish(f.event(f.end));assertUndo(f);expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const cleanup of['cancel','stationary finish'] as const)it('settles grouped '+cleanup+' without a transaction',async()=>{
  const f=editing('move','group'),before=JSON.stringify(f.s.document);f.begin();if(cleanup==='cancel')await f.cancel();else{f.gestureRef.current.end=f.start;await f.finish(f.event(f.start));}
  expect(f.backend).not.toHaveBeenCalled();expect(f.ipc).not.toHaveBeenCalled();expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 const retire:{name:string;change:(f:Editing)=>void}[]=[
  {name:'selection-array replacement',change:f=>f.actualMultiple([...f.state.selectedEntityIds])},
  {name:'document revision',change:f=>{f.s.document.revision++;f.publish();}},
  {name:'captured target revision',change:f=>{f.s.document.objects[f.owner.current.targets[0].id].revision++;f.publish();}},
  {name:'animation reference',change:f=>f.publish({canvasAnimation:{...f.state.canvasAnimation}})},
  {name:'disconnected canvas',change:f=>{f.canvas.isConnected=false;f.publish();}},
 ];
 for(const spec of retire)it(spec.name+' retires the cached grouped plan',async()=>{
  const f=editing('move','group',500),lock=deferred<{acquired:boolean;lockId?:string}>();f.acquire.mockReturnValue(lock.promise);f.begin();const pending=f.finish(f.event(f.end));spec.change(f);const before=JSON.stringify(f.s.document);lock.resolve({acquired:true,lockId:'group-lock'});await pending;
  expect(f.backend).not.toHaveBeenCalled();expect(f.ipc).not.toHaveBeenCalled();expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('releases no foreign lock after refusal',async()=>{
  const f=editing('move','group'),before=JSON.stringify(f.s.document);f.acquire.mockResolvedValue({acquired:false,lockId:'foreign-lock'});f.begin();await f.finish(f.event(f.end));expect(f.backend).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('settles a rejected backend with the owned group lock',async()=>{
  const f=editing('move','group'),before=JSON.stringify(f.s.document);f.backend.mockRejectedValue(new Error('group edit rejected'));f.begin();await expect(f.finish(f.event(f.end))).rejects.toThrow('group edit rejected');expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('settles a discarded engine reply without canonical mutation',async()=>{
  const f=editing('move','group'),before=JSON.stringify(f.s.document);f.ipc.mockResolvedValue({status:'conflict'});f.begin();await f.finish(f.event(f.end));expect(f.backend).toHaveBeenCalledOnce();expect(f.ipc).toHaveBeenCalledOnce();expect(f.result).toBeUndefined();expect(f.state.notify).toHaveBeenCalledOnce();expectSettled(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
});
