import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { documentTabFocusIndex } from '../../src/renderer/document-tabs';
import { menuFocusIndex } from '../../src/renderer/popover-navigation';
import { toolRailFocusIndex } from '../../src/renderer/shortcuts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const routes = ['inspector', 'tools', 'documents', 'all-documents'] as const;
function fixture(route: typeof routes[number]) {
  const names = { inspector: 'handlePanelKeys', tools: 'handleToolRailKeys', documents: '', 'all-documents': 'handleAllTabsMenuKeys' };
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === names[route]) expression = node.initializer!.getText(parsed);
    if (route === 'documents' && ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onKeyDown' && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression?.getText(parsed).includes('documentTabFocusIndex(')) expression = node.initializer.expression.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(parsed);
  const buttons = ['layers', 'assets', 'activity'].map((panel) => ({ id: `inspector-tab-${panel}`, focus: vi.fn() }));
  const currentTarget = { querySelectorAll: () => buttons, querySelector: (selector: string) => buttons.find((button) => `#${button.id}` === selector) };
  const action = vi.fn(); const frames: Array<() => void> = [];
  const context = { panelOrder: ['layers', 'assets', 'activity'], visiblePanel: 'layers', setPanel: action, requestAnimationFrame: (callback: () => void) => frames.push(callback), document: { getElementById: (id: string) => buttons.find((button) => button.id === id) }, enabledTools: [{ id: 'select' }, { id: 'pencil' }, { id: 'eraser' }], setFocusedToolId: action, toolRailFocusIndex, documentTabFocusIndex, menuFocusIndex, index: 0, documents: [{ id: 'first' }, { id: 'second' }, { id: 'third' }], activate: action, viewportRef: { current: currentTarget }, allTabsMenuRef: { current: currentTarget }, setAllTabsFocusIndex: action };
  const run = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
  return { action, buttons, frames, run, event: (overrides: Record<string, unknown> = {}) => ({ key: route === 'tools' || route === 'all-documents' ? 'ArrowDown' : 'ArrowRight', nativeEvent: { isComposing: false }, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: buttons[0], currentTarget, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides }) };
}
describe('workspace navigation event ownership', () => {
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
});
