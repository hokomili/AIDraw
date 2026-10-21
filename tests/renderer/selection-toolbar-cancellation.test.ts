import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const subject = process.env.AIDRAW_SELECTION_TOOLBAR_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit selection toolbar subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const operations = [{"key":"copy","call":"copyLocalSelection()","method":"copyLocalSelection","args":[]},{"key":"cut","call":"cutLocalSelection()","method":"cutLocalSelection","args":[]},{"key":"flip-horizontal","call":"transformSelection('flip-horizontal')","method":"transformSelection","args":["flip-horizontal"]},{"key":"flip-vertical","call":"transformSelection('flip-vertical')","method":"transformSelection","args":["flip-vertical"]},{"key":"rotate-clockwise","call":"transformSelection('rotate-clockwise')","method":"transformSelection","args":["rotate-clockwise"]},{"key":"rotate-counterclockwise","call":"transformSelection('rotate-counterclockwise')","method":"transformSelection","args":["rotate-counterclockwise"]},{"key":"delete","call":"deleteSelection()","method":"deleteSelection","args":[]},{"key":"paste","call":"pasteLocalSelection()","method":"pasteLocalSelection","args":[]}] as const;
type Operation = typeof operations[number];
type Outcome = 'success' | 'false' | 'reject';
type Delivery = { defaultPrevented: boolean };
const deliveries = [true, false, undefined] as const;
const declarations = new Map<string, string>(), callbacks = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
    const entry = node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(parsed) === 'onClick');
    if (entry && ts.isJsxAttribute(entry) && entry.initializer && ts.isJsxExpression(entry.initializer) && entry.initializer.expression) {
      const expression = entry.initializer.expression.getText(parsed);
      for (const op of operations) if (expression.includes('runSelectionCommand') && expression.includes(op.call)) callbacks.set(op.key, expression);
      if (node.attributes.getText(parsed).includes('title="Clear selection"')) callbacks.set('clear', expression);
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>) {
  return runInNewContext('(() => {' + ts.transpileModule('const callback = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return callback;})()', context);
}
function declaration(name: string) { const expression = declarations.get(name); if (!expression) throw new Error('Missing selection helper ' + name); return expression; }
function expression(name: string) { const value = callbacks.get(name); if (!value) throw new Error('Missing selection toolbar route ' + name); return value; }
function event(canceled: boolean | undefined): Delivery | undefined { return canceled === undefined ? undefined : { defaultPrevented: canceled }; }
function label(canceled: boolean | undefined) { return canceled === true ? '[change] canceled ' : canceled === false ? '[control] valid ' : '[control] eventless '; }
function operationFixture(op: Operation, outcome: Outcome, current: boolean) {
  const notify = vi.fn(), isCurrent = vi.fn(() => current), observedArguments: unknown[][] = [], pending: Promise<unknown>[] = [];
  const action = vi.fn(async (...args: unknown[]) => { observedArguments.push(args); if (outcome === 'reject') throw new Error('controlled selection rejection'); return outcome === 'success'; });
  const actual = evaluate(declaration('runSelectionCommand'), { frameActions: { isCurrent }, notify }) as (operation: () => Promise<unknown>) => Promise<void>;
  const run = vi.fn((operation: () => Promise<unknown>) => { const promise = actual(operation); pending.push(promise); return promise; });
  const callback = evaluate(expression(op.key), { runSelectionCommand: run, [op.method]: action }) as (delivery?: Delivery) => void;
  return { notify, isCurrent, action, run, observedArguments, click: (canceled: boolean | undefined) => callback(event(canceled)), settle: () => Promise.all(pending), pending: () => pending.length };
}
function viewFixture(name: 'prepareSelectionMove' | 'openSelectionScale', current: boolean, busy = false) {
  const action = { kind: 'reviewed selection action' }, viewCurrent = vi.fn(() => current), begin = vi.fn(() => action), focus = vi.fn(), notify = vi.fn();
  let tool = 'pencil', dialog: unknown, openingReads = 0;
  const setTool = vi.fn((next: string) => { tool = next; }), setDialog = vi.fn((next: unknown) => { dialog = next; }), createId = vi.fn((prefix: string) => prefix + '-id');
  const opening = { get current() { openingReads++; return busy ? { id: 'already-opening' } : undefined; } };
  const callback = evaluate(declaration(name), { selectionViewIsCurrent: viewCurrent, beginSelectionAction: begin, setTool, canvasRef: { current: { focus } }, notify, selectionScaleOpeningRef: opening, createId, setSelectionScaleOpen: setDialog }) as (delivery?: Delivery) => void;
  return { action, viewCurrent, begin, focus, notify, setTool, setDialog, createId, state: () => ({ tool, dialog, openingReads }), click: (canceled: boolean | undefined) => callback(event(canceled)) };
}
function clearFixture() {
  let selection = [{ x: 4, y: 5 }], offset: { x: number; y: number } | undefined = { x: 2, y: 1 };
  const before = { selection: structuredClone(selection), offset: structuredClone(offset) }, begin = vi.fn(() => ({ kind: 'selection action' }));
  const setSelection = vi.fn((next: typeof selection) => { selection = next; }), setOffset = vi.fn((next: { x: number; y: number } | undefined) => { offset = next; });
  const callback = evaluate(expression('clear'), { beginSelectionAction: begin, setSelection, setSelectionOffset: setOffset }) as (delivery?: Delivery) => void;
  return { before, begin, setSelection, setOffset, state: () => ({ selection: structuredClone(selection), offset: structuredClone(offset) }), click: (canceled: boolean | undefined) => callback(event(canceled)) };
}
describe('pixel selection toolbar cancellation', () => {
  for (const op of operations) for (const outcome of ['success', 'false', 'reject'] as const) for (const current of [false, true]) for (const canceled of deliveries) {
    it(label(canceled) + op.key + ' outcome=' + outcome + ' current=' + current, async () => {
      const f = operationFixture(op, outcome, current), accepted = canceled !== true || !final;
      f.click(canceled); await f.settle();
      expect(f.run).toHaveBeenCalledTimes(accepted ? 1 : 0); expect(f.pending()).toBe(accepted ? 1 : 0);
      expect(f.action).toHaveBeenCalledTimes(accepted ? 1 : 0); expect(f.observedArguments).toEqual(accepted ? [op.args] : []);
      expect(f.isCurrent).toHaveBeenCalledTimes(accepted && outcome === 'reject' ? 1 : 0);
      expect(f.notify).toHaveBeenCalledTimes(accepted && outcome === 'reject' && current ? 1 : 0);
      if (accepted && outcome === 'reject' && current) expect(f.notify).toHaveBeenCalledExactlyOnceWith('Could not confirm the selection action. Check the canvas before trying again.', 'warning');
    });
  }
  for (const current of [false, true]) for (const canceled of deliveries) {
    it(label(canceled) + 'Move current=' + current, () => {
      const f = viewFixture('prepareSelectionMove', current), accepted = canceled !== true || !final, eligible = accepted && current;
      f.click(canceled);
      expect(f.viewCurrent).toHaveBeenCalledTimes(accepted ? 1 : 0); expect(f.begin).toHaveBeenCalledTimes(eligible ? 1 : 0);
      expect(f.state()).toEqual({ tool: eligible ? 'select' : 'pencil', dialog: undefined, openingReads: 0 });
      expect(f.setTool).toHaveBeenCalledTimes(eligible ? 1 : 0); expect(f.focus).toHaveBeenCalledTimes(eligible ? 1 : 0); expect(f.notify).toHaveBeenCalledTimes(eligible ? 1 : 0);
      if (eligible) { expect(f.setTool).toHaveBeenCalledExactlyOnceWith('select'); expect(f.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); }
      expect(f.setDialog).not.toHaveBeenCalled(); expect(f.createId).not.toHaveBeenCalled();
    });
  }
  for (const busy of [false, true]) for (const current of [false, true]) for (const canceled of deliveries) {
    it(label(canceled) + 'Scale busy=' + busy + ' current=' + current, () => {
      const f = viewFixture('openSelectionScale', current, busy), accepted = canceled !== true || !final, eligible = accepted && !busy && current;
      f.click(canceled);
      expect(f.state()).toEqual({ tool: 'pencil', dialog: eligible ? { id: 'selection-scale-id', action: f.action } : undefined, openingReads: accepted ? 1 : 0 });
      expect(f.viewCurrent).toHaveBeenCalledTimes(accepted && !busy ? 1 : 0); expect(f.begin).toHaveBeenCalledTimes(eligible ? 1 : 0); expect(f.createId).toHaveBeenCalledTimes(eligible ? 1 : 0); expect(f.setDialog).toHaveBeenCalledTimes(eligible ? 1 : 0);
      if (eligible) expect(f.setDialog).toHaveBeenCalledExactlyOnceWith({ id: 'selection-scale-id', action: f.action });
      expect(f.focus).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled();
    });
  }
  for (const canceled of deliveries) {
    it(label(canceled) + 'Clear', () => {
      const f = clearFixture(), accepted = canceled !== true || !final; f.click(canceled);
      expect(f.state()).toEqual(accepted ? { selection: [], offset: undefined } : f.before);
      expect(f.begin).toHaveBeenCalledTimes(accepted ? 1 : 0); expect(f.setSelection).toHaveBeenCalledTimes(accepted ? 1 : 0); expect(f.setOffset).toHaveBeenCalledTimes(accepted ? 1 : 0);
      if (accepted) { expect(f.setSelection).toHaveBeenCalledExactlyOnceWith([]); expect(f.setOffset).toHaveBeenCalledExactlyOnceWith(undefined); }
    });
  }
});
