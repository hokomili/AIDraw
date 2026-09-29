import { describe, expect, it } from 'vitest';
import { flattenLayerTree, layerSiblingMoveIndex, moveLayerTreeEntry, type LayerTreeEntry } from '../../src/common/layer-tree';

const entries = (): Record<string, LayerTreeEntry> => ({
  bottom: { id: 'bottom', type: 'tile' },
  group: { id: 'group', type: 'group', childIds: ['child'] },
  child: { id: 'child', type: 'group', parentId: 'group', childIds: [] },
  top: { id: 'top', type: 'tile' },
});

describe('layer tree geometry', () => {
  it('flattens visual z-order with real nesting and collapse', () => { expect(flattenLayerTree(entries(), ['bottom', 'group', 'top']).map(({ entry, depth }) => [entry.id, depth])).toEqual([['top', 0], ['group', 0], ['child', 1], ['bottom', 0]]); expect(flattenLayerTree(entries(), ['bottom', 'group', 'top'], new Set(['group'])).map(({ entry }) => entry.id)).toEqual(['top', 'group', 'bottom']); });
  it('moves a root into a group at an exact storage index', () => { const moved = moveLayerTreeEntry(entries(), ['bottom', 'group', 'top'], 'top', 'group', 0); expect(moved.rootIds).toEqual(['bottom', 'group']); expect(moved.entries.group.childIds).toEqual(['top', 'child']); expect(moved.entries.top.parentId).toBe('group'); });
  it('rejects cycles', () => { expect(() => moveLayerTreeEntry(entries(), ['bottom', 'group', 'top'], 'group', 'child')).toThrow(/descendants/); });
  it('steps upward in visual order without leaving the current sibling list', () => {
    const tree = entries(); tree.group.childIds = ['child', 'nested-top']; tree['nested-top'] = { id: 'nested-top', type: 'tile', parentId: 'group' };
    const roots = ['bottom', 'group', 'top']; const index = layerSiblingMoveIndex(tree, roots, 'child', 1);
    expect(index).toBe(1); const moved = moveLayerTreeEntry(tree, roots, 'child', 'group', index);
    expect(moved.entries.group.childIds).toEqual(['nested-top', 'child']); expect(moved.rootIds).toEqual(roots);
    expect(flattenLayerTree(moved.entries, moved.rootIds).map(({ entry }) => entry.id)).toEqual(['top', 'group', 'child', 'nested-top', 'bottom']);
    expect(tree.group.childIds).toEqual(['child', 'nested-top']);
  });
  it('bounds root and group steps and rejects absent or invalid sibling membership', () => {
    const tree = entries(); const roots = ['bottom', 'group', 'top'];
    expect(layerSiblingMoveIndex(tree, roots, 'bottom', 1)).toBe(1); expect(layerSiblingMoveIndex(tree, roots, 'top', -1)).toBe(1);
    expect(layerSiblingMoveIndex(tree, roots, 'bottom', -1)).toBeUndefined(); expect(layerSiblingMoveIndex(tree, roots, 'top', 1)).toBeUndefined();
    expect(layerSiblingMoveIndex(tree, roots, 'child', 1)).toBeUndefined(); expect(layerSiblingMoveIndex(tree, roots, 'missing', 1)).toBeUndefined();
    tree.child.parentId = 'top'; expect(layerSiblingMoveIndex(tree, roots, 'child', 1)).toBeUndefined();
    tree.child.parentId = undefined; expect(layerSiblingMoveIndex(tree, roots, 'child', 1)).toBeUndefined();
  });
});
