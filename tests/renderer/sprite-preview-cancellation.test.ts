import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ONION_SKIN_PREFERENCES } from '../../src/common/onion-skin';
import { withSpriteSymmetryAxes, withSpriteSymmetryMode, type SpriteSymmetryPreferences } from '../../src/common/sprite-symmetry';

const subject = process.env.AIDRAW_SPRITE_PREVIEW_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('Explicit sprite preview subject required');
const final = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(), callbacks = new Map<string, string>();
const routes = {
  onion: { tag: 'button', marker: 'title="Onion skin"', attribute: 'onClick' },
  symmetry: { tag: 'select', marker: 'aria-label="Sprite symmetry mode"', attribute: 'onChange' },
  cycle: { tag: 'select', marker: 'aria-label="Active palette cycle"', attribute: 'onChange' },
};
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxOpeningElement(node)) for (const [name, route] of Object.entries(routes)) {
    if (node.tagName.getText(parsed) !== route.tag || !node.attributes.getText(parsed).includes(route.marker)) continue;
    const attribute = node.attributes.properties.find(entry => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === route.attribute);
    if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) callbacks.set(name, attribute.initializer.expression.getText(parsed));
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
type Delivery = { defaultPrevented: boolean; target?: { value: string } };
function evaluate(name: string, names: string[], context: Record<string, unknown>) {
  const expression = callbacks.get(name); if (!expression) throw new Error('Missing actual preview route ' + name);
  const body = names.map(key => { const value = declarations.get(key); if (!value) throw new Error('Missing actual preview helper ' + key); return 'const ' + key + ' = ' + value + ';'; }).join('\n');
  return runInNewContext('(() => {' + ts.transpileModule(body + '\nconst callback = ' + expression + ';', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + 'return callback;})()', context) as (event?: Delivery) => void;
}
function fieldDelivery(canceled: boolean, value: string, fault?: Error) {
  let targetReads = 0, valueReads = 0;
  const event = { defaultPrevented: canceled, get target() { targetReads++; return { get value() { valueReads++; if (fault) throw fault; return value; } }; } };
  return { event, reads: () => ({ target: targetReads, value: valueReads }) };
}
function onionFixture(enabled: boolean, current: boolean) {
  let preferences = { ...DEFAULT_ONION_SKIN_PREFERENCES, enabled };
  const before = structuredClone(preferences), readPlaying = vi.fn(() => current ? false : undefined);
  const setter = vi.fn((next: typeof preferences) => { preferences = next; });
  const getState = vi.fn(() => ({ onionSkinPreferences: preferences }));
  const click = evaluate('onion', ['toggleOnionSkin'], { readPlaying, useEditorStore: { getState }, setOnionSkinPreferences: setter });
  return { before, readPlaying, setter, getState, click, state: () => structuredClone(preferences) };
}
type Mode = SpriteSymmetryPreferences['mode'];
const modes: Mode[] = ['none', 'horizontal', 'vertical', 'both'];
function symmetryFixture(mode: Mode) {
  let preferences = withSpriteSymmetryAxes({ mode, bindings: [] }, { documentId: 'document', spriteId: 'sprite', width: 9, height: 7, horizontalAxis: 1.5, verticalAxis: 2.5 });
  const before = structuredClone(preferences), bindings = preferences.bindings;
  const setter = vi.fn((next: SpriteSymmetryPreferences) => { preferences = next; });
  const getState = vi.fn(() => ({ symmetryPreferences: preferences, setSpriteSymmetryPreferences: setter }));
  const change = evaluate('symmetry', ['saveSymmetryMode'], { useEditorStore: { getState }, withSpriteSymmetryMode });
  return { before, bindings, setter, getState, change, state: () => structuredClone(preferences), live: () => preferences };
}
function cycleFixture(playing: boolean, currentVisit: boolean, currentFrame: boolean) {
  let offset = 9, activeId = 'water';
  const transport = { current: { playing } }, timer = { current: 77 as number | undefined };
  const clearInterval = vi.fn(), readPlaying = vi.fn(() => currentVisit ? false : undefined), isCurrent = vi.fn(() => currentFrame);
  const setOffset = vi.fn((value: number) => { offset = value; });
  const setTransport = vi.fn((value: { playing: boolean }) => { transport.current = value; });
  const setId = vi.fn((id: string) => { activeId = id; });
  const change = evaluate('cycle', ['updatePalettePlayback', 'selectPaletteCycle'], { frameActions: { isCurrent }, readPlaying, window: { clearInterval }, paletteCycleTimer: timer, setPaletteOffset: setOffset, setPaletteTransport: setTransport, paletteTransportRef: transport, setActivePaletteCycleId: setId });
  const state = () => ({ offset, activeId, playing: transport.current.playing, timer: timer.current });
  return { change, state, before: state(), clearInterval, readPlaying, isCurrent, setOffset, setTransport, setId };
}
describe('sprite preview input cancellation', () => {
  for (const enabled of [false, true]) for (const current of [false, true]) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + 'Onion toggle enabled=' + enabled + ' current=' + current, () => {
      const f = onionFixture(enabled, current), accepted = !canceled || !final, eligible = accepted && current;
      f.click({ defaultPrevented: canceled });
      expect(f.state()).toEqual({ ...f.before, enabled: eligible ? !enabled : enabled });
      expect(f.readPlaying).toHaveBeenCalledTimes(accepted ? 1 : 0);
      expect(f.getState).toHaveBeenCalledTimes(eligible ? 1 : 0);
      expect(f.setter).toHaveBeenCalledTimes(eligible ? 1 : 0);
    });
  }
  for (const initial of modes) for (const requested of modes) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + 'symmetry from ' + initial + ' to ' + requested, () => {
      const f = symmetryFixture(initial), delivery = fieldDelivery(canceled, requested), accepted = !canceled || !final;
      f.change(delivery.event);
      expect(f.state()).toEqual(accepted ? { ...f.before, mode: requested } : f.before);
      expect(f.live().bindings).toEqual(f.bindings);
      expect(delivery.reads()).toEqual({ target: accepted ? 1 : 0, value: accepted ? 1 : 0 });
      expect(f.getState).toHaveBeenCalledTimes(accepted ? 1 : 0);
      expect(f.setter).toHaveBeenCalledTimes(accepted ? 1 : 0);
    });
  }
  for (const playing of [false, true]) for (const visit of [false, true]) for (const frame of [false, true]) for (const id of ['water', 'lava', ' cycle exact ']) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + 'cycle ' + JSON.stringify(id) + ' playing=' + playing + ' visit=' + visit + ' frame=' + frame, () => {
      const f = cycleFixture(playing, visit, frame), delivery = fieldDelivery(canceled, id), accepted = !canceled || !final, eligible = accepted && visit && frame;
      f.change(delivery.event);
      expect(f.state()).toEqual(eligible ? { offset: 0, activeId: id, playing, timer: undefined } : f.before);
      expect(delivery.reads()).toEqual({ target: accepted ? 1 : 0, value: accepted ? 1 : 0 });
      expect(f.isCurrent).toHaveBeenCalledTimes(accepted ? 1 : 0);
      expect(f.readPlaying).toHaveBeenCalledTimes(accepted && frame ? 1 : 0);
      for (const setter of [f.clearInterval, f.setOffset, f.setTransport, f.setId]) expect(setter).toHaveBeenCalledTimes(eligible ? 1 : 0);
      if (eligible) { expect(f.clearInterval).toHaveBeenCalledExactlyOnceWith(77); expect(f.setId).toHaveBeenCalledExactlyOnceWith(id); }
    });
  }
  for (const name of ['symmetry', 'cycle'] as const) for (const canceled of [true, false]) {
    it((canceled ? '[change] canceled ' : '[control] valid ') + name + ' value getter fault', () => {
      const fault = new Error('controlled field read fault'), delivery = fieldDelivery(canceled, 'both', fault);
      const f = name === 'symmetry' ? symmetryFixture('none') : cycleFixture(true, true, true), before = f.state();
      const change = () => f.change(delivery.event);
      if (!canceled || !final) expect(change).toThrow(fault); else expect(change).not.toThrow();
      expect(f.state()).toEqual(before);
      expect(delivery.reads()).toEqual({ target: !canceled || !final ? 1 : 0, value: !canceled || !final ? 1 : 0 });
    });
  }
  for (const enabled of [false, true]) for (const current of [false, true]) {
    it('[control] programmatic Onion toggle without an event enabled=' + enabled + ' current=' + current, () => {
      const f = onionFixture(enabled, current); f.click();
      expect(f.state()).toEqual({ ...f.before, enabled: current ? !enabled : enabled });
      expect(f.readPlaying).toHaveBeenCalledTimes(1); expect(f.setter).toHaveBeenCalledTimes(current ? 1 : 0);
    });
  }
});
