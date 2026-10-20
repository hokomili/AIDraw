
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import {readFileSync} from 'node:fs';
import {runInNewContext as runMapSelectionOriginalContext} from 'node:vm';
import ts from 'typescript';
import {describe,expect,it,vi} from 'vitest';
import {pixelSelectionNudgeOffset} from '../../src/renderer/shortcuts';
import {createSpriteFrameActionGuard} from '../../src/renderer/sprite-frame-action';
const subject=process.env.AIDRAW_PIXEL_CANVAS_KEYBOARD_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted pixel canvas keyboard subject is required.');
const finalSubject=subject==='final',source=readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx',import.meta.url),'utf8'),tree=ts.createSourceFile('PixelCanvas.tsx',source,99,true,ts.ScriptKind.TSX);
let expression='';
function locate(node:ts.Node){if(ts.isVariableDeclaration(node)&&node.name.getText(tree)==='onCanvasKeyDown'&&node.initializer)expression=node.initializer.getText(tree);ts.forEachChild(node,locate);}locate(tree);
if(!expression)throw new Error('Missing actual canvas keyboard handler');
type Route={name:string;asset:'sprite'|'tilemap';key:string;action:'frame'|'nudge'|'cancel';shift?:boolean;destination?:string;offset?:{x:number;y:number}};
const routes:Route[]=[
 {name:'sprite PageUp',asset:'sprite',key:'PageUp',action:'frame',destination:'first'},
 {name:'sprite PageDown',asset:'sprite',key:'PageDown',action:'frame',destination:'last'},
 {name:'sprite ArrowRight',asset:'sprite',key:'ArrowRight',action:'nudge',offset:{x:1,y:0}},
 {name:'sprite Shift ArrowDown',asset:'sprite',key:'ArrowDown',shift:true,action:'nudge',offset:{x:0,y:10}},
 {name:'sprite Escape',asset:'sprite',key:'Escape',action:'cancel'},
 {name:'map ArrowRight',asset:'tilemap',key:'ArrowRight',action:'nudge',offset:{x:1,y:0}},
 {name:'map Shift ArrowDown',asset:'tilemap',key:'ArrowDown',shift:true,action:'nudge',offset:{x:0,y:10}},
 {name:'map Escape',asset:'tilemap',key:'Escape',action:'cancel'},
];
function fixture(route:Route){
 const dom:Record<string,any>={body:{},activeElement:undefined,hasFocus:vi.fn(()=>true)},canvas:Record<string,any>={isConnected:true,ownerDocument:dom};dom.activeElement=canvas;
 const canvasRef={current:canvas as Record<string,any>|null},mountedRef={current:true},frameActions=createSpriteFrameActionGuard(()=>mountedRef.current);frameActions.attach();
 const startRef={current:route.action==='cancel'?{}:undefined as object|undefined},pendingRef={current:undefined as object|undefined},selectionRef={current:[{x:2,y:3},{x:4,y:3}]},calls:unknown[][]=[];let frameId='middle';
 const cancelGesture=vi.fn(async()=>{calls.push(['cancel']);startRef.current=undefined;pendingRef.current=undefined;});
 const transformSelection=vi.fn(async(kind:string,offset:{x:number;y:number})=>{calls.push([kind,offset]);selectionRef.current=selectionRef.current.map(point=>({x:point.x+offset.x,y:point.y+offset.y}));});
 const selectFrame=vi.fn((id:string)=>{calls.push(['frame',id]);frameId=id;}),notify=vi.fn();
 const context:Record<string,any>={prepareMapObjectNudge:()=>undefined,globalThis:{document:dom},canvasRef,mountedRef,frameActions,hasTimeline:route.asset==='sprite',sprite:route.asset==='sprite'?{}:undefined,tilemap:route.asset==='tilemap'?{}:undefined,startRef,selectionNudgePendingRef:pendingRef,selectionRef,mapObjectGestureRef:{current:undefined},lockPromiseRef:{current:undefined},selectionOffsetRef:{current:undefined},currentTimelineSprite:()=>({frameIds:['first','middle','last']}),readFrameId:()=>frameId,selectFrame,pixelSelectionNudgeOffset,transformSelection,cancelGesture,notify};
 const code=ts.transpileModule('const actual=('+expression+');',{compilerOptions:{target:ts.ScriptTarget.ES2023}}).outputText,run=runInNewContext('(()=>{'+code+';return actual;})()',context) as(event:Record<string,any>)=>void;
 const event=():Record<string,any>=>({key:route.key,altKey:false,ctrlKey:false,metaKey:false,shiftKey:route.shift??false,defaultPrevented:false,target:canvas,currentTarget:canvas,nativeEvent:{key:route.key,altKey:false,ctrlKey:false,metaKey:false,shiftKey:route.shift??false,isComposing:false,defaultPrevented:false},preventDefault:vi.fn(),stopPropagation:vi.fn()});
 const state=()=>({frameId,selection:selectionRef.current,start:startRef.current,pending:pendingRef.current});
 return{dom,canvas,canvasRef,mountedRef,frameActions,startRef,pendingRef,selectionRef,calls,cancelGesture,transformSelection,selectFrame,notify,run,event,state};
}
type Fixture=ReturnType<typeof fixture>;
const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
const exclusions:{name:string;change:(f:Fixture)=>void}[]=[
 {name:'body focus',change:f=>{f.dom.activeElement=f.dom.body;}},
 {name:'another control',change:f=>{f.dom.activeElement={};}},
 {name:'background window',change:f=>{f.dom.hasFocus.mockReturnValue(false);}},
 {name:'replaced canvas',change:f=>{f.canvasRef.current={isConnected:true,ownerDocument:f.dom};}},
 {name:'unregistered canvas',change:f=>{f.canvasRef.current=null;}},
 {name:'foreign owner document',change:f=>{f.canvas.ownerDocument={body:{},activeElement:f.canvas,hasFocus:()=>true};}},
];
describe('pixel and map canvas keyboard ownership through actual source',()=>{
 for(const route of routes)for(const spec of exclusions)it('[change] '+route.name+' refuses '+spec.name,async()=>{
  const f=fixture(route);spec.change(f);const before=f.state(),event=f.event();f.run(event);await flush();
  expect(f.calls).toHaveLength(finalSubject?0:1);expect(event.preventDefault).toHaveBeenCalledTimes(finalSubject?0:1);expect(event.stopPropagation).toHaveBeenCalledTimes(finalSubject?0:1);
  if(finalSubject){expect(f.state()).toEqual(before);expect(f.state().selection).toBe(before.selection);expect(f.state().start).toBe(before.start);expect(f.state().pending).toBe(before.pending);}
  expect(f.notify).not.toHaveBeenCalled();
 });
 for(const route of routes)it(route.name+' retains current focused delivery',async()=>{
  const f=fixture(route),before=f.state(),event=f.event();f.run(event);await flush();expect(event.preventDefault).toHaveBeenCalledOnce();expect(event.stopPropagation).toHaveBeenCalledOnce();expect(f.calls).toHaveLength(1);
  if(route.action==='frame'){expect(f.selectFrame).toHaveBeenCalledExactlyOnceWith(route.destination);expect(f.state().frameId).toBe(route.destination);}
  if(route.action==='nudge'){expect(f.transformSelection).toHaveBeenCalledExactlyOnceWith('move',route.offset);expect(f.state().selection).toEqual(before.selection.map(p=>({x:p.x+route.offset!.x,y:p.y+route.offset!.y})));expect(f.pendingRef.current).toBeUndefined();}
  if(route.action==='cancel'){expect(f.cancelGesture).toHaveBeenCalledOnce();expect(f.startRef.current).toBeUndefined();}
  expect(f.notify).not.toHaveBeenCalled();
 });
 for(const route of routes)it(route.name+' accepts a new key after focus returns',async()=>{
  const f=fixture(route);f.dom.activeElement={};f.run(f.event());await flush();f.dom.activeElement=f.canvas;if(route.action==='cancel')f.startRef.current={};const next=f.event();f.run(next);await flush();
  expect(f.calls).toHaveLength(finalSubject?1:2);expect(next.preventDefault).toHaveBeenCalledOnce();expect(next.stopPropagation).toHaveBeenCalledOnce();expect(f.notify).not.toHaveBeenCalled();
 });
 for(const route of routes)for(const reason of['handled','composing','unmounted','retired frame owner','nested target','disconnected'] as const)it(route.name+' retains '+reason+' refusal',async()=>{
  const f=fixture(route),event=f.event();if(reason==='handled')event.defaultPrevented=true;if(reason==='composing')event.nativeEvent.isComposing=true;if(reason==='unmounted')f.mountedRef.current=false;if(reason==='retired frame owner')f.frameActions.detach();if(reason==='nested target')event.target={};if(reason==='disconnected')f.canvas.isConnected=false;
  const before=f.state();f.run(event);await flush();expect(f.calls).toHaveLength(0);expect(event.preventDefault).not.toHaveBeenCalled();expect(event.stopPropagation).not.toHaveBeenCalled();expect(f.state()).toEqual(before);expect(f.notify).not.toHaveBeenCalled();
 });
 for(const asset of['sprite','tilemap'] as const)it(asset+' lets a previously dispatched move settle after blur',async()=>{
  const route=routes.find(r=>r.asset===asset&&r.action==='nudge')!,f=fixture(route);let settle!:()=>void;const pending=new Promise<void>(resolve=>{settle=resolve;});f.transformSelection.mockImplementationOnce(()=>pending);
  const event=f.event();f.run(event);expect(f.transformSelection).toHaveBeenCalledOnce();expect(f.pendingRef.current).toBeDefined();f.dom.activeElement={};f.dom.hasFocus.mockReturnValue(false);settle();await flush();
  expect(f.pendingRef.current).toBeUndefined();expect(f.transformSelection).toHaveBeenCalledOnce();expect(f.cancelGesture).not.toHaveBeenCalled();expect(f.notify).not.toHaveBeenCalled();expect(event.preventDefault).toHaveBeenCalledOnce();
 });

});
