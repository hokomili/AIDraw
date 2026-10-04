import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TilesetSliceReview, type TilesetSliceReviewProps } from '../../src/renderer/components/TilesetSliceEditor';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (initial: unknown) => ({ current: initial }), useLayoutEffect: (setup: () => void | (() => void)) => { setup(); } }));

function fixture(patch: Partial<TilesetSliceReviewProps> = {}) {
  const props: TilesetSliceReviewProps = {
    result: { kind: 'plan', columns: 4, rows: 1, impact: { metadataTiles: 0, preservedMetadataTiles: 0, reframedMetadataTiles: 0, remappedMetadataTileIds: 0, droppedMetadataTiles: 0, droppedAnimationFrames: 0, droppedCollisionShapes: 0, droppedCustomProperties: 0, droppedWangColors: 0, droppedWangTiles: 0 } },
    remap: 'source-position', layoutChanged: true, draftChanged: true, requiresAcknowledgement: false, acknowledged: false,
    onRemapChange: vi.fn(), onAcknowledgedChange: vi.fn(), onReset: vi.fn(), onApply: vi.fn(), radioName: 'focus-review', ...patch,
  };
  const elements: ReactElement<any>[] = [];
  const visit = (node: any) => { if (Array.isArray(node)) node.forEach(visit); else if (node?.props) { elements.push(node); visit(node.props.children); } };
  visit(TilesetSliceReview(props));
  const buttons = elements.filter(element => element.type === 'button').map(element => element.props);
  return { props, reset: buttons[0], apply: buttons[1] };
}

describe('re-slice review keyboard stops', () => {
  it.each(['unchanged', 'invalid', 'unacknowledged'])('keeps %s Apply reachable and inert', (reason) => {
    const view = fixture(reason === 'unchanged' ? { layoutChanged: false, draftChanged: false } : reason === 'invalid' ? { result: { kind: 'error', message: 'Invalid source geometry' } } : { requiresAcknowledgement: true });
    expect(view.apply.disabled).not.toBe(true); expect(view.apply['aria-disabled']).toBe(true); expect(view.apply['data-review-unavailable']).toBe(true);
    view.apply.onClick(); expect(view.props.onApply).not.toHaveBeenCalled();
  });
  it('keeps an unused or completed Reset reachable and inert', () => {
    const view = fixture({ layoutChanged: false, draftChanged: false });
    expect(view.reset.disabled).not.toBe(true); expect(view.reset['aria-disabled']).toBe(true); expect(view.reset['data-review-unavailable']).toBe(true);
    view.reset.onClick(); expect(view.props.onReset).not.toHaveBeenCalled();
  });
  it('retains both pending stops without adopting the old invalid-review appearance or forwarding', () => {
    const view = fixture({ pending: true, acknowledged: true });
    for (const button of [view.reset, view.apply]) { expect(button.disabled).not.toBe(true); expect(button['aria-disabled']).toBe(true); expect(button['data-review-unavailable']).toBeUndefined(); button.onClick(); }
    expect(view.props.onApply).not.toHaveBeenCalled(); expect(view.props.onReset).not.toHaveBeenCalled();
  });
  it('forwards acknowledged Apply and changed Reset exactly once', () => {
    const view = fixture({ requiresAcknowledgement: true, acknowledged: true });
    for (const button of [view.reset, view.apply]) { expect(button.disabled).not.toBe(true); expect(button['aria-disabled']).not.toBe(true); button.onClick(); }
    expect(view.props.onApply).toHaveBeenCalledOnce(); expect(view.props.onReset).toHaveBeenCalledOnce();
  });
  it('permits Reset for a retained invalid draft while guarding Apply', () => {
    const view = fixture({ layoutChanged: false, result: { kind: 'error', message: 'Reset loads the current source' } });
    expect(view.reset.disabled).not.toBe(true); expect(view.reset['aria-disabled']).not.toBe(true); view.reset.onClick(); expect(view.props.onReset).toHaveBeenCalledOnce();
  });
});
