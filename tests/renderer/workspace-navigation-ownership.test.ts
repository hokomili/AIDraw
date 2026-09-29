import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { documentTabFocusIndex } from '../../src/renderer/document-tabs';
import { menuFocusIndex, menuTypeahead } from '../../src/renderer/popover-navigation';
import { toolRailFocusIndex } from '../../src/renderer/shortcuts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const routes = ['inspector', 'tools', 'documents', 'all-documents'] as const;
function fixture(route: typeof routes[number] | 'all-documents-blur') {
  const names = { inspector: 'handlePanelKeys', tools: 'handleToolRailKeys', documents: '', 'all-documents': 'handleAllTabsMenuKeys', 'all-documents-blur': 'handleAllTabsBlur' };
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === names[route]) expression = node.initializer!.getText(parsed);
    if (route === 'documents' && ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onKeyDown' && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression?.getText(parsed).includes('documentTabFocusIndex(')) expression = node.initializer.expression.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(parsed);
  if (!expression) throw new Error(`Missing workspace ${route} handler`);
  const buttons = ['layers', 'assets', 'activity'].map((panel) => ({ id: `inspector-tab-${panel}`, focus: vi.fn(), dataset: { menuLabel: panel } }));
  const currentTarget = { querySelectorAll: () => buttons, querySelector: (selector: string) => buttons.find((button) => `#${button.id}` === selector), contains: (target: unknown) => buttons.includes(target as typeof buttons[number]) };
  const action = vi.fn(); const frames: Array<() => void> = [];
  const context = { panelOrder: ['layers', 'assets', 'activity'], visiblePanel: 'layers', setPanel: action, requestAnimationFrame: (callback: () => void) => frames.push(callback), document: { getElementById: (id: string) => buttons.find((button) => button.id === id) }, enabledTools: [{ id: 'select' }, { id: 'pencil' }, { id: 'eraser' }], setFocusedToolId: action, toolRailFocusIndex, documentTabFocusIndex, menuFocusIndex, menuTypeahead, allTabsTypeaheadRef: { current: { query: "", at: 0 } }, performance: { now: () => 50 }, index: 0, documents: [{ id: 'first' }, { id: 'second' }, { id: 'third' }], activate: action, viewportRef: { current: currentTarget }, allTabsMenuRef: { current: currentTarget }, setAllTabsFocusIndex: action, closeAllTabs: action };
  const run = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
  return { action, buttons, frames, run, event: (overrides: Record<string, unknown> = {}) => ({ key: route === 'tools' || route === 'all-documents' ? 'ArrowDown' : 'ArrowRight', nativeEvent: { isComposing: false }, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: buttons[0], currentTarget, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides }) };
}
describe('workspace navigation event ownership', () => {
  it('dismisses All documents without restoring focus when focus leaves its surface', () => {
    const f = fixture('all-documents-blur'); f.run(f.event({ relatedTarget: {} })); expect(f.action).toHaveBeenCalledExactlyOnceWith(false);
    for (const button of f.buttons) expect(button.focus).not.toHaveBeenCalled();
  });
  it('preserves All documents during internal focus moves and dismisses on lost focus', () => {
    const f = fixture('all-documents-blur'); f.run(f.event({ relatedTarget: f.buttons[1] })); expect(f.action).not.toHaveBeenCalled();
    f.run(f.event({ relatedTarget: null })); expect(f.action).toHaveBeenCalledExactlyOnceWith(false);
  });
  it.each(routes)('%s leaves composing, handled and modified navigation alone', (route) => {
    const f = fixture(route);
    for (const override of [{ nativeEvent: { isComposing: true } }, { defaultPrevented: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const event = f.event(override); f.run(event); expect(f.action).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    }
    expect(f.frames).toHaveLength(0); for (const button of f.buttons) expect(button.focus).not.toHaveBeenCalled();
  });
  it.each(routes)('%s consumes its plain navigation while preserving native activation and Tab', (route) => {
    const f = fixture(route); const event = f.event(); f.run(event); for (const frame of f.frames.splice(0)) frame();
    expect(f.action).toHaveBeenCalledOnce(); expect(f.buttons[1].focus).toHaveBeenCalledOnce(); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    for (const key of ['Tab', 'Enter', ' ']) { const other = f.event({ key }); f.run(other); expect(other.preventDefault).not.toHaveBeenCalled(); } expect(f.action).toHaveBeenCalledOnce();
  });
  it('moves inspector focus from the event target before repaint without leaving delayed focus work', () => {
    const f = fixture('inspector'); f.run(f.event()); f.run(f.event({ target: f.buttons[1] }));
    expect(f.action.mock.calls).toEqual([['assets'], ['activity']]); expect(f.buttons[2].focus).toHaveBeenCalledOnce(); expect(f.frames).toHaveLength(0);
  });
  it('uses printable menu keys for label focus, including uppercase, without invoking activation', () => {
    const f = fixture('all-documents');
    f.buttons[0].dataset.menuLabel = 'Brick'; f.buttons[1].dataset.menuLabel = 'Berry'; f.buttons[2].dataset.menuLabel = 'Blade';
    const first = f.event({ key: 'b' }); f.run(first);
    expect(f.action).toHaveBeenCalledExactlyOnceWith(1); expect(f.buttons[1].focus).toHaveBeenCalledOnce(); expect(first.preventDefault).toHaveBeenCalledOnce();
    const repeat = f.event({ key: 'B', shiftKey: true, target: f.buttons[1] }); f.run(repeat);
    expect(f.action).toHaveBeenLastCalledWith(2); expect(f.buttons[2].focus).toHaveBeenCalledOnce(); expect(repeat.stopPropagation).toHaveBeenCalledOnce();
  });
  it('consumes unmatched menu typing without focus movement while leaving native activation alone', () => {
    const f = fixture('all-documents'); const event = f.event({ key: 'z' }); f.run(event);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.action).not.toHaveBeenCalled();
    for (const key of ['Tab', 'Enter', ' ', 'Dead', 'Process']) { const other = f.event({ key }); f.run(other); expect(other.preventDefault).not.toHaveBeenCalled(); }
  });
});

function documentWindowKeys(route: 'create' | 'dismiss' | 'native-create', modal = false) {
  let expression = '';
  const component = parsed.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'DocumentTabs')!;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect') {
      const callback = node.arguments[0].getText(parsed);
      if (route === 'create' ? callback.includes('event.key.toLowerCase()') : route === 'native-create' ? callback.includes('onNewDocumentRequested') : callback.includes('const onPointerDown')) expression = callback;
    }
    ts.forEachChild(node, visit);
  };
  visit(component);
  if (!expression) throw new Error(`Missing document ${route} effect`);
  const listeners = new Map<string, (event: unknown) => void>();
  const setCreating = vi.fn(); const setShowAll = vi.fn(); const focus = vi.fn();
  const menuTarget = {};
  const window = {
    aidraw: { onNewDocumentRequested: (callback: (kind: unknown) => void) => { listeners.set('new-document', callback); return () => listeners.delete('new-document'); } },
    addEventListener: (type: string, callback: (event: unknown) => void) => listeners.set(type, callback),
    removeEventListener: (type: string, callback: (event: unknown) => void) => { if (listeners.get(type) === callback) listeners.delete(type); },
    requestAnimationFrame: vi.fn(() => 1), cancelAnimationFrame: vi.fn(),
  };
  const effect = runInNewContext(`(() => { ${ts.transpileModule(`const effect = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return effect; })()`, {
    window, document: { querySelector: () => modal ? {} : null }, setCreating, setShowAll, showAll: true,
    resolvedAllTabsFocusIndex: 0, allTabsMenuRef: { current: { contains: (target: unknown) => target === menuTarget } }, allTabsRef: { current: null }, allTabsButtonRef: { current: { focus } },
  });
  const cleanup = effect();
  return { setCreating, setShowAll, focus, listeners, cleanup, requestNew: (kind?: string) => listeners.get('new-document')?.(kind), key: (overrides: Record<string, unknown> = {}) => {
    const event = { key: route === 'create' ? 'n' : 'Escape', target: menuTarget, defaultPrevented: false, isComposing: false, altKey: false, ctrlKey: route === 'create', metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...overrides };
    listeners.get('keydown')?.(event); return event;
  } };
}

describe('document window-key ownership', () => {
  it('leaves Escape from outside the document menu unclaimed', () => {
    const f = documentWindowKeys('dismiss'); const event = f.key({ target: {} });
    expect(f.setShowAll).not.toHaveBeenCalled(); expect(f.focus).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); f.cleanup();
  });
  it('preserves an open modal when the native New document event arrives', () => {
    const f = documentWindowKeys('native-create', true); f.requestNew('sprite'); f.requestNew('illustration');
    expect(f.setCreating).not.toHaveBeenCalled(); expect(f.setShowAll).not.toHaveBeenCalled(); f.cleanup();
  });
  it('opens native-requested document types when no modal owns the workspace and unsubscribes on cleanup', () => {
    const f = documentWindowKeys('native-create'); f.requestNew(); f.requestNew('sprite');
    expect(f.setCreating.mock.calls).toEqual([['illustration'], ['sprite']]); expect(f.setShowAll.mock.calls).toEqual([[false], [false]]);
    f.cleanup(); f.requestNew('illustration'); expect(f.setCreating).toHaveBeenCalledTimes(2); expect(f.listeners.size).toBe(0);
  });
  it.each([
    { altKey: true }, { ctrlKey: false, metaKey: true, altKey: true }, { metaKey: true },
  ])('leaves New document combinations with extra modifiers alone: %j', (modifiers) => {
    const f = documentWindowKeys('create'); const event = f.key(modifiers);
    expect(f.setCreating).not.toHaveBeenCalled(); expect(f.setShowAll).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopImmediatePropagation).not.toHaveBeenCalled();
  });
  it.each(['ctrlKey', 'metaKey'])('preserves %s+N and its shifted sprite variant', (modifier) => {
    const f = documentWindowKeys('create');
    for (const shiftKey of [false, true]) {
      const event = f.key({ ctrlKey: false, [modifier]: true, shiftKey, key: shiftKey ? 'N' : 'n' });
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopImmediatePropagation).toHaveBeenCalledOnce();
    }
    expect(f.setCreating.mock.calls).toEqual([['illustration'], ['sprite']]); expect(f.setShowAll.mock.calls).toEqual([[false], [false]]);
  });
  it('preserves modal, composing, handled and unrelated creation events', () => {
    const f = documentWindowKeys('create');
    for (const override of [{ isComposing: true }, { defaultPrevented: true }, { ctrlKey: false }, { key: 'x' }]) {
      const event = f.key(override); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(f.setCreating).not.toHaveBeenCalled();
    const m = documentWindowKeys('create', true); expect(m.key().preventDefault).not.toHaveBeenCalled(); expect(m.setCreating).not.toHaveBeenCalled();
  });
  it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])('leaves %s+Escape with its owner', (modifier) => {
    const f = documentWindowKeys('dismiss'); const event = f.key({ [modifier]: true });
    expect(f.setShowAll).not.toHaveBeenCalled(); expect(f.focus).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopImmediatePropagation).not.toHaveBeenCalled();
  });
  it('consumes plain Escape, restores focus and removes listeners on cleanup', () => {
    const f = documentWindowKeys('dismiss');
    for (const override of [{ isComposing: true }, { defaultPrevented: true }, { key: 'Tab' }]) expect(f.key(override).preventDefault).not.toHaveBeenCalled();
    expect(f.setShowAll).not.toHaveBeenCalled();
    const event = f.key(); expect(f.setShowAll).toHaveBeenCalledExactlyOnceWith(false); expect(f.focus).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopImmediatePropagation).toHaveBeenCalledOnce();
    f.cleanup(); expect(f.listeners.size).toBe(0);
    const creation = documentWindowKeys('create'); creation.cleanup(); expect(creation.listeners.size).toBe(0);
  });
});

function allDocumentsFocus() {
  const component = parsed.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'DocumentTabs')!;
  const effects: Array<{ expression: string; dependencies: string; cleanup?: () => void; prior?: unknown[] }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ['useEffect', 'useLayoutEffect'].includes(node.expression.getText(parsed))) {
      const expression = node.arguments[0].getText(parsed);
      if (expression.includes('allTabsMenuRef') || expression.includes('allTabsRef')) effects.push({ expression, dependencies: node.arguments[1].getText(parsed) });
    }
    ts.forEachChild(node, visit);
  };
  visit(component);
  if (!effects.length) throw new Error('Missing All documents effects');
  const document = { activeElement: 'trigger' };
  const buttons = [0, 1, 2].map((index) => ({ focus: vi.fn(() => { document.activeElement = `item-${index}`; }) }));
  let selected = 1; let nextFrame = 0;
  const frames = new Map<number, () => void>();
  const context = {
    document, showAll: false, resolvedAllTabsFocusIndex: selected, allTabsTypeaheadRef: { current: { query: '', at: 0 } },
    allTabsMenuRef: { current: { querySelectorAll: () => buttons, querySelector: () => buttons[selected] } },
    allTabsRef: { current: { contains: () => false } }, allTabsButtonRef: { current: { focus: vi.fn() } }, setShowAll: vi.fn(),
    window: { addEventListener: vi.fn(), removeEventListener: vi.fn(), requestAnimationFrame: (callback: () => void) => { frames.set(++nextFrame, callback); return nextFrame; }, cancelAnimationFrame: (id: number) => frames.delete(id) },
  };
  const evaluate = (expression: string) => runInNewContext(`(() => { ${ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return value; })()`, context);
  const render = (showAll: boolean, index = selected) => {
    selected = index; context.showAll = showAll; context.resolvedAllTabsFocusIndex = index;
    for (const effect of effects) {
      const dependencies: unknown[] = evaluate(effect.dependencies);
      if (effect.prior?.every((value, position) => value === dependencies[position])) continue;
      effect.cleanup?.(); effect.cleanup = evaluate(effect.expression)(); effect.prior = dependencies;
    }
  };
  return { document, buttons, render, flush: () => { for (const [id, callback] of frames) { frames.delete(id); callback(); } }, cleanup: () => effects.forEach((effect) => effect.cleanup?.()) };
}

describe('All documents opening focus', () => {
  it('focuses the selected document on opening and preserves later Tab movement after navigation', () => {
    const f = allDocumentsFocus(); f.render(false); f.render(true); f.flush();
    expect(f.document.activeElement).toBe('item-1');
    f.buttons[2].focus(); f.render(true, 2);
    f.document.activeElement = 'next-control'; f.flush();
    expect(f.document.activeElement).toBe('next-control');
    expect(f.buttons[2].focus).toHaveBeenCalledOnce(); f.cleanup();
  });
  it('does not refocus after a document-list index changes and gives each reopening fresh focus', () => {
    const f = allDocumentsFocus(); f.render(true); f.flush();
    f.document.activeElement = 'next-control'; f.render(true, 0); f.flush();
    expect(f.document.activeElement).toBe('next-control');
    f.render(false); f.render(true, 2); f.flush();
    expect(f.document.activeElement).toBe('item-2'); f.cleanup();
  });
  it('leaves no focus callback that can run after closing', () => {
    const f = allDocumentsFocus(); f.render(true); f.render(false);
    f.document.activeElement = 'trigger'; f.flush();
    expect(f.document.activeElement).toBe('trigger'); f.cleanup();
  });
});
