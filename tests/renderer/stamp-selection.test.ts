import { describe, expect, it } from 'vitest';
import { resolveReusableStamp, reusableStampChoiceFromValue, reusableStampOptionValue } from '../../src/renderer/stamp-selection';

describe('reusable stamp choices', () => {
  it('preserves an explicit built-in choice even when saved stamps exist or are added later', () => {
    const builtin = reusableStampChoiceFromValue(reusableStampOptionValue(undefined));
    expect(resolveReusableStamp([{ id: 'saved' }], builtin)).toBeUndefined();
    expect(resolveReusableStamp([{ id: 'new-first' }, { id: 'saved' }], builtin)).toBeUndefined();
  });

  it.each(['builtin-plus', 'builtin-tile', 'builtin', 'saved:prefix', '你好:印章'])('keeps saved ID %s independently selectable from the built-in option', (id) => {
    const stamp = { id }; const choice = reusableStampChoiceFromValue(reusableStampOptionValue(id));
    expect(choice).toEqual({ kind: 'saved', id });
    expect(resolveReusableStamp([{ id: 'first' }, stamp], choice)).toBe(stamp);
    expect(reusableStampOptionValue(id)).not.toBe(reusableStampOptionValue(undefined));
  });

  it('retains the established first-saved fallback for initial and removed saved choices', () => {
    const stamps = [{ id: 'first' }, { id: 'second' }];
    expect(resolveReusableStamp(stamps, undefined)).toBe(stamps[0]);
    expect(resolveReusableStamp(stamps, { kind: 'saved', id: 'removed' })).toBe(stamps[0]);
    expect(resolveReusableStamp([], { kind: 'saved', id: 'removed' })).toBeUndefined();
  });
});
