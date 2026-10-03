import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, createPixelDocument, type AIDrawDocument } from '@aidraw/core';
import type { EditorBootstrapSnapshot, WorkspaceSnapshot } from '../../src/common/contracts';
import { DEFAULT_ONION_SKIN_PREFERENCES } from '../../src/common/onion-skin';
import { DEFAULT_ORDERED_DITHER_PREFERENCES } from '../../src/common/ordered-dither-preferences';
import { DEFAULT_SPRITE_SYMMETRY_PREFERENCES } from '../../src/common/sprite-symmetry';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES } from '../../src/common/workspace-layout';
import { defaultShortcutPreferences, shortcutActionForEvent } from '../../src/common/shortcut-preferences';
import { shortcutHelpRequested } from '../../src/renderer/shortcuts';
import { useEditorStore } from '../../src/renderer/store';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const app = parsed.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'App');
if (!app) throw new Error('Missing App');
function compile(expression: string) {
  return `(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText}; return callback; })()`;
}
function effect(marker: string) {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes(marker)) expression = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); };
  visit(app!); if (!expression) throw new Error(`Missing App effect ${marker}`); return compile(expression);
}
const applicationEffect = effect('const deleteActions = createIllustrationDeleteActions');
const helpEffect = effect('const onShortcutHelp');
const appComponent = compile(app.getText(parsed).replace(/^export\s+/, ''));
const originalState = useEditorStore.getState(), originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
type Mode = 'pixel' | 'illustration';
type Hidden = 'loading' | 'error' | 'absent';
type Target = 'body' | 'input' | 'textarea' | 'select' | 'editable';
type Input = { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; repeat: boolean; target: object; defaultPrevented: boolean; isComposing: boolean; preventDefault: ReturnType<typeof vi.fn>; stopPropagation: ReturnType<typeof vi.fn> };
function snapshot(document: AIDrawDocument, workspaceRevision = 1): WorkspaceSnapshot {
  return { workspaceRevision, documents: [{ id: document.id, name: document.name, kind: document.kind, dirty: document.dirty, revision: document.revision }], activeDocumentId: document.id, activeDocument: document, jobs: [], mcp: { running: true, sessions: [] }, canUndo: true, canRedo: true, agentHistories: [], checkpoints: [] };
}
function bootstrap(document: AIDrawDocument): EditorBootstrapSnapshot {
  return { ...snapshot(document, 2), onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES }, orderedDitherPreferences: { current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current }, presets: [], activePresetId: null }, symmetryPreferences: { mode: DEFAULT_SPRITE_SYMMETRY_PREFERENCES.mode, bindings: [] }, workspaceLayoutPreferences: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES }, shortcutPreferences: defaultShortcutPreferences() };
}
function deferred() {
  let resolve!: (value: EditorBootstrapSnapshot) => void, reject!: (error: Error) => void;
  const promise = new Promise<EditorBootstrapSnapshot>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject };
}
let current: ReturnType<typeof fixture> | undefined;
afterEach(async () => {
  if (current) { await current.finish(); current.cleanup(); current = undefined; }
  useEditorStore.setState(originalState, true);
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
  vi.restoreAllMocks();
});
function fixture(mode: Mode) {
  const document = mode === 'pixel' ? createPixelDocument('project', 'Ready artwork') : createIllustrationDocument('Ready artwork');
  const calls: unknown[][] = [], listeners = new Set<(event: Input) => void>(); let reply = deferred(), initializing: Promise<void> | undefined, helpOpen = false;
  class Element { isContentEditable = false; } class InputElement extends Element {} class TextArea extends Element {} class Select extends Element {}
  class CommandEvent { detail: unknown; constructor(_name: string, options: { detail: unknown }) { this.detail = options.detail; } }
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  const endpoint = (name: string, result: unknown) => vi.fn((...args: unknown[]) => { calls.push([name, ...args]); return Promise.resolve(result); });
  const api = { bootstrap: vi.fn(() => reply.promise), onEvent: vi.fn(() => vi.fn()), saveDocument: endpoint('save', { saved: false }), saveDocumentAs: endpoint('save-as', { saved: false }), openDocuments: endpoint('open', { opened: [], warnings: [] }), undo: endpoint('undo', { status: 'committed' }), redo: endpoint('redo', { status: 'committed' }) };
  const native = { innerWidth: 1280, aidraw: api, setTimeout: vi.fn(), addEventListener: (_name: string, callback: (event: Input) => void) => listeners.add(callback), removeEventListener: (_name: string, callback: (event: Input) => void) => listeners.delete(callback), dispatchEvent: (event: CommandEvent) => { calls.push(['pixel', event.detail]); return true; } };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: native });
  const toast = { id: 'readiness-toast', tone: 'success' as const, message: 'Retained current feedback' };
  const ready = bootstrap(document);
  useEditorStore.setState({ snapshot: snapshot(document), loading: false, initializationError: undefined, toast, selectedEntityIds: ['hidden-selection'], selectedEntityId: 'hidden-selection', canvasAnimation: undefined, onionSkinPreferences: ready.onionSkinPreferences, orderedDitherPreferences: ready.orderedDitherPreferences, symmetryPreferences: ready.symmetryPreferences, workspaceLayoutPreferences: ready.workspaceLayoutPreferences, shortcutPreferences: ready.shortcutPreferences, rightPanel: 'layers' });
  const deletion = { cancel: record('delete.cancel'), run: record('delete.run'), dispose: vi.fn() }, clipboard = { cancel: record('clipboard.cancel'), copy: record('copy'), paste: record('paste'), dispose: vi.fn() };
  const context = { useEditorStore, shortcutActionForEvent, shortcutHelpRequested, createIllustrationDeleteActions: () => deletion, createIllustrationClipboardActions: () => clipboard, cancelInspectorResize: record('cancelResize'), toggleInspectorAndMoveFocus: record('toggleInspector'), setShortcutReferenceOpen: (open: boolean) => { calls.push(['help', open]); helpOpen = open; }, document: { querySelector: () => null }, HTMLInputElement: InputElement, HTMLTextAreaElement: TextArea, HTMLSelectElement: Select, HTMLElement: Element, CustomEvent: CommandEvent, window: native };
  const cleanups = [applicationEffect, helpEffect].map(compiled => (runInNewContext(compiled, context) as () => () => void)());
  const render = () => {
    const component = runInNewContext(appComponent, { ...context, useEditorStore: (selector: (state: ReturnType<typeof useEditorStore.getState>) => unknown) => selector(useEditorStore.getState()), useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, vi.fn()], useMemo: (read: () => unknown) => read(), useCallback: (callback: unknown) => callback, useEffect: vi.fn(), React: { createElement: (type: unknown, props: unknown) => ({ type, props }) }, LoadingScreen: 'loading-screen' }) as () => { type: string; props: { error?: string } };
    return component();
  };
  const hide = async (hidden: Hidden) => {
    if (hidden === 'absent') useEditorStore.getState().setSnapshot({ ...snapshot(document, 2), activeDocument: undefined, activeDocumentId: undefined });
    else { initializing = useEditorStore.getState().initialize(); if (hidden === 'error') { reply.reject(new Error('Bootstrap reply lost')); await initializing; initializing = undefined; reply = deferred(); } }
  };
  const finish = async () => {
    if (useEditorStore.getState().initializationError) initializing = useEditorStore.getState().initialize();
    if (initializing) { reply.resolve(bootstrap(document)); await initializing; initializing = undefined; }
    else if (!useEditorStore.getState().snapshot?.activeDocument) useEditorStore.getState().setSnapshot(snapshot(document, 3));
  };
  const input = (scene: { key: string; shiftKey: boolean; primary?: boolean; target?: Target }): Input => {
    const target = scene.target === 'input' ? new InputElement() : scene.target === 'textarea' ? new TextArea() : scene.target === 'select' ? new Select() : new Element(); target.isContentEditable = scene.target === 'editable';
    const event: Input = { key: scene.key, shiftKey: scene.shiftKey, ctrlKey: Boolean(scene.primary), metaKey: false, altKey: false, repeat: false, target, defaultPrevented: false, isComposing: false, preventDefault: vi.fn(() => { event.defaultPrevented = true; }), stopPropagation: vi.fn() }; return event;
  };
  const run = (event: Input) => { for (const listener of listeners) listener(event); };
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
  const result = { document, api, native, calls, listeners, toast, hide, finish, input, run, flush, render, helpOpen: () => helpOpen, cleanup: () => { for (const cleanup of cleanups) cleanup(); } }; current = result; return result;
}
const actions = [
  { name: 'inspector', key: 'i', shiftKey: true, primary: true }, { name: 'save', key: 's', shiftKey: false, primary: true }, { name: 'save-as', key: 's', shiftKey: true, primary: true }, { name: 'open', key: 'o', shiftKey: false, primary: true }, { name: 'undo', key: 'z', shiftKey: false, primary: true }, { name: 'redo-shift', key: 'z', shiftKey: true, primary: true }, { name: 'redo', key: 'y', shiftKey: false, primary: true }, { name: 'copy', key: 'c', shiftKey: false, primary: true }, { name: 'cut', key: 'x', shiftKey: false, primary: true }, { name: 'paste', key: 'v', shiftKey: false, primary: true }, { name: 'select-all', key: 'a', shiftKey: false, primary: true }, { name: 'delete', key: 'Delete', shiftKey: false, primary: false }, { name: 'backspace', key: 'Backspace', shiftKey: false, primary: false }, { name: 'escape', key: 'Escape', shiftKey: false, primary: false },
] as const;
const modes = ['pixel', 'illustration'] as const, hiddenStates = ['loading', 'error', 'absent'] as const;
const applicationScenes = modes.flatMap(mode => actions.filter(action => mode === 'pixel' || action.name !== 'select-all').map(action => ({ mode, ...action })));
const helpScenes = modes.flatMap(mode => [...(['body', 'input', 'textarea', 'select', 'editable'] as const).map(target => ({ mode, key: 'F1', shiftKey: false, target })), ...[false, true].map(shiftKey => ({ mode, key: '?', shiftKey, target: 'body' as const }))]);
function expected(scene: typeof applicationScenes[number], documentId: string): unknown[][] {
  if (scene.name === 'inspector') return [['cancelResize'], ['toggleInspector']];
  if (scene.name === 'save' || scene.name === 'save-as') return [[scene.name, documentId]];
  if (scene.name === 'open') return [['open']];
  if (scene.name === 'undo' || scene.name === 'redo' || scene.name === 'redo-shift') return [['delete.cancel'], ['clipboard.cancel'], [scene.name === 'undo' ? 'undo' : 'redo', documentId]];
  if (scene.name === 'copy' || scene.name === 'cut') return [['delete.cancel'], scene.mode === 'pixel' ? ['pixel', scene.name] : ['copy', scene.name === 'cut']];
  if (scene.name === 'paste') return [['delete.cancel'], ['clipboard.cancel'], scene.mode === 'pixel' ? ['pixel', 'paste'] : ['paste']];
  if (scene.name === 'select-all') return [['pixel', 'select-all']];
  if (scene.name === 'escape') return [['delete.cancel'], ['clipboard.cancel'], ...(scene.mode === 'pixel' ? [['pixel', 'clear']] : [])];
  return [['clipboard.cancel'], scene.mode === 'pixel' ? ['pixel', 'delete'] : ['delete.run']];
}
describe('application keyboard readiness', () => {
  it.each(applicationScenes.flatMap(scene => hiddenStates.map(hidden => ({ ...scene, hidden }))))('leaves hidden $mode $name keys unclaimed during $hidden', async scene => {
    const f = fixture(scene.mode); await f.hide(scene.hidden); expect(f.render().type).toBe('loading-screen'); const before = structuredClone(useEditorStore.getState().snapshot), selection = [...useEditorStore.getState().selectedEntityIds], event = f.input(scene); f.run(event); await f.flush();
    expect(f.calls).toEqual([]); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.helpOpen()).toBe(false); expect(f.listeners.size).toBe(2); expect(useEditorStore.getState().snapshot).toEqual(before); expect(useEditorStore.getState().selectedEntityIds).toEqual(selection); expect(useEditorStore.getState().toast).toEqual(f.toast);
  });
  it.each(helpScenes.flatMap(scene => hiddenStates.map(hidden => ({ ...scene, hidden }))))('leaves hidden $mode $key help in $target Shift=$shiftKey unclaimed during $hidden', async scene => {
    const f = fixture(scene.mode); await f.hide(scene.hidden); expect(f.render().type).toBe('loading-screen'); const before = structuredClone(useEditorStore.getState().snapshot), event = f.input(scene); f.run(event); await f.flush();
    expect(f.calls).toEqual([]); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.helpOpen()).toBe(false); expect(f.listeners.size).toBe(2); expect(useEditorStore.getState().snapshot).toEqual(before); expect(useEditorStore.getState().toast).toEqual(f.toast);
  });
  it.each(applicationScenes)('retains current $mode $name after bootstrap completes', async scene => {
    const f = fixture(scene.mode); await f.hide('loading'); await f.finish(); const before = structuredClone(useEditorStore.getState().snapshot), event = f.input(scene); f.run(event); await f.flush();
    expect(f.calls).toEqual(expected(scene, f.document.id)); expect(event.preventDefault).toHaveBeenCalledTimes(scene.name === 'escape' ? 0 : 1); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(2); expect(useEditorStore.getState().snapshot).toEqual(before); expect(useEditorStore.getState().loading).toBe(false); expect(useEditorStore.getState().initializationError).toBeUndefined();
  });
  it.each(helpScenes)('retains current $mode $key help in $target Shift=$shiftKey after bootstrap completes', async scene => {
    const f = fixture(scene.mode); await f.hide('loading'); await f.finish(); const event = f.input(scene); f.run(event); await f.flush(); expect(f.calls).toEqual([['help', true]]); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.helpOpen()).toBe(true); expect(f.listeners.size).toBe(2);
  });
  it.each(modes.flatMap(mode => (['error', 'absent'] as const).flatMap(hidden => (['undo', 'inspector', 'help'] as const).map(name => ({ mode, hidden, name })))))('retains $mode $name on the same listeners after $hidden recovery', async scene => {
    const f = fixture(scene.mode); await f.hide(scene.hidden); await f.finish(); const action = applicationScenes.find(action => action.mode === scene.mode && action.name === scene.name); const event = f.input(action ?? { key: 'F1', shiftKey: false }); f.run(event); await f.flush();
    expect(f.calls).toEqual(action ? expected(action, f.document.id) : [['help', true]]); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(2); expect(useEditorStore.getState().snapshot?.activeDocument).toEqual(f.document); expect(useEditorStore.getState().loading).toBe(false); expect(useEditorStore.getState().initializationError).toBeUndefined();
  });
});
