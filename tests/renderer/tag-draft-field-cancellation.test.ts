import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { colorWithRgb } from '../../src/common/palette-color';

const subject = process.env.AIDRAW_TAG_DRAFT_FIELD_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit tag draft field subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const routes = {
  name: { ref: 'tagNameSourceRef', value: '  exact tag 🚩  ' },
  direction: { ref: 'tagDirectionSourceRef', value: 'ping-pong' },
  color: { ref: 'tagColorSourceRef', value: '#abcdef' },
} as const;
type Field = keyof typeof routes;
const fields = Object.keys(routes) as Field[], callbacks = new Map<Field, string>();
function visit(node: ts.Node) {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const attribute = node.attributes.properties.find(entry => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onChange');
    if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) {
      const expression = attribute.initializer.expression.getText(parsed), field = fields.find(key => expression.includes(routes[key].ref));
      if (field) callbacks.set(field, expression);
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
type Draft = { name: string; direction: string; color: string };
type Slot = 'currentTarget' | 'value';
function fixture(field: Field, mask: number) {
  const connected = Boolean(mask & 1), sourceMatches = Boolean(mask & 2), leaseMatches = Boolean(mask & 4), route = routes[field];
  let draft: Draft = { name: 'initial tag', direction: 'forward', color: '#12345680' };
  const before = structuredClone(draft), expectedPatch: Record<Field, Partial<Draft>> = { name: { name: routes.name.value }, direction: { direction: routes.direction.value }, color: { color: '#abcdef80' } };
  let currentTargetReads = 0, valueReads = 0, slot: Slot | undefined, fault = new Error('unconfigured tag field fault');
  const control = { isConnected: connected, get value() { valueReads++; if (slot === 'value') throw fault; return route.value; } };
  const metadataLease = Symbol('current metadata lease'), colorLease = Symbol('current color lease'), lease = field === 'color' ? colorLease : metadataLease, otherLease = Symbol('retired field lease');
  const ref = { current: { source: sourceMatches ? control : { isConnected: true }, lease: leaseMatches ? lease : otherLease } };
  const changeDraft = vi.fn((patch: Partial<Draft>) => { draft = { ...draft, ...patch }; }), rgb = vi.fn(colorWithRgb);
  const expression = callbacks.get(field); if (!expression) throw new Error('Missing actual tag field ' + field);
  const callback = runInNewContext('(() => {' + ts.transpileModule('const callback = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return callback;})()', {
    [route.ref]: ref, tagMetadataLease: metadataLease, tagColorLease: colorLease, tagDraft: draft, changeTagDraft: changeDraft, colorWithRgb: rgb,
  }) as (event: { defaultPrevented: boolean; readonly currentTarget: typeof control }) => void;
  return { before, expectedPatch: expectedPatch[field], changeDraft, rgb, control, ref, state: () => structuredClone(draft), reads: () => ({ currentTarget: currentTargetReads, value: valueReads }),
    change(canceled: boolean, faultSlot?: Slot, injectedFault?: Error) {
      slot = faultSlot; fault = injectedFault ?? new Error('unconfigured tag field fault');
      callback({ defaultPrevented: canceled, get currentTarget() { currentTargetReads++; if (slot === 'currentTarget') throw fault; return control; } });
    },
  };
}
describe('animation tag draft field cancellation', () => {
  for (const field of fields) for (let mask = 0; mask < 8; mask++) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + field + ' owner mask ' + mask, () => {
      const f = fixture(field, mask), accepted = !canceled || !final, connected = Boolean(mask & 1), eligible = accepted && mask === 7;
      f.change(canceled);
      expect(f.state()).toEqual(eligible ? { ...f.before, ...f.expectedPatch } : f.before);
      const reads = accepted ? 1 + Number(connected) + Number(mask === 7) : 0;
      expect(f.reads()).toEqual({ currentTarget: reads, value: eligible ? 1 : 0 });
      expect(f.changeDraft).toHaveBeenCalledTimes(eligible ? 1 : 0);
      if (eligible) expect(f.changeDraft).toHaveBeenCalledExactlyOnceWith(f.expectedPatch);
      expect(f.rgb).toHaveBeenCalledTimes(eligible && field === 'color' ? 1 : 0);
      if (eligible && field === 'color') expect(f.rgb).toHaveBeenCalledExactlyOnceWith('#12345680', '#abcdef');
    });
  }
  for (const field of fields) for (const slot of ['currentTarget', 'value'] as const) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + field + ' ' + slot + ' getter fault', () => {
      const f = fixture(field, 7), fault = new Error('controlled tag field fault'), accepted = !canceled || !final;
      const change = () => f.change(canceled, slot, fault);
      if (accepted) expect(change).toThrow(fault); else expect(change).not.toThrow();
      expect(f.state()).toEqual(f.before);
      expect(f.reads()).toEqual({ currentTarget: accepted ? 1 + 2 * Number(slot === 'value') : 0, value: accepted && slot === 'value' ? 1 : 0 });
      expect(f.changeDraft).not.toHaveBeenCalled(); expect(f.rgb).not.toHaveBeenCalled();
    });
  }
});
