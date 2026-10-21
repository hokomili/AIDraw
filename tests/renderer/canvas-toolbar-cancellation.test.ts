import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const subject = process.env.AIDRAW_CANVAS_TOOLBAR_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit canvas toolbar subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const toggles = { wrap: 'setWrapEditing', terrainErase: 'setTerrainErase', transformPicker: 'setTileTransformPickerOpen' } as const;
type Toggle = keyof typeof toggles;
const flagKeys = ['hFlip', 'vFlip', 'diagonal'] as const;
type Flag = typeof flagKeys[number];
type Flags = Record<Flag, boolean>;
const expressions = new Map<string, string>();
let candidatesExpression = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'tileTransformCandidates') candidatesExpression = node.initializer!.getText(parsed);
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
    const click = node.attributes.properties.find(property => ts.isJsxAttribute(property) && property.name.getText(parsed) === 'onClick');
    if (click && ts.isJsxAttribute(click) && click.initializer && ts.isJsxExpression(click.initializer) && click.initializer.expression) {
      const expression = click.initializer.expression.getText(parsed);
      for (const [name, setter] of Object.entries(toggles)) if (expression.includes(setter + '(')) expressions.set(name, expression);
      for (const key of flagKeys) if (expression.includes('setTileTransforms(tileTransformCandidates.' + key + ')')) expressions.set(key, expression);
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(name: string, context: Record<string, unknown>) {
  const expression = expressions.get(name); if (!expression) throw new Error('Missing actual toolbar callback ' + name);
  return runInNewContext('(() => {' + ts.transpileModule('const callback = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return callback;})()', context) as (event: { defaultPrevented: boolean }) => void;
}
function toggleFixture(name: Toggle, initial: boolean) {
  let state = initial;
  const setter = vi.fn((next: boolean | ((previous: boolean) => boolean)) => { state = typeof next === 'function' ? next(state) : next; });
  const handler = evaluate(name, { [toggles[name]]: setter });
  return { setter, state: () => state, click: (canceled: boolean) => handler({ defaultPrevented: canceled }) };
}
function flagsFixture(key: Flag, initial: Flags) {
  let state = { ...initial };
  if (!candidatesExpression) throw new Error('Missing actual transform candidates');
  const candidates = runInNewContext('(' + candidatesExpression + ')', { activeTileTransforms: { ...initial } }) as Record<Flag, Flags>;
  const candidateBefore = JSON.stringify(candidates);
  const setter = vi.fn((next: Flags) => { state = { ...next }; });
  const handler = evaluate(key, { tileTransformCandidates: candidates, setTileTransforms: setter });
  return { setter, candidates, candidateBefore, state: () => ({ ...state }), click: (canceled: boolean) => handler({ defaultPrevented: canceled }) };
}
describe('canvas local toolbar cancellation', () => {
  for (const name of Object.keys(toggles) as Toggle[]) for (const initial of [false, true]) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + name + ' from ' + initial, () => {
      const f = toggleFixture(name, initial), accepted = !canceled || !final;
      f.click(canceled); expect(f.state()).toBe(accepted ? !initial : initial);
      expect(f.setter).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (accepted) expect(typeof f.setter.mock.calls[0][0]).toBe('function');
    });
  }
  for (const key of flagKeys) for (let mask = 0; mask < 8; mask++) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + key + ' from flag mask ' + mask, () => {
      const initial = { hFlip: Boolean(mask & 1), vFlip: Boolean(mask & 2), diagonal: Boolean(mask & 4) };
      const expected = { ...initial }, f = flagsFixture(key, initial), accepted = !canceled || !final;
      if (accepted) expected[key] = !initial[key];
      f.click(canceled); expect(f.state()).toEqual(expected);
      expect(f.setter).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (accepted) expect(f.setter.mock.calls[0][0]).toBe(f.candidates[key]);
      expect(JSON.stringify(f.candidates)).toBe(f.candidateBefore);
    });
  }
});
