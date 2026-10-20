import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { DOMMatrix, DOMPoint, Path2D, createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, illustrationAtTime, type GroupLayer, type GroupObject, type IllustrationDocument, type IllustrationObject, type PathObject, type ShapeObject, type VectorLayer } from '@aidraw/core';
import { createIllustrationObjectWorldFrames, hitTestAll } from '../../src/renderer/canvas/illustration-hit-test';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { illustrationGroupRequiresIsolation, illustrationObjectHasTransform } from '../../src/common/illustration-geometry';
import { selectionWorldBounds } from '../../src/common/selection-transform';

const subject=process.env.AIDRAW_SCENE_HIT_ORDER_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted scene hit-order subject is required.');
const finalSubject=subject==='final',timestamp='2026-10-15T00:00:00.000Z';
beforeEach(()=>{vi.stubGlobal('DOMMatrix',DOMMatrix);vi.stubGlobal('DOMPoint',DOMPoint);vi.stubGlobal('Path2D',Path2D);});
afterEach(()=>vi.unstubAllGlobals());
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX),expressions=new Map<string,string>();
function locate(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name)expressions.set(n.name.text,n.getText(tree));if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer)expressions.set(n.name.text,n.initializer.getText(tree));ts.forEachChild(n,locate);}
locate(tree);
function bind(name:string,context:Record<string,any>):(...args:any[])=>any{const text=expressions.get(name);if(!text)throw new Error('Missing actual Canvas source '+name);const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
const base=(id:string,layerId:string)=>({id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:{...IDENTITY_TRANSFORM}});
const noStroke={paint:{kind:'none' as const},width:0,opacity:1,lineCap:'round' as const,lineJoin:'round' as const,dash:[]};
const shape=(id:string,layerId:string):ShapeObject=>({...base(id,layerId),type:'shape',shape:'rectangle',width:100,height:100,fill:{kind:'solid',color:'#123456'},stroke:noStroke});
type Arrangement='vector-order'|'layer-order'|'layer-group-order'|'object-group-order'|'nested-object-order'|'mixed-root-and-group'|'combined-layer-and-object-order';
function scene(arrangement:Arrangement='vector-order'){
 const document=createIllustrationDocument('Scene hit order'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');
 const leaves=[shape('a',layer.id),shape('b',layer.id),shape('c',layer.id)];
 document.layers={[layer.id]:layer};document.layerIds=[layer.id];document.objects=Object.fromEntries(leaves.map(object=>[object.id,object]));layer.objectIds=['c','a','b'];
 const addGroup=(id:string,childIds:string[])=>{const group:GroupObject={...base(id,layer.id),type:'group',childIds};document.objects[id]=group;return group;};
 const layerGroup=(id:string,childIds:string[])=>{const group:GroupLayer={id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,type:'group',visible:true,locked:false,opacity:1,blendMode:'normal',childIds};document.layers[id]=group;for(const childId of childIds)document.layers[childId].parentId=id;return group;};
 if(arrangement==='object-group-order'){const group=addGroup('group',['c','a','b']);layer.objectIds=[group.id];}
 if(arrangement==='nested-object-order'){const inner=addGroup('inner',['b','a']),outer=addGroup('outer',['c',inner.id]);layer.objectIds=[outer.id];}
 if(arrangement==='mixed-root-and-group'){const group=addGroup('group',['c','a']);layer.objectIds=['b',group.id];}
 if(arrangement==='layer-order'||arrangement==='layer-group-order'||arrangement==='combined-layer-and-object-order'){
  layer.objectIds=['a'];const vb:VectorLayer={...layer,id:'vector-b',name:'Vector B',objectIds:['b']},vc:VectorLayer={...layer,id:'vector-c',name:'Vector C',objectIds:['c']};document.layers[vb.id]=vb;document.layers[vc.id]=vc;leaves[1].layerId=vb.id;leaves[2].layerId=vc.id;document.layerIds=[vc.id,layer.id,vb.id];
  if(arrangement!=='layer-order'){const group=layerGroup('layer-group',[vc.id,layer.id,vb.id]);document.layerIds=[group.id];}
  if(arrangement==='combined-layer-and-object-order'){const peer=shape('d',vb.id),group:GroupObject={...base('object-group',vb.id),type:'group',childIds:[peer.id,'b']};document.objects[peer.id]=peer;document.objects[group.id]=group;vb.objectIds=[group.id];}
 }
 return{document,layer,leaves};
}
const point={x:50,y:50,pressure:0.5};
function hits(document:IllustrationDocument,withContext=true,timeMs?:number){return hitTestAll(document,point,withContext?createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D:undefined,4,timeMs);}
function drawnLeaves(document:IllustrationDocument){
 const painted:IllustrationObject[]=[],context=createCanvas(128,128).getContext('2d') as unknown as CanvasRenderingContext2D;
 const environment:Record<string,any>={document,context,tool:'select',selectedIds:[],objectChildren:new Set(Object.values(document.objects).flatMap(object=>object.type==='group'?object.childIds:[])),replayMasks:{objectIds:new Set(),strokeIds:new Set()},imageCacheRef:{current:new Map()},paintPreviews:new Map(),paintTileCachePlan:()=>undefined,illustrationGroupRequiresIsolation,illustrationObjectHasTransform,surface:()=>createCanvas(128,128),objectFilter:()=>'none',adjustmentFilter:()=>'none',transformedObjectPath:()=>undefined,drawObject:(_context:CanvasRenderingContext2D,object:IllustrationObject)=>{painted.push(object);}};
 environment.applyObjectTransform=bind('applyObjectTransform',environment);environment.drawObjectEntry=bind('drawObjectEntry',environment);environment.drawLayer=bind('drawLayer',environment);
 for(const id of document.layerIds)environment.drawLayer(id);
 return painted;
}
function leafIds(objects:IllustrationObject[]){return objects.filter(object=>object.type!=='group').map(object=>object.id);}
function freeze(value:unknown,seen=new WeakSet<object>()){if(!value||typeof value!=='object'||seen.has(value))return;seen.add(value);for(const child of Object.values(value))freeze(child,seen);Object.freeze(value);}
function consumer(document:IllustrationDocument,tool:'select'|'gradient'='select',selectedEntityIds:string[]=[],altKey=false){
 const listeners=new Set<()=>void>(),state:Record<string,any>={snapshot:{activeDocument:document},selectedTool:tool,selectedEntityIds,notify:vi.fn()},publish=(changes:Record<string,any>)=>{Object.assign(state,changes);for(const listener of [...listeners])listener();};
 const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),getContext:()=>createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D},gestureRef={current:undefined as any},owner={current:undefined as any},setSelectedId=vi.fn((id?:string)=>publish({selectedEntityIds:id?[id]:[]}));
 const acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<{acquired:boolean;lockId?:string}>>().mockResolvedValue({acquired:true,lockId:'scene-order-lock'}),release=vi.fn<(id:string)=>Promise<void>>().mockResolvedValue(undefined),backend=vi.fn();
 const environment:Record<string,any>={tool,document,nodeRenderTimeMs:undefined,mountedRef:{current:true},canvasRef:{current:canvas},gestureRef,transformEditSourceRef:owner,view:{scale:4},toWorld:()=>point,setGesture:(value:any)=>{gestureRef.current=value;},setSelectedId,toggleSelectedId:vi.fn(),selectionWorldBounds,hitSelectionHandle:()=>undefined,hitTestAll,createIllustrationObjectWorldFrames,createIllustrationSelectionEligibility,structuredClone,useEditorStore:{getState:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};}},window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},applyToActiveDocument:backend};
 for(const name of['hitTest','retireTransformEditSource','currentTransformEditDocument','captureTransformEditSource'])environment[name]=bind(name,environment);
 bind('onPointerDown',environment)({point,currentTarget:canvas,target:canvas,pointerId:7,button:0,buttons:1,defaultPrevented:false,altKey,ctrlKey:false,metaKey:false,shiftKey:false});
 return{state,gestureRef,owner,listeners,setSelectedId,acquire,release,backend,cancel:bind('cancelGesture',environment)};
}
const arrangements:Arrangement[]=['vector-order','layer-order','layer-group-order','object-group-order','nested-object-order','mixed-root-and-group','combined-layer-and-object-order'];

