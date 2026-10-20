import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas, DOMPoint } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, type IllustrationObject, type PathObject, type ShapeObject, type StrokeStyle, type Transform, type VectorLayer } from '@aidraw/core';
import { approximateLocalObjectBounds } from '../../src/common/illustration-geometry';
import { createIllustrationObjectWorldFrames, objectMatrix } from '../../src/renderer/canvas/illustration-hit-test';

const subject=process.env.AIDRAW_REVEAL_AFFINE_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted reveal affine subject is required.');
const finalSubject=subject==='final',timestamp='2026-10-20T00:00:00.000Z';
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX);let revealSource='',applySource='';
function locate(node:ts.Node){if(ts.isCallExpression(node)&&node.expression.getText(tree)==='useEffect'){const callback=node.arguments[0];if(callback&&ts.isArrowFunction(callback)&&callback.body.getText(tree).includes('handledRevealRef.current = revealRequest.id;')){if(revealSource)throw new Error('Ambiguous reveal effect');revealSource=callback.getText(tree);}}if(ts.isFunctionDeclaration(node)&&node.name?.text==='applyObjectTransform')applySource=node.getText(tree);ts.forEachChild(node,locate);}
locate(tree);if(!revealSource||!applySource)throw new Error('Missing actual renderer reveal or affine source');
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
const applyTransform=expression(applySource,{});
const stroke:StrokeStyle={paint:{kind:'none'},width:0,opacity:1,lineCap:'round',lineJoin:'round',dash:[]};
function scene(transform:Partial<Transform>={},path=false){
 const document=createIllustrationDocument('Reveal affine'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');
 document.artboard.width=1000;document.artboard.height=800;
 const common={id:'revealed-object',revision:0,name:'Revealed object',createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:{...IDENTITY_TRANSFORM,x:240,y:180,...transform},fill:{kind:'none' as const},stroke};
 const object:ShapeObject|PathObject=path?{...common,type:'path',pathData:'M -20 10 L 140 90 Z',closed:true,fillRule:'nonzero'}:{...common,type:'shape',shape:'rectangle',width:120,height:80};
 document.objects={[object.id]:object};layer.objectIds=[object.id];return{document,layer,object};
}
function editing(transform:Partial<Transform>={},scale=1,path=false){
 const s=scene(transform,path),handledRevealRef={current:undefined as string|undefined},pan=vi.fn<(value:{x:number;y:number})=>void>(),context:Record<string,any>={document:s.document,revealRequest:{id:'reveal-1',documentId:s.document.id,objectId:s.object.id},handledRevealRef,view:{scale},setPan:pan,approximateLocalObjectBounds,objectMatrix,createIllustrationObjectWorldFrames},run=()=>expression(revealSource,context)();
 return{s,context,handledRevealRef,pan,run,scale};
}
type Editing=ReturnType<typeof editing>;
function renderedCenter(object:IllustrationObject,complete=true){const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;applyTransform(context,complete?object:{...object,transform:{...object.transform,rotation:0,skewX:0,skewY:0}});const bounds=approximateLocalObjectBounds(object),point=context.getTransform().transformPoint(new DOMPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2));return{x:point.x,y:point.y};}
function expectPan(f:Editing,object:IllustrationObject=f.s.object){const center=renderedCenter(object,finalSubject),value=f.pan.mock.calls.at(-1)?.[0];expect(value).toBeDefined();expect(value!.x).toBeCloseTo((f.s.document.artboard.width/2-center.x)*f.scale,3);expect(value!.y).toBeCloseTo((f.s.document.artboard.height/2-center.y)*f.scale,3);expect(Number.isFinite(value!.x)&&Number.isFinite(value!.y)).toBe(true);}

