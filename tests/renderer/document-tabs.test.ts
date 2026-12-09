import { describe, expect, it } from 'vitest';
import { documentTabFocusIndex } from '../../src/renderer/document-tabs';

describe('document-tab keyboard navigation', () => {
  it('wraps horizontal focus and resolves Home and End deterministically', () => {
    expect(documentTabFocusIndex('ArrowRight', 2, 3)).toBe(0);
    expect(documentTabFocusIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(documentTabFocusIndex('Home', 2, 3)).toBe(0);
    expect(documentTabFocusIndex('End', 0, 3)).toBe(2);
    expect(documentTabFocusIndex('Enter', 0, 3)).toBeUndefined();
    expect(documentTabFocusIndex('ArrowRight', -1, 0)).toBeUndefined();
  });
});
