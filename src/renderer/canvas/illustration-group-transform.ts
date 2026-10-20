import {
  illustrationObjectAtTime, normalizeIllustrationObjectForReplacement,
  type IllustrationDocument, type IllustrationObject, type Transform,
} from '@aidraw/core';
import { approximateLocalObjectBounds } from '../../common/illustration-geometry';
import { createIllustrationSelectionEligibility } from '../../common/illustration-selection-eligibility';
import type { Point2D, ScaleHandle, WorldBounds } from '../../common/selection-transform';
import { createIllustrationObjectWorldFrames, objectMatrix } from './illustration-hit-test';

interface Affine { a:number; b:number; c:number; d:number; e:number; f:number }
interface Leaf { local:WorldBounds; matrix:Affine; ownerId?:string; relative?:Affine }
interface Target { source:IllustrationObject; pose:IllustrationObject; matrix:Affine; parent:Affine }
export interface GroupedTransformPlan {
  readonly targets: readonly Target[];
  readonly leaves: readonly Leaf[];
  readonly bounds: WorldBounds;
  readonly previewIds: ReadonlySet<string>;
  readonly ownedIds: ReadonlySet<string>;
  readonly snapBounds: readonly WorldBounds[];
  readonly snapSettings: IllustrationDocument['snapSettings'] | undefined;
  readonly guides: IllustrationDocument['guides'] | undefined;
  readonly artboard: {width:number;height:number};
  readonly singleSelection: boolean;
}
export interface GroupedTransformResult {
  objects: IllustrationObject[];
  bounds: WorldBounds;
  guideX?: number;
  guideY?: number;
}
export interface GroupedTransformGesture {
  kind:'move'|'scale'|'rotate';
  start:Point2D;
  end:Point2D;
  scaleHandle?:ScaleHandle;
  constrain?:boolean;
}
const IDENTITY:Affine={a:1,b:0,c:0,d:1,e:0,f:0};
function multiply(l:Affine,r:Affine):Affine {
  return {a:l.a*r.a+l.c*r.b,b:l.b*r.a+l.d*r.b,c:l.a*r.c+l.c*r.d,d:l.b*r.c+l.d*r.d,e:l.a*r.e+l.c*r.f+l.e,f:l.b*r.e+l.d*r.f+l.f};
}
function inverse(m:Affine):Affine|undefined {
  const determinant=m.a*m.d-m.b*m.c;
  const magnitude=Math.max(Math.abs(m.a),Math.abs(m.b),Math.abs(m.c),Math.abs(m.d));
  if(!Number.isFinite(determinant)||!Number.isFinite(magnitude)||magnitude===0||Math.abs(determinant)/(magnitude*magnitude)<=Number.EPSILON*16)return undefined;
  const value={a:m.d/determinant,b:-m.b/determinant,c:-m.c/determinant,d:m.a/determinant,e:(m.c*m.f-m.d*m.e)/determinant,f:(m.b*m.e-m.a*m.f)/determinant};
  return Object.values(value).every(Number.isFinite)?value:undefined;
}
function matrix(object:IllustrationObject):Affine {
  const value=objectMatrix(object);
  return {a:value.a!,b:value.b!,c:value.c!,d:value.d!,e:value.e!,f:value.f!};
}
function boundsOf(leaf:Leaf,outer=IDENTITY):WorldBounds|undefined {
  const m=multiply(outer,leaf.matrix),r=leaf.local;
  const points=[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]].map(([x,y])=>({x:m.a*x+m.c*y+m.e,y:m.b*x+m.d*y+m.f}));
  if(!points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))return undefined;
  const x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));
  return {x,y,width:Math.max(0.001,Math.max(...points.map(p=>p.x))-x),height:Math.max(0.001,Math.max(...points.map(p=>p.y))-y)};
}
function union(bounds:readonly WorldBounds[]):WorldBounds|undefined {
  if(!bounds.length)return undefined;
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const r of bounds){x=Math.min(x,r.x);y=Math.min(y,r.y);right=Math.max(right,r.x+r.width);bottom=Math.max(bottom,r.y+r.height);}
  const value={x,y,width:Math.max(0.001,right-x),height:Math.max(0.001,bottom-y)};
  return Object.values(value).every(Number.isFinite)?value:undefined;
}
export function illustrationSelectionUsesGroups(document:IllustrationDocument,objects:readonly IllustrationObject[]):boolean {
  if(!objects.length)return false;
  if(objects.some(object=>object.type==='group'))return true;
  const selected=new Set(objects.map(object=>object.id));
  return Object.values(document.objects).some(object=>object.type==='group'&&object.childIds.some(id=>selected.has(id)));
}

