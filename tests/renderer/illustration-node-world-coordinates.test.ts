import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMMatrix, DOMPoint, Path2D, createCanvas } from '@napi-rs/canvas';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, illustrationAtTime, illustrationObjectAtTime, type CanvasOperation, type GroupObject, type IllustrationDocument, type IllustrationObject, type PathObject, type PointSample, type Transform, type VectorLayer } from '@aidraw/core';
import { convertPathNode, deletePathNode, insertPathNode, inspectPathNodes, movePathPoint, nearestPathLocation } from '../../src/common/path-nodes';
import * as HitTest from '../../src/renderer/canvas/illustration-hit-test';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { canvasPaint } from '../../src/common/canvas-paint';
import { applyCanvasStrokeStyle } from '../../src/common/canvas-stroke';
import { approximateLocalObjectBounds } from '../../src/common/illustration-geometry';

const subject = process.env.AIDRAW_NODE_WORLD_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted node world-coordinate source is required.');
const finalSubject = subject === 'final', timestamp = '2026-10-15T00:00:00.000Z';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('canvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string,string>(); let previewBody = '', markerStatement = '';
function locate(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) expressions.set(node.name.text, node.initializer.getText(tree));
  if (ts.isFunctionDeclaration(node) && node.name) expressions.set(node.name.text, node.getText(tree));
  if (ts.isIfStatement(node)) {
    const condition = node.expression.getText(tree);
    if (condition.includes("gesture.kind === 'node'") && node.thenStatement.getText(tree).includes('drawObject(context, preview')) previewBody = node.thenStatement.getText(tree);
    if (condition === "tool === 'node'" && ts.isForOfStatement(node.thenStatement)) markerStatement = node.getText(tree);
  }
  ts.forEachChild(node, locate);
}
locate(tree);
function expression(text: string, context: Record<string,any>): (...args: any[]) => any {
  const code = ts.transpileModule('const result = (' + text + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS } }).outputText;
  return runInNewContext('(() => {' + code + '; return result; })()', context);
}
function bind(name: string, context: Record<string,any>): (...args: any[]) => any {
  const text = expressions.get(name); if (!text) throw new Error('Missing actual source ' + name); return expression(text, context);
}
afterEach(() => vi.unstubAllGlobals());
const point = (x: number,y: number): PointSample => ({ x,y,pressure:0.5,time:0 });
const base = (id: string,layerId: string) => ({ id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:structuredClone(IDENTITY_TRANSFORM) });
type Arrangement = 'root' | 'translated' | 'rotated' | 'scaled' | 'skewed' | 'nested';
function scene(arrangement: Arrangement = 'root') {
  const document = createIllustrationDocument('Node world-coordinate evidence'), layer = Object.values(document.layers).find((entry): entry is VectorLayer => entry.type === 'vector');
  if (!layer) throw new Error('Expected vector layer');
  const path: PathObject = { ...base('path',layer.id),type:'path',pathData:'M 10 10 C 20 10 30 20 40 20 C 50 20 60 10 70 10',closed:false,fillRule:'nonzero',fill:{kind:'none'},stroke:{paint:{kind:'solid',color:'#123456'},width:2,opacity:1,lineCap:'round',lineJoin:'round',dash:[]} };
  document.objects = { [path.id]:path }; layer.objectIds = [path.id]; const parents: GroupObject[] = [];
  const group = (id:string,transform:Partial<Transform>) => {
    const child = parents.at(-1)?.id ?? path.id, value: GroupObject = { ...base(id,layer.id),type:'group',childIds:[child],transform:{...IDENTITY_TRANSFORM,...transform} };
    document.objects[id] = value; parents.push(value); layer.objectIds = [id];
  };
  if (arrangement !== 'root') group('inner', { x:130,y:90, ...(arrangement === 'rotated'?{rotation:35}:arrangement === 'scaled'?{scaleX:1.8,scaleY:0.65}:arrangement === 'skewed'?{skewX:24,skewY:-12}:{}) });
  if (arrangement === 'nested') { parents[0].transform = { ...parents[0].transform,rotation:28,scaleX:1.4,scaleY:0.8 }; group('outer',{x:80,y:60,rotation:-17,skewX:13,scaleX:0.85,scaleY:1.2}); }
  return { document,layer,path,parents:parents.reverse() };
}
type Scene = ReturnType<typeof scene>;
function keyframe(s: Scene,object: IllustrationObject,transform:Partial<Transform>,visible=true) {
  const id='pose-'+object.id,frame={id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,objectId:object.id,timeMs:500,transform:{...object.transform,...transform},opacity:object.opacity,visible,easing:'linear' as const};
  s.document.animation.keyframeIds.push(id); s.document.animation.keyframes[id]=frame;
}
function referenceMatrix(s: Scene,timeMs?:number,includeParents=true) {
  const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D,apply=bind('applyObjectTransform',{});
  for(const object of [...(includeParents?s.parents:[]),s.path]) apply(context,timeMs===undefined?object:illustrationObjectAtTime(s.document,object,timeMs));
  return context.getTransform();
}
function frames(document: IllustrationDocument,timeMs?:number) {
  if(finalSubject) return HitTest.createIllustrationObjectWorldFrames(document,timeMs);
  // Explicit parent adapter: the established node contract used object-local transforms.
  return (object: IllustrationObject) => {
    const matrix=HitTest.objectMatrix(object),identity={a:1,b:0,c:0,d:1,e:0,f:0};
    return {matrix:{a:matrix.a!,b:matrix.b!,c:matrix.c!,d:matrix.d!,e:matrix.e!,f:matrix.f!},parentMatrix:identity,toLocal:(p:PointSample)=>HitTest.worldToLocal(object,p)};
  };
}
type NodeAction='convert'|'delete'|'insert'|'drag'|'handle';
interface LockReply { acquired:boolean; lockId?:string }
interface Animation { playing:boolean;illustrationTimeMs:number }
function editing(arrangement: Arrangement='root',timeMs?:number) {
  vi.stubGlobal('DOMMatrix',DOMMatrix);vi.stubGlobal('DOMPoint',DOMPoint);vi.stubGlobal('Path2D',Path2D);
  const s=scene(arrangement),selection=[s.path.id],state:{snapshot:{activeDocument:IllustrationDocument};selectedTool:string;selectedEntityIds:string[];canvasAnimation?:Animation;notify:ReturnType<typeof vi.fn>;setCanvasAnimation:ReturnType<typeof vi.fn>}={
    snapshot:{activeDocument:s.document},selectedTool:'node',selectedEntityIds:selection,canvasAnimation:timeMs===undefined?undefined:{playing:false,illustrationTimeMs:timeMs},notify:vi.fn(),setCanvasAnimation:vi.fn()
  };
  state.setCanvasAnimation.mockImplementation((value:Animation)=>{state.canvasAnimation=value;});
  const backend=vi.fn<(label:string,operations:CanvasOperation[],documentId?:string,revision?:number)=>Promise<boolean>>().mockResolvedValue(true);
  const acquire=vi.fn<(request:{documentId:string;objectIds:string[]})=>Promise<LockReply>>().mockResolvedValue({acquired:true,lockId:'owned-node-lock'});
  const release=vi.fn<(lockId:string)=>Promise<void>>().mockResolvedValue(undefined);
  const canvas={isConnected:true,focus:vi.fn(),setPointerCapture:vi.fn(),hasPointerCapture:()=>true,releasePointerCapture:vi.fn(),getContext:()=>null};
  const gestureRef={current:undefined as any},mountedRef={current:true},pointerFinishRef={current:Promise.resolve()},selected=vi.fn();
  const setGesture=vi.fn((value:any)=>{gestureRef.current=typeof value==='function'?value(gestureRef.current):value;});
  const context:Record<string,any>={nodeRenderTimeMs:timeMs,tool:'node',document:s.document,selectedIds:selection,mountedRef,canvasRef:{current:canvas},gestureRef,setGesture,pointerFinishRef,view:{scale:4},toWorld:(event:{point:PointSample})=>event.point,useEditorStore:{getState:()=>state},
    applyToActiveDocument:backend,useCallback:(callback:any)=>callback,window:{aidraw:{acquireHumanLock:acquire,releaseHumanLock:release}},worldToLocal:HitTest.worldToLocal,safePathNodes:inspectPathNodes,convertPathNode,deletePathNode,insertPathNode,nearestPathLocation,movePathPoint,createIllustrationSelectionEligibility,onPointerMove:vi.fn(),setSelectedId:selected,hitTest:vi.fn(),pathPointsRef:{current:[]},pathCommitPendingRef:{current:false}};
  for(const name of ['apply','currentNodeEditDocument','captureNodeEditSource'])context[name]=bind(name,context);
  const down=bind('onPointerDown',context),double=bind('onDoubleClick',context),finish=bind('finishGesture',context);
  const event=(p:PointSample,overrides:Record<string,unknown>={})=>({point:p,button:0,buttons:1,pointerId:4,target:canvas,currentTarget:canvas,defaultPrevented:false,altKey:false,ctrlKey:false,metaKey:false,shiftKey:false,...overrides});
  const drain=()=>new Promise<void>(resolve=>setImmediate(resolve));
  const world=(x:number,y:number)=>{const p=referenceMatrix(s,timeMs).transformPoint(new DOMPoint(x,y));return point(p.x,p.y);};
  const start=(action:NodeAction):Promise<void>=>{
    const p=action==='insert'?world(25,15):action==='handle'?world(50,20):world(40,20);
    if(action==='convert')return double(event(p));
    if(action==='delete'){down(event(p,{ctrlKey:true}));return drain();}
    if(action==='insert'){down(event(p,{altKey:true}));return drain();}
    down(event(p));if(!gestureRef.current)return drain();
    const end=action==='handle'?world(56,26):world(48,24);gestureRef.current={...gestureRef.current,end};return finish(event(end));
  };
  const beginDrag=(handle=false)=>{const p=handle?world(50,20):world(40,20);down(event(p));if(gestureRef.current)gestureRef.current={...gestureRef.current,end:handle?world(56,26):world(48,24)};};
  return{s,state,selection,backend,acquire,release,canvas,gestureRef,mountedRef,pointerFinishRef,setGesture,selected,context,down,double,finish,event,drain,world,start,beginDrag};
}
type Editing=ReturnType<typeof editing>;
function rendering(f:Editing,kind:'preview'|'markers',displayTime?:number) {
  const document=displayTime===undefined?f.s.document:illustrationAtTime(f.s.document,displayTime);
  const context=createCanvas(512,512).getContext('2d') as unknown as CanvasRenderingContext2D,drawn:Array<{matrix:DOMMatrix2DInit;object:PathObject}>=[],rectangles:Array<{matrix:DOMMatrix2DInit;x:number;y:number;width:number;height:number}>=[];
  const moduleContext:Record<string,any>={canvasPaint,applyCanvasStrokeStyle,approximateLocalObjectBounds,Path2D};
  const actualApply=bind('applyObjectTransform',moduleContext);
  moduleContext.applyObjectTransform=(target:CanvasRenderingContext2D,object:IllustrationObject)=>{actualApply(target,object);if(object.type==='path')drawn.push({matrix:target.getTransform(),object});};
  for(const name of ['paintValue','adjustmentFilter','objectFilter','drawShape','approximateBounds','drawObject'])moduleContext[name]=bind(name,moduleContext);
  const fill=context.fillRect.bind(context);vi.spyOn(context,'fillRect').mockImplementation((x,y,width,height)=>{rectangles.push({matrix:context.getTransform(),x,y,width,height});fill(x,y,width,height);});
  const values={...f.context,document,context,gesture:f.gestureRef.current,nodeFrames:frames(document),imageCacheRef:{current:new Map()},drawObject:moduleContext.drawObject,objectMatrix:HitTest.objectMatrix};
  const text=kind==='preview'?'() => '+previewBody:'() => { '+markerStatement+' }';
  if(!previewBody||!markerStatement)throw new Error('Missing actual node render fragments');
  expression(text,values)();return{drawn,rectangles,context,document};
}
const matrixValues=(matrix:DOMMatrix2DInit)=>[matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f];
function expectMatrix(actual:DOMMatrix2DInit,expected:DOMMatrix2DInit) { matrixValues(actual).forEach((value,index)=>expect(value).toBeCloseTo(matrixValues(expected)[index]!,index < 4 ? 5 : 3)); }
const actions:NodeAction[]=['convert','delete','insert','drag','handle'];