const transforms:{name:string;change:boolean;transform:Partial<Transform>}[]=[{"name":"quarter rotation","change":true,"transform":{"rotation":90}},{"name":"negative rotation","change":true,"transform":{"rotation":-35}},{"name":"horizontal skew","change":true,"transform":{"skewX":18}},{"name":"vertical skew","change":true,"transform":{"skewY":-12}},{"name":"rotated nonuniform mirror","change":true,"transform":{"rotation":28,"scaleX":-1.7,"scaleY":0.6}},{"name":"rotated double skew","change":true,"transform":{"rotation":-22,"scaleX":1.2,"scaleY":0.7,"skewX":15,"skewY":-8}},{"name":"zero horizontal scale with rotation","change":true,"transform":{"rotation":90,"scaleX":0}},{"name":"zero vertical scale with skew","change":true,"transform":{"scaleY":0,"skewX":20}},{"name":"translation","change":false,"transform":{"x":-40,"y":900}},{"name":"nonuniform scale","change":false,"transform":{"scaleX":2,"scaleY":0.6}},{"name":"mirror","change":false,"transform":{"scaleX":-1,"scaleY":1.2}},{"name":"zero horizontal scale","change":false,"transform":{"scaleX":0}},{"name":"zero vertical scale","change":false,"transform":{"scaleY":0}}];
describe('actual illustration reveal effect own-object affine centering',()=>{
 for(const spec of transforms)for(const scale of[0.5,1,3])it((spec.change?'[change] ':'')+'centers '+spec.name+' at viewport scale '+scale,()=>{
  const f=editing(spec.transform,scale),before=JSON.stringify(f.s.document);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expect(f.handledRevealRef.current).toBe('reveal-1');expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const spec of[{name:'rotated',transform:{rotation:90},change:true},{name:'skewed',transform:{skewX:18,scaleX:1.3},change:true},{name:'translated mirror',transform:{scaleX:-1},change:false}])for(const scale of[0.5,3])it((spec.change?'[change] ':'')+'uses nonzero path local bounds for '+spec.name+' at scale '+scale,()=>{
  const f=editing(spec.transform,scale,true);expect(approximateLocalObjectBounds(f.s.object)).toEqual({x:-20,y:10,width:160,height:80});f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);
 });
 for(const flags of[{visible:false,locked:false},{visible:true,locked:true},{visible:false,locked:true}])it('[change] retains reveal availability for '+JSON.stringify(flags),()=>{
  const f=editing({rotation:90},2);Object.assign(f.s.object,flags);f.s.layer.visible=flags.visible;f.s.layer.locked=flags.locked;const before=JSON.stringify(f.s.document);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const refusal of['absent request','different document','missing object','already handled'] as const)it(refusal+' preserves request handling without panning',()=>{
  const f=editing({rotation:90});if(refusal==='absent request')f.context.revealRequest=undefined;if(refusal==='different document')f.context.revealRequest.documentId='other-document';if(refusal==='missing object')delete f.s.document.objects[f.s.object.id];if(refusal==='already handled')f.handledRevealRef.current='reveal-1';f.run();expect(f.pan).not.toHaveBeenCalled();expect(f.handledRevealRef.current).toBe(refusal==='already handled'?'reveal-1':undefined);
 });
 it('[change] handles the same reveal only once even when zoom and document identity change',()=>{
  const f=editing({rotation:90},2);f.run();expectPan(f);f.context.view.scale=4;f.context.document=structuredClone(f.s.document);f.run();expect(f.pan).toHaveBeenCalledOnce();expect(f.handledRevealRef.current).toBe('reveal-1');
 });
 it('[change] accepts a distinct later request for the same object',()=>{
  const f=editing({rotation:90});f.run();f.context.revealRequest={...f.context.revealRequest,id:'reveal-2'};f.run();expect(f.pan).toHaveBeenCalledTimes(2);expectPan(f);expect(f.handledRevealRef.current).toBe('reveal-2');
 });
 it('[change] retries an unhandled request when its missing target becomes available',()=>{
  const f=editing({skewX:18});delete f.s.document.objects[f.s.object.id];f.run();expect(f.pan).not.toHaveBeenCalled();expect(f.handledRevealRef.current).toBeUndefined();f.s.document.objects[f.s.object.id]=f.s.object;f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);
 });
 it('[change] retries a document-mismatched request after the matching document is rendered',()=>{
  const f=editing({rotation:-35});f.context.document={...f.s.document,id:'other-document'};f.run();expect(f.pan).not.toHaveBeenCalled();expect(f.handledRevealRef.current).toBeUndefined();f.context.document=f.s.document;f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);
 });
 it('[change] consumes the current rendered object pose from a same-ID document clone',()=>{
  const f=editing(),rendered=structuredClone(f.s.document),object=rendered.objects[f.s.object.id];object.transform={...object.transform,rotation:90,skewX:12};f.context.document=rendered;f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f,object);expect(f.s.object.transform.rotation).toBe(0);
 });
 it('[change] reads a frozen canonical document without editing it',()=>{
  const f=editing({rotation:90,skewY:12},0.5),before=JSON.stringify(f.s.document);Object.freeze(f.s.object.transform);Object.freeze(f.s.object);Object.freeze(f.s.document.objects);Object.freeze(f.s.document);f.run();expect(f.pan).toHaveBeenCalledOnce();expectPan(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('[change] places the known quarter-rotated local center at the artboard center',()=>{
  const f=editing({rotation:90},3),center=renderedCenter(f.s.object);expect(center.x).toBeCloseTo(200,3);expect(center.y).toBeCloseTo(240,3);f.run();expectPan(f);expect(f.pan.mock.calls[0][0]).toEqual(finalSubject?{x:900,y:480}:{x:600,y:540});
 });
});
