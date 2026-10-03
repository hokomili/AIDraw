import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const modal = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'ModalShell')!; const effects: Array<{ setup: string; dependencies: string }> = [];
const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect') effects.push({ setup: node.arguments[0].getText(parsed), dependencies: node.arguments[1].getText(parsed) }); ts.forEachChild(node, visit); }; visit(modal);
const compiled = effects.map(effect => ts.transpileModule(`(${effect.setup})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText);
const event = (key: string, flags: Record<string, unknown> = {}) => ({ key, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
function fixture(position: 'first' | 'middle' | 'last' | 'outside' | 'empty' = 'last') {
  const controls = Array.from({ length: 3 }, () => ({ offsetParent: {}, focus: vi.fn() })); const first = controls[0]; const last = controls[2];
  const document = { activeElement: position === 'outside' || position === 'empty' ? {} : controls[{ first: 0, middle: 1, last: 2 }[position]] };
  const surface = { querySelectorAll: () => position === 'empty' ? [] : controls, contains: (value: unknown) => controls.includes(value as typeof first), focus: vi.fn() };
  const listeners = new Map<string, (event: any) => void>(); const cancelAnimationFrame = vi.fn(); const onClose = vi.fn();
  const environment = { document, surfaceRef: { current: surface }, onClose, window: { requestAnimationFrame: () => 1, cancelAnimationFrame, addEventListener: (key: string, listener: (event: any) => void) => listeners.set(key, listener), removeEventListener: (key: string, listener: (event: any) => void) => { if (listeners.get(key) === listener) listeners.delete(key); } } };
  const cleanups = compiled.map(code => runInNewContext(code, environment)()); const cleanup = () => { for (const dispose of cleanups) dispose(); };
  const retainedKey = listeners.get('keydown')!;
  const replaceKeyboard = (nextOnClose: () => void) => { cleanups.at(-1)!(); return runInNewContext(compiled.at(-1)!, { ...environment, onClose: nextOnClose })() as () => void; };
  return { key: (value: any) => listeners.get('keydown')?.(value), retainedKey, replaceKeyboard, first, last, controls, surface, onClose, cleanup, cancelAnimationFrame };
}
describe('creation and sprite-sheet modal keyboard ownership', () => {
  it.each(['ctrlKey', 'metaKey', 'altKey', 'shiftKey'])('preserves %s Escape', (flag) => {
    const f = fixture(); const input = event('Escape', { [flag]: true }); f.key(input); expect(f.onClose).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled();
  });
  it('preserves modified, handled and composing Tab without moving focus', () => {
    const f = fixture(); for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'defaultPrevented', 'isComposing']) { const input = event('Tab', { [flag]: true }); f.key(input); expect(input.preventDefault).not.toHaveBeenCalled(); expect(f.first.focus).not.toHaveBeenCalled(); }
  });
  it('consumes an ordinary Escape locally', () => {
    const f = fixture(); const input = event('Escape'); f.key(input); expect(f.onClose).toHaveBeenCalledOnce(); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce();
  });
  it.each([
    ['last', false, 'first'], ['first', true, 'last'], ['outside', false, 'first'], ['outside', true, 'last'], ['empty', false, 'surface'],
  ] as const)('contains focus for %s with Shift=%s', (position, shiftKey, target) => {
    const f = fixture(position); const input = event('Tab', { shiftKey }); f.key(input); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce(); expect(f[target].focus).toHaveBeenCalledOnce();
  });
  it('keeps ordinary interior Tab native', () => {
    const f = fixture('middle'); const input = event('Tab'); f.key(input); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled(); f.controls.forEach((control) => expect(control.focus).not.toHaveBeenCalled());
  });
  it('retires key and pending focus work on cleanup', () => {
    const f = fixture(); f.cleanup(); f.key(event('Escape')); expect(f.onClose).not.toHaveBeenCalled(); expect(f.cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe('creation and sprite-sheet backdrop focus ownership', () => {
  function handler(onClose: () => void) {
    let expression = '';
    const visit = (node: ts.Node) => { if (ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onMouseDown' && node.initializer && ts.isJsxExpression(node.initializer)) expression = node.initializer.expression!.getText(parsed); ts.forEachChild(node, visit); }; visit(modal);
    if (!expression) throw Error('Missing ModalShell backdrop handler');
    return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { onClose });
  }
  it('prevents default backdrop focus processing before retiring the modal', () => {
    const backdrop = {}, event = { target: backdrop, currentTarget: backdrop, preventDefault: vi.fn() };
    const onClose = vi.fn(() => { expect(event.preventDefault).toHaveBeenCalledOnce(); }); handler(onClose)(event); expect(onClose).toHaveBeenCalledOnce();
  });
  it('preserves native inner control and label mouse actions without closing', () => {
    const onClose = vi.fn(), event = { target: {}, currentTarget: {}, preventDefault: vi.fn() }; handler(onClose)(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
  });
});

describe('modal shell opening focus lifetime', () => {
  it.each(['body', 'outside', 'inside'] as const)('preserves later %s focus when the close callback changes', (position) => {
    const body = {}, outside = {}, controls = Array.from({ length: 3 }, () => ({ offsetParent: {}, focus: vi.fn() })), document = { activeElement: body as unknown };
    controls.forEach(control => control.focus.mockImplementation(() => { document.activeElement = control; }));
    const surfaceRef = { current: { contains: (node: unknown) => controls.includes(node as typeof controls[number]), querySelectorAll: () => controls } }, frames = new Map<number, () => void>(); let frameId = 0;
    const window = { requestAnimationFrame: (callback: () => void) => { frames.set(++frameId, callback); return frameId; }, cancelAnimationFrame: (id: number) => frames.delete(id), addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const installed: Array<{ dependencies: unknown[]; cleanup: () => void }> = [];
    const render = (onClose: () => void) => effects.forEach((effect, index) => {
      const environment = { document, surfaceRef, onClose, window }, dependencies = runInNewContext(effect.dependencies, environment) as unknown[], previous = installed[index];
      if (previous && dependencies.every((value, offset) => Object.is(value, previous.dependencies[offset]))) return;
      previous?.cleanup(); installed[index] = { dependencies, cleanup: runInNewContext(compiled[index], environment)() };
    });
    const flush = () => { const work = [...frames.values()]; frames.clear(); work.forEach(callback => callback()); };
    render(vi.fn()); flush(); expect(controls[0].focus).toHaveBeenCalledOnce(); controls.forEach(control => control.focus.mockClear());
    const later = position === 'body' ? body : position === 'outside' ? outside : controls[1]; document.activeElement = later; render(vi.fn()); flush();
    expect(document.activeElement).toBe(later); controls.forEach(control => expect(control.focus).not.toHaveBeenCalled()); installed.forEach(effect => effect.cleanup());
  });
});


describe('modal shell installed keyboard listener lifetime', () => {
  it.each([
    ['Escape', true], ['Tab', true], ['ShiftTab', true],
    ['Escape', false], ['Tab', false], ['ShiftTab', false],
  ] as const)('handles %s only through the current listener (retained=%s)', (key, retained) => {
    const f = fixture(key === 'ShiftTab' ? 'first' : 'last'), nextOnClose = vi.fn(), retireCurrent = f.replaceKeyboard(nextOnClose);
    const input = event(key === 'ShiftTab' ? 'Tab' : key, { shiftKey: key === 'ShiftTab' });
    if (retained) {
      f.retainedKey(input);
      expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
      expect(f.onClose).not.toHaveBeenCalled(); expect(nextOnClose).not.toHaveBeenCalled();
      f.controls.forEach(control => expect(control.focus).not.toHaveBeenCalled()); expect(f.surface.focus).not.toHaveBeenCalled();
    } else {
      f.key(input);
      expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce(); expect(f.onClose).not.toHaveBeenCalled();
      if (key === 'Escape') expect(nextOnClose).toHaveBeenCalledOnce();
      else { expect(nextOnClose).not.toHaveBeenCalled(); expect(key === 'ShiftTab' ? f.last.focus : f.first.focus).toHaveBeenCalledOnce(); }
    }
    retireCurrent(); f.cleanup();
  });
});
