import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ONION_SKIN_SETTINGS } from '../../src/common/onion-skin';
import { OnionSkinSettingsPanel } from '../../src/renderer/components/OnionSkinSettingsPanel';
import { SpriteSymmetrySettingsPanel } from '../../src/renderer/components/SpriteSymmetrySettingsPanel';

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  const result: ReactElement<Record<string, any>>[] = [];
  Children.forEach(node, (child) => { if (isValidElement<Record<string, any>>(child)) { result.push(child); result.push(...elements(child.props.children)); } }); return result;
}
function fixture(kind: string) {
  const onClose = vi.fn();
  const view = kind === 'onion' ? OnionSkinSettingsPanel({ settings: DEFAULT_ONION_SKIN_SETTINGS, onChange: vi.fn(), onClose }) : SpriteSymmetrySettingsPanel({ mode: 'both', horizontalAxis: 3.5, verticalAxis: 3.5, width: 8, height: 8, source: 'saved', onModeChange: vi.fn(), onAxesChange: vi.fn(), onClose });
  const key = (overrides: Record<string, unknown> = {}) => {
    const event = { key: 'Escape', nativeEvent: { isComposing: false }, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    view.props.onKeyDown?.(event); return event;
  };
  return { view, onClose, key };
}

describe('sprite settings keyboard continuity', () => {
  it.each(['onion', 'symmetry'])('%s closes once on ordinary Escape and consumes it', (kind) => {
    const f = fixture(kind); const event = f.key(); expect(f.onClose).toHaveBeenCalledOnce(); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });
  it.each(['onion', 'symmetry'])('%s enters through its first setting without trapping normal Tab', (kind) => {
    const f = fixture(kind); const fields = elements(f.view).filter((entry) => entry.type === 'select' || entry.type === 'input');
    expect(fields[0].props.autoFocus).toBe(true); expect(fields.filter((field) => field.props.autoFocus)).toHaveLength(1);
    const event = f.key({ key: 'Tab' }); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
  });
  it.each(['onion', 'symmetry'])('%s leaves handled, composing and modified Escape alone', (kind) => {
    const f = fixture(kind);
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const event = f.key(overrides); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    }
    expect(f.onClose).not.toHaveBeenCalled();
  });
  it.each(['Onion', 'Symmetry'])('returns %s settings to its exact setup control on close', (kind) => {
    const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
    const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let expression = '';
    const component = kind === 'Onion' ? 'OnionSkinSettingsPanel' : 'SpriteSymmetrySettingsPanel';
    const visit = (node: ts.Node) => {
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(parsed) === component) {
        const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onClose');
        if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) expression = attribute.initializer.expression!.getText(parsed);
      }
      ts.forEachChild(node, visit);
    }; visit(parsed);
    if (/^close/.test(expression)) {
      const name = expression; const resolve = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, resolve); }; resolve(parsed);
    }
    expect(expression).not.toBe('');
    const setOpen = vi.fn(); const focus = vi.fn(); const ref = `${kind.toLowerCase()}SettingsToggleRef`;
    const close = runInNewContext(`(${ts.transpileModule(`const close = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.replace(/^const close = /, '').trim().replace(/;$/, '')})`, { [`set${kind}SettingsOpen`]: setOpen, [ref]: { current: { focus } } });
    close(); expect(setOpen).toHaveBeenCalledExactlyOnceWith(false); expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(source).toContain(`ref={${ref}}`); expect(source).toContain(`onClose={close${kind}Settings}`);
  });
});
