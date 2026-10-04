import { type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AnimationTagRangeFields } from '../../src/renderer/components/AnimationTagRangeFields';
import { animationTagRangeView } from '../../src/renderer/animation-tag-range';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, useRef: (initial: unknown) => ({ current: initial }) };
});

function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
describe('animation-tag range Reset keyboard stop', () => {
  it.each([
    { name: 'current range', canReset: true, retainReset: false, busy: false },
    { name: 'used reset with no draft', canReset: false, retainReset: true, busy: false },
    { name: 'pending current range', canReset: true, retainReset: false, busy: true },
    { name: 'pending retained reset', canReset: false, retainReset: true, busy: true },
    { name: 'new unused opening', canReset: false, retainReset: false, busy: false },
  ])('$name keeps only the owned stop and guards unavailable activation', state => {
    const onReset = vi.fn(); const props = { value: animationTagRangeView(['one', 'two'], { fromFrameId: 'one', toFrameId: 'two' }), count: 2, onChange: () => undefined, onReset, ...state };
    const button = descendants(AnimationTagRangeFields(props)).find(element => element.type === 'button');
    if (!state.canReset && !state.retainReset) { expect(button).toBeUndefined(); return; }
    expect(button).toBeDefined(); expect(button!.props.disabled).not.toBe(true); expect(button!.props.tabIndex).not.toBe(-1); expect(Boolean(button!.props['aria-disabled'])).toBe(state.busy || !state.canReset); expect(button!.props.type).toBe('button');
    button!.props.onClick(); expect(onReset).toHaveBeenCalledTimes(state.busy || !state.canReset ? 0 : 1);
  });
});
