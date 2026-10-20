import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const canvas = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const shortcuts = readFileSync(new URL('../../src/common/shortcut-preferences.ts', import.meta.url), 'utf8');
const headless = readFileSync(new URL('../../src/main/render-document.ts', import.meta.url), 'utf8');
const store = readFileSync(new URL('../../src/renderer/store.ts', import.meta.url), 'utf8');

describe('tile-object production source wiring', () => {
  it('shares placement, culling, raw-GID resolution, animation sampling, and sprite fallback across renderers', () => {
    for (const source of [canvas, headless]) {
      expect(source).toContain('tileObjectArtworkPlacement');
      expect(source).toContain('tileObjectArtworkIntersects');
      expect(source).toContain('tileObjectFallbackColor');
      expect(source).toContain('resolveTilesetForGid');
      expect(source).toContain('resolveRenderedTilesetTileSource');
      expect(source).toContain('renderedSource?.rect');
    }
    expect(canvas).toContain('spriteRegionBitmap(renderedSource.sprite, frameId, document.palette, renderedSource.rect)');
    expect(headless).toContain('renderSpriteRegion(document, sourceAsset, sourceRect, frameId)');
  });

  it('uses the shared transformed artwork for selection hits and resize handles without point editing', () => {
    expect(canvas).toContain('tileObjectArtworkContainsPoint(placement, rasterPoint, 9)');
    expect(canvas).toContain('hit.tilePlacement.resizeHandle');
    expect(canvas).toContain("hit.object.type !== 'tile'");
    expect(canvas).toContain("Tile objects do not expose polygon-point editing.");
  });

  it('keeps tile identity fixed in the human inspector and replacement transaction path', () => {
    expect(app).toContain('Fixed tile object GID ${object.gid}');
    // The actual mixed shape/tile inspector is rendered in map-object-editing.test.ts.
    expect(app).toContain('<TileMapObjectInspector');
    expect(app).toContain('Change tileset object alignment');
    expect(canvas).toContain('mapObjectReplacementOperation(sourceMap, gesture.layerId, objects)');
    expect(canvas).toContain('objectIds: [tilemap.id]');
  });

  it('admits one exact selected-layer tile object through the shared planner and layer-aware pointer contract', () => {
    expect(shortcuts).toContain("{ id: 'tool:pixel:tile-object', label: 'Tile object', kind: 'tool', scope: 'pixel', section: 'tools', defaultChord: 'Y', toolId: 'tile-object' }");
    expect(app).toContain('"tile-object": Layers3');
    expect(app).toContain('const pixelTools = toolDefinitions("pixel")');
    expect(canvas).toContain("tool === 'tile-object'");
    expect(canvas).toContain('planTileObjectCreation(liveDocument');
    expect(canvas).toContain('layerId: liveEntry.layer.id');
    expect(canvas).toContain('tilesetId: tileObjectTilesetId');
    expect(canvas).toContain('tileId: tileObjectPlacementTileId');
    expect(canvas).toContain("tileObjectTileDraftValue.trim() ? Number(tileObjectTileDraftValue) : Number.NaN");
    expect(canvas).toContain('tileObjectTilesetChoice?.documentId === document.id');
    expect(canvas.match(/selectScopedMapTileId\(\{ documentId: document\.id, mapId: tilemap\.id, tilesetId: tileObjectTileset\.id \}, tileObjectTileset, (?:event\.currentTarget\.value|value)\)/gu)).toHaveLength(2);
    expect(canvas).toContain('if (update.nextPixelIndex !== undefined) setPixelIndex(update.nextPixelIndex)');
    expect(canvas).toContain('transforms: activeTileTransforms');
    expect(canvas).toContain('clientPointToTilemapObjectAnchor');
    expect(canvas).toContain("await applyGuarded('Place tile object', operations, plan.expectedDocumentRevision ?? action.context.documentRevision)");
    expect(canvas).toContain('const operations: CanvasOperation[] = [plan.operation]');
    expect(canvas).toContain('authorableTileObjectTilesets');
    expect(canvas).toContain('<CollectionTileChoice key={JSON.stringify([document.id, tilemap.id, tileObjectTileset.id])}');
    expect(canvas).toContain('availableTileIds={tileObjectCollectionIds}');
    expect(canvas).toContain('tilesetTileSourceAssetId(terrainTileset');
    expect(canvas).toContain("setSelectedMapObject({ documentId: document.id, mapId: tilemap.id, layerId: liveEntry.layer.id, objectId: plan.object.id }); setRightPanel('layers'); setTool('select')");
    expect(canvas).not.toContain('Select one visible, unlocked object layer before placing a tile object. Choosing');
  });

  it('binds placement to the rendered tileset revision and the originally observed document across the lock wait', () => {
    const firstTilesetCheck = canvas.indexOf('requireTileObjectPlacementTileset(liveDocument, liveMap, tileObjectTilesetId, tileObjectTileset.revision)');
    const lock = canvas.indexOf('objectIds: [liveMap.id, liveTileset.id]');
    const documentRecheck = canvas.indexOf("lockedDocument.id !== liveDocument.id");
    const secondTilesetCheck = canvas.indexOf('requireTileObjectPlacementTileset(lockedDocument, lockedMap, liveTileset.id, liveTileset.revision)');
    const submit = canvas.indexOf("applyGuarded('Place tile object'");
    expect(firstTilesetCheck).toBeGreaterThan(0);
    expect(lock).toBeGreaterThan(firstTilesetCheck);
    expect(documentRecheck).toBeGreaterThan(lock);
    expect(secondTilesetCheck).toBeGreaterThan(documentRecheck);
    expect(submit).toBeGreaterThan(secondTilesetCheck);
    expect(canvas).toContain('lockedDocument.revision !== plan.expectedDocumentRevision');
    expect(canvas).toContain('applyToActiveDocument(label, operations, document.id, expectedDocumentRevision ?? pixelEditRevision)');
    expect(store).toContain('(expectedDocumentId && document.id !== expectedDocumentId)');
  });

  it('enforces writable object-layer ancestry on delete and canvas move/resize while preserving tile-specific checks', () => {
    expect(app).toContain('requireWritableTileObject(asset, selectedLayer.id, object.id)');
    // Actual disabled generic and tile controls are covered by renderer element tests.
    expect(canvas).toContain('requireWritableTileObject(tilemap, hit.layer.id, hit.object.id)');
    expect(canvas).toContain('requireWritableTileObject(liveMap, gesture.layerId, gesture.objectId)');
    expect(canvas).toContain("if (hit.object.type !== 'tile'");
    expect(canvas).toContain("if (gesture.original.type === 'tile')");
    expect(canvas).toContain('!mapObjectLayerWriteError(tilemap, entry.layer.id)');
    expect(canvas).toContain('mapObjectLayerWriteError(liveMap, gesture.layerId)');
  });
});
