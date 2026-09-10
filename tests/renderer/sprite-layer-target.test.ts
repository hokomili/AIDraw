import { createPixelSprite, type PixelLayer } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';

function fixture() {
  const sprite = createPixelSprite('Grouped sprite', 32, 32);
  const selected = sprite.layers[sprite.layerIds[0]];
  const other: PixelLayer = { ...structuredClone(selected), id: 'other', name: 'Other pixels' };
  const group: PixelLayer = { ...structuredClone(selected), id: 'group', name: 'Group', type: 'group', childIds: [selected.id] };
  const outer: PixelLayer = { ...structuredClone(group), id: 'outer', name: 'Outer group', childIds: [group.id] };
  selected.parentId = group.id;
  group.parentId = outer.id;
  sprite.layers[other.id] = other;
  sprite.layers[group.id] = group;
  sprite.layers[outer.id] = outer;
  sprite.layerIds = [other.id, outer.id];
  return { sprite, selected, other, group, outer };
}

describe('sprite editing ancestry', () => {
  it.each(['group', 'outer'] as const)('protects a selected child beneath a locked %s', (key) => {
    const state = fixture();
    state[key].locked = true;
    const before = structuredClone(state.sprite);
    expect(editableSpriteLayer(state.sprite, state.selected.id)).toBeUndefined();
    expect(state.sprite).toEqual(before);
  });

  it.each(['group', 'outer'] as const)('protects a selected child beneath a hidden %s', (key) => {
    const state = fixture();
    state[key].visible = false;
    expect(editableSpriteLayer(state.sprite, state.selected.id)).toBeUndefined();
  });

  it.each(['missing', 'non-group', 'cycle', 'missing-child', 'unrooted'] as const)('refuses %s ancestry', (variant) => {
    const { sprite, selected, group, outer, other } = fixture();
    if (variant === 'missing') selected.parentId = 'missing';
    if (variant === 'non-group') selected.parentId = other.id;
    if (variant === 'cycle') outer.parentId = group.id;
    if (variant === 'missing-child') group.childIds = [];
    if (variant === 'unrooted') sprite.layerIds = [other.id];
    expect(editableSpriteLayer(sprite, selected.id)).toBeUndefined();
  });

  it('keeps exact writable targets and restores them after the parent is unlocked or shown', () => {
    const { sprite, selected, group } = fixture();
    expect(editableSpriteLayer(sprite, selected.id)).toBe(selected);
    group.locked = true;
    expect(editableSpriteLayer(sprite, selected.id)).toBeUndefined();
    group.locked = false;
    group.visible = false;
    expect(editableSpriteLayer(sprite, selected.id)).toBeUndefined();
    group.visible = true;
    expect(editableSpriteLayer(sprite, selected.id)).toBe(selected);
  });

  it('does not redirect an explicit group selection into another layer', () => {
    const { sprite, group } = fixture();
    expect(editableSpriteLayer(sprite, group.id)).toBeUndefined();
  });

  it('chooses the topmost writable default without entering protected groups', () => {
    const { sprite, selected, other, group } = fixture();
    expect(editableSpriteLayer(sprite)).toBe(selected);
    group.locked = true;
    expect(editableSpriteLayer(sprite)).toBe(other);
    other.locked = true;
    expect(editableSpriteLayer(sprite)).toBeUndefined();
  });
});
