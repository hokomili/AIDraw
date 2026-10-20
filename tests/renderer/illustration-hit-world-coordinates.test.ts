import { readFileSync, readFileSync as groupedReadFileSync } from 'node:fs';
import { runInNewContext, runInNewContext as groupedRunInNewContext } from 'node:vm';
import ts from 'typescript';
import { DOMMatrix, DOMPoint, Path2D, createCanvas, DOMMatrix as GroupedDOMMatrix, DOMPoint as GroupedDOMPoint, Path2D as GroupedPath2D } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi, beforeEach as groupedBeforeEach, afterEach as groupedAfterEach } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, illustrationObjectAtTime, illustrationAtTime, type GroupObject, type IllustrationObject, type PointSample, type Transform, type VectorLayer } from '@aidraw/core';
import * as HitTest from '../../src/renderer/canvas/illustration-hit-test';
import { selectionWorldBounds } from '../../src/common/selection-transform';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { createGroupedIllustrationTransformPlan, groupedIllustrationSelectionBounds, illustrationSelectionUsesGroups, illustrationSelectionOwnsObject, transformGroupedIllustrationSelection } from "../../src/renderer/canvas/illustration-group-transform";

const groupedCanvasSource=groupedReadFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),groupedCanvasTree=ts.createSourceFile('grouped-canvas.tsx',groupedCanvasSource,99,true,ts.ScriptKind.TSX);let groupedResultSource='';
function locateGroupedResult(node:ts.Node){if(ts.isFunctionDeclaration(node)&&node.name?.text==='groupedGestureResult')groupedResultSource=node.getText(groupedCanvasTree);ts.forEachChild(node,locateGroupedResult);}locateGroupedResult(groupedCanvasTree);
groupedBeforeEach(()=>{if(typeof DOMMatrix==='undefined')vi.stubGlobal('DOMMatrix',GroupedDOMMatrix);if(typeof DOMPoint==='undefined')vi.stubGlobal('DOMPoint',GroupedDOMPoint);if(typeof Path2D==='undefined')vi.stubGlobal('Path2D',GroupedPath2D);});
groupedAfterEach(()=>vi.unstubAllGlobals());
function groupedTransformContext(context:Record<string,any>){Object.assign(context,{createGroupedIllustrationTransformPlan,groupedIllustrationSelectionBounds,illustrationSelectionUsesGroups,illustrationSelectionOwnsObject,transformGroupedIllustrationSelection});if(groupedResultSource&&typeof context.groupedGestureResult!=='function'){const code=ts.transpileModule('const value=('+groupedResultSource+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;context.groupedGestureResult=groupedRunInNewContext('(()=>{'+code+';return value;})()',context);}return context;}


const subject=process.env.AIDRAW_HIT_WORLD_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted world hit-test subject is required.');
const finalSubject=subject==='final',timestamp='2026-10-15T00:00:00.000Z';
beforeEach(()=>{vi.stubGlobal('DOMMatrix',DOMMatrix);vi.stubGlobal('DOMPoint',DOMPoint);vi.stubGlobal('Path2D',Path2D);});
afterEach(()=>vi.unstubAllGlobals());
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();
function locate(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name)expressions.set(n.name.text,n.getText(tree));if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer)expressions.set(n.name.text,n.initializer.getText(tree));ts.forEachChild(n,locate);}
locate(tree);
function bind(name:string,context:Record<string,any>):(...args:any[])=>any{const text=expressions.get(name);if(!text)throw new Error('Missing actual source '+name);const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',groupedTransformContext(context));}
const applyTransform=bind('applyObjectTransform',{});
const noStroke={paint:{kind:'none' as const},width:0,opacity:1,lineCap:'round' as const,lineJoin:'round' as const,dash:[]};
const visibleStroke={...noStroke,paint:{kind:'solid' as const,color:'#123456'},width:2};
const base=(id:string,layerId:string)=>({id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:{...IDENTITY_TRANSFORM,x:10,y:20}});
type Arrangement='root'|'translated'|'rotated'|'scaled'|'skewed'|'nested';
type Kind='ellipse'|'donut'|'arrow'|'paintless'|'malformed'|'empty-group';
function scene(arrangement:Arrangement='root',kind:Kind='ellipse'){
 const document=createIllustrationDocument('World click geometry'),layer=Object.values(document.layers).find((l):l is VectorLayer=>l.type==='vector');if(!layer)throw new Error('Expected vector layer');
 let object:IllustrationObject;
 if(kind==='empty-group')object={...base('child',layer.id),type:'group',childIds:[]};
 else if(kind==='ellipse'||kind==='arrow')object={...base('child',layer.id),type:'shape',shape:kind,width:100,height:kind==='arrow'?0:100,fill:kind==='arrow'?{kind:'none'}:{kind:'solid',color:'#123456'},stroke:kind==='arrow'?visibleStroke:noStroke};
 else object={...base('child',layer.id),type:'path',pathData:kind==='malformed'?'not-a-path':kind==='donut'?'M0 0H100V100H0Z M25 25H75V75H25Z':'M0 0H100V100H0Z',closed:kind!=='malformed',fillRule:kind==='donut'?'evenodd':'nonzero',fill:kind==='paintless'?{kind:'none'}:{kind:'solid',color:'#123456'},stroke:noStroke};
 document.objects={[object.id]:object};layer.objectIds=[object.id];const parents:GroupObject[]=[];
 const group=(id:string,transform:Partial<Transform>)=>{const child=parents.at(-1)?.id??object.id,value:GroupObject={...base(id,layer.id),type:'group',childIds:[child],transform:{...IDENTITY_TRANSFORM,...transform}};document.objects={[id]:value,...document.objects};parents.push(value);layer.objectIds=[id];};
 if(arrangement!=='root')group('inner',{x:280,y:160,...(arrangement==='rotated'?{rotation:35}:arrangement==='scaled'?{scaleX:1.8,scaleY:0.65}:arrangement==='skewed'?{skewX:24,skewY:-12}:{})});
 if(arrangement==='nested'){parents[0].transform={...parents[0].transform,rotation:28,scaleX:1.4,scaleY:0.8};group('outer',{x:180,y:120,rotation:-17,skewX:13,scaleX:0.85,scaleY:1.2});}
 return{document,layer,object,parents:parents.reverse()};
}
type Scene=ReturnType<typeof scene>;
function frame(s:Scene,object:IllustrationObject,transform:Partial<Transform>,visible=true){const id='pose-'+object.id,value={id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,objectId:object.id,timeMs:500,transform:{...object.transform,...transform},opacity:object.opacity,visible,easing:'linear' as const};s.document.animation.keyframeIds.push(id);s.document.animation.keyframes[id]=value;}
const point=(x:number,y:number):PointSample=>({x,y,pressure:0.5});
function world(s:Scene,x:number,y:number,timeMs?:number){const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;for(const object of[...s.parents,s.object])applyTransform(context,timeMs===undefined?object:illustrationObjectAtTime(s.document,object,timeMs));const p=context.getTransform().transformPoint(new DOMPoint(x,y));return point(p.x,p.y);}
function hit(s:Scene,p:PointSample,withContext=true,timeMs?:number){return HitTest.hitTestAll(s.document,p,withContext?createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D:undefined,4,timeMs);}
function includesChild(s:Scene,p:PointSample,withContext=true,timeMs?:number){return hit(s,p,withContext,timeMs).includes(s.object);}
function freeze(value:unknown,seen=new WeakSet<object>()){if(!value||typeof value!=='object'||seen.has(value))return;seen.add(value);for(const child of Object.values(value))freeze(child,seen);Object.freeze(value);}
function selectAt(s:Scene,p:PointSample,timeMs?:number,playing=false){
 const listeners=new Set<()=>void>(),state:Record<string,any>={snapshot:{activeDocument:s.document},selectedTool:'select',selectedEntityIds:[],canvasAnimation:timeMs===undefined?undefined:{playing,illustrationTimeMs:timeMs},notify:vi.fn()},publish=(value:Record<string,any>)=>{Object.assign(state,value);for(const listener of [...listeners])listener();};
 state.setCanvasAnimation=vi.fn((value:any)=>publish({canvasAnimation:value}));
 const context2d=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D,canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),getContext:()=>context2d},gestureRef={current:undefined as any},owner={current:undefined},setSelectedId=vi.fn((id?:string)=>publish({selectedEntityIds:id?[id]:[]}));
 const acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<{acquired:boolean;lockId?:string}>>().mockResolvedValue({acquired:true,lockId:'selected-hit'}),release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined),backend=vi.fn(),context:Record<string,any>={tool:'select',nodeRenderTimeMs:timeMs,document:timeMs===undefined?s.document:illustrationAtTime(s.document,timeMs),mountedRef:{current:true},canvasRef:{current:canvas},gestureRef,transformEditSourceRef:owner,view:{scale:4},toWorld:(event:any)=>event.point,setGesture:(value:any)=>{gestureRef.current=value;},setSelectedId,toggleSelectedId:vi.fn(),hitSelectionHandle:()=>undefined,selectionWorldBounds,hitTestAll:HitTest.hitTestAll,createIllustrationSelectionEligibility,structuredClone,useEditorStore:{getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};}},window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},applyToActiveDocument:backend};
 for(const name of['retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])context[name]=bind(name,context);
 bind('onPointerDown',context)({point:p,currentTarget:canvas,target:canvas,pointerId:7,button:0,buttons:1,defaultPrevented:false,altKey:false,shiftKey:false,ctrlKey:false,metaKey:false});
 return{state,canvas,gestureRef,owner,listeners,setSelectedId,acquire,release,backend,cancel:bind('cancelGesture',context)};
}
const arrangements:Arrangement[]=['root','translated','rotated','scaled','skewed','nested'];

describe('world hit testing with actual Canvas paths, transform drawing and core pose sampling',()=>{
 for(const arrangement of arrangements)for(const withContext of[true,false]){
  const change=arrangement!=='root',prefix=change?'[change] ':'';
  it(prefix+arrangement+' visible child is hit at its drawn world position (context '+withContext+')',()=>{
   const s=scene(arrangement),before=JSON.stringify(s.document),hits=hit(s,world(s,50,50),withContext),expected=finalSubject||!change;
   expect(hits.includes(s.object)).toBe(expected);expect(hits.find(o=>o.id===s.object.id)).toBe(expected?s.object:undefined);expect(JSON.stringify(s.document)).toBe(before);
  });
  if(change)it('[change] '+arrangement+' rejects the old object-local ghost position (context '+withContext+')',()=>{
   const s=scene(arrangement);expect(includesChild(s,point(60,70),withContext)).toBe(!finalSubject);
  });
 }
 for(const arrangement of arrangements){
  it(arrangement+' painted silhouette miss remains final',()=>{
   const s=scene(arrangement);expect(includesChild(s,world(s,5,5))).toBe(false);
  });
  it(arrangement+' even-odd hole remains a miss for the canonical child',()=>{
   const s=scene(arrangement,'donut');expect(includesChild(s,world(s,50,50))).toBe(false);
  });
 }
 for(const kind of['donut','arrow','paintless','malformed','empty-group'] as Kind[])for(const arrangement of['root','translated','nested'] as Arrangement[])for(const withContext of[true,false]){
  it((arrangement==='root'?'':'[change] ')+kind+' '+arrangement+' retains its click/fallback geometry (context '+withContext+')',()=>{
   const s=scene(arrangement,kind),p=kind==='donut'?world(s,10,10):kind==='arrow'?world(s,withContext?92:50,withContext?4:0):world(s,50,50),before=JSON.stringify(s.document);
   expect(includesChild(s,p,withContext)).toBe(finalSubject||arrangement==='root');expect(JSON.stringify(s.document)).toBe(before);
  });
 }
 it.each(['translated','nested'] as Arrangement[])('%s stroke miss retains painted-path authority',arrangement=>{
  const s=scene(arrangement,'arrow');expect(includesChild(s,world(s,50,10))).toBe(false);
 });
 for(const withContext of[true,false]){
  it('[change] reflected parent uses its drawn child position (context '+withContext+')',()=>{
   const s=scene('translated');s.parents[0].transform.scaleX=-1.2;expect(includesChild(s,world(s,50,50),withContext)).toBe(finalSubject);
  });
  it('canceling parent transforms retain ordinary root coordinates (context '+withContext+')',()=>{
   const s=scene('nested');s.parents[0].transform={...IDENTITY_TRANSFORM,x:-280};s.parents[1].transform={...IDENTITY_TRANSFORM,x:280};expect(includesChild(s,world(s,50,50),withContext)).toBe(true);
  });
  it('[change] a fresh query observes a moved parent without retaining the old hit (context '+withContext+')',()=>{
   const s=scene('translated'),old=world(s,50,50);expect(includesChild(s,old,withContext)).toBe(finalSubject);s.parents[0].transform.x+=300;const next=world(s,50,50);expect(includesChild(s,next,withContext)).toBe(finalSubject);expect(includesChild(s,old,withContext)).toBe(false);
  });
 }
 for(const arrangement of['root','translated'] as Arrangement[]){
  it((arrangement==='root'?'':'[change] ')+arrangement+' retains canonical references and topmost-first child order',()=>{
   const s=scene(arrangement),top={...structuredClone(s.object),id:'top',name:'top'};s.document.objects[top.id]=top;if(s.parents.length)s.parents.at(-1)!.childIds.push(top.id);else s.layer.objectIds.push(top.id);
   const hits=hit(s,world(s,50,50)).filter(o=>o.id==='child'||o.id==='top');expect(hits.map(o=>o.id)).toEqual(finalSubject||arrangement==='root'?['top','child']:[]);if(hits.length){expect(hits[0]).toBe(top);expect(hits[1]).toBe(s.object);}
  });
  it((arrangement==='root'?'':'[change] ')+arrangement+' accepts frozen snapshots without mutation',()=>{
   const s=scene(arrangement),p=world(s,50,50),before=JSON.stringify(s.document);freeze(s.document);expect(includesChild(s,p)).toBe(finalSubject||arrangement==='root');expect(JSON.stringify(s.document)).toBe(before);
  });
 }
 it('[change] grouped hit testing restores every touched Canvas setting',()=>{
  const s=scene('nested'),p=world(s,50,50),context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;context.setTransform(2,0.3,0.1,3,4,5);const matrix=context.getTransform();context.lineWidth=37;context.lineCap='square';context.setLineDash([3,5]);
  const hits=HitTest.hitTestAll(s.document,p,context,4);expect(hits.includes(s.object)).toBe(finalSubject);expect(context.getTransform()).toEqual(matrix);expect(context.lineWidth).toBe(37);expect(context.lineCap).toBe('square');expect(context.getLineDash()).toEqual([3,5]);
 });

 for(const arrangement of['root','translated','nested'] as Arrangement[])for(const withContext of[true,false]){
  it('[change] '+arrangement+' hit query follows the displayed keyframe pose (context '+withContext+')',()=>{
   const s=scene(arrangement);frame(s,s.object,{x:180,y:120,rotation:12});for(const parent of s.parents)frame(s,parent,{x:parent.transform.x+120,y:parent.transform.y+80,rotation:parent.transform.rotation+10});const p=world(s,50,50,500),before=JSON.stringify(s.document),hits=hit(s,p,withContext,500);expect(hits.includes(s.object)).toBe(finalSubject);expect(hits.find(o=>o.id===s.object.id)).toBe(finalSubject?s.object:undefined);expect(JSON.stringify(s.document)).toBe(before);
  });
 }
 for(const withContext of[true,false]){
  it('[change] sampled object no longer accepts its canonical ghost (context '+withContext+')',()=>{
   const s=scene();frame(s,s.object,{x:300,y:200});expect(includesChild(s,point(60,70),withContext,500)).toBe(!finalSubject);
  });
  it('[change] hidden sampled object refuses its canonical position (context '+withContext+')',()=>{
   const s=scene();frame(s,s.object,{},false);expect(includesChild(s,point(60,70),withContext,500)).toBe(!finalSubject);
  });
  it('[change] hidden sampled ancestor refuses its child (context '+withContext+')',()=>{
   const s=scene('translated');frame(s,s.parents[0],{},false);expect(includesChild(s,point(60,70),withContext,500)).toBe(!finalSubject);
  });
  it('[change] new sampled queries do not retain previous keyframe matrices (context '+withContext+')',()=>{
   const s=scene();frame(s,s.object,{x:250,y:150});const old=world(s,50,50,500);expect(includesChild(s,old,withContext,500)).toBe(finalSubject);s.document.animation.keyframes['pose-child'].transform.x+=300;const next=world(s,50,50,500);expect(includesChild(s,next,withContext,500)).toBe(finalSubject);expect(includesChild(s,old,withContext,500)).toBe(false);
  });
  it('undefined time retains the canonical, unsampled hit (context '+withContext+')',()=>{
   const s=scene();frame(s,s.object,{x:300,y:200});expect(includesChild(s,point(60,70),withContext)).toBe(true);
  });
  it('finite time without keyframes retains the ordinary hit (context '+withContext+')',()=>{
   const s=scene();expect(includesChild(s,point(60,70),withContext,0)).toBe(true);
  });
 }
 for(const time of[Number.NaN,Number.POSITIVE_INFINITY,Number.NEGATIVE_INFINITY])for(const withContext of[true,false]){
  it('[change] non-finite sampled time '+String(time)+' refuses hit delivery (context '+withContext+')',()=>{
   const s=scene();expect(includesChild(s,point(60,70),withContext,time)).toBe(!finalSubject);
  });
 }
 for(const arrangement of['root','translated'] as Arrangement[])for(const withContext of[true,false]){
  it((arrangement==='root'?'':'[change] ')+arrangement+' singular hit bounds stay separate from strict node inverses (context '+withContext+')',()=>{
   const s=scene(arrangement);if(s.parents.length)s.parents[0].transform.scaleX=0;else s.object.transform.scaleX=0;const p=world(s,50,50),before=JSON.stringify(s.document);
   expect(includesChild(s,p,withContext)).toBe(finalSubject||arrangement==='root');expect(HitTest.createIllustrationObjectWorldFrames(s.document)(s.object)).toBeUndefined();expect(JSON.stringify(s.document)).toBe(before);
  });
 }
 it('legacy object-local inverse remains independent of parent frames',()=>{
  const s=scene('nested'),local=HitTest.worldToLocal(s.object,point(60,70));expect(local.x).toBe(50);expect(local.y).toBe(50);
 });

 it('ordinary Select click locks the canonical child and cancellation releases once',async()=>{
  const s=scene(),before=JSON.stringify(s.document),f=selectAt(s,world(s,50,50));expect(f.state.selectedEntityIds).toEqual([s.object.id]);expect(f.setSelectedId).toHaveBeenCalledExactlyOnceWith(s.object.id);expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:s.document.id,objectIds:[s.object.id]});expect(f.gestureRef.current.originalObjects[0]).toEqual(s.object);expect(f.backend).not.toHaveBeenCalled();await f.cancel();expect(f.release).toHaveBeenCalledExactlyOnceWith('selected-hit');expect(f.owner.current).toBeUndefined();expect(f.listeners.size).toBe(0);expect(JSON.stringify(s.document)).toBe(before);
 });
 it('[change] actual Select pointer handler chooses the visible grouped child over its fallback parent',async()=>{
  const s=scene('translated'),before=JSON.stringify(s.document),f=selectAt(s,world(s,50,50)),id=finalSubject?s.object.id:s.parents[0].id;expect(f.state.selectedEntityIds).toEqual([id]);expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:s.document.id,objectIds:[id]});expect(f.gestureRef.current.originalObjects[0]).toEqual(s.document.objects[id]);expect(f.backend).not.toHaveBeenCalled();await f.cancel();expect(f.release).toHaveBeenCalledExactlyOnceWith('selected-hit');expect(f.listeners.size).toBe(0);expect(JSON.stringify(s.document)).toBe(before);
 });
 it('[change] actual Select pointer handler samples the displayed time after pausing playback',async()=>{
  const s=scene();frame(s,s.object,{x:300,y:200});const before=JSON.stringify(s.document),f=selectAt(s,world(s,50,50,500),500,true);expect(f.state.setCanvasAnimation).toHaveBeenCalledOnce();expect(f.state.canvasAnimation.playing).toBe(false);expect(f.state.selectedEntityIds).toEqual(finalSubject?[s.object.id]:[]);expect(f.acquire).toHaveBeenCalledTimes(finalSubject?1:0);if(finalSubject){expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:s.document.id,objectIds:[s.object.id]});expect(f.gestureRef.current.originalObjects[0]).toEqual(s.object);}expect(f.backend).not.toHaveBeenCalled();await f.cancel();expect(f.release).toHaveBeenCalledTimes(finalSubject?1:0);expect(f.listeners.size).toBe(0);expect(JSON.stringify(s.document)).toBe(before);
 });
});