export function illustrationSelectionOwnsObject(document:IllustrationDocument,objects:readonly IllustrationObject[],id:string):boolean {
  const selected=new Set(objects.map(object=>object.id));
  if(selected.has(id))return true;
  if(!objects.some(object=>object.type==='group'))return false;
  const parents=new Map<string,string|undefined>();
  for(const object of Object.values(document.objects))if(object.type==='group')for(const child of object.childIds)parents.set(child,parents.has(child)?undefined:object.id);
  const seen=new Set<string>();let current:string|undefined=id;
  while(current&&!seen.has(current)){seen.add(current);current=parents.get(current);if(current&&selected.has(current))return true;}
  return false;
}

function groupedIllustrationPlan(document:IllustrationDocument,objects:readonly IllustrationObject[],timeMs:number|undefined,boundsOnly:boolean):GroupedTransformPlan|undefined {
  if(!objects.length||objects.length>256||new Set(objects.map(object=>object.id)).size!==objects.length||timeMs!==undefined&&!Number.isFinite(timeMs))return undefined;
  const editable=createIllustrationSelectionEligibility(document),canonical=createIllustrationSelectionEligibility(document,{includeHiddenAndLocked:true});
  if(!objects.every(object=>editable(object)))return undefined;
  const parents=new Map<string,IllustrationObject>();
  for(const object of Object.values(document.objects))if(object.type==='group')for(const id of object.childIds)parents.set(id,object);
  const poses=new Map<string,IllustrationObject>();
  const pose=(object:IllustrationObject)=>{
    let value=poses.get(object.id);
    if(!value){value=timeMs===undefined?object:illustrationObjectAtTime(document,object,timeMs);poses.set(object.id,value);}
    return value;
  };
  const visible=new Map<string,boolean>();
  const rendered=(object:IllustrationObject):boolean=>{
    const cached=visible.get(object.id);if(cached!==undefined)return cached;
    const seen=new Set<string>();let current:IllustrationObject|undefined=object;
    while(current){if(seen.has(current.id)||!pose(current).visible){visible.set(object.id,false);return false;}seen.add(current.id);current=parents.get(current.id);}
    const layerSeen=new Set<string>();let layer=document.layers[object.layerId];
    while(layer){if(layerSeen.has(layer.id)||!layer.visible){visible.set(object.id,false);return false;}layerSeen.add(layer.id);if(!layer.parentId)break;layer=document.layers[layer.parentId];}
    const result=Boolean(layer);visible.set(object.id,result);return result;
  };
  const editFrames=createIllustrationObjectWorldFrames(document,timeMs,{allowSingularBounds:true});
  const renderFrames=createIllustrationObjectWorldFrames(document,timeMs,{allowSingularBounds:true,purpose:'reveal'});
  const selected=new Set(objects.map(object=>object.id)),effective=objects.filter(object=>{
    const seen=new Set<string>();let parent=parents.get(object.id);
    while(parent&&!seen.has(parent.id)){if(selected.has(parent.id))return false;seen.add(parent.id);parent=parents.get(parent.id);}
    return true;
  });
  const targets:Target[]=[],leaves:Leaf[]=[],previewIds=new Set<string>(),ownedIds=new Set<string>(),excluded=new Set<string>();
  const collect=(id:string,output:Leaf[],ids?:Set<string>):boolean=>{
    const stack=[{id,relative:IDENTITY}],seen=new Set<string>(),initial=output.length;
    while(stack.length){
      const entry=stack.pop()!,current=entry.id,object=Object.hasOwn(document.objects,current)?document.objects[current]:undefined;
      if(!object)continue; // Match the renderer's missing-reference recovery.
      if(seen.has(current)||!canonical(object))return false;seen.add(current);ids?.add(current);
      if(!rendered(object))continue;
      const frame=renderFrames(object);if(!frame)return false;
      if(object.type==='group')for(let i=object.childIds.length-1;i>=0;i--){const child=document.objects[object.childIds[i]];stack.push({id:object.childIds[i],relative:child?multiply(entry.relative,matrix(pose(child))):entry.relative});}
      else output.push({local:approximateLocalObjectBounds(pose(object)),matrix:{...frame.matrix},ownerId:id,relative:entry.relative});
    }
    if(output.length===initial){const object=document.objects[id],frame=object&&renderFrames(object);if(object&&frame&&rendered(object))output.push({local:approximateLocalObjectBounds(pose(object)),matrix:{...frame.matrix},ownerId:id,relative:IDENTITY});}
    return true;
  };
  for(const source of effective){
    const frame=editFrames(source);if(!frame||!boundsOnly&&!inverse(frame.parentMatrix))return undefined;
    targets.push({source:boundsOnly?source:structuredClone(source),pose:boundsOnly?pose(source):structuredClone(pose(source)),matrix:{...frame.matrix},parent:{...frame.parentMatrix}});
    const branch:Leaf[]=[],branchIds=new Set<string>();if(!collect(source.id,branch,branchIds))return undefined;leaves.push(...branch);
    for(const id of branchIds){previewIds.add(id);ownedIds.add(id);}
    const stack=[source.id],seen=new Set<string>();
    while(stack.length){const id=stack.pop()!;if(seen.has(id))continue;seen.add(id);excluded.add(id);const object=document.objects[id];if(object?.type==='group')stack.push(...object.childIds);}
    let parent=parents.get(source.id);const ancestors=new Set<string>();
    while(parent&&!ancestors.has(parent.id)){ancestors.add(parent.id);previewIds.add(parent.id);excluded.add(parent.id);parent=parents.get(parent.id);}
  }
  if(!targets.length||!leaves.length)return undefined;
  const selectedBounds:WorldBounds[]=[];for(const leaf of leaves){const value=boundsOf(leaf);if(!value)return undefined;selectedBounds.push(value);}
  const bounds=union(selectedBounds);if(!bounds)return undefined;
  const snapBounds:WorldBounds[]=[],boundCache=new Map<string,{valid:boolean;bounds?:WorldBounds}>();
  const sceneBounds=(id:string):WorldBounds|undefined=>{
    const stack=[{id,done:false}],visiting=new Set<string>();
    while(stack.length){
      const entry=stack.pop()!;if(boundCache.has(entry.id))continue;
      const object=Object.hasOwn(document.objects,entry.id)?document.objects[entry.id]:undefined;
      if(!object){boundCache.set(entry.id,{valid:true});continue;}
      if(!canonical(object)){boundCache.set(entry.id,{valid:false});continue;}
      if(!rendered(object)){boundCache.set(entry.id,{valid:true});continue;}
      const frame=renderFrames(object);if(!frame){boundCache.set(entry.id,{valid:false});continue;}
      if(object.type!=='group'){const box=boundsOf({local:approximateLocalObjectBounds(pose(object)),matrix:frame.matrix});boundCache.set(entry.id,{valid:Boolean(box),bounds:box});continue;}
      if(!entry.done){
        if(visiting.has(entry.id)){boundCache.set(entry.id,{valid:false});continue;}
        visiting.add(entry.id);stack.push({id:entry.id,done:true});
        for(let i=object.childIds.length-1;i>=0;i--)if(!boundCache.has(object.childIds[i]))stack.push({id:object.childIds[i],done:false});
      }else{
        visiting.delete(entry.id);const children:{valid:boolean;bounds?:WorldBounds}[]=object.childIds.map(child=>boundCache.get(child)??{valid:true});
        boundCache.set(entry.id,children.some(child=>!child.valid)?{valid:false}:{valid:true,bounds:union(children.flatMap(child=>child.bounds?[child.bounds]:[]))});
      }
    }
    const entry=boundCache.get(id);if(!entry?.valid)return undefined;
    if(entry.bounds)return entry.bounds;
    const object=document.objects[id],frame=object&&renderFrames(object);
    return object&&rendered(object)&&frame?boundsOf({local:approximateLocalObjectBounds(pose(object)),matrix:frame.matrix}):undefined;
  };
  if(!boundsOnly&&objects.length===1&&(document.snapSettings?.objects??true))for(const object of Object.values(document.objects)){
    if(excluded.has(object.id))continue;
    const box=sceneBounds(object.id);if(box)snapBounds.push(box);
  }
  return {targets,leaves,bounds,previewIds,ownedIds,snapBounds,snapSettings:boundsOnly?undefined:structuredClone(document.snapSettings),guides:boundsOnly?undefined:structuredClone(document.guides),artboard:{width:document.artboard.width,height:document.artboard.height},singleSelection:objects.length===1};
}

