import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const subject = process.env.AIDRAW_SPRITE_PANEL_TOGGLE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit sprite panel subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const refs = { onion: 'onionSettingsToggleRef', symmetry: 'symmetrySettingsToggleRef', exposure: 'exposureGridToggleRef' } as const;
type Panel = keyof typeof refs;
type PanelState = Record<Panel, boolean>;
const panels = Object.keys(refs) as Panel[], expressions = new Map<Panel, string>();
function visit(node: ts.Node) {
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
    const attributes = node.attributes.getText(parsed), panel = panels.find(key => attributes.includes('ref={' + refs[key] + '}'));
    if (panel) {
      const click = node.attributes.properties.find(property => ts.isJsxAttribute(property) && property.name.getText(parsed) === 'onClick');
      if (click && ts.isJsxAttribute(click) && click.initializer && ts.isJsxExpression(click.initializer) && click.initializer.expression) expressions.set(panel, click.initializer.expression.getText(parsed));
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
const closedSibling: Record<Panel, Panel> = { onion: 'exposure', symmetry: 'onion', exposure: 'onion' };
function fixture(panel: Panel, initial: PanelState) {
  const state = { ...initial };
  const setter = (key: Panel) => vi.fn((next: boolean | ((previous: boolean) => boolean)) => { state[key] = typeof next === 'function' ? next(state[key]) : next; });
  const setters = { onion: setter('onion'), symmetry: setter('symmetry'), exposure: setter('exposure') };
  const context = { setOnionSettingsOpen: setters.onion, setSymmetrySettingsOpen: setters.symmetry, setExposureGridOpen: setters.exposure };
  const expression = expressions.get(panel); if (!expression) throw new Error('Missing panel callback ' + panel);
  const handler = runInNewContext('(() => {' + ts.transpileModule('const callback = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return callback;})()', context) as (event: { defaultPrevented: boolean }) => void;
  return { setters, state: () => ({ ...state }), click: (canceled: boolean) => handler({ defaultPrevented: canceled }) };
}
describe('sprite setup panel toggle cancellation', () => {
  for (const panel of panels) {
    for (let mask = 0; mask < 8; mask++) {
      for (const canceled of [true, false]) {
        it((canceled ? '[change] canceled ' : '[control] valid ') + panel + ' with panel state ' + mask, () => {
          const initial = { onion: Boolean(mask & 1), symmetry: Boolean(mask & 2), exposure: Boolean(mask & 4) }, f = fixture(panel, initial);
          const expected = { ...initial }, accepted = !canceled || !final;
          if (accepted) { expected[panel] = !initial[panel]; expected[closedSibling[panel]] = false; }
          f.click(canceled); expect(f.state()).toEqual(expected);
          for (const key of panels) expect(f.setters[key]).toHaveBeenCalledTimes(accepted && (key === panel || key === closedSibling[panel]) ? 1 : 0);
          if (accepted) {
            expect(typeof f.setters[panel].mock.calls[0][0]).toBe('function');
            expect(f.setters[closedSibling[panel]]).toHaveBeenCalledExactlyOnceWith(false);
          }
        });
      }
    }
  }
});
