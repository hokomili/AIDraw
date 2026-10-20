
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
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { shortcutHelpRequested, pixelSelectionNudgeOffset } from '../../src/renderer/shortcuts';
import { isMapCanvasTool } from '../../src/renderer/map-tool-availability';
import { assignShortcut, defaultShortcutPreferences, SHORTCUT_ACTIONS, shortcutActionForEvent } from '../../src/common/shortcut-preferences';

function canvasKeyboardFixtureContext<T extends (...args:any[])=>any>(callback:T,context:Record<string,any>,enabled:boolean):T {
  if(!enabled)return callback;
  context.prepareMapObjectNudge ??= () => undefined;
  const syntheticRef=context.canvasRef===undefined,syntheticGlobal=context.globalThis===undefined;
  const reference=syntheticRef?{current:undefined as any}:context.canvasRef;
  if(syntheticRef)context.canvasRef=reference;
  return ((event:any,...args:any[])=>{
    const source=event?.currentTarget;
    if(syntheticRef)reference.current=source;
    if(source&&source.ownerDocument===undefined)source.ownerDocument={body:{},activeElement:source,hasFocus:()=>true};
    if(syntheticGlobal)context.globalThis={document:source?.ownerDocument};
    return callback(event,...args);
  }) as T;
}

function handler(path: string, name: string, marker: string, context: Record<string, unknown>): (event: unknown) => void {
  const source = readFileSync(new URL(`../../src/renderer/${path}`, import.meta.url), 'utf8');
  const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer?.getText(parsed).includes(marker)) expression = node.initializer.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error(`Missing ${path} handler ${marker}`);
  return canvasKeyboardFixtureContext(runInNewContext(`(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context), context, path === 'canvas/PixelCanvas.tsx' && name === 'onCanvasKeyDown');
}
const routes = ['application', 'tool', 'help', 'new', 'documents', 'export', 'new-dialog', 'editor-dialog', 'pixel-canvas', 'illustration-canvas'] as const;
function fixture(route: typeof routes[number], pendingCanvasAction = true) {
  const action = vi.fn(); class Element {}
  const context: Record<string, unknown> = {
    active: true, document: { querySelector: () => null }, HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element,
  };
  let name = 'onKeyDown'; let marker = ''; let path = 'App.tsx'; let key = 'Escape';
  if (route === 'application') { name = 'onKey'; marker = 'aidraw:pixel-selection-command'; key = 'z'; Object.assign(context, { useEditorStore: { getState: () => ({ snapshot: { activeDocument: { kind: 'illustration' } }, undo: action }) }, shortcutActionForEvent: () => undefined, clipboardActions: { cancel: vi.fn() }, deleteActions: { cancel: vi.fn() } }); }
  if (route === 'tool') { name = 'onKey'; marker = 'enabledTools.find'; key = 'b'; Object.assign(context, { active: true, enabledTools: [{ id: 'brush' }], shortcutPreferences: {}, mode: 'illustration', shortcutActionForEvent: () => ({ kind: 'tool', toolId: 'brush' }), setFocusedToolId: vi.fn(), setTool: action }); }
  if (route === 'help') { name = 'onShortcutHelp'; marker = 'setShortcutReferenceOpen'; key = 'F1'; Object.assign(context, { useEditorStore: { getState: () => ({ loading: false, snapshot: { activeDocument: { kind: 'illustration' } } }) }, shortcutHelpRequested, setShortcutReferenceOpen: action }); }
  if (route === 'new') { marker = 'setCreating'; key = 'n'; Object.assign(context, { setShowAll: vi.fn(), setCreating: action }); }
  if (route === 'documents') { marker = 'allTabsButtonRef'; Object.assign(context, { setShowAll: action, allTabsMenuRef: { current: { contains: () => true } }, allTabsButtonRef: { current: { focus: vi.fn() } } }); }
  if (route === 'export') { marker = 'exportButtonRef'; const exportOpening = {}; Object.assign(context, { exportOpening, exportOpeningRef: { current: exportOpening }, exportWrapRef: { current: { contains: () => true } }, setExportOpening: action, exportButtonRef: { current: { focus: vi.fn() } } }); }
  if (route === 'new-dialog') { marker = 'onClose'; Object.assign(context, { active: true, surfaceRef: { current: {} }, onClose: action }); }
  if (route === 'editor-dialog') { path = 'components/EditorDialog.tsx'; marker = 'onClose'; Object.assign(context, { active: true, onClose: action }); }
  if (route === 'pixel-canvas') { path = 'canvas/PixelCanvas.tsx'; name = 'onCanvasKeyDown'; marker = 'cancelGesture'; Object.assign(context, { mountedRef: { current: true }, frameActions: { isCurrent: () => true }, startRef: { current: pendingCanvasAction ? {} : undefined }, mapObjectGestureRef: { current: undefined }, lockPromiseRef: { current: undefined }, selectionOffsetRef: { current: undefined }, selectionNudgePendingRef: { current: undefined }, pixelSelectionNudgeOffset, cancelGesture: action }); }
  if (route === 'illustration-canvas') { path = 'canvas/IllustrationCanvas.tsx'; name = 'onCanvasKeyDown'; marker = 'setPathPoints'; Object.assign(context, { document: { id: 'illustration-document', kind: 'illustration' }, mountedRef: { current: true }, useEditorStore: { getState: () => ({ snapshot: { activeDocument: { id: 'illustration-document', kind: 'illustration' } } }) }, pathPointsRef: { current: pendingCanvasAction ? [{}] : [] }, setPathPoints: action }); }
  const target = {}; const base = { key, ctrlKey: route === 'application' || route === 'new', altKey: false, metaKey: false, shiftKey: false, target, currentTarget: target, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn(), defaultPrevented: false, isComposing: false };
  const event = (flag?: 'defaultPrevented' | 'isComposing') => ({ ...base, ...(flag ? { [flag]: true } : {}), nativeEvent: { isComposing: flag === 'isComposing' } });
  return { action, run: handler(path, name, marker, context), event };
}

describe('keyboard event ownership (production callbacks, not native dispatch)', () => {
  it.each(routes)('%s ignores handled keys while retaining its ordinary route', (route) => {
    const f = fixture(route); const ignored = f.event('defaultPrevented'); f.run(ignored); expect(f.action).not.toHaveBeenCalled(); expect(ignored.preventDefault).not.toHaveBeenCalled();
    f.run(f.event()); expect(f.action).toHaveBeenCalledOnce();
  });
  it.each(routes)('%s leaves text composition to the input method', (route) => {
    const f = fixture(route); const ignored = f.event('isComposing'); f.run(ignored); expect(f.action).not.toHaveBeenCalled(); expect(ignored.preventDefault).not.toHaveBeenCalled();
    f.run(f.event()); expect(f.action).toHaveBeenCalledOnce();
  });
});


type ApplicationMode = 'illustration' | 'pixel';
type ApplicationKey = 's' | 'o' | 'z' | 'y' | 'c' | 'x' | 'v' | 'a';
const applicationKeys: ApplicationKey[] = ['s', 'o', 'z', 'y', 'c', 'x', 'v', 'a'];
const applicationModes: ApplicationMode[] = ['illustration', 'pixel'];
const primaryChords = [{ name: 'Ctrl', ctrlKey: true, metaKey: false, altKey: false }, { name: 'Cmd', ctrlKey: false, metaKey: true, altKey: false }];
const foreignChords = [{ name: 'Ctrl+Alt', ctrlKey: true, metaKey: false, altKey: true }, { name: 'Cmd+Alt', ctrlKey: false, metaKey: true, altKey: true }, { name: 'Ctrl+Cmd', ctrlKey: true, metaKey: true, altKey: false }];
function applicationFixture(mode: ApplicationMode) {
  const calls: unknown[][] = []; class Element {} class CommandEvent { detail: unknown; constructor(_type: string, options: { detail: unknown }) { this.detail = options.detail; } }
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  const state = { snapshot: { activeDocument: { kind: mode } }, selectedEntityIds: ['selected-object'], shortcutPreferences: defaultShortcutPreferences(), save: record('save'), open: record('open'), undo: record('undo'), redo: record('redo') };
  const run = handler('App.tsx', 'onKey', 'aidraw:pixel-selection-command', {
    document: { querySelector: () => null }, HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element,
    active: true, useEditorStore: { getState: () => state }, shortcutActionForEvent, CustomEvent: CommandEvent,
    cancelInspectorResize: record('cancelResize'), toggleInspectorAndMoveFocus: record('toggleInspector'),
    window: { dispatchEvent: (event: CommandEvent) => { calls.push(['pixel', event.detail]); } },
    clipboardActions: { cancel: record('clipboard.cancel'), copy: record('copy'), paste: record('paste') }, deleteActions: { cancel: record('delete.cancel'), run: record('delete.run') },
  });
  return { calls, run, input: (key: ApplicationKey | 'Delete' | 'Backspace' | 'Escape', chord: typeof primaryChords[number], shiftKey = false) => ({ key, ...chord, shiftKey, defaultPrevented: false, isComposing: false, repeat: false, target: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() }) };
}
function expectedApplicationCalls(mode: ApplicationMode, key: ApplicationKey, shiftKey = false): unknown[][] {
  switch (key) {
    case 's': return [['save', shiftKey]];
    case 'o': return [['open']];
    case 'z': return [['delete.cancel'], ['clipboard.cancel'], [shiftKey ? 'redo' : 'undo']];
    case 'y': return [['delete.cancel'], ['clipboard.cancel'], ['redo']];
    case 'c': case 'x': return [['delete.cancel'], mode === 'pixel' ? ['pixel', key === 'x' ? 'cut' : 'copy'] : ['copy', key === 'x']];
    case 'v': return [['delete.cancel'], ['clipboard.cancel'], mode === 'pixel' ? ['pixel', 'paste'] : ['paste']];
    case 'a': return mode === 'pixel' ? [['pixel', 'select-all']] : [];
  }
}
describe('fixed application shortcut modifier ownership', () => {
  it.each(applicationModes.flatMap(mode => applicationKeys.flatMap(key => foreignChords.map(chord => ({ mode, key, chord, name: chord.name })))))('$mode $name+$key leaves foreign commands and keys untouched', ({ mode, key, chord }) => {
    const f = applicationFixture(mode), input = f.input(key, chord); f.run(input);
    expect(f.calls).toEqual([]); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(applicationModes.flatMap(mode => applicationKeys.flatMap(key => primaryChords.map(chord => ({ mode, key, chord, name: chord.name })))))('$mode $name+$key retains its fixed command', ({ mode, key, chord }) => {
    const f = applicationFixture(mode), input = f.input(key, chord), expected = expectedApplicationCalls(mode, key); f.run(input);
    expect(f.calls).toEqual(expected); expect(input.preventDefault).toHaveBeenCalledTimes(expected.length ? 1 : 0); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(applicationModes.flatMap(mode => (['s', 'z'] as const).flatMap(key => primaryChords.map(chord => ({ mode, key, chord, name: chord.name })))))('$mode $name+Shift+$key retains Save As or Redo', ({ mode, key, chord }) => {
    const f = applicationFixture(mode), input = f.input(key, chord, true); f.run(input);
    expect(f.calls).toEqual(expectedApplicationCalls(mode, key, true)); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
});


const selectionKeys = ['Delete', 'Backspace', 'Escape'] as const;
const unmodifiedChord = { name: 'unmodified', ctrlKey: false, metaKey: false, altKey: false };
const selectionKeyCases = applicationModes.flatMap(mode => selectionKeys.map(key => ({ mode, key })));
function expectedSelectionCalls(mode: ApplicationMode, key: typeof selectionKeys[number]): unknown[][] {
  if (key === 'Escape') return [['delete.cancel'], ['clipboard.cancel'], ...(mode === 'pixel' ? [['pixel', 'clear']] : [])];
  return [['clipboard.cancel'], mode === 'pixel' ? ['pixel', 'delete'] : ['delete.run']];
}
describe('application Delete Backspace and Escape modifier ownership', () => {
  it.each(selectionKeyCases.flatMap(scene => ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map(flag => ({ ...scene, flag }))))('$mode $key preserves $flag command ownership', ({ mode, key, flag }) => {
    const f = applicationFixture(mode), input = { ...f.input(key, unmodifiedChord), [flag]: true }; f.run(input);
    expect(f.calls).toEqual([]); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(selectionKeyCases)('$mode unmodified $key retains selection and cancellation behavior', ({ mode, key }) => {
    const f = applicationFixture(mode), input = f.input(key, unmodifiedChord); f.run(input);
    expect(f.calls).toEqual(expectedSelectionCalls(mode, key)); expect(input.preventDefault).toHaveBeenCalledTimes(key === 'Escape' ? 0 : 1); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(selectionKeyCases.flatMap(scene => ['defaultPrevented', 'isComposing'].map(flag => ({ ...scene, flag }))))('$mode $key preserves $flag ownership', ({ mode, key, flag }) => {
    const f = applicationFixture(mode), input = { ...f.input(key, unmodifiedChord), [flag]: true }; f.run(input);
    expect(f.calls).toEqual([]); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
});


const canvasRoutes = ['pixel-canvas', 'illustration-canvas'] as const;
describe('canvas pending gesture and path Escape modifier ownership', () => {
  it.each(canvasRoutes.flatMap(route => ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map(flag => ({ route, flag }))))('$route preserves $flag Escape without canceling pending canvas work', ({ route, flag }) => {
    const f = fixture(route), input = { ...f.event(), [flag]: true }; f.run(input);
    expect(f.action).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(canvasRoutes)('%s retains ordinary pending-work Escape', route => {
    const f = fixture(route), input = f.event(); f.run(input);
    expect(f.action).toHaveBeenCalledOnce(); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce();
  });
  it.each(canvasRoutes.flatMap(route => ['defaultPrevented', 'isComposing'].map(flag => ({ route, flag: flag as 'defaultPrevented' | 'isComposing' }))))('$route preserves $flag Escape and pending work', ({ route, flag }) => {
    const f = fixture(route), input = f.event(flag); f.run(input);
    expect(f.action).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(canvasRoutes)('%s leaves Escape native when no pending canvas work exists', route => {
    const f = fixture(route, false), input = f.event(); f.run(input);
    expect(f.action).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
});

function toolListenerFixture() {
  const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
  const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('enabledTools.find')) expression = node.arguments[0].getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error('Missing ToolRail keyboard effect');
  const listeners = new Set<(event: unknown) => void>(), calls: unknown[][] = []; class Element {}
  const input = (key: string) => ({ key, defaultPrevented: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, target: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const install = (mode: ApplicationMode, map = false, preferences = defaultShortcutPreferences()) => {
    const enabledTools = SHORTCUT_ACTIONS.flatMap(action => action.kind === 'tool' && action.scope === mode ? [{ id: action.toolId }] : []).filter(tool => !map || isMapCanvasTool(tool.id));
    const setup = runInNewContext(`(() => { ${ts.transpileModule(`const setup = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return setup; })()`, {
      mode, enabledTools, shortcutPreferences: preferences, shortcutActionForEvent,
      globalThis: { document: { querySelector: () => null } },
      HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element,
      setFocusedToolId: (id: string) => { calls.push(['focus', id]); }, setTool: (id: string) => { calls.push(['tool', id]); },
      window: { addEventListener: (_type: string, callback: (event: unknown) => void) => listeners.add(callback), removeEventListener: (_type: string, callback: (event: unknown) => void) => listeners.delete(callback) },
    }) as () => () => void;
    const cleanup = setup(), saved = [...listeners].at(-1)!;
    return { saved, cleanup };
  };
  const replacement = (change: 'mode' | 'enabled-tools' | 'binding') => {
    const previous = install('pixel'); previous.cleanup();
    if (change === 'mode') return { previous, current: install('illustration'), oldKey: 'b', currentKey: 'b', currentTool: 'brush' };
    if (change === 'enabled-tools') return { previous, current: install('pixel', true), oldKey: 'x', currentKey: 'b', currentTool: 'pencil' };
    const result = assignShortcut(defaultShortcutPreferences(), 'tool:pixel:pencil', 'J'); if (!result.accepted) throw new Error('Expected available J binding');
    return { previous, current: install('pixel', false, result.preferences), oldKey: 'b', currentKey: 'j', currentTool: 'pencil' };
  };
  return { listeners, calls, input, install, replacement, dispatch: (event: unknown) => { for (const listener of listeners) listener(event); } };
}

describe('ToolRail installed keyboard listener lifetime (actual effect setup and cleanup)', () => {
  it.each(['mode', 'enabled-tools', 'binding'] as const)('retires a saved callback after %s replacement', change => {
    const f = toolListenerFixture(), scene = f.replacement(change), event = f.input(scene.oldKey); scene.previous.saved(event);
    expect(f.listeners.has(scene.previous.saved)).toBe(false); expect(f.listeners.has(scene.current.saved)).toBe(true); expect(f.listeners.size).toBe(1);
    expect(f.calls).toEqual([]); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(['mode', 'enabled-tools', 'binding'] as const)('keeps the current callback available after %s replacement', change => {
    const f = toolListenerFixture(), scene = f.replacement(change), event = f.input(scene.currentKey); f.dispatch(event);
    expect(f.calls).toEqual([['focus', scene.currentTool], ['tool', scene.currentTool]]); expect(f.listeners.size).toBe(1); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(['enabled-tools', 'binding'] as const)('keeps the old key inactive in the current %s configuration', change => {
    const f = toolListenerFixture(), scene = f.replacement(change), event = f.input(scene.oldKey); f.dispatch(event);
    expect(f.calls).toEqual([]); expect(f.listeners.size).toBe(1); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(applicationModes)('retires a saved %s callback on unmount', mode => {
    const f = toolListenerFixture(), scene = f.install(mode), event = f.input('b'); scene.cleanup(); scene.saved(event);
    expect(f.listeners.size).toBe(0); expect(f.calls).toEqual([]); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(applicationModes)('removes the %s callback from native-shaped dispatch on unmount', mode => {
    const f = toolListenerFixture(), scene = f.install(mode), event = f.input('b'); scene.cleanup(); f.dispatch(event);
    expect(f.listeners.size).toBe(0); expect(f.calls).toEqual([]); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(applicationModes)('retains a saved %s callback while the same installation is active', mode => {
    const f = toolListenerFixture(), scene = f.install(mode), event = f.input('b'); scene.saved(event);
    expect(f.listeners.has(scene.saved)).toBe(true); expect(f.calls).toEqual([['focus', mode === 'pixel' ? 'pencil' : 'brush'], ['tool', mode === 'pixel' ? 'pencil' : 'brush']]); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
});

describe('fixed application Shift shortcut ownership', () => {
  it.each(applicationModes.flatMap(mode => (['o', 'y', 'c', 'x', 'v', 'a'] as const).flatMap(key => primaryChords.map(chord => ({ mode, key, chord, name: chord.name })))))('$mode $name+Shift+$key leaves unassigned commands and keys untouched', ({ mode, key, chord }) => {
    const f = applicationFixture(mode), input = f.input(key, chord, true); f.run(input);
    expect(f.calls).toEqual([]); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(applicationModes.flatMap(mode => primaryChords.map(chord => ({ mode, chord, name: chord.name }))))('$mode $name+Shift+I retains the assigned inspector shortcut', ({ mode, chord }) => {
    const f = applicationFixture(mode), input = { ...f.input('o', chord, true), key: 'i' }; f.run(input);
    expect(f.calls).toEqual([['cancelResize'], ['toggleInspector']]); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
});
const clipboardRepeatCases = applicationModes.flatMap(mode => (['c', 'x', 'v'] as const).flatMap(key => primaryChords.map(chord => ({ mode, key, chord, name: chord.name }))));
describe('application clipboard key repeat', () => {
  it.each(clipboardRepeatCases)('$mode $name+$key consumes a repeat without dispatching or canceling clipboard work', ({ mode, key, chord }) => {
    const f = applicationFixture(mode), input = { ...f.input(key, chord), repeat: true }; f.run(input);
    expect(f.calls).toEqual([]); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(clipboardRepeatCases)('$mode held $name+$key keeps only the first command and cancellation', ({ mode, key, chord }) => {
    const f = applicationFixture(mode), initial = f.input(key, chord), expected = expectedApplicationCalls(mode, key); f.run(initial);
    const repeats = [f.input(key, chord), f.input(key, chord)].map(input => ({ ...input, repeat: true })); repeats.forEach(f.run);
    expect(f.calls).toEqual(expected); expect(initial.preventDefault).toHaveBeenCalledOnce(); expect(initial.stopPropagation).not.toHaveBeenCalled();
    for (const input of repeats) { expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled(); }
  });
});

function inspectorRepeatFixture(mode: ApplicationMode, remapped = false) {
  const calls: unknown[][] = []; class Element {}
  const assigned = assignShortcut(defaultShortcutPreferences(), 'toggle-inspector', 'Primary+Shift+J');
  if (!assigned.accepted) throw new Error('Expected available inspector binding');
  const preferences = remapped ? assigned.preferences : defaultShortcutPreferences(), before = structuredClone(preferences);
  const record = (name: string) => () => { calls.push([name]); };
  const run = handler('App.tsx', 'onKey', 'aidraw:pixel-selection-command', {
    document: { querySelector: () => null }, HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element,
    active: true, useEditorStore: { getState: () => ({ snapshot: { activeDocument: { kind: mode } }, shortcutPreferences: preferences }) }, shortcutActionForEvent,
    cancelInspectorResize: record('cancelResize'), toggleInspectorAndMoveFocus: record('toggleInspector'),
    clipboardActions: { cancel: record('clipboard.cancel') }, deleteActions: { cancel: record('delete.cancel') },
  });
  const input = (chord: typeof primaryChords[number], key = remapped ? 'j' : 'i', repeat = false) => ({ key, ...chord, shiftKey: true, repeat, target: {}, defaultPrevented: false, isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  return { calls, run, input, preferences, before };
}
const inspectorRepeatCases = applicationModes.flatMap(mode => [false, true].flatMap(remapped => primaryChords.map(chord => ({ mode, remapped, binding: remapped ? 'remapped' : 'default', chord, name: chord.name }))));
describe('application inspector key repeat', () => {
  it.each(inspectorRepeatCases)('$mode $binding $name shortcut consumes a repeat without toggling or canceling resize', ({ mode, remapped, chord }) => {
    const f = inspectorRepeatFixture(mode, remapped), input = f.input(chord, undefined, true); f.run(input);
    expect(f.calls).toEqual([]); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled(); expect(f.preferences).toEqual(f.before);
  });
  it.each(inspectorRepeatCases)('$mode held $binding $name shortcut toggles only on its first press', ({ mode, remapped, chord }) => {
    const f = inspectorRepeatFixture(mode, remapped), initial = f.input(chord); f.run(initial);
    const repeats = [f.input(chord, undefined, true), f.input(chord, undefined, true)]; repeats.forEach(f.run);
    expect(f.calls).toEqual([['cancelResize'], ['toggleInspector']]); expect(initial.preventDefault).toHaveBeenCalledOnce(); expect(initial.stopPropagation).not.toHaveBeenCalled();
    for (const input of repeats) { expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled(); } expect(f.preferences).toEqual(f.before);
  });
  it.each(applicationModes.flatMap(mode => primaryChords.map(chord => ({ mode, chord, name: chord.name }))))('$mode remapped $name shortcut still toggles on an ordinary first press', ({ mode, chord }) => {
    const f = inspectorRepeatFixture(mode, true), input = f.input(chord); f.run(input);
    expect(f.calls).toEqual([['cancelResize'], ['toggleInspector']]); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).not.toHaveBeenCalled(); expect(f.preferences).toEqual(f.before);
  });
  it.each(applicationModes.flatMap(mode => primaryChords.map(chord => ({ mode, chord, name: chord.name }))))('$mode remapped shortcut leaves a repeated old $name binding untouched', ({ mode, chord }) => {
    const f = inspectorRepeatFixture(mode, true), input = f.input(chord, 'i', true); f.run(input);
    expect(f.calls).toEqual([]); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled(); expect(f.preferences).toEqual(f.before);
  });
});

function applicationListenerFixture() {
  const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression = '';
  const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('const deleteActions = createIllustrationDeleteActions')) expression = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing application keyboard effect');
  const calls: unknown[][] = [], listeners = new Set<(event: unknown) => void>(); class Element {} class CommandEvent { detail: unknown; constructor(_name: string, options: { detail: unknown }) { this.detail = options.detail; } }
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  const state = { snapshot: { activeDocument: { kind: 'illustration' as ApplicationMode } }, selectedEntityIds: ['selected-object'], shortcutPreferences: defaultShortcutPreferences(), save: record('save'), open: record('open'), undo: record('undo'), redo: record('redo') };
  const install = (mode: ApplicationMode) => {
    state.snapshot.activeDocument.kind = mode;
    const deletion = { cancel: record('delete.cancel'), run: record('delete.run'), dispose: vi.fn() }, clipboard = { cancel: record('clipboard.cancel'), copy: record('copy'), paste: record('paste'), dispose: vi.fn() };
    const setup = runInNewContext(`(() => { ${ts.transpileModule(`const setup = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return setup; })()`, {
      document: { querySelector: () => null }, HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element, CustomEvent: CommandEvent,
      useEditorStore: { getState: () => state, subscribe: () => () => undefined }, shortcutActionForEvent,
      createIllustrationDeleteActions: () => deletion, createIllustrationClipboardActions: () => clipboard,
      cancelInspectorResize: record('cancelResize'), toggleInspectorAndMoveFocus: record('toggleInspector'),
      window: { addEventListener: (_name: string, callback: (event: unknown) => void) => listeners.add(callback), removeEventListener: (_name: string, callback: (event: unknown) => void) => listeners.delete(callback), dispatchEvent: (event: CommandEvent) => { calls.push(['pixel', event.detail]); } },
    }) as () => () => void;
    const cleanup = setup(), saved = [...listeners].at(-1)!; return { cleanup, saved, deletion, clipboard };
  };
  return { calls, listeners, install, dispatch: (event: unknown) => { for (const listener of listeners) listener(event); } };
}
const applicationListenerScenes = applicationModes.flatMap(mode => [
  ...primaryChords.flatMap(chord => [{ mode, name: 'copy', key: 'c', chord, shiftKey: false }, { mode, name: 'paste', key: 'v', chord, shiftKey: false }, { mode, name: 'inspector', key: 'i', chord, shiftKey: true }]),
  { mode, name: 'delete', key: 'Delete', chord: unmodifiedChord, shiftKey: false }, { mode, name: 'escape', key: 'Escape', chord: unmodifiedChord, shiftKey: false },
]);
function applicationListenerInput(scene: typeof applicationListenerScenes[number]) { return { key: scene.key, ...scene.chord, shiftKey: scene.shiftKey, target: {}, repeat: false, defaultPrevented: false, isComposing: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }; }
function expectedListenerCalls(scene: typeof applicationListenerScenes[number]) {
  if (scene.name === 'copy' || scene.name === 'paste') return expectedApplicationCalls(scene.mode, scene.name === 'copy' ? 'c' : 'v');
  if (scene.name === 'delete' || scene.name === 'escape') return expectedSelectionCalls(scene.mode, scene.name === 'delete' ? 'Delete' : 'Escape');
  return [['cancelResize'], ['toggleInspector']];
}
describe('application installed key listener lifetime', () => {
  it.each(applicationListenerScenes.flatMap(scene => (['replacement', 'unmount'] as const).map(retirement => ({ ...scene, retirement }))))('$mode $name $chord.name callback retires after $retirement', scene => {
    const f = applicationListenerFixture(), previous = f.install(scene.mode); previous.cleanup(); const current = scene.retirement === 'replacement' ? f.install(scene.mode) : undefined; f.calls.length = 0;
    const input = applicationListenerInput(scene); previous.saved(input);
    expect(f.listeners.has(previous.saved)).toBe(false); expect(f.listeners.size).toBe(current ? 1 : 0); if (current) expect(f.listeners.has(current.saved)).toBe(true);
    expect(previous.deletion.dispose).toHaveBeenCalledOnce(); expect(previous.clipboard.dispose).toHaveBeenCalledOnce();
    expect(f.calls).toEqual([]); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(applicationListenerScenes)('$mode current $name $chord.name listener remains available after replacement', scene => {
    const f = applicationListenerFixture(), previous = f.install(scene.mode); previous.cleanup(); const current = f.install(scene.mode); f.calls.length = 0;
    const input = applicationListenerInput(scene); f.dispatch(input);
    expect(f.listeners.has(previous.saved)).toBe(false); expect(f.listeners.has(current.saved)).toBe(true); expect(f.listeners.size).toBe(1); expect(f.calls).toEqual(expectedListenerCalls(scene));
    expect(input.preventDefault).toHaveBeenCalledTimes(scene.name === 'escape' ? 0 : 1); expect(input.stopPropagation).not.toHaveBeenCalled(); expect(current.deletion.dispose).not.toHaveBeenCalled(); expect(current.clipboard.dispose).not.toHaveBeenCalled();
  });
});

type HelpTarget = 'body' | 'input' | 'textarea' | 'select' | 'editable';
type HelpScene = { key: 'F1' | '?'; target: HelpTarget; shiftKey: boolean };
type HelpInput = { key: string; target: unknown; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; defaultPrevented: boolean; isComposing: boolean; preventDefault(): void; stopPropagation(): void };
const helpSource = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), helpParsed = ts.createSourceFile('App.tsx', helpSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), helpEffects: string[] = [];
const visitHelp = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(helpParsed) === 'useEffect' && node.arguments[0]?.getText(helpParsed).includes('window.addEventListener("keydown", onShortcutHelp)')) helpEffects.push(node.arguments[0].getText(helpParsed)); ts.forEachChild(node, visitHelp); };
visitHelp(helpParsed); if (helpEffects.length !== 1) throw new Error('Expected one shortcut-help effect');
const compiledHelpEffect = ts.transpileModule(`(${helpEffects[0]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function helpListenerFixture() {
  class Element { isContentEditable = false; } class Input extends Element {} class TextArea extends Element {} class Select extends Element {}
  const listeners = new Set<(event: HelpInput) => void>(), calls: unknown[][] = [], state = { previous: false, current: false }; let modal = false, queries = 0;
  const install = (owner: keyof typeof state) => {
    const setup = runInNewContext(compiledHelpEffect, { useEditorStore: { getState: () => ({ loading: false, snapshot: { activeDocument: { kind: 'illustration' } } }) }, shortcutHelpRequested, setShortcutReferenceOpen: (open: boolean) => { calls.push([owner, open]); state[owner] = open; },
      HTMLInputElement: Input, HTMLTextAreaElement: TextArea, HTMLSelectElement: Select, HTMLElement: Element,
      document: { querySelector: () => { queries += 1; return modal ? {} : null; } },
      window: { addEventListener: (_kind: string, callback: (event: HelpInput) => void) => listeners.add(callback), removeEventListener: (_kind: string, callback: (event: HelpInput) => void) => listeners.delete(callback) },
    }) as () => () => void;
    const cleanup = setup(); return { cleanup, saved: [...listeners].at(-1)! };
  };
  const input = (scene: HelpScene, flags: Partial<HelpInput> = {}) => {
    const target = scene.target === 'input' ? new Input() : scene.target === 'textarea' ? new TextArea() : scene.target === 'select' ? new Select() : new Element(); target.isContentEditable = scene.target === 'editable';
    const event: HelpInput = { key: scene.key, target, shiftKey: scene.shiftKey, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, isComposing: false,
      preventDefault: () => { calls.push(['prevent']); event.defaultPrevented = true; }, stopPropagation: () => { calls.push(['stop']); }, ...flags };
    return event;
  };
  return { listeners, calls, state, install, input, modal: (value: boolean) => { modal = value; }, queries: () => queries, dispatch: (event: HelpInput) => { for (const listener of listeners) listener(event); } };
}
const helpScenes: HelpScene[] = [
  ...(['body', 'input', 'textarea', 'select', 'editable'] as const).map(target => ({ key: 'F1' as const, target, shiftKey: false })),
  ...[false, true].map(shiftKey => ({ key: '?' as const, target: 'body' as const, shiftKey })),
];
describe('shortcut help installed listener lifetime', () => {
  it.each(helpScenes.flatMap(scene => (['replacement', 'unmount'] as const).map(retirement => ({ ...scene, retirement }))))('retires $key $target Shift=$shiftKey after $retirement', (scene) => {
    const f = helpListenerFixture(), previous = f.install('previous'); previous.cleanup(); const current = scene.retirement === 'replacement' ? f.install('current') : undefined, input = f.input(scene); previous.saved(input);
    expect(f.listeners.has(previous.saved)).toBe(false); expect(f.listeners.size).toBe(current ? 1 : 0); expect(f.calls).toEqual([]); expect(f.queries()).toBe(0); expect(f.state).toEqual({ previous: false, current: false }); expect(input.defaultPrevented).toBe(false); current?.cleanup();
  });
  it.each(helpScenes)('keeps current $key $target Shift=$shiftKey after replacement', (scene) => {
    const f = helpListenerFixture(), previous = f.install('previous'); previous.cleanup(); const current = f.install('current'), input = f.input(scene); f.dispatch(input);
    expect(f.listeners.has(previous.saved)).toBe(false); expect(f.listeners.has(current.saved)).toBe(true); expect(f.listeners.size).toBe(1); expect(f.calls).toEqual([['prevent'], ['current', true]]); expect(f.queries()).toBe(1); expect(f.state).toEqual({ previous: false, current: true }); expect(input.defaultPrevented).toBe(true); current.cleanup();
  });
  it.each((['input', 'textarea', 'select', 'editable'] as const).flatMap(target => [false, true].map(shiftKey => ({ key: '?' as const, target, shiftKey }))))('preserves current question mark in $target Shift=$shiftKey', (scene) => {
    const f = helpListenerFixture(), current = f.install('current'), input = f.input(scene); f.dispatch(input); expect(f.calls).toEqual([]); expect(f.queries()).toBe(0); expect(input.defaultPrevented).toBe(false); current.cleanup();
  });
  it.each(helpScenes.filter(scene => scene.target === 'body'))('preserves modal ownership for $key Shift=$shiftKey', (scene) => {
    const f = helpListenerFixture(), current = f.install('current'), input = f.input(scene); f.modal(true); f.dispatch(input); expect(f.calls).toEqual([]); expect(f.queries()).toBe(1); expect(input.defaultPrevented).toBe(false); current.cleanup();
  });
  it.each((['F1', '?'] as const).flatMap(key => (['ctrlKey', 'metaKey', 'altKey'] as const).map(flag => ({ key, flag }))))('preserves current $flag+$key', ({ key, flag }) => {
    const f = helpListenerFixture(), current = f.install('current'), input = f.input({ key, target: 'body', shiftKey: false }, { [flag]: true }); f.dispatch(input); expect(f.calls).toEqual([]); expect(f.queries()).toBe(0); expect(input.defaultPrevented).toBe(false); current.cleanup();
  });
});
