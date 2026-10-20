import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas, DOMPoint } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, type GroupObject, type IllustrationDocument, type IllustrationObject, type PathObject, type ShapeObject, type StrokeStyle, type Transform, type VectorLayer } from '@aidraw/core';
import { approximateLocalObjectBounds } from '../../src/common/illustration-geometry';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { createIllustrationObjectWorldFrames, objectMatrix } from '../../src/renderer/canvas/illustration-hit-test';

const subject=process.env.AIDRAW_REVEAL_WORLD_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted reveal world subject is required.');
const finalSubject=subject==='final',timestamp='2026-10-20T00:00:00.000Z';
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX);let revealSource='',applySource='';
function locate(node:ts.Node){if(ts.isCallExpression(node)&&node.expression.getText(tree)==='useEffect'){const callback=node.arguments[0];if(callback&&ts.isArrowFunction(callback)&&callback.body.getText(tree).includes('handledRevealRef.current = revealRequest.id;')){if(revealSource)throw new Error('Ambiguous reveal effect');revealSource=callback.getText(tree);}}if(ts.isFunctionDeclaration(node)&&node.name?.text==='applyObjectTransform')applySource=node.getText(tree);ts.forEachChild(node,locate);}
locate(tree);if(!revealSource||!applySource)throw new Error('Missing actual renderer reveal or affine source');
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
const applyTransform=expression(applySource,{});
const stroke:StrokeStyle={paint:{kind:'none'},width:0,opacity:1,lineCap:'round',lineJoin:'round',dash:[]};
function scene(chain:Partial<Transform>[]=[],transform:Partial<Transform>={},path=false){
 const document=createIllustrationDocument('Reveal through groups'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');
 document.artboard.width=1000;document.artboard.height=800;
 const common={id:'revealed-object',revision:0,name:'Revealed object',createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:{...IDENTITY_TRANSFORM,x:40,y:60,...transform},fill:{kind:'none' as const},stroke};
 const object:ShapeObject|PathObject=path?{...common,type:'path',pathData:'M -20 10 L 140 90 Z',closed:true,fillRule:'nonzero'}:{...common,type:'shape',shape:'rectangle',width:120,height:80};
 document.objects={[object.id]:object};const groups:GroupObject[]=[];let childId=object.id;for(let i=chain.length-1;i>=0;i--){const group:GroupObject={id:'reveal-parent-'+i,revision:0,name:'Reveal parent '+i,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal',transform:{...IDENTITY_TRANSFORM,...chain[i]},type:'group',childIds:[childId]};document.objects[group.id]=group;groups.unshift(group);childId=group.id;}layer.objectIds=[childId];return{document,layer,object,groups};
}
function editing(chain:Partial<Transform>[]=[],transform:Partial<Transform>={},scale=1,path=false){
 const s=scene(chain,transform,path),handledRevealRef={current:undefined as string|undefined},pan=vi.fn<(value:{x:number;y:number})=>void>(),context:Record<string,any>={document:s.document,revealRequest:{id:'reveal-1',documentId:s.document.id,objectId:s.object.id},handledRevealRef,view:{scale},setPan:pan,approximateLocalObjectBounds,objectMatrix,createIllustrationObjectWorldFrames},run=()=>expression(revealSource,context)();
 return{s,context,handledRevealRef,pan,run,scale};
}
type Editing=ReturnType<typeof editing>;
function nativeCenter(object:IllustrationObject,groups:GroupObject[]=[]){const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;for(const group of groups)applyTransform(context,group);applyTransform(context,object);const bounds=approximateLocalObjectBounds(object),point=context.getTransform().transformPoint(new DOMPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2));return{x:point.x,y:point.y};}
function expectPan(f:Editing,object:IllustrationObject=f.s.object,groups:GroupObject[]=finalSubject?f.s.groups:[]){const center=nativeCenter(object,groups),value=f.pan.mock.calls.at(-1)?.[0];expect(value).toBeDefined();expect(value!.x).toBeCloseTo((f.s.document.artboard.width/2-center.x)*f.scale,3);expect(value!.y).toBeCloseTo((f.s.document.artboard.height/2-center.y)*f.scale,3);expect(Number.isFinite(value!.x)&&Number.isFinite(value!.y)).toBe(true);}
function revealFrame(document:IllustrationDocument,object:IllustrationObject){const options={allowSingularBounds:true,purpose:'reveal' as const};return createIllustrationObjectWorldFrames(document,undefined,options)(object);}
function expectFrame(f:Editing){const frame=revealFrame(f.s.document,f.s.object);expect(frame).toBeDefined();const bounds=approximateLocalObjectBounds(f.s.object),x=bounds.x+bounds.width/2,y=bounds.y+bounds.height/2,center=nativeCenter(f.s.object,f.s.groups);expect(frame!.matrix.a*x+frame!.matrix.c*y+frame!.matrix.e).toBeCloseTo(center.x,3);expect(frame!.matrix.b*x+frame!.matrix.d*y+frame!.matrix.f).toBeCloseTo(center.y,3);}

const scenarios:{name:string;chain:Partial<Transform>[]}[]=[{"name":"translated parent","chain":[{"x":300,"y":200}]},{"name":"rotated parent","chain":[{"x":400,"y":300,"rotation":90}]},{"name":"scaled parent","chain":[{"x":300,"y":200,"scaleX":1.5,"scaleY":0.75}]},{"name":"skewed parent","chain":[{"x":300,"y":200,"skewX":18,"skewY":-8}]},{"name":"mirrored parent","chain":[{"x":400,"y":300,"scaleX":-1}]},{"name":"rotated scaled parent","chain":[{"x":450,"y":350,"rotation":25,"scaleX":1.7,"scaleY":0.6}]},{"name":"nested parents","chain":[{"x":300,"y":200,"rotation":15,"scaleX":1.2},{"x":40,"y":30,"rotation":-20,"skewX":12}]},{"name":"nested mirror","chain":[{"x":500,"y":300,"scaleX":-1},{"x":40,"y":30,"rotation":40,"scaleY":1.2}]}];
const flags=['hidden object','locked object','hidden vector layer','locked vector layer','hidden ancestor','locked ancestor'] as const;
function applyFlag(f:Editing,flag:typeof flags[number]){if(flag==='hidden object')f.s.object.visible=false;if(flag==='locked object')f.s.object.locked=true;if(flag==='hidden vector layer')f.s.layer.visible=false;if(flag==='locked vector layer')f.s.layer.locked=true;if(flag==='hidden ancestor')f.s.groups[0].visible=false;if(flag==='locked ancestor')f.s.groups[0].locked=true;}
describe('actual illustration reveal through structurally admitted ancestor frames',()=>{
 for(const spec of scenarios)for(const transform of[{}, {rotation:25,scaleX:1.3,scaleY:0.7,skewX:12}] as Partial<Transform>[])for(const scale of[0.5,3])it('[change] centers '+spec.name+' with own pose '+JSON.stringify(transform)+' at scale '+scale,()=>{
  const f=editing(spec.chain,transform,scale),before=JSON.stringify(f.s.document);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expectFrame(f);expect(f.handledRevealRef.current).toBe('reveal-1');expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const transform of[{x:300,y:200,scaleX:0},{x:300,y:200,scaleY:0}])for(const scale of[0.5,3])it('[change] centers a finite forward frame through singular parent '+JSON.stringify(transform)+' at scale '+scale,()=>{
  const f=editing([transform],{},scale);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expectFrame(f);expect(revealFrame(f.s.document,f.s.object)?.toLocal({x:0,y:0,pressure:0.5})).toBeUndefined();
 });
 for(const flag of flags)it('[change] retains reveal through a '+flag+' without changing default editing eligibility',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:20,skewY:-6},2);applyFlag(f,flag);const before=JSON.stringify(f.s.document);expect(createIllustrationSelectionEligibility(f.s.document)(f.s.object)).toBe(false);expect(createIllustrationObjectWorldFrames(f.s.document,undefined,{allowSingularBounds:true})(f.s.object)).toBeUndefined();const frame=revealFrame(f.s.document,f.s.object);expect(Boolean(frame)).toBe(finalSubject);if(finalSubject)expectFrame(f);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('[change] retains reveal when the target, vector layer and all ancestors are hidden and locked',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:30});for(const object of[f.s.object,...f.s.groups]){object.visible=false;object.locked=true;}f.s.layer.visible=false;f.s.layer.locked=true;expect(createIllustrationSelectionEligibility(f.s.document)(f.s.object)).toBe(false);expect(Boolean(revealFrame(f.s.document,f.s.object))).toBe(finalSubject);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);
 });
 it('[change] retains reveal through a hidden and locked parent layer without bypassing layer membership',()=>{
  const f=editing(scenarios[0].chain),{objectIds,...base}=f.s.layer;expect(objectIds).toEqual([f.s.groups[0].id]);const parentLayer={...base,id:'parent-layer',type:'group' as const,childIds:[f.s.layer.id],visible:false,locked:true};f.s.document.layers[parentLayer.id]=parentLayer;f.s.layer.parentId=parentLayer.id;f.s.document.layerIds=[parentLayer.id];expect(createIllustrationSelectionEligibility(f.s.document)(f.s.object)).toBe(false);expect(Boolean(revealFrame(f.s.document,f.s.object))).toBe(finalSubject);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);
 });
 it('[change] composes nonzero path local bounds with the complete ancestor and object frame',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:30,scaleX:1.2,skewX:8},3,true);expect(approximateLocalObjectBounds(f.s.object)).toEqual({x:-20,y:10,width:160,height:80});f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expectFrame(f);
 });
 it('[change] reads a frozen grouped snapshot without changing its objects, parents or layers',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:35},0.5),before=JSON.stringify(f.s.document);for(const object of[f.s.object,...f.s.groups]){Object.freeze(object.transform);if(object.type==='group')Object.freeze(object.childIds);Object.freeze(object);}Object.freeze(f.s.layer.objectIds);Object.freeze(f.s.layer);Object.freeze(f.s.document.objects);Object.freeze(f.s.document.layers);Object.freeze(f.s.document);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('[change] composes ancestors from the current rendered same-ID snapshot rather than the older document',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:35},2),rendered=structuredClone(f.s.document),groups=f.s.groups.map(group=>rendered.objects[group.id] as GroupObject);groups[0].transform.x+=200;groups[0].transform.rotation+=15;f.context.document=rendered;f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f,rendered.objects[f.s.object.id],finalSubject?groups:[]);expect(f.s.groups[0].transform.x).toBe(scenarios.at(-1)!.chain[0].x);
 });
 it('[change] handles an ancestor change only when a distinct reveal request arrives',()=>{
  const f=editing(scenarios[0].chain,{},2);f.run();expectPan(f);const first={...f.pan.mock.calls[0][0]};f.s.groups[0].transform.x+=100;f.run();expect(f.pan).toHaveBeenCalledOnce();expect(f.pan.mock.calls[0][0]).toEqual(first);f.context.revealRequest={...f.context.revealRequest,id:'reveal-2'};f.run();expect(f.pan).toHaveBeenCalledTimes(2);expectPan(f);expect(f.handledRevealRef.current).toBe('reveal-2');
 });
 it('[change] captures the reveal purpose once for the query-local frame cache',()=>{
  const f=editing(scenarios[0].chain);f.s.groups[0].visible=false;const options:{allowSingularBounds:boolean;purpose:'selection'|'reveal'}={allowSingularBounds:true,purpose:'reveal'},query=createIllustrationObjectWorldFrames(f.s.document,undefined,options);options.purpose='selection';expect(Boolean(query(f.s.object))).toBe(finalSubject);expect(createIllustrationObjectWorldFrames(f.s.document)(f.s.object)).toBeUndefined();
 });
 it('[change] captures an explicit hidden/locked membership opt-in once without changing default eligibility',()=>{
  const f=editing(scenarios[0].chain);f.s.groups[0].locked=true;const options={includeHiddenAndLocked:true},query=createIllustrationSelectionEligibility(f.s.document,options);options.includeHiddenAndLocked=false;expect(query(f.s.object)).toBe(finalSubject);expect(createIllustrationSelectionEligibility(f.s.document)(f.s.object)).toBe(false);
 });
 const invalid:{name:string;change:(f:Editing)=>void}[]=[
  {name:'duplicate object ownership',change:f=>{const other:GroupObject={...f.s.groups[0],id:'other-owner',childIds:[f.s.object.id]};f.s.document.objects[other.id]=other;f.s.layer.objectIds.push(other.id);}},
  {name:'repeated child membership',change:f=>{f.s.groups.at(-1)!.childIds.push(f.s.object.id);}},
  {name:'cyclic object ancestry',change:f=>{f.s.groups.at(-1)!.childIds.push(f.s.groups[0].id);}},
  {name:'detached vector layer',change:f=>{f.s.document.layerIds=[];}},
  {name:'unlisted object root',change:f=>{f.s.layer.objectIds=[];}},
  {name:'cross-layer object parent',change:f=>{f.s.groups.at(-1)!.layerId='other-layer';}},
  {name:'inconsistent canonical object key',change:f=>{f.s.object.id='mismatched-object-id';}},
  {name:'missing ancestor membership',change:f=>{f.s.groups[0].childIds=[];}},
 ];
 for(const spec of invalid)it('retains the existing own-object fallback for '+spec.name,()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25,skewX:12},2);spec.change(f);const before=JSON.stringify(f.s.document);expect(revealFrame(f.s.document,f.s.object)).toBeUndefined();f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f,f.s.object,[]);expect(f.handledRevealRef.current).toBe('reveal-1');expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('retains an ordinary root object frame with the explicit reveal purpose',()=>{
  const f=editing([],{rotation:35,scaleX:-1.2,skewX:12},2);expectFrame(f);expect(createIllustrationSelectionEligibility(f.s.document)(f.s.object)).toBe(true);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);
 });
 it('retains the existing 100 px group-local bounds instead of introducing aggregate group geometry',()=>{
  const f=editing(scenarios.at(-1)!.chain),group=f.s.groups[0];f.context.revealRequest.objectId=group.id;expect(approximateLocalObjectBounds(group)).toEqual({x:0,y:0,width:100,height:100});f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f,group,[]);
 });
});
