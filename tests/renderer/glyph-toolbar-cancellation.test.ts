import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const callbacks = new Map<boolean, string>();
let openingExpression: string | undefined;
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'openGlyphMapper') openingExpression = node.initializer?.getText(parsed);
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
    const entry = node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(parsed) === 'onClick');
    if (entry && ts.isJsxAttribute(entry) && entry.initializer && ts.isJsxExpression(entry.initializer) && entry.initializer.expression) {
      const expression = entry.initializer.expression.getText(parsed);
      for (const sheet of [false, true]) if (expression.includes('openGlyphMapper(' + sheet + ')')) callbacks.set(sheet, expression);
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>) {
  return runInNewContext('(() => {' + ts.transpileModule('const callback = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return callback;})()', context);
}
type Opening = 'none' | 'single' | 'sheet';
type Delivery = { defaultPrevented: boolean };
function fixture(sheet: boolean, opening: Opening) {
  if (!openingExpression || !callbacks.has(sheet)) throw new Error('Missing actual glyph toolbar route');
  let single: string | undefined = opening === 'single' ? 'old-single' : undefined, multi: string | undefined = opening === 'sheet' ? 'old-sheet' : undefined;
  const before = { single, multi }, order: string[] = [];
  const cancelGesture = vi.fn(() => { order.push('cancel'); return Promise.resolve(); });
  const pause = vi.fn(() => { order.push('pause'); }), supersede = vi.fn(() => { order.push('supersede'); });
  const createId = vi.fn((prefix: string) => { order.push('id:' + prefix); return prefix + '-new'; });
  const setSingle = vi.fn((next: string | undefined) => { order.push('single:' + next); single = next; });
  const setMulti = vi.fn((next: string | undefined) => { order.push('sheet:' + next); multi = next; });
  const actual = evaluate(openingExpression, { cancelGesture, pauseFramePlayback: pause, frameActions: { supersede }, createId, setGlyphMapperOpen: setSingle, setGlyphSheetMapperOpen: setMulti }) as (sheet: boolean) => void;
  const open = vi.fn(actual);
  const callback = evaluate(callbacks.get(sheet)!, { openGlyphMapper: open }) as (event?: Delivery) => void;
  return { before, order, cancelGesture, pause, supersede, createId, setSingle, setMulti, open, state: () => ({ single, multi }), click: (canceled: boolean | undefined) => callback(canceled === undefined ? undefined : { defaultPrevented: canceled }) };
}

const subject = process.env.AIDRAW_GLYPH_TOOLBAR_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit glyph toolbar subject required');
const final = subject === 'final';
describe('bitmap glyph toolbar cancellation', () => {
  for (const sheet of [false, true]) for (const opening of ['none', 'single', 'sheet'] as const) for (const canceled of [true, false, undefined]) {
    const delivery = canceled === true ? '[change] canceled' : canceled === false ? '[control] valid' : '[control] eventless';
    it(delivery + ' sheet=' + sheet + ' opening=' + opening, () => {
      const f = fixture(sheet, opening), accepted = canceled !== true || !final, prefix = sheet ? 'glyph-sheet-dialog' : 'glyph-dialog';
      f.click(canceled);
      expect(f.open).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (accepted) expect(f.open).toHaveBeenCalledExactlyOnceWith(sheet);
      expect(f.state()).toEqual(accepted ? { single: sheet ? undefined : prefix + '-new', multi: sheet ? prefix + '-new' : undefined } : f.before);
      for (const spy of [f.cancelGesture, f.pause, f.supersede, f.createId, f.setSingle, f.setMulti]) expect(spy).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (accepted) {
        expect(f.createId).toHaveBeenCalledExactlyOnceWith(prefix);
        expect(f.setSingle).toHaveBeenCalledExactlyOnceWith(sheet ? undefined : prefix + '-new');
        expect(f.setMulti).toHaveBeenCalledExactlyOnceWith(sheet ? prefix + '-new' : undefined);
      }
      const openingOrder = sheet ? ['single:undefined', 'id:' + prefix, 'sheet:' + prefix + '-new'] : ['id:' + prefix, 'single:' + prefix + '-new', 'sheet:undefined'];
      expect(f.order).toEqual(accepted ? ['cancel', 'pause', 'supersede', ...openingOrder] : []);
    });
  }
});
