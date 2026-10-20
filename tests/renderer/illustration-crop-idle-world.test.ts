import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, type GroupObject, type ImageObject, type Transform, type VectorLayer } from '@aidraw/core';
import { createIllustrationObjectWorldFrames, objectMatrix } from '../../src/renderer/canvas/illustration-hit-test';

const subject=process.env.AIDRAW_CROP_IDLE_WORLD_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted idle crop world subject is required.');
const finalSubject=subject==='final',timestamp='2026-10-20T00:00:00.000Z';
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('canvas.tsx',source,99,true,ts.ScriptKind.TSX);let idleSource='',applySource='',dependenciesSource='';
function locate(node:ts.Node){if(ts.isIfStatement(node)&&node.expression.getText(tree)==="tool === 'crop' && !gesture"){if(idleSource)throw new Error('Ambiguous idle crop branch');idleSource=node.getText(tree);let cursor:ts.Node|undefined=node.parent;while(cursor&&!(ts.isCallExpression(cursor)&&cursor.expression.getText(tree)==='useEffect'))cursor=cursor.parent;if(cursor&&ts.isCallExpression(cursor)&&cursor.arguments[1])dependenciesSource=cursor.arguments[1].getText(tree);}if(ts.isFunctionDeclaration(node)&&node.name?.text==='applyObjectTransform')applySource=node.getText(tree);ts.forEachChild(node,locate);}
locate(tree);if(!idleSource||!applySource||!dependenciesSource)throw new Error('Missing actual idle crop or affine source');
function expression(text:string,context:Record<string,any>):(...args:any[])=>any{const code=ts.transpileModule('const value=('+text+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS}}).outputText;return runInNewContext('(()=>{'+code+';return value;})()',context);}
const applyTransform=expression(applySource,{});
function scene(chain:Partial<Transform>[]=[],transform:Partial<Transform>={},cropped=false){
 const document=createIllustrationDocument('Idle crop frame'),layer=Object.values(document.layers).find((value):value is VectorLayer=>value.type==='vector');if(!layer)throw new Error('Expected vector layer');
 const image:ImageObject={id:'crop-image',revision:0,name:'Crop image',createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal',transform:{...IDENTITY_TRANSFORM,x:40,y:60,...transform},type:'image',assetId:'image-asset',width:120,height:80,sourceWidth:240,sourceHeight:160,filters:[],...(cropped?{crop:{x:10,y:20,width:200,height:120}}:{})};
 document.assets[image.assetId]={id:image.assetId,name:'Embedded test metadata',mimeType:'image/png',byteLength:0,sha256:'0'.repeat(64),source:'embedded'};document.objects={[image.id]:image};const groups:GroupObject[]=[];let childId=image.id;for(let i=chain.length-1;i>=0;i--){const group:GroupObject={id:'crop-parent-'+i,revision:0,name:'Crop parent '+i,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId:layer.id,visible:true,locked:false,opacity:1,blendMode:'normal',transform:{...IDENTITY_TRANSFORM,...chain[i]},type:'group',childIds:[childId]};document.objects[group.id]=group;groups.unshift(group);childId=group.id;}layer.objectIds=[childId];return{document,layer,image,groups};
}
function editing(chain:Partial<Transform>[]=[],transform:Partial<Transform>={},scale=1,cropped=false,timeMs?:number){
 const s=scene(chain,transform,cropped),drawing={strokeStyle:'',fillStyle:'',lineWidth:0,save:vi.fn(),restore:vi.fn(),transform:vi.fn(),strokeRect:vi.fn(),fillRect:vi.fn(),setLineDash:vi.fn()},frames=vi.fn(createIllustrationObjectWorldFrames),context:Record<string,any>={document:s.document,selectedIds:[s.image.id],tool:'crop',gesture:undefined,nodeRenderTimeMs:timeMs,view:{scale},context:drawing,createIllustrationObjectWorldFrames:frames,objectMatrix},run=()=>expression('()=>{'+idleSource+'}',context)();return{s,drawing,frames,context,run,scale};
}
type Editing=ReturnType<typeof editing>;
function nativeMatrix(image:ImageObject,groups:GroupObject[]=[]){const context=createCanvas(1,1).getContext('2d') as unknown as CanvasRenderingContext2D;for(const group of groups)applyTransform(context,group);applyTransform(context,image);const value=context.getTransform();return[value.a,value.b,value.c,value.d,value.e,value.f];}
function expectNoPaint(f:Editing){expect(f.drawing.transform).not.toHaveBeenCalled();expect(f.drawing.strokeRect).not.toHaveBeenCalled();expect(f.drawing.fillRect).not.toHaveBeenCalled();expect(f.drawing.save).not.toHaveBeenCalled();expect(f.drawing.restore).not.toHaveBeenCalled();}
function expectPaint(f:Editing,images:ImageObject[]=[f.s.image],groups:GroupObject[][]=images.map(()=>finalSubject?f.s.groups:[])){
 expect(f.drawing.transform).toHaveBeenCalledTimes(images.length);expect(f.drawing.strokeRect).toHaveBeenCalledTimes(images.length*5);expect(f.drawing.fillRect).toHaveBeenCalledTimes(images.length*4);expect(f.drawing.save).toHaveBeenCalledTimes(images.length);expect(f.drawing.restore).toHaveBeenCalledTimes(images.length);expect(f.drawing.setLineDash).toHaveBeenCalledTimes(images.length*2);
 for(const[index,image]of images.entries()){const matrix=nativeMatrix(image,groups[index]);for(const[i,value]of matrix.entries())expect(f.drawing.transform.mock.calls[index][i]).toBeCloseTo(value,3);expect(f.drawing.strokeRect.mock.calls[index*5]).toEqual([0,0,image.width,image.height]);expect(f.drawing.setLineDash.mock.calls[index*2][0]).toEqual([7/f.scale,4/f.scale]);expect(f.drawing.setLineDash.mock.calls[index*2+1][0]).toEqual([]);const corners=[{x:0,y:0},{x:image.width,y:0},{x:image.width,y:image.height},{x:0,y:image.height}];for(const[i,p]of corners.entries()){const rect=[p.x-4/f.scale,p.y-4/f.scale,8/f.scale,8/f.scale];expect(f.drawing.strokeRect.mock.calls[index*5+1+i]).toEqual(rect);expect(f.drawing.fillRect.mock.calls[index*4+i]).toEqual(rect);}}
 expect(f.drawing.lineWidth).toBe(1.5/f.scale);expect(f.drawing.strokeStyle).toBe('#7454d8');expect(f.drawing.fillStyle).toBe('#fff');
}

function dependencyValues(f:Editing):unknown[]{return expression('()=>'+dependenciesSource,{brushPreset:undefined,brushSize:undefined,color:undefined,imageRevision:0,opacity:undefined,pathPoints:undefined,playbacks:undefined,size:undefined,...f.context})();}

const scenarios:{name:string;chain:Partial<Transform>[]}[]=[{"name":"translated parent","chain":[{"x":300,"y":200}]},{"name":"rotated parent","chain":[{"x":400,"y":300,"rotation":90}]},{"name":"scaled parent","chain":[{"x":300,"y":200,"scaleX":1.5,"scaleY":0.75}]},{"name":"skewed parent","chain":[{"x":300,"y":200,"skewX":18,"skewY":-8}]},{"name":"mirrored parent","chain":[{"x":400,"y":300,"scaleX":-1}]},{"name":"rotated scaled parent","chain":[{"x":450,"y":350,"rotation":25,"scaleX":1.7,"scaleY":0.6}]},{"name":"nested parents","chain":[{"x":300,"y":200,"rotation":15,"scaleX":1.2},{"x":40,"y":30,"rotation":-20,"skewX":12}]},{"name":"nested mirror","chain":[{"x":500,"y":300,"scaleX":-1},{"x":40,"y":30,"rotation":40,"scaleY":1.2}]}];
const flags=['hidden image','locked image','hidden vector layer','locked vector layer','hidden ancestor','locked ancestor'] as const;
function applyFlag(f:Editing,flag:typeof flags[number]){if(flag==='hidden image')f.s.image.visible=false;if(flag==='locked image')f.s.image.locked=true;if(flag==='hidden vector layer')f.s.layer.visible=false;if(flag==='locked vector layer')f.s.layer.locked=true;if(flag==='hidden ancestor')f.s.groups[0].visible=false;if(flag==='locked ancestor')f.s.groups[0].locked=true;}
describe('actual idle crop outlines in the static authored world frame',()=>{
 for(const spec of scenarios)for(const scale of[0.5,3])it('[change] paints idle crop through '+spec.name+' at scale '+scale,()=>{
  const f=editing(spec.chain,{rotation:25,scaleX:1.3,scaleY:0.7,skewX:12},scale),before=JSON.stringify(f.s.document);f.run();expectPaint(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const transform of[{}, {rotation:90}, {rotation:25,scaleX:-1.3,scaleY:0.7,skewX:12}] as Partial<Transform>[])for(const scale of[0.5,3])for(const cropped of[false,true])it('retains root crop geometry '+JSON.stringify(transform)+' scale '+scale+' existing crop '+cropped,()=>{
  const f=editing([],transform,scale,cropped),before=JSON.stringify(f.s.document);f.run();expectPaint(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const flag of flags)it('[change] omits static editing affordances for a '+flag,()=>{
  const f=editing(scenarios.at(-1)!.chain,{},2);applyFlag(f,flag);const before=JSON.stringify(f.s.document);f.run();if(finalSubject)expectNoPaint(f);else expectPaint(f,[f.s.image],[[]]);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const kind of['singular horizontal parent','singular vertical parent','singular image'] as const)it('[change] omits static crop handles for '+kind,()=>{
  const chain=kind==='singular horizontal parent'?[{x:300,y:200,scaleX:0}]:kind==='singular vertical parent'?[{x:300,y:200,scaleY:0}]:scenarios[0].chain,f=editing(chain,kind==='singular image'?{scaleX:0}:{},2);f.run();if(finalSubject)expectNoPaint(f);else expectPaint(f,[f.s.image],[[]]);
 });
 const invalid:{name:string;change:(f:Editing)=>void}[]=[
  {name:'unlisted object root',change:f=>{f.s.layer.objectIds=[];}},
  {name:'ambiguous child ownership',change:f=>{const group:GroupObject={...f.s.groups[0],id:'other-owner',childIds:[f.s.image.id]};f.s.document.objects[group.id]=group;f.s.layer.objectIds.push(group.id);}},
  {name:'cyclic object ancestry',change:f=>{f.s.groups.at(-1)!.childIds.push(f.s.groups[0].id);}},
  {name:'inconsistent canonical key',change:f=>{f.s.image.id='other-image-id';}},
  {name:'detached vector layer',change:f=>{f.s.document.layerIds=[];}},
 ];
 for(const spec of invalid)it('[change] omits static crop handles for '+spec.name,()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25},2);spec.change(f);const before=JSON.stringify(f.s.document);f.run();if(finalSubject)expectNoPaint(f);else expectPaint(f,[f.s.image],[[]]);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 for(const guard of['another tool','active crop gesture','active move gesture'] as const)it(guard+' leaves the idle branch untouched',()=>{
  const f=editing(scenarios[0].chain);if(guard==='another tool')f.context.tool='select';else f.context.gesture={kind:guard==='active crop gesture'?'crop':'move'};f.run();expectNoPaint(f);expect(f.frames).not.toHaveBeenCalled();
 });
 for(const target of['missing object','non-image object'] as const)it(target+' has no idle crop outline',()=>{
  const f=editing(scenarios[0].chain);f.context.selectedIds=[target==='missing object'?'missing-object':f.s.groups[0].id];f.run();expectNoPaint(f);
 });
 for(const time of[0,500,Number.NaN,Number.POSITIVE_INFINITY,Number.NEGATIVE_INFINITY])it('retains the legacy own-matrix overlay at rendered time '+String(time),()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25,skewY:-8},2,true,time);f.s.image.visible=false;f.s.image.locked=true;f.run();expectPaint(f,[f.s.image],[[]]);expect(f.frames).not.toHaveBeenCalled();
 });
 it('[change] reads frozen grouped image metadata without changing crop or parents',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25},0.5,true),before=JSON.stringify(f.s.document);for(const object of[f.s.image,...f.s.groups]){Object.freeze(object.transform);if(object.type==='group')Object.freeze(object.childIds);Object.freeze(object);}Object.freeze(f.s.layer.objectIds);Object.freeze(f.s.layer);Object.freeze(f.s.document.objects);Object.freeze(f.s.document.layers);Object.freeze(f.s.document);f.run();expectPaint(f);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('[change] shares one static world-frame query for grouped and root selected images',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25},2,true),root:ImageObject={...structuredClone(f.s.image),id:'root-image',width:60,height:50,transform:{...IDENTITY_TRANSFORM,x:700,y:500}};f.s.document.objects[root.id]=root;f.s.layer.objectIds.push(root.id);f.context.selectedIds=[f.s.image.id,root.id];const before=JSON.stringify(f.s.document);f.run();expectPaint(f,[f.s.image,root],[finalSubject?f.s.groups:[],[]]);expect(f.frames).toHaveBeenCalledTimes(finalSubject?1:0);expect(JSON.stringify(f.s.document)).toBe(before);
 });
 it('[change] retains duplicate selected-ID painting while reusing one frame resolver',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25},2);f.context.selectedIds=[f.s.image.id,f.s.image.id];f.run();expectPaint(f,[f.s.image,f.s.image]);expect(f.frames).toHaveBeenCalledTimes(finalSubject?1:0);
 });
 it('[change] uses canonical images and ancestors from the current rendered snapshot clone',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25},2),document=structuredClone(f.s.document),image=document.objects[f.s.image.id] as ImageObject,groups=f.s.groups.map(group=>document.objects[group.id] as GroupObject);groups[0].transform.x+=100;f.context.document=document;f.run();expectPaint(f,[image],[finalSubject?groups:[]]);expect(f.s.groups[0].transform.x).toBe(scenarios.at(-1)!.chain[0].x);
 });
 it('[change] repaints static and timeline matrix paths on a stable-document time transition',()=>{
  const f=editing(scenarios.at(-1)!.chain,{rotation:25},2),document=f.s.document,before=JSON.stringify(document);let previous:unknown[]|undefined;
  const render=()=>{const next=dependencyValues(f);if(!previous||previous.length!==next.length||next.some((value,index)=>!Object.is(value,previous![index])))f.run();previous=next;};
  render();f.context.nodeRenderTimeMs=0;render();f.context.nodeRenderTimeMs=undefined;render();expect(f.context.document).toBe(document);
  if(finalSubject){expectPaint(f,[f.s.image,f.s.image,f.s.image],[f.s.groups,[],f.s.groups]);expect(f.frames).toHaveBeenCalledTimes(2);}else{expectPaint(f,[f.s.image],[[]]);expect(f.frames).not.toHaveBeenCalled();}expect(JSON.stringify(document)).toBe(before);
 });

});
