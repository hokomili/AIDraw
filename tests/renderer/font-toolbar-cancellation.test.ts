import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let callbackExpression: string | undefined;
function visit(node: ts.Node) {
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button' && node.attributes.getText(parsed).includes('title="Manage document-owned bitmap fonts and mapped glyphs"')) {
    const entry = node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(parsed) === 'onClick');
    if (entry && ts.isJsxAttribute(entry) && entry.initializer && ts.isJsxExpression(entry.initializer)) callbackExpression = entry.initializer.expression?.getText(parsed);
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
type Opening = 'none' | 'font' | 'single' | 'sheet' | 'text';
type Point = { x: number; y: number };
type Delivery = { defaultPrevented: boolean };
function fixture(opening: Opening) {
  if (!callbackExpression) throw new Error('Missing actual Fonts toolbar callback');
  let font = opening === 'font' ? 'old-font' : undefined, single = opening === 'single' ? 'old-single' : undefined, sheet = opening === 'sheet' ? 'old-sheet' : undefined, text: Point | undefined = opening === 'text' ? { x: 3, y: 4 } : undefined;
  const state = () => structuredClone({ font, single, sheet, text }), before = state(), order: string[] = [];
  const createId = vi.fn((prefix: string) => { order.push('id:' + prefix); return prefix + '-new'; });
  const setFont = vi.fn((next: string | undefined) => { order.push('font:' + next); font = next; });
  const setSingle = vi.fn((next: string | undefined) => { order.push('single:' + next); single = next; });
  const setSheet = vi.fn((next: string | undefined) => { order.push('sheet:' + next); sheet = next; });
  const setText = vi.fn((next: Point | undefined) => { order.push('text'); text = next; });
  const code = ts.transpileModule('const callback = ' + callbackExpression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const callback = runInNewContext('(() => {' + code + 'return callback;})()', { createId, setFontLibraryOpen: setFont, setGlyphMapperOpen: setSingle, setGlyphSheetMapperOpen: setSheet, setBitmapTextPoint: setText }) as (event?: Delivery) => void;
  return { before, order, createId, setFont, setSingle, setSheet, setText, state, click: (canceled: boolean | undefined) => callback(canceled === undefined ? undefined : { defaultPrevented: canceled }) };
}

const subject = process.env.AIDRAW_FONT_TOOLBAR_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit Fonts toolbar subject required');
const final = subject === 'final';
describe('bitmap Fonts toolbar cancellation', () => {
  for (const opening of ['none', 'font', 'single', 'sheet', 'text'] as const) for (const canceled of [true, false, undefined]) {
    const delivery = canceled === true ? '[change] canceled' : canceled === false ? '[control] valid' : '[control] eventless';
    it(delivery + ' opening=' + opening, () => {
      const f = fixture(opening), accepted = canceled !== true || !final;
      f.click(canceled);
      expect(f.state()).toEqual(accepted ? { font: 'font-dialog-new', single: undefined, sheet: undefined, text: undefined } : f.before);
      for (const spy of [f.createId, f.setFont, f.setSingle, f.setSheet, f.setText]) expect(spy).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (accepted) {
        expect(f.createId).toHaveBeenCalledExactlyOnceWith('font-dialog');
        expect(f.setFont).toHaveBeenCalledExactlyOnceWith('font-dialog-new');
        expect(f.setSingle).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(f.setSheet).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(f.setText).toHaveBeenCalledExactlyOnceWith(undefined);
      }
      expect(f.order).toEqual(accepted ? ['id:font-dialog', 'font:font-dialog-new', 'single:undefined', 'sheet:undefined', 'text'] : []);
    });
  }
});
