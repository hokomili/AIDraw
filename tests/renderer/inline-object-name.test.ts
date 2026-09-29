import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InlineObjectNameEditor } from '../../src/renderer/components/InlineObjectNameEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (setup: () => () => void) => { const index = hooks.cursor++; if (!hooks.values[index]) { hooks.values[index] = true; hooks.cleanups.push(setup()); } },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const props = { name: 'Original', onCommit: vi.fn<(name: string) => Promise<boolean>>(async () => true), onClose: vi.fn() };
  const ownerDocument = { activeElement: null as unknown }; const node = { ownerDocument }; ownerDocument.activeElement = node;
  const render = () => { hooks.cursor = 0; const elements = descendants(InlineObjectNameEditor(props)); const input = elements.find((element) => element.type === 'input')!.props; input.ref.current = node; return { input, error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
  const change = (value: string) => render().input.onChange({ currentTarget: { value } });
  const key = (key: string, overrides: Record<string, unknown> = {}) => {
    const event = { key, nativeEvent: { isComposing: false }, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    render().input.onKeyDown(event); return event;
  };
  render(); return { props, ownerDocument, render, change, key };
}
describe('confirmed inline object name', () => {
  it('keeps the current draft until confirmed and serializes Enter, blur and later field events', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void;
    f.props.onCommit.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    f.change('  Authored name  '); f.key('Enter'); f.render().input.onBlur(); f.change('Overwrite'); f.key('Enter'); f.key('Escape');
    expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith('Authored name'); expect(f.props.onClose).not.toHaveBeenCalled();
    expect(f.render().input).toMatchObject({ value: '  Authored name  ', readOnly: true });
    resolve(true); await flush(); expect(f.props.onClose).toHaveBeenCalledExactlyOnceWith(true);
    f.key('Enter'); f.key('Escape'); expect(f.props.onCommit).toHaveBeenCalledOnce(); expect(f.props.onClose).toHaveBeenCalledOnce();
  });
  it('retains refused and uncertain drafts without replay, using the opening callback after refresh', async () => {
    const f = fixture(); const original = f.props.onCommit; original.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('lost reply'));
    f.change('Mine'); f.props.name = 'Concurrent rename'; f.props.onCommit = vi.fn(async () => true);
    f.key('Enter'); await flush(); expect(original).toHaveBeenCalledExactlyOnceWith('Mine'); expect(f.props.onCommit).not.toHaveBeenCalled();
    expect(f.render().input.value).toBe('Mine'); expect(f.render().error).toContain('not changed'); expect(f.props.onClose).not.toHaveBeenCalled();
    f.key('Enter'); await flush(); expect(f.render().error).toContain('could not be confirmed'); f.render(); await flush(); expect(original).toHaveBeenCalledTimes(2);
  });
  it('retains invalid names and closes no-op confirmation without a transaction', async () => {
    const f = fixture();
    for (const value of ['', '   ', 'x'.repeat(201)]) { f.change(value); f.key('Enter'); await flush(); expect(f.render().input.value).toBe(value); expect(f.render().error).toContain('1–200'); }
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.props.onClose).not.toHaveBeenCalled();
    f.change(' Original '); f.key('Enter'); expect(f.props.onClose).toHaveBeenCalledExactlyOnceWith(true); expect(f.props.onCommit).not.toHaveBeenCalled();
  });
  it('lets Tab leave and never reclaims focus after a pending Enter completes elsewhere', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void; f.props.onCommit.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    f.change('Name'); f.key('Enter'); const tab = f.key('Tab'); expect(tab.preventDefault).not.toHaveBeenCalled();
    f.ownerDocument.activeElement = {}; resolve(true); await flush(); expect(f.props.onClose).toHaveBeenCalledExactlyOnceWith(false);
  });
  it('commits blur without requesting focus return', async () => {
    const f = fixture(); f.change('Blurred'); f.render().input.onBlur(); await flush(); expect(f.props.onClose).toHaveBeenCalledExactlyOnceWith(false);
  });
  it('preserves input ownership and cancels plain Escape once without writing', () => {
    const f = fixture(); f.change('Draft');
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) for (const name of ['Enter', 'Escape']) {
      expect(f.key(name, overrides).preventDefault).not.toHaveBeenCalled();
    }
    expect(f.render().input.value).toBe('Draft'); expect(f.props.onClose).not.toHaveBeenCalled();
    const escape = f.key('Escape'); expect(escape.stopPropagation).toHaveBeenCalledOnce(); f.key('Escape'); f.render().input.onBlur();
    expect(f.props.onClose).toHaveBeenCalledExactlyOnceWith(true); expect(f.props.onCommit).not.toHaveBeenCalled();
  });
  it('retires unmounted fields and pending completion', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void; f.props.onCommit.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    f.change('Name'); f.key('Enter'); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); resolve(true); await flush();
    f.change('Late'); f.key('Enter'); f.key('Escape'); expect(f.props.onCommit).toHaveBeenCalledOnce(); expect(f.props.onClose).not.toHaveBeenCalled();
  });
});

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function expression(kind: 'key' | 'focus' | 'filter') {
  let found = '';
  const visit = (node: ts.Node) => {
    if (kind === 'key' && ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button' && node.getText(parsed).includes('className="object-main"')) {
      const attr = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onKeyDown') as ts.JsxAttribute;
      found = (attr.initializer as ts.JsxExpression).expression!.getText(parsed);
    }
    if (kind === 'focus' && ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('renameFocusReturnRef')) found = node.arguments[0].getText(parsed);
    if (kind === 'filter' && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'objectMatches') found = node.initializer!.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(parsed); if (!found) throw new Error(`Missing outliner ${kind} route`);
  return ts.transpileModule(kind === 'filter' ? `(() => { const objectMatches = ${found}; return objectMatches; })()` : `(${found})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
describe('outliner rename keyboard entry and return', () => {
  it('opens F2 only for the focused object and leaves other key owners untouched', () => {
    const setRenamingObjectId = vi.fn(); const run = runInNewContext(expression('key'), { setRenamingObjectId, object: { id: 'exact' }, navigateOutliner: vi.fn() });
    const event = { key: 'F2', defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { key: 'Enter' }]) run({ ...event, ...overrides });
    expect(setRenamingObjectId).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
    run(event); expect(setRenamingObjectId).toHaveBeenCalledExactlyOnceWith('exact'); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });
  it('returns only stranded focus to the same object after the editor closes', () => {
    const body = {}; const document = { body, activeElement: body as unknown }; const focus = vi.fn(); const other = vi.fn(); const renameFocusReturnRef = { current: 'exact' as string | undefined };
    const run = runInNewContext(expression('focus'), { renameFocusReturnRef, renamingObjectId: undefined, window: { document }, objectListRef: { current: { querySelectorAll: () => [{ dataset: { objectId: 'other' }, focus: other }, { dataset: { objectId: 'exact' }, focus }] } } });
    run(); expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(other).not.toHaveBeenCalled(); expect(renameFocusReturnRef.current).toBeUndefined();
    renameFocusReturnRef.current = 'exact'; document.activeElement = {}; run(); expect(focus).toHaveBeenCalledOnce();
  });
  it('keeps the editing object and its group in filtered results through source refresh', () => {
    const context = { normalizedQuery: 'old name', renamingObjectId: 'exact' as string | undefined, document: { objects: { exact: { id: 'exact', name: 'Concurrent rename', type: 'shape' }, group: { id: 'group', name: 'Container', type: 'group', childIds: ['exact'] } } } };
    const matches = runInNewContext(expression('filter'), context);
    expect(matches('group')).toBe(true); expect(matches('exact')).toBe(true);
    context.renamingObjectId = undefined; expect(matches('group')).toBe(false); expect(matches('exact')).toBe(false);
  });
  it('returns to the filter when the confirmed name leaves the filtered list', () => {
    const body = {}; const focus = vi.fn();
    const run = runInNewContext(expression('focus'), { renameFocusReturnRef: { current: 'exact' }, renamingObjectId: undefined, window: { document: { body, activeElement: body } }, objectListRef: { current: { querySelectorAll: () => [] } }, objectSearchRef: { current: { focus } } });
    run(); expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });
});
