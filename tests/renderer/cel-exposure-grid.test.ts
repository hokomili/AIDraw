import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFile } from 'node:fs/promises';
import { createPixelDocument, pixelRawCelForFrame, reorderPixelFrame, setPixelCelLinked, type PixelCel, type PixelFrame, type PixelLayer, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { EDITOR_DENSITY } from '../../src/common/editor-layout';
import { CelExposureGrid } from '../../src/renderer/components/CelExposureGrid';
import { flattenLayerTree } from '../../src/common/layer-tree';

function exposureFixture(layerCount: number, frameCount: number): PixelSprite {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const firstLayer = Object.values(sprite.layers).find((layer) => layer.type === 'pixel'); const firstFrameId = sprite.frameIds[0];
  if (!firstLayer) throw new Error('Expected pixel layer');
  const firstLayerId = firstLayer.id; const firstFrame = sprite.frames[firstFrameId]; const firstCel = Object.values(sprite.cels).find((cel) => cel.layerId === firstLayerId)!;
  for (let layerIndex = 1; layerIndex < layerCount; layerIndex += 1) {
    const id = `exposure-layer-${layerIndex + 1}`; sprite.layers[id] = { ...structuredClone(firstLayer), id, name: `Layer ${layerIndex + 1}`, parentId: undefined } satisfies PixelLayer; sprite.layerIds.push(id);
    const celId = `cel-${id}-${firstFrameId}`; sprite.cels[celId] = { ...structuredClone(firstCel), id: celId, name: `${id} · ${firstFrameId}`, layerId: id } satisfies PixelCel;
  }
  for (let frameIndex = 1; frameIndex < frameCount; frameIndex += 1) {
    const id = `exposure-frame-${frameIndex + 1}`; sprite.frames[id] = { ...structuredClone(firstFrame), id, name: `Frame ${frameIndex + 1}` } satisfies PixelFrame; sprite.frameIds.push(id);
    for (const layerId of sprite.layerIds) {
      const celId = `cel-${layerId}-${id}`; sprite.cels[celId] = { ...structuredClone(firstCel), id: celId, name: `${layerId} · ${id}`, layerId, frameId: id, chunks: {} } satisfies PixelCel;
    }
  }
  return sprite;
}

function renderGrid(sprite: PixelSprite, activeFrameId: string, activeLayerId: string): string {
  return renderToStaticMarkup(createElement(CelExposureGrid, { sprite, activeFrameId, activeLayerId, onSelect: () => undefined, onToggleLink: () => undefined, onClose: () => undefined }));
}

describe('cel exposure grid', () => {
  it('allows unlinking a linked exposure moved to the first frame and describes its actual source', () => {
    const sprite = exposureFixture(1, 2); const layerId = sprite.layerIds[0]; const secondFrameId = sprite.frameIds[1];
    const reordered = reorderPixelFrame(setPixelCelLinked(sprite, layerId, secondFrameId, true), secondFrameId, -1);
    const markup = renderGrid(reordered, secondFrameId, layerId);
    expect(markup).toMatch(/<button><svg[^]*Unlink copy<\/button>/);
    expect(markup).toContain('Linked to frame 2');
    expect(markup).not.toContain('Linked to the previous resolved cel.');
  });

  it('describes a retained cross-layer link instead of calling it the previous cel', () => {
    const sprite = exposureFixture(2, 3); const layerId = sprite.layerIds[0];
    const source = pixelRawCelForFrame(sprite, sprite.layerIds[1], sprite.frameIds[2])!;
    pixelRawCelForFrame(sprite, layerId, sprite.frameIds[0])!.linkedToCelId = source.id;
    const markup = renderGrid(sprite, sprite.frameIds[0], layerId);
    expect(markup).toContain('Linked to frame 3 · Layer 2.');
    expect(markup).toMatch(/<button><svg[^]*Unlink copy<\/button>/);
  });

  it('keeps an independent first exposure unavailable for linking', () => {
    const sprite = exposureFixture(1, 2);
    const footer = renderGrid(sprite, sprite.frameIds[0], sprite.layerIds[0]).split('<footer>')[1].split('</footer>')[0];
    expect(footer).toContain('<button disabled=""'); expect(footer).toContain('Link previous');
  });

  it.each(['locked', 'hidden'] as const)('keeps first-frame unlinking unavailable under a %s group', (state) => {
    const initial = exposureFixture(1, 2); const layerId = initial.layerIds[0]; const secondFrameId = initial.frameIds[1];
    const sprite = reorderPixelFrame(setPixelCelLinked(initial, layerId, secondFrameId, true), secondFrameId, -1);
    const layer = sprite.layers[layerId];
    sprite.layers.group = { ...layer, id: 'group', name: 'Group', type: 'group', childIds: [layerId], locked: state === 'locked', visible: state !== 'hidden' };
    layer.parentId = 'group'; sprite.layerIds = ['group'];
    const footer = renderGrid(sprite, secondFrameId, layerId).split('<footer>')[1].split('</footer>')[0];
    expect(footer).toContain('<button disabled="" title="Show and unlock'); expect(footer).toContain('Unlink copy');
  });

  it.each(['locked', 'hidden'] as const)('disables linking under a %s group and restores the control when writable', (state) => {
    const sprite = exposureFixture(1, 2);
    const layer = sprite.layers[sprite.layerIds[0]];
    const group: PixelLayer = { ...structuredClone(layer), id: 'group', name: 'Group', type: 'group', childIds: [layer.id], locked: state === 'locked', visible: state !== 'hidden' };
    layer.parentId = group.id;
    sprite.layers[group.id] = group;
    sprite.layerIds = [group.id];
    const protectedMarkup = renderGrid(sprite, sprite.frameIds[1], layer.id);
    expect(protectedMarkup).toContain('<button disabled="" title="Show and unlock this layer and its parent groups before changing the cel."');
    group.locked = false; group.visible = true;
    const writableMarkup = renderGrid(sprite, sprite.frameIds[1], layer.id);
    expect(writableMarkup).not.toContain('Show and unlock this layer');
    expect(writableMarkup).toMatch(/<button><svg[^]*Link previous<\/button>/);
  });

  it('bounds the initial grid page to twelve frames by six pixel layers', () => {
    const sprite = exposureFixture(8, 14);
    expect(Object.values(sprite.layers).filter((layer) => layer.type === 'pixel')).toHaveLength(8);
    expect(sprite.layerIds).toHaveLength(8);
    const orderedLayers = flattenLayerTree(sprite.layers, sprite.layerIds).filter(({ entry }) => entry.type === 'pixel').map(({ entry }) => entry.id);
    expect(orderedLayers).toHaveLength(8);
    const first = renderGrid(sprite, sprite.frameIds[0], orderedLayers[0]);
    expect(first.match(/role="gridcell"/g)).toHaveLength(72);
    expect(first.match(/tabindex="0"/g)).toHaveLength(1);
    expect(first).toContain('aria-rowcount="9" aria-colcount="15"');
    expect(first).toContain('aria-label="Select frame 12"');
    expect(first).not.toContain('aria-label="Select frame 13"');
    expect(first).toContain('Layers 1–6');
    expect(first.match(new RegExp(`width="${EDITOR_DENSITY.secondaryIcon}"`, 'g'))).toHaveLength(6);
    expect(first).not.toMatch(/width="(?:11|13)"/);
    const last = renderGrid(sprite, sprite.frameIds[13], orderedLayers[7]);
    expect(last.match(/role="gridcell"/g)).toHaveLength(4);
    expect(last).toContain('aria-label="Select frame 13"');
    expect(last).toContain('aria-label="Select frame 14"');
    expect(last).toContain('Layers 7–8');
    expect(last).toContain('aria-rowindex="9"');
    expect(last).toContain('aria-colindex="15"');
    expect(last.match(/tabindex="0"/g)).toHaveLength(1);
  });

  it('wires the grid to the selected editable layer and one revision-checked exposure replacement', async () => {
    const source = await readFile(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
    expect(source).toContain('editableSpriteLayer(sprite, selectedEntityId)');
    expect(source).not.toContain('editableSpriteLayer(sprite)?.id');
    expect(source).toContain('planSpriteCelExposureLink(sprite, layerId, targetFrameId, !linked)');
    expect(source).toContain('<CelExposureGrid');
    expect(source).toContain('<CelExposureGrid key={`${document.id}:${sprite.id}`}');
    expect(source).toContain('setSelectedEntity(layerId)');
    expect(source).toContain('return apply(linked ? `Unlink ${layer.name} cel` : `Link ${layer.name} cel`, [operation])');
    expect(source).toContain('Open layer-by-frame cel exposure grid');
  });
});