describe('node coordinates through actual Canvas transforms and controlled source bindings',()=>{
  for(const arrangement of ['root','translated','rotated','scaled','skewed','nested'] as const){
    it((arrangement==='root'?'':'[change] ')+arrangement+' frame agrees with the established Canvas transform source',()=>{
      const f=editing(arrangement);f.s.path.transform={...f.s.path.transform,x:7,y:9,rotation:12,scaleX:1.1,scaleY:0.9};
      const before=JSON.stringify(f.s.document),frame=frames(f.s.document)(f.s.path);expect(frame).toBeDefined();if(!frame)throw new Error('Expected frame');
      expectMatrix(frame.matrix,referenceMatrix(f.s,undefined,finalSubject));
      const world=f.world(40,20),local=frame.toLocal(world),expected=finalSubject?{x:40,y:20}:HitTest.worldToLocal(f.s.path,world);
      expect(local?.x).toBeCloseTo(expected.x,3);expect(local?.y).toBeCloseTo(expected.y,3);expect(JSON.stringify(f.s.document)).toBe(before);
    });
    it((arrangement==='root'?'':'[change] ')+arrangement+' marker fragment follows the displayed path matrix',()=>{
      const f=editing(arrangement),before=JSON.stringify(f.s.document),render=rendering(f,'markers');
      expect(render.rectangles).toHaveLength(3);expectMatrix(render.rectangles[0].matrix,referenceMatrix(f.s,undefined,finalSubject));
      expect(JSON.stringify(f.s.document)).toBe(before);expect(f.backend).not.toHaveBeenCalled();
    });
    it((arrangement==='root'?'':'[change] ')+arrangement+' drag preview and final geometry share the same world frame',async()=>{
      const f=editing(arrangement);if(finalSubject||arrangement==='root')f.beginDrag();else{f.down(f.event(point(40,20)));f.gestureRef.current={...f.gestureRef.current,end:f.world(48,24)};}
      expect(f.gestureRef.current).toBeDefined();const before=JSON.stringify(f.s.document),render=rendering(f,'preview');
      expect(render.drawn).toHaveLength(1);expectMatrix(render.drawn[0].matrix,referenceMatrix(f.s,undefined,finalSubject));
      const node=inspectPathNodes(render.drawn[0].object.pathData)[1],expected=finalSubject?{x:48,y:24}:HitTest.worldToLocal(f.s.path,f.world(48,24));
      expect(node.anchor.x).toBeCloseTo(expected.x,3);expect(node.anchor.y).toBeCloseTo(expected.y,3);expect(JSON.stringify(f.s.document)).toBe(before);
      await f.finish(f.event(f.world(48,24)));expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-node-lock');
    });
  }
  for(const arrangement of ['translated','rotated','scaled','skewed','nested'] as const){
    it.each(actions)('[change] '+arrangement+' %s operates at the visible node and preserves canonical transforms',async action=>{
      const f=editing(arrangement),before=JSON.stringify(f.s.document);await f.start(action);await f.drain();
      expect(f.backend).toHaveBeenCalledTimes(finalSubject?1:0);expect(f.acquire).toHaveBeenCalledTimes(finalSubject?1:0);expect(f.release).toHaveBeenCalledTimes(finalSubject?1:0);
      if(finalSubject){
        const[label,operations,documentId,revision]=f.backend.mock.calls[0],op=operations[0];expect(documentId).toBe(f.s.document.id);expect(revision).toBe(f.s.document.revision);
        expect(label).toBe(action==='convert'?'Convert to corner node':action==='delete'?'Delete path node':action==='insert'?'Insert path node':action==='handle'?'Move path handle':'Move path node');
        if(op.kind!=='illustration.object.replace'||op.object.type!=='path')throw new Error('Expected canonical path replacement');
        expect(op.object.transform).toEqual(f.s.path.transform);expect(op.expectedRevision).toBe(f.s.path.revision);
        const nodes=inspectPathNodes(op.object.pathData);expect(nodes).toHaveLength(action==='delete'?2:action==='insert'?4:3);
        if(action==='drag'){expect(nodes[1].anchor.x).toBeCloseTo(48,3);expect(nodes[1].anchor.y).toBeCloseTo(24,3);}
        if(action==='handle'){expect(nodes[1].handleOut.x).toBeCloseTo(56,3);expect(nodes[1].handleOut.y).toBeCloseTo(26,3);}
      }
      expect(JSON.stringify(f.s.document)).toBe(before);
    });
  }
  it.each(actions)('%s retains ordinary root/object-transform geometry',async action=>{
    const f=editing();f.s.path.transform={...f.s.path.transform,x:8,y:3,rotation:19,scaleX:1.3,scaleY:0.8};const before=JSON.stringify(f.s.document);
    await f.start(action);await f.drain();expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-node-lock');
    const op=f.backend.mock.calls[0][1][0];if(op.kind!=='illustration.object.replace'||op.object.type!=='path')throw new Error('Expected path');
    expect(op.object.transform).toEqual(f.s.path.transform);expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it.each(actions)('[change] %s in a sampled nested pose edits canonical path geometry at the displayed location',async action=>{
    const f=editing('nested',500);keyframe(f.s,f.s.parents[0],{x:180,y:100,rotation:22,scaleX:1.1});keyframe(f.s,f.s.path,{x:15,y:12,rotation:14});
    const before=JSON.stringify(f.s.document);await f.start(action);await f.drain();expect(f.backend).toHaveBeenCalledTimes(finalSubject?1:0);
    if(finalSubject){const op=f.backend.mock.calls[0][1][0];if(op.kind!=='illustration.object.replace'||op.object.type!=='path')throw new Error('Expected canonical path');expect(op.object.transform).toEqual(f.s.path.transform);expect(op.expectedRevision).toBe(f.s.path.revision);
      const nodes=inspectPathNodes(op.object.pathData);if(action==='drag'){expect(nodes[1].anchor.x).toBeCloseTo(48,3);expect(nodes[1].anchor.y).toBeCloseTo(24,3);}if(action==='handle'){expect(nodes[1].handleOut.x).toBeCloseTo(56,3);expect(nodes[1].handleOut.y).toBeCloseTo(26,3);}}
    expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it('[change] sampled markers and preview use the same composed display pose without rewriting transforms',async()=>{
    const f=editing('nested',500);keyframe(f.s,f.s.parents[0],{x:180,y:100,rotation:22});keyframe(f.s,f.s.path,{x:15,y:12,rotation:14});
    if(finalSubject)f.beginDrag();else{f.down(f.event(point(40,20)));f.gestureRef.current={...f.gestureRef.current,end:f.world(48,24)};}
    const before=JSON.stringify(f.s.document),markers=rendering(f,'markers',500),preview=rendering(f,'preview',500);
    expectMatrix(markers.rectangles[0].matrix,referenceMatrix(f.s,500,finalSubject));expect(preview.drawn).toHaveLength(1);
    expectMatrix(preview.drawn[0].matrix,referenceMatrix(f.s,finalSubject?500:undefined,finalSubject));
    expect(JSON.stringify(f.s.document)).toBe(before);await f.finish(f.event(f.world(48,24)));expect(f.release).toHaveBeenCalledOnce();
  });
  it.each(['locked path','hidden path','locked parent','hidden parent'] as const)('[change] marker fragment refuses %s even when old selection remains',reason=>{
    const f=editing('translated');if(reason==='locked path')f.s.path.locked=true;if(reason==='hidden path')f.s.path.visible=false;if(reason==='locked parent')f.s.parents[0].locked=true;if(reason==='hidden parent')f.s.parents[0].visible=false;
    const before=JSON.stringify(f.s.document),render=rendering(f,'markers');expect(render.rectangles).toHaveLength(finalSubject?0:3);expect(JSON.stringify(f.s.document)).toBe(before);
  });
});

describe('captured node pose delivery and frame refusal',()=>{
  for(const action of actions){
    it.each(['different time','same-time replacement','time cycle'] as const)('[change] '+action+' retires %s after the lock wait',async reason=>{
      const f=editing('root',500);let unlock!:(value:LockReply)=>void;f.acquire.mockReturnValueOnce(new Promise<LockReply>(resolve=>{unlock=resolve;}));
      const pending=f.start(action);await f.drain();expect(f.acquire).toHaveBeenCalledOnce();
      if(reason==='different time')f.state.canvasAnimation={playing:false,illustrationTimeMs:600};
      if(reason==='same-time replacement')f.state.canvasAnimation={playing:false,illustrationTimeMs:500};
      if(reason==='time cycle'){f.state.canvasAnimation={playing:false,illustrationTimeMs:600};f.state.canvasAnimation={playing:false,illustrationTimeMs:500};}
      const before=JSON.stringify(f.s.document);unlock({acquired:true,lockId:'retired-pose-lock'});await pending;await f.drain();
      expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.release).toHaveBeenCalledExactlyOnceWith('retired-pose-lock');expect(JSON.stringify(f.s.document)).toBe(before);
    });
    it('[change] '+action+' refuses a new current time before its captured render updates',async()=>{
      const f=editing('root',0);f.state.canvasAnimation={playing:false,illustrationTimeMs:500};await f.start(action);await f.drain();
      expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);
    });
  }
  it('[change] conversion rechecks its captured pose before requesting the next lock',async()=>{
    const f=editing('root',500);let complete!:()=>void;f.pointerFinishRef.current=new Promise<void>(resolve=>{complete=resolve;});
    const pending=f.start('convert');expect(f.acquire).not.toHaveBeenCalled();f.state.canvasAnimation={playing:false,illustrationTimeMs:600};
    complete();await pending;await f.drain();expect(f.acquire).toHaveBeenCalledTimes(finalSubject?0:1);expect(f.backend).toHaveBeenCalledTimes(finalSubject?0:1);
  });
  it.each(['delete','insert','drag','handle'] as const)('%s preserves the existing playback pause before capturing the node edit',async action=>{
    const f=editing('root',500);f.state.canvasAnimation={playing:true,illustrationTimeMs:500};const before=JSON.stringify(f.s.document);
    await f.start(action);await f.drain();expect(f.state.setCanvasAnimation).toHaveBeenCalledExactlyOnceWith({playing:false,illustrationTimeMs:500});
    expect(f.backend).toHaveBeenCalledOnce();expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-node-lock');expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it.each(['revision','selection','pose'] as const)('[change] stale %s does not paint a retired node preview',async reason=>{
    const f=editing('root',500);f.beginDrag();expect(f.gestureRef.current).toBeDefined();
    if(reason==='revision')f.state.snapshot.activeDocument={...f.s.document,revision:1};if(reason==='selection')f.state.selectedEntityIds=[];if(reason==='pose')f.state.canvasAnimation={playing:false,illustrationTimeMs:600};
    const render=rendering(f,'preview',500);expect(render.drawn).toHaveLength(finalSubject?0:1);await f.finish(f.event(f.world(48,24)));expect(f.release).toHaveBeenCalledOnce();
  });
});

describe('world frame bounds and legacy coordinate compatibility',()=>{
  it.each(['path singular','parent singular','non-finite parent','overflowed composition'] as const)('[change] refuses %s without producing a world frame',reason=>{
    const f=editing('nested');
    if(reason==='path singular')f.s.path.transform.scaleX=0;
    if(reason==='parent singular')f.s.parents[0].transform.scaleY=0;
    if(reason==='non-finite parent')f.s.parents[0].transform.x=Number.POSITIVE_INFINITY;
    if(reason==='overflowed composition'){f.s.parents[0].transform.scaleX=1e200;f.s.parents[1].transform.scaleX=1e200;}
    const before=JSON.stringify(f.s.document),frame=frames(f.s.document)(f.s.path);expect(Boolean(frame)).toBe(!finalSubject);expect(JSON.stringify(f.s.document)).toBe(before);
    expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();
  });
  it.each(['foreign path descriptor','detached path'] as const)('[change] refuses %s in the render-frame query',reason=>{
    const f=editing('translated'),object=reason==='foreign path descriptor'?structuredClone(f.s.path):f.s.path;
    if(reason==='detached path')f.s.parents.at(-1)!.childIds=[];
    const frame=frames(f.s.document)(object);expect(Boolean(frame)).toBe(!finalSubject);expect(f.backend).not.toHaveBeenCalled();
  });
  it('[change] samples hidden parent visibility before geometry or lock acquisition',async()=>{
    const f=editing('translated',500);keyframe(f.s,f.s.parents[0],{},false);await f.start('convert');await f.drain();
    expect(f.acquire).not.toHaveBeenCalled();expect(f.backend).not.toHaveBeenCalled();const render=rendering(f,'markers',500);expect(render.rectangles).toHaveLength(finalSubject?0:3);
  });
  it.each(['root','nested'] as const)('%s retains the two-argument object-local conversion contract',arrangement=>{
    const f=editing(arrangement);f.s.path.transform={...f.s.path.transform,x:7,y:11,rotation:23,scaleX:1.2,scaleY:0.8};
    const world=point(80,70),local=HitTest.worldToLocal(f.s.path,world),expected=referenceMatrix(f.s,undefined,false).inverse().transformPoint(new DOMPoint(world.x,world.y));
    expect(local.x).toBeCloseTo(expected.x,3);expect(local.y).toBeCloseTo(expected.y,3);
  });
  it('[change] fresh snapshot queries reflect new parent transforms and leave the prior frame intact',()=>{
    const f=editing('translated'),prior=frames(f.s.document)(f.s.path);if(!prior)throw new Error('Expected prior frame');const before=matrixValues(prior.matrix);
    const next=structuredClone(f.s.document),parent=next.objects[f.s.parents[0].id];parent.transform.x+=40;
    const nextPath=next.objects.path;if(nextPath.type!=='path'||parent.type!=='group')throw new Error('Expected path and group');
    const current=frames(next)(nextPath);if(!current)throw new Error('Expected next frame');expect(current.matrix.e! - prior.matrix.e!).toBeCloseTo(finalSubject?40:0,3);expect(matrixValues(prior.matrix)).toEqual(before);
  });
  it('reads a frozen canonical snapshot without mutating geometry or membership',()=>{
    const f=editing('nested'),freeze=(value:unknown):void=>{if(!value||typeof value!=='object'||Object.isFrozen(value))return;for(const child of Object.values(value))freeze(child);Object.freeze(value);};
    const before=JSON.stringify(f.s.document);freeze(f.s.document);const frame=frames(f.s.document)(f.s.path);expect(frame).toBeDefined();if(!frame)throw new Error('Expected frozen frame');
    const local=frame.toLocal(f.world(40,20));expect(Number.isFinite(local?.x)).toBe(true);expect(Number.isFinite(local?.y)).toBe(true);expect(JSON.stringify(f.s.document)).toBe(before);
  });
});
