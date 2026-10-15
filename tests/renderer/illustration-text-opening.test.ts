import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, type ReactElement } from 'react';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, type CanvasOperation, type PointSample, type VectorLayer } from '@aidraw/core';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { resolveIllustrationVectorLayer } from '../../src/renderer/canvas/illustration-vector-target';
import { filterShortcutSections, shortcutSections } from '../../src/renderer/shortcuts';
import { defaultShortcutPreferences } from '../../src/common/shortcut-preferences';

const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, queue: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: any) => { const i = hooks.cursor++; if (!(i in hooks.slots)) { const entry = { value: typeof initial === 'function' ? initial() : initial, set: (next: any) => { hooks.queue.push(() => { entry.value = typeof next === 'function' ? next(entry.value) : next; }); } }; hooks.slots[i] = entry; } return [hooks.slots[i].value, hooks.slots[i].set]; },
  useRef: (initial: any) => { const i = hooks.cursor++; return hooks.slots[i] ?? (hooks.slots[i] = { current: initial }); },
  useCallback: (callback: any, deps: any[]) => { const i = hooks.cursor++, old = hooks.slots[i]; if (!old || !deps.every((value, j) => Object.is(value, old.deps[j]))) hooks.slots[i] = { callback, deps }; return hooks.slots[i].callback; },
}));
afterEach(() => { hooks.slots = []; hooks.cursor = 0; hooks.queue = []; });
const subject = process.env.AIDRAW_TEXT_OPEN_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted text-opening subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const evaluate = (expression: string, context: Record<string, unknown>) => runInNewContext('(() => { '+ts.transpileModule('const result = ('+expression+');',{compilerOptions:{target:ts.ScriptTarget.ES2023,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS}}).outputText+'; return result; })()',context);
function expression(name: string): string | undefined {
  let found: string | undefined; const visit = (node: ts.Node) => { if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node.getText(tree); if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) found = node.initializer.getText(tree); ts.forEachChild(node,visit); }; visit(tree); return found;
}
const production = (name: string, context: Record<string, unknown>) => { const text = expression(name); if (!text) throw new Error('Missing production '+name); return evaluate(text,context) as (...args: any[]) => any; };

