import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function fixture(route: 'rename' | 'offset') {
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input' && node.getText(parsed).includes(route === 'rename' ? 'object-inline-name' : 'Tileset drawing offset')) {
      const key = node.attributes.properties.find((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'onKeyDown');
      if (key && ts.isJsxAttribute(key) && key.initializer && ts.isJsxExpression(key.initializer)) expression = key.initializer.expression!.getText(parsed);
    } ts.forEachChild(node, visit);
  }; visit(parsed); expect(expression).not.toBe('');
  const action = vi.fn(); const input = { value: 'New draft', blur: action }; const run = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { object: { name: 'Original' }, applyDrawingOffset: action });
  return { action, input, run, event: (overrides: Record<string, unknown> = {}) => ({ key: 'Enter', nativeEvent: { isComposing: false }, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, currentTarget: input, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides }) };
}
describe('inline field keyboard ownership', () => {
  it.each(['rename', 'offset'] as const)('%s preserves drafts during handled, composing and modified Enter', (route) => {
    const f = fixture(route);
    for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const event = f.event(flags); f.run(event); expect(f.action).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.input.value).toBe('New draft');
    }
  });
  it.each(['rename', 'offset'] as const)('%s consumes plain Enter and leaves Tab alone', (route) => {
    const f = fixture(route); const event = f.event(); f.run(event); expect(f.action).toHaveBeenCalledOnce(); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    const tab = f.event({ key: 'Tab' }); f.run(tab); expect(tab.preventDefault).not.toHaveBeenCalled(); expect(f.action).toHaveBeenCalledOnce();
  });
  it('cancels rename on plain Escape without cancelling input-method composition', () => {
    const f = fixture('rename'); f.run(f.event({ key: 'Escape', nativeEvent: { isComposing: true } })); expect(f.input.value).toBe('New draft'); expect(f.action).not.toHaveBeenCalled();
    const event = f.event({ key: 'Escape' }); f.run(event); expect(f.input.value).toBe('Original'); expect(f.action).toHaveBeenCalledOnce(); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });
});