export function createGroupedIllustrationTransformPlan(document:IllustrationDocument,objects:readonly IllustrationObject[],timeMs?:number):GroupedTransformPlan|undefined {
  if(timeMs!==undefined&&(!Number.isInteger(timeMs)||timeMs<0||timeMs>document.animation.durationMs))return undefined;
  return groupedIllustrationPlan(document,objects,timeMs,false);
}
export function groupedIllustrationSelectionBounds(document:IllustrationDocument,objects:readonly IllustrationObject[],timeMs?:number):WorldBounds|undefined {
  return groupedIllustrationPlan(document,objects,timeMs,true)?.bounds;
}

function snappedTranslation(plan:GroupedTransformPlan,x:number,y:number):{x:number;y:number;guideX?:number;guideY?:number} {
  const settings=plan.snapSettings??{artboard:true,objects:true,guides:true,grid:false,pixel:false,gridSize:16,tolerance:8};
  if(!plan.singleSelection||settings.tolerance<=0)return{x,y};
  const origin=plan.targets[0].matrix,rawX=origin.e+x,rawY=origin.f+y,bounds=plan.bounds;
  const xOffsets=[bounds.x-origin.e,bounds.x+bounds.width/2-origin.e,bounds.x+bounds.width-origin.e];
  const yOffsets=[bounds.y-origin.f,bounds.y+bounds.height/2-origin.f,bounds.y+bounds.height-origin.f];
  const xTargets:number[]=[],yTargets:number[]=[];
  if(settings.artboard){xTargets.push(0,plan.artboard.width/2,plan.artboard.width);yTargets.push(0,plan.artboard.height/2,plan.artboard.height);}
  if(settings.guides)for(const guide of plan.guides??[])(guide.orientation==='vertical'?xTargets:yTargets).push(guide.position);
  if(settings.objects)for(const target of plan.snapBounds){xTargets.push(target.x,target.x+target.width/2,target.x+target.width);yTargets.push(target.y,target.y+target.height/2,target.y+target.height);}
  const sizes=[...new Set([settings.grid?settings.gridSize:undefined,settings.pixel?1:undefined].filter((size):size is number=>Boolean(size)))];
  for(const size of sizes){for(const offset of xOffsets)xTargets.push(Math.round((rawX+offset)/size)*size);for(const offset of yOffsets)yTargets.push(Math.round((rawY+offset)/size)*size);}
  let bestX=rawX,bestY=rawY,distanceX=settings.tolerance,distanceY=settings.tolerance,guideX:number|undefined,guideY:number|undefined;
  for(const target of xTargets)for(const offset of xOffsets){const next=target-offset,distance=Math.abs(rawX-next);if(distance<distanceX){distanceX=distance;bestX=next;guideX=target;}}
  for(const target of yTargets)for(const offset of yOffsets){const next=target-offset,distance=Math.abs(rawY-next);if(distance<distanceY){distanceY=distance;bestY=next;guideY=target;}}
  return{x:guideX===undefined?x:bestX-origin.e,y:guideY===undefined?y:bestY-origin.f,guideX,guideY};
}
function encodedTransform(value:Affine,reference:Transform,rotation:number):Transform {
  const angle=rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const xSkew=c*value.c+s*value.d,ySkew=-s*value.a+c*value.b;
  const skew=(coefficient:number,previous:number)=>Math.abs(Math.tan(previous*Math.PI/180)-coefficient)<=1e-12?previous:Math.atan(coefficient)*180/Math.PI;
  return{...reference,x:value.e,y:value.f,rotation,scaleX:c*value.a+s*value.b,scaleY:-s*value.c+c*value.d,skewX:skew(xSkew,reference.skewX),skewY:skew(ySkew,reference.skewY)};
}
function pointsAgree(r:WorldBounds,actual:Affine,expected:Affine):boolean {
  for(const[x,y]of[[r.x,r.y],[r.x+r.width,r.y],[r.x+r.width,r.y+r.height],[r.x,r.y+r.height]]){
    const ax=actual.a*x+actual.c*y+actual.e,ay=actual.b*x+actual.d*y+actual.f;
    const ex=expected.a*x+expected.c*y+expected.e,ey=expected.b*x+expected.d*y+expected.f;
    if(![ax,ay,ex,ey].every(Number.isFinite)||Math.abs(ax-ex)>0.00001||Math.abs(ay-ey)>0.00001)return false;
  }
  return true;
}
export function transformGroupedIllustrationSelection(plan:GroupedTransformPlan,gesture:GroupedTransformGesture):GroupedTransformResult|undefined {
  if(gesture.kind!=='move'&&gesture.kind!=='scale'&&gesture.kind!=='rotate')return undefined;
  if(![gesture.start.x,gesture.start.y,gesture.end.x,gesture.end.y].every(Number.isFinite))return undefined;
  let outer:Affine=IDENTITY,rotationDelta=0,translation:{x:number;y:number;guideX?:number;guideY?:number}|undefined;
  if(gesture.kind==='move'){
    translation=snappedTranslation(plan,gesture.end.x-gesture.start.x,gesture.end.y-gesture.start.y);outer={...IDENTITY,e:translation.x,f:translation.y};
  }else if(gesture.kind==='scale'){
    const handle=gesture.scaleHandle;if(!handle)return undefined;
    const east=handle==='north-east'||handle==='south-east',south=handle==='south-east'||handle==='south-west',b=plan.bounds;
    const anchor={x:east?b.x:b.x+b.width,y:south?b.y:b.y+b.height};
    let x=east?(gesture.end.x-anchor.x)/b.width:(anchor.x-gesture.end.x)/b.width,y=south?(gesture.end.y-anchor.y)/b.height:(anchor.y-gesture.end.y)/b.height;
    x=Math.max(0.01,Math.min(1000,x));y=Math.max(0.01,Math.min(1000,y));if(gesture.constrain)x=y=Math.max(x,y);
    outer={a:x,b:0,c:0,d:y,e:anchor.x*(1-x),f:anchor.y*(1-y)};
  }else{
    const center={x:plan.bounds.x+plan.bounds.width/2,y:plan.bounds.y+plan.bounds.height/2};
    rotationDelta=(Math.atan2(gesture.end.y-center.y,gesture.end.x-center.x)-Math.atan2(gesture.start.y-center.y,gesture.start.x-center.x))*180/Math.PI;
    if(gesture.constrain)rotationDelta=Math.round(rotationDelta/15)*15;
    const radians=rotationDelta*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
    outer={a:c,b:s,c:-s,d:c,e:center.x-c*center.x+s*center.y,f:center.y-s*center.x-c*center.y};
  }
  if(!Object.values(outer).every(Number.isFinite))return undefined;
  const objects:IllustrationObject[]=[],worlds=new Map<string,Affine>();
  for(const target of plan.targets){
    const parentInverse=inverse(target.parent);if(!parentInverse)return undefined;
    const local=multiply(parentInverse,multiply(outer,target.matrix));let transform:Transform;
    if(translation){const t=target.pose.transform;transform={...t,x:t.x+parentInverse.a*translation.x+parentInverse.c*translation.y,y:t.y+parentInverse.b*translation.x+parentInverse.d*translation.y};}
    else{
      let rotation=target.pose.transform.rotation+rotationDelta;
      if(Math.abs(rotation)>1000000)rotation=((rotation+180)%360+360)%360-180;
      transform=encodedTransform(local,target.pose.transform,rotation);
    }
    let object:IllustrationObject;
    try{object=normalizeIllustrationObjectForReplacement({...structuredClone(target.pose),transform});}catch{return undefined;}
    const world=multiply(target.parent,matrix(object));objects.push(object);worlds.set(target.source.id,world);
  }
  const boxes:WorldBounds[]=[];
  for(const leaf of plan.leaves){
    const target=leaf.ownerId&&worlds.get(leaf.ownerId);if(!target||!leaf.relative)return undefined;
    const actual=multiply(target,leaf.relative),expected=multiply(outer,leaf.matrix);
    if(!pointsAgree(leaf.local,actual,expected))return undefined;
    const bounds=boundsOf({...leaf,matrix:actual});if(!bounds)return undefined;boxes.push(bounds);
  }
  const bounds=union(boxes);if(!bounds)return undefined;
  return{objects,bounds,guideX:translation?.guideX,guideY:translation?.guideY};
}
