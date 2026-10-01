import type { WangSet } from '@aidraw/core';
import { atlasAnimationFixture } from './atlas-animation-fixture';

export function atlasWangFixture(large = false) {
  const f = atlasAnimationFixture(large);
  f.tileset.wangSets = [
    { id: 'grass', name: 'Grass', type: 'mixed', colors: [
      { id: 1, name: 'Grass color', color: '#55995580', tileId: 0, probability: 1 },
      { id: 3, name: 'Water', color: '#3355AA', tileId: 1, probability: 0.5 },
    ], tiles: [{ tileId: 0, wangId: [1, 1, 1, 1, 1, 1, 1, 1] }, { tileId: 1, wangId: [3, 0, 0, 0, 0, 0, 0, 0] }] },
    { id: 'rocks', name: 'Rocks', type: 'edge', colors: [{ id: 1, name: 'Rock', color: '#999999', tileId: 2, probability: 1 }], tiles: [{ tileId: 2, wangId: [1, 0, 1, 0, 1, 0, 1, 0] }] },
  ] satisfies WangSet[];
  return f;
}