describe('scene click order against actual Canvas layer/object traversal',()=>{
 for(const arrangement of arrangements)for(const withContext of[true,false]){
  it('[change] '+arrangement+' follows reverse painted leaf order (context '+withContext+')',()=>{
   const s=scene(arrangement),before=JSON.stringify(s.document),painted=drawnLeaves(s.document),expected=painted.map(object=>object.id).reverse(),legacy=leafIds(Object.values(s.document.objects).reverse());
   expect(legacy).not.toEqual(expected);const actual=hits(s.document,withContext);expect(leafIds(actual)).toEqual(finalSubject?expected:legacy);for(const object of actual)expect(object).toBe(s.document.objects[object.id]);expect(JSON.stringify(s.document)).toBe(before);
  });
 }
 for(const tool of['select','gradient'] as const)for(const arrangement of['vector-order','layer-order','layer-group-order'] as Arrangement[]){
  it('[change] actual '+tool+' pointer captures the highest painted leaf in '+arrangement,async()=>{
   const s=scene(arrangement),top=drawnLeaves(s.document).at(-1)!,legacy=Object.values(s.document.objects).at(-1)!,expected=finalSubject?top:legacy,f=consumer(s.document,tool);
   expect(f.state.selectedEntityIds).toEqual([expected.id]);expect(f.setSelectedId).toHaveBeenCalledExactlyOnceWith(expected.id);expect(f.acquire).toHaveBeenCalledExactlyOnceWith({documentId:s.document.id,objectIds:[expected.id]});expect(f.gestureRef.current.kind).toBe(tool==='select'?'move':'gradient');expect(f.backend).not.toHaveBeenCalled();await f.cancel();expect(f.release).toHaveBeenCalledExactlyOnceWith('scene-order-lock');expect(f.listeners.size).toBe(0);expect(f.owner.current).toBeUndefined();
  });
 }
 for(const starting of['a','b','c']){
  it('[change] actual Select Alt-click cycles through painted order from '+starting,async()=>{
   const s=scene();s.layer.objectIds=['c','b','a'];const order=finalSubject?['a','b','c']:['c','b','a'],expected=order[(order.indexOf(starting)+1)%order.length],f=consumer(s.document,'select',[starting],true);
   expect(f.state.selectedEntityIds).toEqual([expected]);expect(f.setSelectedId).toHaveBeenCalledExactlyOnceWith(expected);expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();await f.cancel();expect(f.release).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
  });
 }
 it('[change] an overlapping group yields its painted child before group bounds',()=>{
  const s=scene('object-group-order'),actual=hits(s.document);expect(actual.map(object=>object.id)).toEqual(finalSubject?['b','a','c','group']:['group','c','b','a']);expect(actual.at(finalSubject?-1:0)).toBe(s.document.objects.group);
 });
 for(const withContext of[true,false]){
  it('[change] numeric object dictionary keys do not replace explicit vector order (context '+withContext+')',()=>{
   const s=scene();s.leaves[0].id='10';s.leaves[1].id='20';s.document.objects={'20':s.leaves[1],'10':s.leaves[0]};s.layer.objectIds=['20','10'];expect(drawnLeaves(s.document).map(object=>object.id)).toEqual(['20','10']);expect(hits(s.document,withContext).map(object=>object.id)).toEqual(finalSubject?['10','20']:['20','10']);
  });
  it('[change] a fresh query observes a reordered root vector without stale order (context '+withContext+')',()=>{
   const s=scene();s.layer.objectIds=['a','b','c'];expect(leafIds(hits(s.document,withContext))).toEqual(['c','b','a']);s.layer.objectIds=['c','b','a'];expect(leafIds(hits(s.document,withContext))).toEqual(finalSubject?['a','b','c']:['c','b','a']);
  });
  it('[change] frozen nested scene snapshots keep their traversal order without mutation (context '+withContext+')',()=>{
   const s=scene('combined-layer-and-object-order'),before=JSON.stringify(s.document),expected=finalSubject?drawnLeaves(s.document).map(object=>object.id).reverse():leafIds(Object.values(s.document.objects).reverse());freeze(s.document);expect(leafIds(hits(s.document,withContext))).toEqual(expected);expect(JSON.stringify(s.document)).toBe(before);
  });
 }
 it('retains ordinary topmost order when authored and dictionary order already agree',()=>{
  const s=scene();s.layer.objectIds=['a','b','c'];expect(hits(s.document).map(object=>object.id)).toEqual(['c','b','a']);
 });
 it('exact silhouette misses do not let a higher-layer bounds fallback obscure a lower leaf',()=>{
  const s=scene();s.layer.objectIds=['b','a'];delete s.document.objects.c;s.leaves[0].shape='ellipse';s.leaves[0].transform={...IDENTITY_TRANSFORM,x:45,y:45};const actual=hits(s.document);expect(actual.map(object=>object.id)).toEqual(['b']);expect(actual[0]).toBe(s.leaves[1]);
 });
 for(const kind of['hidden','locked','detached'] as const){
  it('[change] '+kind+' scene branch retains eligibility before ordered click delivery',()=>{
   const s=scene('layer-order'),layer=s.document.layers[s.leaves[1].layerId];if(kind==='hidden')layer.visible=false;else if(kind==='locked')layer.locked=true;else s.document.layerIds=s.document.layerIds.filter(id=>id!==layer.id);expect(hits(s.document).map(object=>object.id)).toEqual(finalSubject?['a','c']:['c','a']);
  });
 }
 it('[change] a child also listed directly in its vector layer is emitted once in its group position',()=>{
  const s=scene('object-group-order');s.layer.objectIds.push('a','b','c');const actual=hits(s.document);expect(new Set(actual.map(object=>object.id)).size).toBe(actual.length);expect(leafIds(actual)).toEqual(finalSubject?['b','a','c']:['c','b','a']);
 });
 it('duplicate root and vector references cannot duplicate click results',()=>{
  const s=scene();s.document.layerIds.push(s.layer.id);s.layer.objectIds.push('a');const actual=hits(s.document);expect(new Set(actual.map(object=>object.id)).size).toBe(actual.length);expect(actual).toHaveLength(3);
 });
 it('[change] dictionary replacement changes no authored order at the same snapshot',()=>{
  const s=scene(),expected=['b','a','c'];s.document.objects={c:s.leaves[2],b:s.leaves[1],a:s.leaves[0]};expect(hits(s.document).map(object=>object.id)).toEqual(finalSubject?expected:['a','b','c']);expect(drawnLeaves(s.document).map(object=>object.id).reverse()).toEqual(expected);
 });
 it('[change] sampled hidden upper objects are removed without changing the remaining paint order',()=>{
  const s=scene(),object=s.leaves[1],id='hidden-pose';s.document.animation.keyframeIds.push(id);s.document.animation.keyframes[id]={id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,objectId:object.id,timeMs:500,transform:{...object.transform},opacity:1,visible:false,easing:'linear'};
  expect(hits(s.document,true,500).map(value=>value.id)).toEqual(finalSubject?['a','c']:['c','a']);const sampled=illustrationAtTime(s.document,500);expect(drawnLeaves(sampled).map(value=>value.id)).toEqual(['c','a']);
 });
 it('retains even-odd path holes while sorting the eligible painted candidates',()=>{
  const s=scene();const path:PathObject={...base('donut',s.layer.id),type:'path',pathData:'M0 0H100V100H0Z M25 25H75V75H25Z',closed:true,fillRule:'evenodd',fill:{kind:'solid',color:'#123456'},stroke:noStroke};s.document.objects={a:s.leaves[0],donut:path};s.layer.objectIds=['a','donut'];expect(hits(s.document).map(value=>value.id)).toEqual(['a']);
 });
 it('refuses orphaned group descendants without reviving flat vector membership',()=>{
  const s=scene('object-group-order');s.layer.objectIds=['a','b','c'];expect(hits(s.document)).toEqual([]);
 });
 it('cyclic object ownership terminates without producing a selectable leaf',()=>{
  const s=scene('nested-object-order'),inner=s.document.objects.inner,outer=s.document.objects.outer;if(inner.type!=='group'||outer.type!=='group')throw new Error('Expected groups');inner.childIds.push(outer.id);expect(hits(s.document)).toEqual([]);
 });
 it('cyclic layer ownership terminates without selecting an unreachable vector',()=>{
  const s=scene('layer-group-order'),group=s.document.layers['layer-group'];group.parentId=s.layer.id;s.layer.parentId=group.id;expect(hits(s.document)).toEqual([]);
 });
 it('an inherited dictionary object is never a canonical click target',()=>{
  const s=scene();s.document.objects=Object.create({a:s.leaves[0]});s.layer.objectIds=['a'];expect(hits(s.document)).toEqual([]);
 });
 it('unsupported paint-only layers do not manufacture object hits',()=>{
  const document=createIllustrationDocument('Empty paint scene');document.objects={};expect(hits(document)).toEqual([]);
 });
});
