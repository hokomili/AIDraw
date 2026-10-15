import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, Fragment, type ReactElement } from 'react';
import { createStore } from 'zustand/vanilla';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, type GroupLayer, type GroupObject, type IllustrationDocument, type ShapeObject, type VectorLayer } from '@aidraw/core';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { parseIllustrationLassoCoordinates } from '../../src/common/illustration-lasso-coordinates';
import { lassoSelectsIllustrationObjects } from '../../src/common/illustration-lasso';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { defaultShortcutPreferences, SHORTCUT_ACTIONS } from '../../src/common/shortcut-preferences';
import { filterShortcutSections, shortcutSections } from '../../src/renderer/shortcuts';

const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, queue: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: any) => { const i=hooks.cursor++; if(!(i in hooks.slots)){const entry={value:typeof initial==='function'?initial():initial,set:(next:any)=>{hooks.queue.push(()=>{entry.value=typeof next==='function'?next(entry.value):next;});}};hooks.slots[i]=entry;}return[hooks.slots[i].value,hooks.slots[i].set]; },
  useRef: (initial: any) => { const i=hooks.cursor++;return hooks.slots[i]??(hooks.slots[i]={current:initial}); },
  useCallback: (callback: any,deps:any[]) => { const i=hooks.cursor++,old=hooks.slots[i];if(!old||!deps.every((v,j)=>Object.is(v,old.deps[j])))hooks.slots[i]={callback,deps};return hooks.slots[i].callback; },
}));
afterEach(()=>{hooks.slots=[];hooks.cursor=0;hooks.queue=[];});
const subject=process.env.AIDRAW_LASSO_OPEN_SUBJECT;
if(subject!=='parent'&&subject!=='final')throw new Error('An admitted typed-lasso opening subject is required.');
const finalSubject=subject==='final';
const source=readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx',import.meta.url),'utf8');
const tree=ts.createSourceFile('IllustrationCanvas.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const evaluate=(expression:string,context:Record<string,unknown>)=>runInNewContext('(()=>{'+ts.transpileModule('const result=('+expression+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS}}).outputText+';return result;})()',{...context,Error});
function expression(name:string):string|undefined{
  let found:string|undefined;const visit=(n:ts.Node)=>{if(ts.isVariableDeclaration(n)&&n.name.getText(tree)===name&&n.initializer)found=n.initializer.getText(tree);ts.forEachChild(n,visit);};visit(tree);return found;
}
const production=(name:string,context:Record<string,unknown>)=>{const text=expression(name);if(!text)throw new Error('Missing production '+name);return evaluate(text,context) as (...args:any[])=>any;};
type Opening={id:string;document:IllustrationDocument;selection:string[];retired:boolean;pending:boolean;unsubscribe?:()=>void};
function LassoOpeningStateProbe(){const state=usePointerState<Opening|undefined>(undefined);return createElement('lasso-opening-state-probe',{state});}
let buttonGate:ts.Expression|undefined,dialogNode:ts.JsxSelfClosingElement|undefined,cleanupEffect:ts.Expression|undefined;
const locate=(n:ts.Node)=>{
  if(ts.isJsxElement(n)&&n.openingElement.tagName.getText(tree)==='button'&&n.openingElement.attributes.properties.some(a=>ts.isJsxAttribute(a)&&a.name.getText(tree)==='onClick'&&a.initializer&&ts.isJsxExpression(a.initializer)&&a.initializer.expression?.getText(tree)==='openLassoPlacement')){
    let parent:ts.Node|undefined=n.parent;while(parent){if(ts.isBinaryExpression(parent)&&parent.operatorToken.kind===ts.SyntaxKind.AmpersandAmpersandToken){buttonGate=parent;break;}parent=parent.parent;}
  }
  if(ts.isJsxSelfClosingElement(n)&&n.tagName.getText(tree)==='EntryDialog'&&n.attributes.properties.some(a=>ts.isJsxAttribute(a)&&a.name.getText(tree)==='title'&&a.initializer&&ts.isStringLiteral(a.initializer)&&a.initializer.text==='Select polygon at coordinates'))dialogNode=n;
  if(ts.isCallExpression(n)&&n.expression.getText(tree)==='useLayoutEffect'&&n.getText(tree).includes('lassoPlacementOpeningRef'))cleanupEffect=n.arguments[0];
  ts.forEachChild(n,locate);
};locate(tree);
const descendants=(v:any):ReactElement<any>[]=>Array.isArray(v)?v.flatMap(descendants):v?.props?[v,...descendants(v.props.children)]:[];
const absent=()=>{expect(buttonGate).toBeUndefined();expect(expression('openLassoPlacement')).toBeUndefined();expect(dialogNode).toBeUndefined();};
const timestamp='2026-10-15T00:00:00.000Z';
const base=(id:string,layerId:string)=>({id,revision:0,name:id,createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,layerId,visible:true,locked:false,opacity:1,blendMode:'normal' as const,transform:structuredClone(IDENTITY_TRANSFORM)});
function scene(){
  const document=createIllustrationDocument('Keyboard polygon selection'),layer=Object.values(document.layers).find((v):v is VectorLayer=>v.type==='vector');
  if(!layer)throw new Error('Expected vector layer');
  const shape=(id:string,x:number):ShapeObject=>({...base(id,layer.id),type:'shape',shape:'ellipse',width:20,height:20,transform:{...structuredClone(IDENTITY_TRANSFORM),x,y:10},fill:{kind:'solid',color:'#8268dd'},stroke:{paint:{kind:'none'},width:0,opacity:1,lineCap:'round',lineJoin:'round',dash:[]}});
  const inside=shape('inside',10),outside=shape('outside',200);document.objects={[inside.id]:inside,[outside.id]:outside};layer.objectIds=[inside.id,outside.id];return{document,layer,inside,outside};
}
function fixture(options:Record<string,any>={}){
  hooks.slots=[];hooks.cursor=0;hooks.queue=[];const s=scene(),selection=['previous'],store=createStore(()=>({snapshot:{activeDocument:s.document},selectedTool:'lasso',selectedEntityIds:selection}));
  let nextOpeningId=0;
  const sourceButton={isConnected:true},sourceRef={current:undefined as any},mountedRef={current:true},canvasRef={current:{isConnected:true,focus:vi.fn()}},listeners=new Set<()=>void>();
  const subscribe=vi.fn((listener:()=>void)=>{listeners.add(listener);const unsubscribe=store.subscribe(listener);return()=>{listeners.delete(listener);unsubscribe();};});
  const geometry=vi.fn(lassoSelectsIllustrationObjects),eligibility=vi.fn(createIllustrationSelectionEligibility),loader=vi.fn(async()=>({lassoSelectsIllustrationObjects:geometry}));
  const setSelectedIds=vi.fn((ids:string[])=>store.setState({selectedEntityIds:ids}));
  const shared:Record<string,any>={mountedRef,lassoPlacementSourceRef:sourceRef,canvasRef,useEditorStore:{getState:vi.fn(store.getState),subscribe},createId:vi.fn(()=> 'lasso-opening-'+(++nextOpeningId)),parseIllustrationLassoCoordinates,createIllustrationSelectionEligibility:eligibility,loadIllustrationLassoGeometry:loader,setSelectedIds,
    textDialogPointRef:{current:undefined},textEditRef:{current:undefined},shapePlacementOpeningRef:{current:undefined},shapePlacementPendingRef:{current:undefined},selectionNudgePendingRef:{current:undefined},gestureRef:{current:undefined},pathCommitPendingRef:{current:false},pathPointsRef:{current:[]},...options};
  let openingState:ReturnType<typeof usePointerState<Opening|undefined>>,frame:Record<string,any>,button:ReactElement<any>|undefined,lastButton:ReactElement<any>|undefined;
  const render=()=>{
    hooks.cursor=0;openingState=LassoOpeningStateProbe().props.state;const state=store.getState();
    frame={...shared,document:state.snapshot.activeDocument,tool:state.selectedTool,selectedIds:state.selectedEntityIds,lassoPlacementOpen:openingState[0],setLassoPlacementOpen:openingState[1],lassoPlacementOpeningRef:openingState[2],lassoPlacementSourceLease:{},
      textDialogPoint:shared.textDialogPointRef.current,textEdit:shared.textEditRef.current,shapePlacementOpen:shared.shapePlacementOpeningRef.current,shapePlacementSubmitting:Boolean(shared.shapePlacementPendingRef.current),gesture:shared.gestureRef.current,pathPoints:shared.pathPointsRef.current,React:{createElement,Fragment},EntryDialog:'entry-dialog'};
    if(finalSubject)for(const name of ['bindLassoPlacementSource','lassoPlacementDocument','closeLassoPlacement','openLassoPlacement','lassoPlacementError','previewLassoPlacement','confirmLassoPlacement'])frame[name]=production(name,frame);
    button=buttonGate?descendants(evaluate(buttonGate.getText(tree),frame)).find(n=>n.type==='button'):undefined;lastButton?.props.ref?.(null);button?.props.ref?.(sourceButton);lastButton=button;return button;
  };
  const paint=()=>{hooks.queue.splice(0).forEach(apply=>apply());return render();};render();
  const dialog=()=>{if(!openingState[0]||!dialogNode)throw new Error('No rendered lasso dialog');return(evaluate(dialogNode.getText(tree),frame) as ReactElement<any>).props;};
  const click=(event:Record<string,any>={})=>button?.props.onClick({defaultPrevented:false,currentTarget:sourceButton,...event});
  return{...s,store,shared,sourceButton,sourceRef,mountedRef,canvasRef,listeners,subscribe,geometry,eligibility,loader,setSelectedIds,paint,render,dialog,click,button:()=>button,frame:()=>frame,opening:()=>openingState[2].current,renderedOpening:()=>openingState[0],setOpening:(v:Opening|undefined)=>openingState[1](v),
    publish:(v:Partial<ReturnType<typeof store.getState>>)=>store.setState(v),cleanup:()=>{if(!cleanupEffect)throw new Error('Missing production cleanup');const run=evaluate(cleanupEffect.getText(tree),frame) as ()=>()=>void;run()();}};
}
const polygon='0, 0; 100, 0; 100, 100; 0, 100';
describe('bounded typed illustration lasso coordinates',()=>{
  it.each([
    ['signed decimal and scientific values','-2.5, .5; +4e1, 0; 1, -3E+1',[{x:-2.5,y:0.5},{x:40,y:0},{x:1,y:-30}]],
    ['explicit closing vertex','0,0; 10,0; 0,10; 0,0',[{x:0,y:0},{x:10,y:0},{x:0,y:10}]],
    ['consecutive equal samples','0,0; 0,0; 10,0; 0,10',[{x:0,y:0},{x:10,y:0},{x:0,y:10}]],
    ['coordinate boundary','-1000000,1000000; 1000000,-1000000; 0,0',[{x:-1000000,y:1000000},{x:1000000,y:-1000000},{x:0,y:0}]],
  ])('reads %s',(_name,input,expected)=>{expect(parseIllustrationLassoCoordinates(input as string)).toEqual(expected);});
  it.each(['','0,0; 1,1','0,0; 1,0; 0,1;','0,0; 1,0; ,1','0,0; 1,0; 0,1,2','0,0; NaN,0; 0,1','0,0; Infinity,0; 0,1','0,0; 0x10,0; 0,1','0,0; 1e999,0; 0,1','0,0; 1000000.001,0; 0,1','0,0; -1000000.001,0; 0,1','0,0; 0,0; 0,0','0,0; 1,0; 0,0','0,0; 0.00000001,0; 0,0.00000001'])('refuses invalid or insufficient polygon %s',value=>{expect(()=>parseIllustrationLassoCoordinates(value)).toThrow();});
  it('accepts 32 vertices with an explicit closing vertex and refuses a 33rd distinct vertex',()=>{
    const points=Array.from({length:32},(_,i)=>i+', '+(i%2)),input=points.join('; ');expect(parseIllustrationLassoCoordinates(input+'; '+points[0])).toHaveLength(32);expect(()=>parseIllustrationLassoCoordinates(input+'; 40, 40')).toThrow();
  });
  it('enforces the raw 2048-character limit before splitting',()=>{expect(parseIllustrationLassoCoordinates(polygon.padEnd(2048))).toHaveLength(4);expect(()=>parseIllustrationLassoCoordinates(polygon.padEnd(2049))).toThrow(/2,048/);});
});
describe('keyboard illustration lasso (actual source bindings under controlled scheduling)',()=>{
  it('[change] exposes one Lasso-only native action and a bounded, named EntryDialog',()=>{
    const f=fixture();if(!finalSubject){absent();return;}expect(f.button()!.props).toMatchObject({type:'button',children:'Select polygon at coordinates','aria-expanded':false,onClick:expect.any(Function)});f.click();const own=f.opening();expect(own).toBeDefined();expect(f.renderedOpening()).toBeUndefined();f.click();expect(f.opening()).toBe(own);expect(f.listeners.size).toBe(1);f.paint();
    const d=f.dialog();expect(d).toMatchObject({title:'Select polygon at coordinates',submitLabel:'Select objects',maxLength:2048,initialValue:polygon});expect(d.returnFocusRef).toBe(f.canvasRef);expect(f.button()!.props['aria-expanded']).toBe(true);expect(f.button()!.props['aria-disabled']).toBe(true);expect(f.loader).not.toHaveBeenCalled();
  });
  it.each(['select','text','bezier','node','pen','line'])('does not expose the polygon action in %s',tool=>{const f=fixture();f.publish({selectedTool:tool});f.paint();if(!finalSubject){absent();return;}expect(f.button()).toBeUndefined();expect(f.opening()).toBeUndefined();expect(f.listeners.size).toBe(0);});
  it('[change] replaces local selection with real geometry hits without mutating artwork',async()=>{
    const f=fixture(),before=structuredClone(f.document);if(!finalSubject){absent();return;}f.click();f.paint();await f.dialog().onSubmit(polygon);expect(f.setSelectedIds).toHaveBeenCalledExactlyOnceWith(['inside']);expect(f.geometry).toHaveBeenCalledExactlyOnceWith(parseIllustrationLassoCoordinates(polygon),Object.values(f.document.objects));expect(f.eligibility).toHaveBeenCalledExactlyOnceWith(f.document);expect(f.document).toEqual(before);expect(f.store.getState().selectedEntityIds).toEqual(['inside']);expect(f.opening()).toBeUndefined();expect(f.listeners.size).toBe(0);
  });
  it.each(['hidden-object','locked-object','hidden-layer','locked-layer','hidden-group','locked-layer-parent','detached-object'] as const)('[change] applies shared eligibility for %s',async reason=>{
    const f=fixture();if(!finalSubject){absent();return;}if(reason==='hidden-object')f.inside.visible=false;if(reason==='locked-object')f.inside.locked=true;if(reason==='hidden-layer')f.layer.visible=false;if(reason==='locked-layer')f.layer.locked=true;
    if(reason==='hidden-group'){const g:GroupObject={...base('hidden-group',f.layer.id),type:'group',visible:false,childIds:[f.inside.id]};f.document.objects[g.id]=g;f.layer.objectIds.push(g.id);}
    if(reason==='locked-layer-parent'){const g:GroupLayer={id:'locked-parent',revision:0,name:'locked parent',createdAt:timestamp,updatedAt:timestamp,createdBy:HUMAN_ACTOR.id,type:'group',visible:true,locked:true,opacity:1,blendMode:'normal',childIds:[f.layer.id]};f.document.layers[g.id]=g;f.layer.parentId=g.id;f.document.layerIds=f.document.layerIds.map(id=>id===f.layer.id?g.id:id);}
    if(reason==='detached-object')f.layer.objectIds=f.layer.objectIds.filter(id=>id!==f.inside.id);f.click();f.paint();await f.dialog().onSubmit(polygon);expect(f.setSelectedIds).toHaveBeenCalledExactlyOnceWith([]);expect(f.opening()).toBeUndefined();
  });
  it('[change] keeps canonical ellipse silhouettes instead of bounding-box corner hits',async()=>{
    const f=fixture();if(!finalSubject){absent();return;}f.click();f.paint();await f.dialog().onSubmit('10,10; 11,10; 11,11; 10,11');expect(f.setSelectedIds).toHaveBeenCalledExactlyOnceWith([]);
  });
  it('refuses canceled activation before reading its target',()=>{const f=fixture();if(!finalSubject){absent();return;}let reads=0;f.button()!.props.onClick({defaultPrevented:true,get currentTarget(){reads++;throw new Error('Canceled target read');}});expect(reads).toBe(0);expect(f.opening()).toBeUndefined();});
  it.each(['unmounted','detached','unregistered','retired-lease'] as const)('refuses %s source ownership before querying the store',reason=>{
    const f=fixture();if(!finalSubject){absent();return;}if(reason==='unmounted')f.mountedRef.current=false;if(reason==='detached')f.sourceButton.isConnected=false;if(reason==='unregistered')f.sourceRef.current=undefined;if(reason==='retired-lease')f.sourceRef.current={source:f.sourceButton,lease:{}};f.shared.useEditorStore.getState.mockClear();f.click();expect(f.opening()).toBeUndefined();expect(f.shared.useEditorStore.getState).not.toHaveBeenCalled();expect(f.listeners.size).toBe(0);
  });
  it.each(['textDialogPointRef','textEditRef','shapePlacementOpeningRef','shapePlacementPendingRef','selectionNudgePendingRef','gestureRef','pathCommitPendingRef','pathPointsRef'])('refuses concurrent local work in %s',key=>{
    const f=fixture();if(!finalSubject){absent();return;}f.shared[key].current=key==='pathPointsRef'?[{x:1,y:1}]:{};f.click();expect(f.opening()).toBeUndefined();expect(f.loader).not.toHaveBeenCalled();
  });
  it.each(['document','revision','tool','selection'] as const)('refuses a stale activation capture for %s',reason=>{
    const f=fixture();if(!finalSubject){absent();return;}if(reason==='document')f.publish({snapshot:{activeDocument:{...f.document,id:'another'}}});if(reason==='revision')f.publish({snapshot:{activeDocument:{...f.document,revision:f.document.revision+1}}});if(reason==='tool')f.publish({selectedTool:'select'});if(reason==='selection')f.publish({selectedEntityIds:[]});f.click();expect(f.opening()).toBeUndefined();expect(f.listeners.size).toBe(0);
  });
  it.each(['document','revision','tool','selection'] as const)('retires a published opening permanently after %s cycles back',async reason=>{
    const f=fixture();if(!finalSubject){absent();return;}f.click();f.paint();const own=f.opening()!,d=f.dialog(),before=f.store.getState();if(reason==='document')f.publish({snapshot:{activeDocument:{...f.document,id:'another'}}});if(reason==='revision')f.publish({snapshot:{activeDocument:{...f.document,revision:f.document.revision+1}}});if(reason==='tool')f.publish({selectedTool:'select'});if(reason==='selection')f.publish({selectedEntityIds:[]});f.publish(before);expect(own.retired).toBe(true);expect(d.validate(polygon)).toMatch(/changed/);await expect(d.onSubmit(polygon)).rejects.toThrow(/changed/);expect(f.loader).not.toHaveBeenCalled();expect(f.setSelectedIds).not.toHaveBeenCalled();expect(f.opening()).toBe(own);d.onClose();expect(f.listeners.size).toBe(0);
  });
  it('[change] previews bounded polygon outlines without invoking scene geometry',()=>{
    const f=fixture();if(!finalSubject){absent();return;}f.click();f.paint();const d=f.dialog(),nodes=descendants(d.preview('-10, -20; 40, -20; 0, 30'));expect(nodes.find(n=>n.type==='svg')!.props).toMatchObject({role:'img','aria-label':'Illustration lasso polygon outline preview',viewBox:'-10 -20 50 50'});expect(nodes.find(n=>n.type==='polygon')!.props.points).toBe('-10,-20 40,-20 0,30');expect(f.loader).not.toHaveBeenCalled();expect(f.geometry).not.toHaveBeenCalled();expect(f.eligibility).not.toHaveBeenCalled();
  });
  it('keeps invalid coordinates in the same dialog without loading geometry',async()=>{
    const f=fixture();if(!finalSubject){absent();return;}f.click();f.paint();const own=f.opening()!,d=f.dialog();expect(d.validate('0,0; 1,1')).toBeTruthy();await expect(d.onSubmit('0,0; 1,1')).rejects.toThrow();expect(f.opening()).toBe(own);expect(own.pending).toBe(false);expect(f.loader).not.toHaveBeenCalled();expect(descendants(d.preview('invalid')).some(n=>n.type==='svg')).toBe(false);
  });
  it('[change] ignores a duplicate submit while the actual lazy-load seam is pending',async()=>{
    let release!:(v:{lassoSelectsIllustrationObjects:typeof lassoSelectsIllustrationObjects})=>void;const delayed=new Promise<{lassoSelectsIllustrationObjects:typeof lassoSelectsIllustrationObjects}>(resolve=>{release=resolve;}),load=vi.fn(()=>delayed),f=fixture({loadIllustrationLassoGeometry:load});if(!finalSubject){absent();return;}f.click();f.paint();const d=f.dialog(),own=f.opening()!,pending=d.onSubmit(polygon);expect(own.pending).toBe(true);await d.onSubmit(polygon);expect(load).toHaveBeenCalledOnce();expect(f.setSelectedIds).not.toHaveBeenCalled();release({lassoSelectsIllustrationObjects:f.geometry});await pending;expect(f.setSelectedIds).toHaveBeenCalledExactlyOnceWith(['inside']);expect(own.pending).toBe(false);
  });
  it.each(['close','document','tool','selection','unmount'] as const)('declines late geometry completion after %s',async reason=>{
    let release!:(v:{lassoSelectsIllustrationObjects:typeof lassoSelectsIllustrationObjects})=>void;const delayed=new Promise<{lassoSelectsIllustrationObjects:typeof lassoSelectsIllustrationObjects}>(resolve=>{release=resolve;}),f=fixture({loadIllustrationLassoGeometry:()=>delayed});if(!finalSubject){absent();return;}f.click();f.paint();const d=f.dialog(),own=f.opening()!,pending=d.onSubmit(polygon);
    if(reason==='close')d.onClose();if(reason==='document')f.publish({snapshot:{activeDocument:{...f.document,revision:f.document.revision+1}}});if(reason==='tool')f.publish({selectedTool:'select'});if(reason==='selection')f.publish({selectedEntityIds:[]});if(reason==='unmount'){f.mountedRef.current=false;f.cleanup();}
    release({lassoSelectsIllustrationObjects:f.geometry});await expect(pending).rejects.toThrow(/changed/);expect(f.geometry).not.toHaveBeenCalled();expect(f.setSelectedIds).not.toHaveBeenCalled();expect(own.pending).toBe(false);if(reason==='close'||reason==='unmount')expect(f.listeners.size).toBe(0);
  });
  it('keeps a newer opening when an older pending dialog is closed',async()=>{
    let release!:(v:{lassoSelectsIllustrationObjects:typeof lassoSelectsIllustrationObjects})=>void;const delayed=new Promise<{lassoSelectsIllustrationObjects:typeof lassoSelectsIllustrationObjects}>(resolve=>{release=resolve;}),f=fixture({loadIllustrationLassoGeometry:()=>delayed});if(!finalSubject){absent();return;}f.click();f.paint();const old=f.dialog(),pending=old.onSubmit(polygon);old.onClose();f.paint();f.click();const newer=f.opening();f.paint();release({lassoSelectsIllustrationObjects:f.geometry});await expect(pending).rejects.toThrow(/changed/);old.onClose();expect(f.opening()).toBe(newer);expect(f.listeners.size).toBe(1);expect(f.setSelectedIds).not.toHaveBeenCalled();
  });
  it('retains the opening after a geometry-load rejection and permits a later retry',async()=>{
    const load=vi.fn().mockRejectedValueOnce(new Error('Deferred geometry unavailable')).mockResolvedValue({lassoSelectsIllustrationObjects}),f=fixture({loadIllustrationLassoGeometry:load});if(!finalSubject){absent();return;}f.click();f.paint();const own=f.opening()!,d=f.dialog();await expect(d.onSubmit(polygon)).rejects.toThrow('Deferred geometry unavailable');expect(f.opening()).toBe(own);expect(own.pending).toBe(false);expect(f.setSelectedIds).not.toHaveBeenCalled();await d.onSubmit(polygon);expect(f.setSelectedIds).toHaveBeenCalledExactlyOnceWith(['inside']);
  });
  it('checks ownership again after real geometry and before selection publication',async()=>{
    const f=fixture();if(!finalSubject){absent();return;}f.geometry.mockImplementation((...args)=>{const hits=lassoSelectsIllustrationObjects(...args);f.publish({selectedTool:'select'});return hits;});f.click();f.paint();await expect(f.dialog().onSubmit(polygon)).rejects.toThrow(/changed/);expect(f.geometry).toHaveBeenCalledOnce();expect(f.setSelectedIds).not.toHaveBeenCalled();
  });
  it('ignores a retired source ref cleanup after a newer render registers the button',()=>{
    const f=fixture();if(!finalSubject){absent();return;}const old=f.button()!;f.render();const registration=f.sourceRef.current;old.props.ref(null);expect(f.sourceRef.current).toBe(registration);f.click();expect(f.opening()).toBeDefined();
  });
  it('marks a current opening retired and unsubscribes through the actual effect cleanup',()=>{
    const f=fixture();if(!finalSubject){absent();return;}f.click();const own=f.opening()!;f.cleanup();expect(own.retired).toBe(true);expect(f.listeners.size).toBe(0);expect(f.setSelectedIds).not.toHaveBeenCalled();
  });
  it('retains the actual deferred import binding without asserting module dispatch',()=>{
    if(!finalSubject){expect(expression('loadIllustrationLassoGeometry')).toBeUndefined();return;}expect(expression('loadIllustrationLassoGeometry')).toBe("() => import('../../common/illustration-lasso')");
  });
  it('[change] adds a fixed searchable illustration guide row while preserving 40 remappable actions',()=>{
    const preferences=defaultShortcutPreferences(),sections=shortcutSections('illustration',preferences),rows=sections.flatMap(s=>s.entries),row=rows.find(r=>r.id==='select-illustration-lasso-coordinates');expect(SHORTCUT_ACTIONS).toHaveLength(40);
    if(!finalSubject){expect(row).toBeUndefined();return;}expect(row).toMatchObject({label:'Select an illustration polygon at coordinates',keys:['Tab','Enter / Space']});expect(row!.actionId).toBeUndefined();expect(row!.fixedReason).toContain('Choose Lasso');expect(filterShortcutSections(sections,'polygon').flatMap(s=>s.entries)).toContainEqual(row);expect(shortcutSections('pixel',preferences).flatMap(s=>s.entries).some(r=>r.id===row!.id)).toBe(false);
  });
});
