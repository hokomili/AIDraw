import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { shortcutHelpRequested } from '../../src/renderer/shortcuts';

function handler(path: string, name: string, marker: string, context: Record<string, unknown>): (event: unknown) => void {
  const source = readFileSync(new URL(`../../src/renderer/${path}`, import.meta.url), 'utf8');
  const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer?.getText(parsed).includes(marker)) expression = node.initializer.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error(`Missing ${path} handler ${marker}`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
const routes = ['application', 'tool', 'help', 'new', 'documents', 'export', 'new-dialog', 'editor-dialog', 'pixel-canvas', 'illustration-canvas'] as const;
function fixture(route: typeof routes[number]) {
  const action = vi.fn(); class Element {}
  const context: Record<string, unknown> = {
    document: { querySelector: () => null }, HTMLInputElement: Element, HTMLTextAreaElement: Element, HTMLSelectElement: Element, HTMLElement: Element,
  };
  let name = 'onKeyDown'; let marker = ''; let path = 'App.tsx'; let key = 'Escape';
  if (route === 'application') { name = 'onKey'; marker = 'aidraw:pixel-selection-command'; key = 'z'; Object.assign(context, { useEditorStore: { getState: () => ({ snapshot: { activeDocument: { kind: 'illustration' } }, undo: action }) }, shortcutActionForEvent: () => undefined, clipboardActions: { cancel: vi.fn() }, deleteActions: { cancel: vi.fn() } }); }
  if (route === 'tool') { name = 'onKey'; marker = 'enabledTools.find'; key = 'b'; Object.assign(context, { enabledTools: [{ id: 'brush' }], shortcutPreferences: {}, mode: 'illustration', shortcutActionForEvent: () => ({ kind: 'tool', toolId: 'brush' }), setFocusedToolId: vi.fn(), setTool: action }); }
  if (route === 'help') { name = 'onShortcutHelp'; marker = 'setShortcutReferenceOpen'; key = 'F1'; Object.assign(context, { shortcutHelpRequested, setShortcutReferenceOpen: action }); }
  if (route === 'new') { marker = 'setCreating'; key = 'n'; Object.assign(context, { setShowAll: vi.fn(), setCreating: action }); }
  if (route === 'documents') { marker = 'allTabsButtonRef'; Object.assign(context, { setShowAll: action, allTabsMenuRef: { current: { contains: () => true } }, allTabsButtonRef: { current: { focus: vi.fn() } } }); }
  if (route === 'export') { marker = 'exportButtonRef'; const exportOpening = {}; Object.assign(context, { exportOpening, exportOpeningRef: { current: exportOpening }, exportWrapRef: { current: { contains: () => true } }, setExportOpening: action, exportButtonRef: { current: { focus: vi.fn() } } }); }
  if (route === 'new-dialog') { marker = 'onClose'; Object.assign(context, { active: true, surfaceRef: { current: {} }, onClose: action }); }
  if (route === 'editor-dialog') { path = 'components/EditorDialog.tsx'; marker = 'onClose'; Object.assign(context, { active: true, onClose: action }); }
  if (route === 'pixel-canvas') { path = 'canvas/PixelCanvas.tsx'; name = 'onCanvasKeyDown'; marker = 'cancelGesture'; Object.assign(context, { startRef: { current: {} }, cancelGesture: action }); }
  if (route === 'illustration-canvas') { path = 'canvas/IllustrationCanvas.tsx'; name = 'onCanvasKeyDown'; marker = 'setPathPoints'; Object.assign(context, { pathPointsRef: { current: [{}] }, setPathPoints: action }); }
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