function TextPointStateProbe() {
  const state = usePointerState<PointSample | undefined>(undefined);
  return createElement('hook-state-probe', { state });
}
let buttonGate: ts.Expression | undefined, dialogNode: ts.JsxSelfClosingElement | undefined;
const locate = (node: ts.Node) => {
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === 'button' && node.openingElement.attributes.properties.some(a => ts.isJsxAttribute(a) && a.name.getText(tree) === 'onClick' && a.initializer && ts.isJsxExpression(a.initializer) && a.initializer.expression?.getText(tree) === 'openTextPlacementInView')) {
    let parent: ts.Node | undefined = node.parent;
    while (parent) { if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { buttonGate = parent; break; } parent = parent.parent; }
  }
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(tree) === 'EntryDialog' && node.attributes.properties.some(a => ts.isJsxAttribute(a) && a.name.getText(tree) === 'title' && a.initializer && ts.isStringLiteral(a.initializer) && a.initializer.text === 'Add illustration text')) dialogNode = node;
  ts.forEachChild(node,locate);
};
locate(tree);
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value,...descendants(value.props.children)] : [];
const absent = () => { expect(buttonGate).toBeUndefined(); expect(expression('openTextPlacementInView')).toBeUndefined(); };
type PendingText = { label: string; operations: CanvasOperation[]; resolve: (accepted: boolean) => void; reject: (reason: Error) => void };
function fixture(options: Record<string, any> = {}) {
  hooks.slots=[];hooks.cursor=0;hooks.queue=[];
  const document=createIllustrationDocument('Native text opening'),selection=[] as string[],state={snapshot:{activeDocument:document},selectedTool:'text',selectedEntityIds:selection,primaryColor:'#123456',brushSize:4,opacity:0.75,notify:vi.fn()};
  const pending:PendingText[]=[],apply=vi.fn((label:string,operations:CanvasOperation[])=>new Promise<boolean>((resolve,reject)=>pending.push({label,operations,resolve,reject})));
  const sourceButton={isConnected:true},mountedRef={current:true},sourceRef={current:undefined as any},canvasRef={current:{isConnected:true,focus:vi.fn()}};
  let layout={size:{width:800,height:600},view:{scale:2,offsetX:100,offsetY:-20}},frame:Record<string,any>,button:ReactElement<any>|undefined,lastButton:ReactElement<any>|undefined;
  let pointState:ReturnType<typeof usePointerState<PointSample|undefined>>;
  const shared={mountedRef,textPlacementSourceRef:sourceRef,canvasRef,useEditorStore:{getState:()=>state},apply,resolveIllustrationVectorLayer,createId:vi.fn(createId),nowIso,HUMAN_ACTOR,IDENTITY_TRANSFORM,structuredClone,
    textEditRef:{current:undefined},shapePlacementOpeningRef:{current:undefined},shapePlacementPendingRef:{current:undefined},selectionNudgePendingRef:{current:undefined},gestureRef:{current:undefined},pathCommitPendingRef:{current:false},pathPointsRef:{current:[]},...options};
  const render = () => {
    hooks.cursor=0;pointState=TextPointStateProbe().props.state;
    frame={...shared,document:state.snapshot.activeDocument,tool:state.selectedTool,selectedIds:state.selectedEntityIds,color:state.primaryColor,brushSize:state.brushSize,opacity:state.opacity,...layout,
      textDialogPoint:pointState[0],setTextDialogPoint:pointState[1],textDialogPointRef:pointState[2],textPlacementSourceLease:{},
      textEdit:shared.textEditRef.current,shapePlacementOpen:shared.shapePlacementOpeningRef.current,shapePlacementSubmitting:Boolean(shared.shapePlacementPendingRef.current),gesture:shared.gestureRef.current,pathPoints:shared.pathPointsRef.current,
      React:{createElement},EntryDialog:'entry-dialog',useCallback:(callback:any)=>callback};
    frame.objectBase=production('objectBase',frame);frame.addTextAtPoint=production('addTextAtPoint',frame);
    if(finalSubject){frame.illustrationTextPointAtViewCenter=production('illustrationTextPointAtViewCenter',frame);frame.bindTextPlacementSource=production('bindTextPlacementSource',frame);frame.openTextPlacementInView=production('openTextPlacementInView',frame);}
    button=buttonGate?descendants(evaluate(buttonGate.getText(tree),frame)).find(node=>node.type==='button'):undefined;
    lastButton?.props.ref?.(null);button?.props.ref?.(sourceButton);lastButton=button;
    return button;
  };
  const paint = () => { hooks.queue.splice(0).forEach(apply=>apply());return render(); };
  render();
  const dialog = () => { if(!pointState[0]||!dialogNode)throw new Error('No rendered text dialog');return (evaluate(dialogNode.getText(tree),frame) as ReactElement<any>).props; };
  const click = (event:Record<string,any> = {}) => button?.props.onClick({defaultPrevented:false,currentTarget:sourceButton,...event});
  return {document,state,shared,sourceButton,sourceRef,mountedRef,canvasRef,pending,apply,paint,render,dialog,click,button:()=>button,frame:()=>frame,point:()=>pointState[2].current,renderedPoint:()=>pointState[0],view:()=>layout.view,size:()=>layout.size,
    setLayout:(size:typeof layout.size,view:typeof layout.view)=>{layout={size,view};},setPoint:(point:PointSample|undefined)=>pointState[1](point)};

}
describe('illustration text opening native action (source bindings, not native dispatch)', () => {
  it('[change] exposes the actual native action for Text', () => {
    const f=fixture();if(!finalSubject){absent();return;}
    expect(f.button()!.props).toMatchObject({type:'button',children:'Add text in view','aria-expanded':false,onClick:expect.any(Function)});
    expect(f.point()).toBeUndefined();expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['select','line','bezier','node','pen'])('keeps native text opening outside tool %s', tool => {
    const f=fixture();f.state.selectedTool=tool;f.paint();if(!finalSubject){absent();return;}
    expect(f.button()).toBeUndefined();expect(f.point()).toBeUndefined();expect(f.apply).not.toHaveBeenCalled();
  });
  it('[change] opens one visible-center dialog before paint and reuses its real text submit binding', async () => {
    const f=fixture();if(!finalSubject){absent();return;}
    f.click();const own=f.point();expect(own).toMatchObject({x:150,y:160,pressure:0.5,time:0});expect(f.renderedPoint()).toBeUndefined();
    f.click();expect(f.point()).toBe(own);expect(f.apply).not.toHaveBeenCalled();f.paint();
    expect(f.button()!.props['aria-expanded']).toBe(true);expect(f.button()!.props['aria-disabled']).toBe(true);
    const dialog=f.dialog();expect(dialog.title).toBe('Add illustration text');expect(dialog.returnFocusRef).toBe(f.canvasRef);
    const submission=dialog.onSubmit('  Keyboard caption  ');expect(f.pending).toHaveLength(1);
    const op=f.pending[0].operations[0];if(op.kind!=='illustration.object.add'||op.object.type!=='text')throw new Error('Expected actual text object');
    expect(op.object).toMatchObject({text:'Keyboard caption',width:600,height:80,transform:{x:150,y:160},ranges:[expect.objectContaining({color:'#123456',fontSize:64})]});
    f.pending[0].resolve(true);await submission;expect(f.point()).toBeUndefined();
  });
  it('[change] keeps a newer opening at identical center coordinates when an older text add succeeds', async () => {
    const f=fixture();if(!finalSubject){absent();return;}f.click();f.paint();const first=f.dialog(),old=f.point(),submission=first.onSubmit('Earlier');
    first.onClose();f.paint();f.click();const newer=f.point();expect(newer).not.toBe(old);expect(newer).toEqual(old);f.paint();
    f.pending[0].resolve(true);await submission;expect(f.point()).toBe(newer);expect(f.renderedPoint()).toBe(newer);expect(f.apply).toHaveBeenCalledOnce();
  });
  it('rejects a canceled activation before reading its native target', () => {
    const f=fixture();if(!finalSubject){absent();return;}let reads=0;const event={defaultPrevented:true,get currentTarget(){reads++;throw new Error('Canceled target read');}};
    f.button()!.props.onClick(event);expect(reads).toBe(0);expect(f.point()).toBeUndefined();expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['unmounted','detached','unregistered','retired-lease'] as const)('declines %s native ownership before reading the store', reason => {
    const f=fixture();if(!finalSubject){absent();return;}const handler=f.button()!.props.onClick;
    if(reason==='unmounted')f.mountedRef.current=false;
    if(reason==='detached')f.sourceButton.isConnected=false;
    if(reason==='unregistered')f.sourceRef.current=undefined;
    if(reason==='retired-lease')f.paint();
    (f.shared.useEditorStore as any).getState=()=>{throw new Error('Ineligible store read');};
    handler({defaultPrevented:false,currentTarget:f.sourceButton});expect(f.point()).toBeUndefined();expect(f.apply).not.toHaveBeenCalled();
  });
});
describe('illustration text opening admission controls', () => {
  it.each(['document','revision','kind','tool','selection','color','brush','opacity','missing'] as const)('retires a retained activation after %s changes before repaint', reason => {
    const f=fixture();if(!finalSubject){absent();return;}
    if(reason==='document')f.state.snapshot.activeDocument={...f.document,id:'another'};
    if(reason==='revision')f.state.snapshot.activeDocument={...f.document,revision:f.document.revision+1};
    if(reason==='kind')(f.state.snapshot as any).activeDocument={kind:'pixel',id:f.document.id};
    if(reason==='tool')f.state.selectedTool='line';
    if(reason==='selection')f.state.selectedEntityIds=['another-selection'];
    if(reason==='color')f.state.primaryColor='#abcdef';
    if(reason==='brush')f.state.brushSize=10;
    if(reason==='opacity')f.state.opacity=0.5;
    if(reason==='missing')(f.state.snapshot as any).activeDocument=undefined;
    f.click();expect(f.point()).toBeUndefined();expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['text-edit','shape-opening','shape-pending','nudge-pending','gesture','path-pending','path-points'] as const)('keeps existing %s work and refuses a new opening', reason => {
    const f=fixture();if(!finalSubject){absent();return;}
    const value={id:'kept-draft'};
    if(reason==='text-edit')(f.shared.textEditRef as any).current=value;
    if(reason==='shape-opening')(f.shared.shapePlacementOpeningRef as any).current=value;
    if(reason==='shape-pending')(f.shared.shapePlacementPendingRef as any).current=value;
    if(reason==='nudge-pending')(f.shared.selectionNudgePendingRef as any).current=value;
    if(reason==='gesture')(f.shared.gestureRef as any).current=value;
    if(reason==='path-pending')f.shared.pathCommitPendingRef.current=true;
    if(reason==='path-points')(f.shared.pathPointsRef as any).current=[{x:1,y:2,pressure:0.5,time:0}];
    f.paint();expect(f.button()!.props['aria-disabled']).toBe(true);f.click();
    expect(f.point()).toBeUndefined();expect(f.apply).not.toHaveBeenCalled();
    if(reason==='text-edit')expect(f.shared.textEditRef.current).toBe(value);
    if(reason==='gesture')expect(f.shared.gestureRef.current).toBe(value);
  });
  it('preserves a current dialog and returns to a new opening after its actual Cancel binding', () => {
    const f=fixture();if(!finalSubject){absent();return;}f.click();const first=f.point();f.paint();
    f.click();expect(f.point()).toBe(first);f.dialog().onClose();expect(f.point()).toBeUndefined();f.paint();f.click();expect(f.point()).toBeDefined();expect(f.point()).not.toBe(first);expect(f.apply).not.toHaveBeenCalled();
  });
  it('keeps current source registration after an older null cleanup', () => {
    const f=fixture();if(!finalSubject){absent();return;}const old=f.button()!;f.paint();const current=f.sourceRef.current;
    old.props.ref(null);expect(f.sourceRef.current).toBe(current);f.click();expect(f.point()).toBeDefined();expect(f.apply).not.toHaveBeenCalled();
  });
  it('[change] explains unavailable vector layers without allocating an object', () => {
    const f=fixture();if(!finalSubject){absent();return;}for(const layer of Object.values(f.document.layers))if(layer.type==='vector')layer.locked=true;
    f.paint();expect(f.button()!.props['aria-disabled']).toBe(true);f.click();expect(f.point()).toBeUndefined();expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('visible vector layer'),'warning');expect(f.shared.createId).not.toHaveBeenCalled();expect(f.apply).not.toHaveBeenCalled();
  });
});
describe('illustration text opening geometry and canonical content', () => {
  it.each([
    [{width:800,height:600},{scale:2,offsetX:100,offsetY:-20}],
    [{width:980,height:640},{scale:0.25,offsetX:-40,offsetY:70}],
    [{width:1200,height:900},{scale:3.5,offsetX:140,offsetY:-160}],
    [{width:2,height:2},{scale:1,offsetX:1,offsetY:1}],
  ] as const)('[change] uses the same center point as the unchanged pointer coordinate producer for %j %j', (size,view) => {
    const f=fixture();if(!finalSubject){absent();return;}f.setLayout(size,view);f.paint();const expected=production('toWorld',f.frame())({nativeEvent:{offsetX:size.width/2,offsetY:size.height/2},pressure:0.5,timeStamp:0});
    f.click();expect(f.point()).toEqual(expected);expect(f.shared.createId).not.toHaveBeenCalled();expect(f.apply).not.toHaveBeenCalled();
  });
  it.each([
    [{width:0,height:600},{scale:1,offsetX:0,offsetY:0}],
    [{width:800,height:-1},{scale:1,offsetX:0,offsetY:0}],
    [{width:NaN,height:600},{scale:1,offsetX:0,offsetY:0}],
    [{width:800,height:600},{scale:0,offsetX:0,offsetY:0}],
    [{width:800,height:600},{scale:-1,offsetX:0,offsetY:0}],
    [{width:800,height:600},{scale:Infinity,offsetX:0,offsetY:0}],
    [{width:800,height:600},{scale:1,offsetX:Infinity,offsetY:0}],
    [{width:800,height:600},{scale:1,offsetX:0,offsetY:NaN}],
    [{width:800,height:600},{scale:1,offsetX:-1_000_001,offsetY:0}],
  ] as const)('refuses an invalid or out-of-range viewport %j %j without allocation', (size,view) => {
    const f=fixture();if(!finalSubject){absent();return;}f.setLayout(size,view);f.paint();expect(f.button()!.props['aria-disabled']).toBe(true);
    f.click();expect(f.point()).toBeUndefined();expect(f.shared.createId).not.toHaveBeenCalled();expect(f.apply).not.toHaveBeenCalled();expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('view closer'),'warning');
  });
  it.each([false,'reject'] as const)('retains text after a current %s reply and permits explicit retry', async outcome => {
    const f=fixture();if(!finalSubject){absent();return;}f.click();f.paint();const own=f.point(),dialog=f.dialog(),submission=dialog.onSubmit('Retry caption').catch(()=>undefined);
    if(outcome==='reject')f.pending[0].reject(new Error('Controlled reply loss'));else f.pending[0].resolve(false);await submission;
    expect(f.point()).toBe(own);const retry=dialog.onSubmit('Retry caption');expect(f.pending).toHaveLength(2);f.pending[1].resolve(true);await retry;expect(f.point()).toBeUndefined();
  });
  it('[change] uses the first eligible destination and retains exact styled text through canonical add/Undo', async () => {
    const f=fixture();if(!finalSubject){absent();return;}
    const first=Object.values(f.document.layers).find((layer):layer is VectorLayer=>layer.type==='vector')!,fallback={...structuredClone(first),id:'fallback-vector',name:'Fallback',objectIds:[]};
    first.locked=true;f.document.layers[fallback.id]=fallback;f.document.layerIds.push(fallback.id);const before=structuredClone(f.document);f.paint();f.click();f.paint();const submission=f.dialog().onSubmit('  Caption Ω  ');
    const request=f.pending[0],operation=request.operations[0];if(operation.kind!=='illustration.object.add'||operation.object.type!=='text')throw new Error('Expected styled text add');
    expect(operation.object).toMatchObject({layerId:fallback.id,text:'Caption Ω',transform:{x:150,y:160},ranges:[expect.objectContaining({color:'#123456',fontFamily:'Segoe UI',fontSize:64})]});
    const transaction=CanvasTransactionSchema.parse({id:createId('tx'),clientOperationId:createId('op'),documentId:f.document.id,expectedDocumentRevision:f.document.revision,actor:HUMAN_ACTOR,label:request.label,createdAt:nowIso(),operations:request.operations});
    const result=applyTransaction(f.document,transaction);if(result.document.kind!=='illustration')throw new Error('Expected illustration');f.state.snapshot.activeDocument=result.document;request.resolve(true);await submission;
    expect(f.point()).toBeUndefined();expect(result.document.objects[operation.object.id]).toEqual(operation.object);
    const undo=applyTransaction(result.document,result.inverse).document;if(undo.kind!=='illustration')throw new Error('Expected illustration Undo');
    expect(undo.objects).toEqual(before.objects);expect((undo.layers[fallback.id] as VectorLayer).objectIds).toEqual([]);expect(f.document).toEqual(before);
  });
  it('[change] connects the searchable fixed guide row to the actual text button without changing remaps or pixel entries', () => {
    const f=fixture(),preferences=defaultShortcutPreferences(),sections=shortcutSections('illustration',preferences),matches=filterShortcutSections(sections,'text view').flatMap(section=>section.entries).filter(entry=>entry.id==='add-illustration-text-in-view');
    expect(matches).toHaveLength(finalSubject?1:0);expect(Boolean(f.button())).toBe(matches.length===1);
    expect(filterShortcutSections(shortcutSections('pixel',preferences),'text view').flatMap(section=>section.entries).some(entry=>entry.id==='add-illustration-text-in-view')).toBe(false);expect(Object.keys(preferences.bindings)).toHaveLength(40);
    if(finalSubject){expect(matches[0].actionId).toBeUndefined();expect(matches[0].keys).toEqual(['Tab','Enter / Space']);}else absent();
  });
});
