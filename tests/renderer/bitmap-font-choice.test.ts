import { createDefaultBitmapFont, type BitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBitmapFontChoice } from '../../src/renderer/use-bitmap-font-choice';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, layouts: [] as (() => void)[], effects: [] as (() => void)[], writes: 0 }));
const same = (a: unknown[] | undefined, b: unknown[]) => a?.length === b.length && a.every((value, i) => Object.is(value, b[i]));
vi.mock('react', async original => {
  const memo = (calculate: () => unknown, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (!same(previous?.deps, deps)) hooks.values[index] = { value: calculate(), deps: [...deps] };
    return hooks.values[index].value;
  };
  const effect = (queue: (() => void)[], setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (same(previous?.deps, deps)) return;
    queue.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps: [...deps], setup, cleanup: setup() }; });
  };
  return { ...await original<typeof import('react')>(),
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useState: (initial: unknown) => {
      const index = hooks.cursor++;
      if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
    },
    useMemo: memo,
    useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => effect(hooks.layouts, setup, deps),
    useEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => effect(hooks.effects, setup, deps),
  };
});
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.layouts = []; hooks.effects = []; hooks.writes = 0; });

function fixture() {
  const first = createDefaultBitmapFont(), second = { ...createDefaultBitmapFont(), id: 'second', name: 'Second' };
  const created: BitmapFont = { id: 'created', name: 'Dialogue', lineHeight: 13, glyphs: {} };
  const props = { documentId: 'document', fonts: [first, second] }, opening = { current: 'opening' as string | undefined };
  const flush = () => { for (const layout of hooks.layouts.splice(0)) layout(); for (const effect of hooks.effects.splice(0)) effect(); };
  function Harness() { return useBitmapFontChoice(props.documentId, props.fonts, opening); }
  const render = (commit = true) => { hooks.cursor = 0; const result = Harness(); if (commit) flush(); return result; };
  const settled = () => { render(); return render(); };
  const choice = render();
  const changeOpening = (id: string | undefined) => { choice.openingChanged(id); opening.current = id; };
  const publish = () => { props.fonts = [...props.fonts, created]; };
  const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
  return { first, second, created, props, opening, flush, render, settled, changeOpening, publish, unmount, choice };
}

describe('confirmed created bitmap font choice', () => {
  it.each(['publication-first', 'reply-first'])('selects once after both confirmation and table adoption for %s', order => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (order === 'publication-first') { f.publish(); expect(f.settled().selectedFontId).toBe(f.first.id); complete(f.created.id); }
    else { complete(f.created.id); expect(f.settled().selectedFontId).toBe(f.first.id); f.publish(); }
    expect(f.settled().selectedFontId).toBe(f.created.id);
    f.choice.selectFont(f.second.id); complete(f.created.id); f.props.fonts = structuredClone(f.props.fonts);
    expect(f.settled().selectedFontId).toBe(f.second.id);
  });

  it('keeps an admitted choice across its own confirmed dialog close', () => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    complete(f.created.id); f.changeOpening(undefined);
    expect(f.settled().selectedFontId).toBe(f.first.id); f.publish();
    expect(f.settled().selectedFontId).toBe(f.created.id);
  });

  it('waits for React to adopt the table even if a live store has already published it', () => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current), live = [...f.props.fonts, f.created];
    complete(f.created.id); expect(f.settled().selectedFontId).toBe(f.first.id);
    f.props.fonts = live; expect(f.settled().selectedFontId).toBe(f.created.id);
  });

  it.each(['before-confirmation', 'after-confirmation', 'before-effect'])('preserves a manual font visit and return during %s', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval !== 'before-confirmation') complete(f.created.id);
    if (interval === 'before-effect') { f.publish(); f.render(false); }
    f.choice.selectFont(f.second.id); f.choice.selectFont(f.first.id); f.flush();
    complete(f.created.id); if (interval !== 'before-effect') f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it.each(['before-confirmation', 'after-confirmation', 'before-effect'])('retires a later opening even when it closes and the old ID returns during %s', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval !== 'before-confirmation') complete(f.created.id);
    if (interval === 'before-effect') { f.publish(); f.render(false); }
    f.changeOpening('later'); f.changeOpening(undefined); f.changeOpening('opening'); f.flush();
    complete(f.created.id); if (interval !== 'before-effect') f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('rejects Cancel before confirmation without reviving on a repeated completion', () => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    f.changeOpening(undefined); complete(f.created.id); f.changeOpening('opening'); complete(f.created.id); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('does not select an unconfirmed font that arrives in a snapshot', () => {
    const f = fixture(); f.choice.beginCreation(f.opening.current); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it.each(['absent', 'foreign'])('does not admit a creation from an %s opening', kind => {
    const f = fixture(), writes = hooks.writes;
    f.choice.beginCreation(kind === 'absent' ? undefined : 'old-opening')(f.created.id);
    expect(hooks.writes).toBe(writes); f.publish(); expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('supersedes an earlier creation within the same opening', () => {
    const f = fixture(), old = f.choice.beginCreation(f.opening.current), current = f.choice.beginCreation(f.opening.current);
    old(f.created.id); f.publish(); expect(f.settled().selectedFontId).toBe(f.first.id);
    current(f.created.id); expect(f.settled().selectedFontId).toBe(f.created.id);
  });

  it.each(['before-confirmation', 'after-confirmation'])('retires unmount during %s and makes retained callbacks inert', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval === 'after-confirmation') complete(f.created.id);
    f.unmount(); const writes = hooks.writes;
    complete(f.created.id); f.choice.selectFont(f.second.id); f.choice.openingChanged('later'); f.choice.beginCreation('opening')(f.created.id);
    expect(hooks.writes).toBe(writes);
  });

  it.each(['before-confirmation', 'after-confirmation'])('retires a document visit and return during %s', interval => {
    const f = fixture(), complete = f.choice.beginCreation(f.opening.current);
    if (interval === 'after-confirmation') complete(f.created.id);
    f.props.documentId = 'other-document'; f.settled(); f.props.documentId = 'document'; f.settled();
    complete(f.created.id); f.choice.selectFont(f.second.id); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('falls back after the chosen font is removed and does not restore it when reintroduced', () => {
    const f = fixture(); f.choice.selectFont(f.second.id); expect(f.settled().selectedFontId).toBe(f.second.id);
    f.props.fonts = [f.first]; expect(f.settled().selectedFontId).toBe(f.first.id);
    f.props.fonts = [f.first, f.second]; expect(f.settled().selectedFontId).toBe(f.first.id);
  });

  it('survives the opening StrictMode effect replay without selecting an unconfirmed font', () => {
    const f = fixture(); for (const value of hooks.values) if (value?.setup) { value.cleanup?.(); value.cleanup = value.setup(); }
    const complete = f.choice.beginCreation(f.opening.current); f.publish();
    expect(f.settled().selectedFontId).toBe(f.first.id); complete(f.created.id);
    expect(f.settled().selectedFontId).toBe(f.created.id);
  });
});
