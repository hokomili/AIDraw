import { describe, expect, it } from 'vitest';
import { resolveScopedAnimationTagId } from '../../src/renderer/animation-tag-timeline';
import { menuFocusIndex, menuTypeahead } from '../../src/renderer/popover-navigation';

describe('renderer popover keyboard navigation', () => {
  it('cycles repeated letters, extends a prefix and restarts after a pause or missed prefix', () => {
    const labels = ['Brick', 'Berry', 'Blade', 'Save all'];
    const first = menuTypeahead('b', 0, labels, { query: '', at: 0 }, 1000)!;
    expect(first.index).toBe(1);
    const repeat = menuTypeahead('B', 1, labels, first.state, 1050)!; expect(repeat.index).toBe(2);
    const prefix = menuTypeahead('r', 2, labels, repeat.state, 1100)!; expect(prefix.index).toBe(0); expect(prefix.state.query).toBe('br');
    const same = menuTypeahead('i', 0, labels, prefix.state, 1150)!; expect(same.index).toBe(0); expect(same.state.query).toBe('bri');
    const fallback = menuTypeahead('s', 0, labels, same.state, 1200)!; expect(fallback.index).toBe(3); expect(fallback.state.query).toBe('s');
    const paused = menuTypeahead('b', 3, labels, prefix.state, 2000)!; expect(paused.index).toBe(0); expect(paused.state.query).toBe('b');
  });
  it('matches only explicit labels, wraps, normalizes Unicode and retains no-match ownership', () => {
    const labels = [' Éclair', 'Berry', '😀 face'];
    expect(menuTypeahead('é', 2, labels, { query: '', at: 0 }, 1000)?.index).toBe(0);
    expect(menuTypeahead('😀', 0, labels, { query: '', at: 0 }, 1000)?.index).toBe(2);
    expect(menuTypeahead('z', 0, labels, { query: '', at: 0 }, 1000)).toEqual({ index: undefined, state: { query: 'z', at: 1000 } });
    expect(menuTypeahead('b', -1, [], { query: '', at: 0 }, 1000)?.index).toBeUndefined();
    for (const key of [' ', 'Enter', 'Tab', 'Dead', 'Process', '\u0000']) expect(menuTypeahead(key, 0, labels, { query: '', at: 0 }, 1000)).toBeUndefined();
  });
  it.each(['?', 'F1'])('leaves shortcut-help key %s unhandled even with a matching name', (key) => {
    const previous = { query: 'a', at: 100 };
    expect(menuTypeahead(key, 0, ['Alpha', '?Probe', 'F1 label'], previous, 200)).toBeUndefined();
    expect(previous).toEqual({ query: 'a', at: 100 });
  });
  it('retains ordinary punctuation in name matching', () => {
    for (const [index, key] of ['!', '.', '['].entries()) {
      expect(menuTypeahead(key, -1, ['!Marker', '.Dot', '[Bracket'], { query: '', at: 0 }, 1000)).toEqual({ index, state: { query: key, at: 1000 } });
    }
  });
  it('wraps menu focus and resolves Home and End deterministically', () => {
    expect(menuFocusIndex('ArrowDown', 3, 4)).toBe(0);
    expect(menuFocusIndex('ArrowUp', 0, 4)).toBe(3);
    expect(menuFocusIndex('Home', 3, 4)).toBe(0);
    expect(menuFocusIndex('End', 0, 4)).toBe(3);
    expect(menuFocusIndex('ArrowDown', -1, 4)).toBe(0);
    expect(menuFocusIndex('Enter', 0, 4)).toBeUndefined();
    expect(menuFocusIndex('ArrowDown', -1, 0)).toBeUndefined();
  });

  it('routes the active map through Home then ArrowDown to the first created illustration', () => {
    const activeMapIndex = 3;
    const totalDocumentAndBatchItems = 16;
    const homeIndex = menuFocusIndex('Home', activeMapIndex, totalDocumentAndBatchItems);
    expect(homeIndex).toBe(0);
    expect(menuFocusIndex('ArrowDown', homeIndex!, totalDocumentAndBatchItems)).toBe(1);
  });

  it('omits a stored tag choice after the exact sprite or current tag set changes', () => {
    const selection = { documentId: 'document-a', spriteId: 'sprite-a', tagId: 'tag-shared' };
    expect(resolveScopedAnimationTagId(selection, 'document-a', 'sprite-a', ['tag-shared', 'tag-other'])).toBe('tag-shared');
    expect(resolveScopedAnimationTagId(selection, 'document-a', 'sprite-a', ['tag-other'])).toBeUndefined();
    expect(resolveScopedAnimationTagId(selection, 'document-a', 'sprite-b', ['tag-shared'])).toBeUndefined();
    expect(resolveScopedAnimationTagId(selection, 'document-b', 'sprite-a', ['tag-shared'])).toBeUndefined();
    expect(resolveScopedAnimationTagId(undefined, 'document-a', 'sprite-a', ['tag-shared'])).toBeUndefined();
  });
});
