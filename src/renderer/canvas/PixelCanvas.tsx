import { starterLegend, starterTiles } from '../../common/starter-tiles';
import { ToolOptions } from '../components/ToolOptions';
import { useCanvasView } from './use-canvas-view';
import { resolveMapObjectSelection } from '../../common/map-object-selection';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { usePointerState } from './use-pointer-state';
import { useCanvasWheel } from './use-canvas-wheel';
import { useCanvasPan } from './use-canvas-pan';
import { paletteSelectionIndex } from '../../common/palette-selection-index';
import { colorWithRgb, paletteColorWithRgb } from '../../common/palette-color';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../sprite-frame-action';
import { spritePlaybackPositionAt } from '../sprite-playback-clock';
import { useSpriteTimeline } from '../use-sprite-timeline';
import { useRetiredInputFocus } from '../use-retired-input-focus';
import { focusPanelTriggerOnClose } from '../disclosure-focus';
import { resolveReusableStamp, reusableStampChoiceFromValue, reusableStampOptionValue, type ReusableStampChoice } from '../stamp-selection';
import { resolveWritableMapTileLayer } from './map-layer-target';
import { createGridSelectionFilter } from '../../common/grid-selection-filter';
import { pixelSelectionNudgeOffset } from '../shortcuts';
import { assertPixelPreviewWork, mergePixelPreviewPoints, pixelPreviewLineLength } from '../../common/pixel-preview';
import { isMapCanvasTool } from '../map-tool-availability';
import { mapObjectLayerWriteError } from '../map-object-editing';
import { prepareMapObjectKeyboardNudge } from '../map-object-keyboard-nudge';
import { prepareMapObjectKeyboardDelete } from '../map-object-keyboard-delete';
import { isWritableSpriteLayer, spriteCelEditDocumentRevision } from '../../common/sprite-layer-access';
import { pixelLibraryEditDocumentRevision } from '../../common/pixel-library-edit';
import { planSpriteCelExposureLink, planSpriteFrameCelLink, spriteFrameCelLinkBlockReason } from '../../common/sprite-frame-cel-link';
import { planSpriteFrameProperties, type SpriteFrameProperties } from '../../common/sprite-frame-properties';
import { SpriteFramePropertiesDialog } from '../components/SpriteFramePropertiesDialog';
import { captureSpriteFrameRangeTiming, planSpriteFrameRangeTiming, type SpriteFrameRangeTiming, type SpriteFrameRangeTimingDraft } from '../../common/sprite-frame-range-timing';
import { SpriteFrameRangeTimingDialog } from '../components/SpriteFrameRangeTimingDialog';
import { animationTagDraftConflict, planAnimationTagDelete, planAnimationTagEdit } from '../../common/animation-tag-edit';
import {
  pixelFramePaletteOverride,
  decodeTiledGid,
  decodeTilemapChunk,
  encodeTiledGid,
  capturePixelStamp,
  captureBitmapGlyph,
  captureTileStamp,
  bitmapTextCells,
  createBlankBitmapFontGlyph,
  createEmptyBitmapFont,
  createPixelCelReader,
  cycledPaletteIndex,
  deleteBitmapFont,
  deleteBitmapFontGlyph,
  duplicatePixelFrame,
  ellipsePixels,
  editBitmapFontGlyph,
  floodPixelRegion,
  HUMAN_ACTOR,
  isImageCollectionTileset,
  createId,
  mapBitmapFontGlyphSheet,
  nowIso,
  orderedDitherIndex,
  planWangTerrainStroke,
  pixelAnimationFrames,
  pixelAnimationTagSpans,
  pixelCelForFrame,
  pixelCelName,
  pixelRawCelForFrame,
  pixelPerfectStrokePoints,
  placePixelStamp,
  placeTileStamp,
  readPixel,
  readTileAt,
  replacePixelRegion,
  renameBitmapFont,
  resolveTilesetForGid,
  tilesetHasLocalId,
  tilesetTileSourceAssetId,
  stepPaletteByLuminance,
  transformPixelStamp,
  transformTileStamp,
  upsertBitmapFontGlyph,
  wrapPixelPoint,
  wrapPixelPoints,
  type CanvasOperation,
  type MapObject,
  type PixelTilemap,
  type AnimationTag,
  type BitmapGlyphCapture,
  type PixelIndexRun,
  type PixelRegionResult,
  type PixelDocument,
  type PixelSprite,
  type PixelStamp,
  type PixelStampTransform,
  type TileStamp,
  type TilemapChunk,
} from '@aidraw/core';
import { ArrowLeft, ArrowRight, CaseUpper, ChevronLeft, ChevronRight, ClipboardPaste, Copy, Eraser, Eye, FlipHorizontal2, FlipVertical2, Grid3X3, Link2, Move, Palette, Pause, Play, Repeat2, RotateCcw, RotateCw, Scaling, Scissors, SlidersHorizontal, Table2, Trash2, Unlink2 } from 'lucide-react';
import type { HumanLockRequest } from '../../common/contracts';
import { useEditorStore } from '../store';
import { CelExposureGrid } from '../components/CelExposureGrid';
import { BitmapGlyphMapperDialog } from '../components/BitmapGlyphMapperDialog';
import { BitmapGlyphSheetMapperDialog } from '../components/BitmapGlyphSheetMapperDialog';
import {
  BitmapFontLibraryDialog,
  type BitmapFontDeleteRequest,
  type BitmapFontGlyphDeleteRequest,
  type BitmapFontGlyphEditRequest,
  type BitmapFontGlyphCreationRequest,
  type BitmapFontRenameRequest,
} from '../components/BitmapFontLibraryDialog';
import { OnionSkinSettingsPanel } from '../components/OnionSkinSettingsPanel';
import { SpriteSymmetrySettingsPanel } from '../components/SpriteSymmetrySettingsPanel';
import { AnimationTagStrip } from '../components/AnimationTagTimeline';
import { SpriteFrameStrip } from '../components/SpriteFrameStrip';
import {
  animationAdvisoryDirection,
  spritePlaybackStep,
  animationTagMembershipsForFrames,
  animationTagScopeMatches,
  resolveScopedAnimationTagId,
  type ScopedAnimationTagSelection,
} from '../animation-tag-timeline';
import { PlaybackLanes } from '../components/PlaybackLanes';
import { StampLibraryDialog } from '../components/StampLibraryDialog';
import { TileTransformPicker } from '../components/TileTransformPicker';
import { CurrentMapTileControl } from '../components/CurrentMapTileControl';
import { TileVariantSeedControl } from '../components/TileVariantSeedControl';
import { collectReplayMasks, replayPointKey, replayTileLayerKey } from '../replay';
import { EditorDialog, EntryDialog } from '../components/EditorDialog';
import { BitmapTextDialog, type BitmapTextRequest } from '../components/BitmapTextDialog';
import { useBitmapFontChoice } from '../use-bitmap-font-choice';
import { bresenham } from './geometry';
import { clientPointToIsometricTile, clientPointToOrthogonalTile, clientPointToPixel, clientPointToTilemapObjectAnchor } from './pixel-coordinates';
import { pixelSelectionBounds, transformPixelSelection, type PixelSelectionTransform } from '../../common/pixel-selection';
import { MAX_GRID_LASSO_VERTICES, appendGridLassoPoint, captureGridSelection, combineGridSelection, createGridLassoDraft, placeGridClipboard, rasterizeGridLasso, rasterizeGridRectangle, scaleGridSelection, transformGridSelection, type GridLassoDraft } from '../../common/grid-selection';
import { assertTileSelectionClipboardCompatible, createTileSelectionClipboard, type TileSelectionClipboard } from '../../common/tile-selection-clipboard';
import type { PixelSelectionFragment } from '../../common/document-fragment';
import { planPixelSelectionPaste } from '../../common/pixel-selection-clipboard';
import { drawBoundedGridChecker } from '../../common/grid-checker';
import { deleteMapObjectPoint, insertMapObjectPoint, mapObjectAtPoint, mapObjectBounds, moveMapObjectPoint, nearestMapObjectSegment, transformMapObject } from '../../common/map-objects';
import { isometricCellRect, isometricObjectMatrix, isometricProjectionExtent, type IsometricCellRect } from '../../common/isometric-projection';
import { isometricMapTileArtworkEnvelope, isometricTileArtworkIntersects, isometricTileArtworkPlacement, type IsometricTileArtworkPlacement } from '../../common/isometric-tile-artwork';
import { drawMapObjectOverlay, mapObjectIntersectsRasterRegion } from '../../common/map-object-render';
import { tileObjectArtworkContainsPoint, tileObjectArtworkIntersects, tileObjectArtworkPlacement, tileObjectFallbackColor } from '../../common/tile-object-artwork';
import { orthogonalCellRect, orthogonalObjectMatrix, orthogonalProjectionExtent } from '../../common/orthogonal-projection';
import { orthogonalMapTileArtworkEnvelope, orthogonalTileArtworkIntersects, orthogonalTileArtworkPlacement, type OrthogonalTileArtworkPlacement } from '../../common/orthogonal-tile-artwork';
import { TILE_VARIANT_SEED_PROPERTY, chooseTileVariant, nextTileVariantSeed, tileVariantCandidates, tileVariantGroup } from '../../common/tile-variants';
import { isometricTileRenderCells } from '../../common/tile-render-order';
import { coveringRasterViewportRegion, createGridRasterRegionFilter, tilemapChunksIntersectingRegion, tilemapGridLineRange } from '../../common/tilemap-region';
import { onionSkinLayers, type OnionSkinSettings } from '../../common/onion-skin';
import { effectiveSpriteSymmetry, expandSpriteSymmetry, withSpriteSymmetryAxes, withSpriteSymmetryMode } from '../../common/sprite-symmetry';
import { compileTileAnimation, renderedTilesetArtworkSize, resolveRenderedTilesetTileSource, resolveTilesetTileSource, tileAnimationFrameAt, tilesetTileSourceRect } from '../../common/tile-animation';
import { composedVisibleTilemapLayers, tilemapLayerScreenTranslation, type ComposedTilemapLayer } from '../../common/tilemap-layer-composition';
import { cancelPixelGesture, pixelGestureContextMatches, releasePendingPixelLocks, runCurrentPixelLockAction, type PixelGestureContext } from '../../common/pixel-gesture';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../common/pixel-selection-action';
import { parsePixelStampAnchor, planPixelStampPlacement } from '../../common/pixel-stamp-placement';
import { parseTileStampAnchor, planTileStampPlacement } from '../../common/tile-stamp-placement';
import { BoundedResourceCache } from '../../common/bounded-resource-cache';
import { drawPixelSpriteRegion, drawPixelSpriteSampledRegion, pixelSpriteRegionPlan, type DrawPixelSpriteRegionOptions } from '../../common/pixel-sprite-render';
import { constrainTileTransformFlags, tileTransformFlagsAllowed } from '../../common/tile-transform-options';
import { EDITOR_DENSITY } from '../../common/editor-layout';
import { MAX_TILE_OBJECT_COORDINATE, planTileObjectCreation, requireTileObjectPlacementTileset, requireWritableTileObject } from '../../common/tile-object-authoring';
import { mapObjectReplacementOperation } from '../../common/map-object-replacement';
import {
  attachedMapTileAuthoringTilesets,
  imageCollectionAuthoringTileIds,
  mapTileAuthoringPlansMatch,
  planMapTileAuthoringSelection,
  resolveCurrentMapTileDraftValue,
  selectScopedMapTileId,
  selectCurrentMapTileset,
  type CurrentMapTileDraft,
  type CurrentMapTileScope,
  type MapTileAuthoringPlan,
} from '../../common/map-tile-authoring';
import {
  planWangTerrainSelection,
  wangTerrainSelectionPlansMatch,
  type WangTerrainSelectionPlan,
} from '../../common/wang-terrain-authoring';
import { editableSpriteLayer, spriteRegionBitmap, visibleSpriteLayers, type SpriteRegionBitmap } from './pixel-bitmap';
import { AnimationTagRangeFields } from '../components/AnimationTagRangeFields';
import { CollectionTileChoice } from '../components/CollectionTileChoice';
import { animationTagRangeView, createAnimationTagRangeDraft, resolveAnimationTagRange, type AnimationTagRangeDraft } from '../animation-tag-range';

interface PixelPoint { x: number; y: number }
interface PixelView { scale: number; offsetX: number; offsetY: number; logicalWidth: number; logicalHeight: number }
interface TagDraft { id?: string; name: string; fromFrameId: string; toFrameId: string; direction: 'forward' | 'reverse' | 'ping-pong'; color: string }
interface ScopedTagDraft { documentId: string; activeAssetId: string; spriteId: string; session: object; busy?: boolean; creationId?: string; original?: AnimationTag; draft: TagDraft; range?: AnimationTagRangeDraft; rangeResetUsed?: boolean }
interface MapObjectGesture { layerId: string; objectId: string; mode: 'move' | 'resize' | 'point'; pointIndex?: number; start: PixelPoint; current: PixelPoint; original: MapObject; lockPromise: Promise<{ acquired: boolean; lockId?: string }> }
interface SelectionScaleOpening { id: string; action: PixelSelectionAction; pending?: boolean }
interface StampPlacementOpening {
  id: string; action: PixelSelectionAction; stamp: PixelStamp; size: { width: number; height: number }; colors: string[];
  wrap: boolean; symmetry: ReturnType<typeof effectiveSpriteSymmetry>; builtIn: boolean; paletteIndex: number;
  choiceIntent: number; configurationEpoch: number; ownsAction(): boolean; retired: boolean; pending: boolean; unsubscribe?: () => void;
}
interface TileStampPlacementOpening {
  id: string; action: PixelSelectionAction; stamp: TileStamp; map: { width: number; height: number; infinite: boolean; orientation: 'orthogonal' | 'isometric' };
  layerId: string; layerRevision: number; choiceIntent: number; ownsAction(): boolean; retired: boolean; pending: boolean;
}
interface BrushPlacementOpening {
  id: string; action: PixelSelectionAction; stencil: PixelPoint[]; diameter: number; tool: 'pencil' | 'eraser' | 'line' | 'rectangle' | 'ellipse'; paletteIndex: number;
  size: { width: number; height: number }; colors: string[]; wrap: boolean; symmetry: ReturnType<typeof effectiveSpriteSymmetry>;
  configurationEpoch: number; ownsAction(): boolean; retired: boolean; pending: boolean; unsubscribe?: () => void;
}
interface RectangleSelectionOpening {
  id: string; action: PixelSelectionAction; size: { width: number; height: number }; kind: 'pixel' | 'tile'; infinite?: boolean; layerId?: string; layerRevision?: number; ownsAction(): boolean; retired: boolean; pending: boolean;
  cached?: { value: string; points: PixelPoint[] };
  lasso?: boolean; lassoVertices?: PixelPoint[];
  wand?: { read: ReturnType<typeof compositePixelReader>; wrap: boolean; configurationEpoch: number; preview?: { seed: PixelPoint; sourceIndex: number; runs: Extract<PixelRegionResult, { ok: true }>['runs'] } };
}
interface PixelSampleOpening {
  id: string; action: PixelSelectionAction; size: { width: number; height: number }; read(x: number, y: number): number;
  colors: string[]; paletteLength: number; wrap: boolean; configurationEpoch: number; ownsAction(): boolean; retired: boolean; pending: boolean;
}
interface RegionPlacementOpening {
  id: string; action: PixelSelectionAction; tool: 'fill' | 'replace'; paletteIndex: number; colors: string[];
  size: { width: number; height: number }; read(x: number, y: number): number; celId: string; celRevision: number;
  wrap: boolean; configurationEpoch: number; ownsAction(): boolean; retired: boolean; pending: boolean; unsubscribe?: () => void;
  cached?: { value: string; plan: { seed: PixelPoint; sourceIndex: number; cellCount: number; runs: Array<{ x: number; y: number; length: number; index: number }>; bounds: { x: number; y: number; width: number; height: number } } };
}
interface CurrentTilePlacementOpening extends TileStampPlacementOpening {
  plan?: MapTileAuthoringPlan; erase: boolean; shape?: 'line' | 'rectangle' | 'ellipse'; configurationEpoch: number; unsubscribe?: () => void;
  cachedShape?: { value: string; changes: Array<{ x: number; y: number; gid: number }> };
}
interface TileObjectPlacementOpening {
  id: string; action: PixelSelectionAction; request: Parameters<typeof planTileObjectCreation>[1]; plan: ReturnType<typeof planTileObjectCreation>;
  tilesetName: string; tilesetRevision: number; choice: string; transformEpoch: number; pixelIndex: number;
  ownsAction(): boolean; retired: boolean; pending: boolean; unsubscribe?: () => void;
}
interface TerrainPlacementOpening {
  id: string; action: PixelSelectionAction; document: PixelDocument; map: PixelTilemap; terrain: WangTerrainSelectionPlan; layerId: string; layerRevision: number;
  erase: boolean; choice: string; ownsAction(): boolean; retired: boolean; pending: boolean;
  cached?: { key: string; anchor: PixelPoint; changes: Array<{ x: number; y: number; gid: number }>; targetChangeCount: number; repairChangeCount: number };
}
interface CanvasCoordinateNavigationPose {
  documentId: string; activeAssetId: string; source: PixelSprite | PixelTilemap;
  geometryKey: string; logical: { width: number; height: number }; scale: number; zoom: number;
}
interface CanvasCoordinateNavigationOpening {
  id: string; documentId: string; activeAssetId: string; sourceId: string; sourceType: 'sprite' | 'tilemap';
  ownsAction(): boolean; setPan(next: PixelPoint): void; retired: boolean;
}
function canvasCoordinateGeometryKey(source: PixelSprite | PixelTilemap): string {
  return JSON.stringify(source.type === 'sprite' ? [source.type, source.width, source.height]
    : [source.type, source.width, source.height, source.tileWidth, source.tileHeight, source.orientation, source.infinite]);
}
type SelectionCombination = 'replace' | 'add' | 'subtract' | 'intersect';
type PixelSelectionCommand = 'copy' | 'cut' | 'paste' | 'delete' | 'clear' | 'select-all';
let localSelectionClipboard: TileSelectionClipboard | undefined;
const MIN_TILE_ANIMATION_TICK_MS = 16;
const MAX_BROWSER_TIMEOUT_MS = 2_147_483_647;
const MAX_MAP_TILE_SOURCE_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_MAP_TILE_SOURCE_CACHE_ENTRIES = 1_024;

function parseIntegerScale(value: string): { x: number; y: number } | undefined {
  const match = value.trim().match(/^(\d+)(?:\s*(?:x|×|,)\s*(\d+))?$/i); if (!match) return undefined;
  const x = Number(match[1]); const y = Number(match[2] ?? match[1]);
  return Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x <= 64 && y >= 1 && y <= 64 ? { x, y } : undefined;
}

function previewMapObject(gesture: MapObjectGesture): MapObject {
  const delta = { x: gesture.current.x - gesture.start.x, y: gesture.current.y - gesture.start.y };
  if (gesture.mode !== 'point') return transformMapObject(gesture.original, gesture.mode, delta);
  if (gesture.original.type === 'tile') throw new Error('Tile objects do not expose polygon-point editing.');
  return moveMapObjectPoint(gesture.original, gesture.pointIndex ?? -1, delta);
}

function parseTileObjectCoordinates(value: string): PixelPoint | undefined {
  if (value.length > 96) return undefined;
  const match = value.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
  if (!match) return undefined;
  const x = Number(match[1]), y = Number(match[2]);
  return [x, y].every(n => Number.isFinite(n) && Math.abs(n) <= MAX_TILE_OBJECT_COORDINATE) ? { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y } : undefined;
}

const celFor = pixelCelForFrame;

function safeDecodeTilemapChunk(value: unknown): Uint32Array | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const chunk = value as TilemapChunk;
  if (![chunk.x, chunk.y, chunk.width, chunk.height].every(Number.isFinite) || chunk.width !== 32 || chunk.height !== 32 || typeof chunk.data !== 'string') return undefined;
  try {
    const decoded = decodeTilemapChunk(chunk);
    return decoded.length === chunk.width * chunk.height ? decoded : undefined;
  } catch {
    return undefined;
  }
}

function pixelAt(sprite: PixelSprite, frameId: string, x: number, y: number): number {
  for (const { layer } of [...visibleSpriteLayers(sprite)].reverse()) {
    if (layer.type !== 'pixel') continue;
    const cel = celFor(sprite, layer.id, frameId);
    if (!cel) continue;
    const value = readPixel(cel, x, y);
    if (value !== 0) return value;
  }
  return 0;
}

function compositePixelReader(sprite: PixelSprite, frameId: string): (x: number, y: number) => number {
  const readers = [...visibleSpriteLayers(sprite)].reverse().flatMap(({ layer }) => {
    if (layer.type !== 'pixel') return [];
    const cel = celFor(sprite, layer.id, frameId);
    return cel ? [createPixelCelReader(cel)] : [];
  });
  return (x, y) => {
    for (const read of readers) {
      const value = read(x, y);
      if (value !== 0) return value;
    }
    return 0;
  };
}

function pixelRegionPoints(runs: Array<{ x: number; y: number; length: number }>): PixelPoint[] {
  return runs.flatMap((run) => Array.from({ length: run.length }, (_, offset) => ({ x: run.x + offset, y: run.y })));
}

function pixelToolLimitMessage(action: string, result: Extract<PixelRegionResult, { ok: false }>): string {
  const limit = result.limit === 1_000_000 ? 'one million' : result.limit.toLocaleString('en-US');
  return `${action} is limited to ${limit} ${result.reason === 'cells' ? 'cells' : 'row runs'}; nothing was changed.`;
}

function traceIsometricCell(context: CanvasRenderingContext2D, rect: IsometricCellRect): void {
  context.beginPath();
  context.moveTo(rect.x + rect.width / 2, rect.y);
  context.lineTo(rect.x + rect.width, rect.y + rect.height / 2);
  context.lineTo(rect.x + rect.width / 2, rect.y + rect.height);
  context.lineTo(rect.x, rect.y + rect.height / 2);
  context.closePath();
}

function uniqueChanges(points: PixelPoint[], index: number): Array<{ x: number; y: number; index: number }> {
  const changes = new Map<string, { x: number; y: number; index: number }>();
  for (const point of points) changes.set(`${point.x},${point.y}`, { ...point, index });
  return [...changes.values()];
}

function brushPoints(center: PixelPoint, size: number): PixelPoint[] {
  const diameter = Math.max(1, Math.round(size));
  const start = -Math.floor((diameter - 1) / 2);
  const end = Math.ceil((diameter - 1) / 2);
  const points: PixelPoint[] = [];
  for (let y = start; y <= end; y += 1) for (let x = start; x <= end; x += 1) {
    if (diameter <= 2 || x * x + y * y <= (diameter / 2 + 0.25) ** 2) points.push({ x: center.x + x, y: center.y + y });
  }
  return points;
}

function rectangleOutline(start: PixelPoint, end: PixelPoint): PixelPoint[] {
  return [
    ...bresenham(start.x, start.y, end.x, start.y), ...bresenham(end.x, start.y, end.x, end.y),
    ...bresenham(end.x, end.y, start.x, end.y), ...bresenham(start.x, end.y, start.x, start.y),
  ];
}

function parsePixelShapeCoordinates(value: string): { start: PixelPoint; end: PixelPoint } | undefined {
  const pairs = value.split(';'); if (pairs.length !== 2) return undefined;
  const start = parsePixelStampAnchor(pairs[0]), end = parsePixelStampAnchor(pairs[1]);
  return start && end ? { start, end } : undefined;
}

function frameChanges(tool: string, start: PixelPoint, end: PixelPoint): PixelPoint[] {
  if (tool === 'line') return bresenham(start.x, start.y, end.x, end.y);
  if (tool === 'rectangle') return rectangleOutline(start, end);
  if (tool === 'ellipse') return ellipsePixels(start.x, start.y, end.x, end.y);
  return [];
}

export function PixelCanvas({ document }: { document: PixelDocument }) {
  const filterSelectedPoints = useMemo(createGridSelectionFilter, []);
  const selectionNudgePendingRef = useRef<object | undefined>(undefined);
  const asset = document.pixelAssets[document.activeAssetId];
  const tileset = asset?.type === 'tileset' ? asset : undefined;
  const tilesetPreviewSourceId = tileset?.spriteAssetId;
  const sourceAsset = tilesetPreviewSourceId ? document.pixelAssets[tilesetPreviewSourceId] : undefined;
  const sprite = asset?.type === 'sprite' ? asset : sourceAsset?.type === 'sprite' ? sourceAsset : undefined;
  const tilemap = asset?.type === 'tilemap' ? asset : undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [pan, setPan] = useCanvasPan(JSON.stringify([document.id, document.activeAssetId, sprite?.id]));
  const [start, setStart, startRef] = usePointerState<PixelPoint | undefined>(undefined);
  const [cursor, setCursor, cursorRef] = usePointerState<PixelPoint | undefined>(undefined);
  const [preview, setPreview, previewRef] = usePointerState<PixelPoint[]>([]);
  const [bulkPreview, setBulkPreview, bulkPreviewRef] = usePointerState<PixelIndexRun[]>([]);
  const [selection, setSelection, selectionRef] = usePointerState<PixelPoint[]>([]);
  const [selectionOffset, setSelectionOffset, selectionOffsetRef] = usePointerState<PixelPoint | undefined>(undefined);
  const [lassoPath, setLassoPath] = useState<PixelPoint[]>([]);
  const lassoDraftRef = useRef<GridLassoDraft | undefined>(undefined);
  const selectionCombination = useRef<SelectionCombination>('replace');
  const [selectionScaleOpen, setSelectionScaleOpen, selectionScaleOpeningRef] = usePointerState<SelectionScaleOpening | undefined>(undefined);
  const [glyphMapperOpen, setGlyphMapperOpen] = useState<string>();
  const [glyphSheetMapperOpen, setGlyphSheetMapperOpen] = useState<string>();
  const [fontLibraryOpen, updateFontLibraryOpen, fontLibraryOpeningRef] = usePointerState<string | undefined>(undefined);
  const { selectedFontId: selectedBitmapFontId, selectFont: setBitmapFontId, openingChanged: fontLibraryOpeningChanged, beginCreation: beginBitmapFontCreation } = useBitmapFontChoice(document.id, document.bitmapFonts, fontLibraryOpeningRef);
  const setFontLibraryOpen = useCallback((opening: string | undefined) => {
    fontLibraryOpeningChanged(opening); updateFontLibraryOpen(opening);
  }, [fontLibraryOpeningChanged, updateFontLibraryOpen]);
  const [rectangleSelectionOpen, setRectangleSelectionOpen, rectangleSelectionOpeningRef] = usePointerState<RectangleSelectionOpening | undefined>(undefined);
  const rectangleSelectionButtonRef = useRef<HTMLButtonElement | null>(null);
  const rectangleSelectionSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const rectangleSelectionSourceLease = {};
  const bindRectangleSelectionSource = (source: HTMLButtonElement | null) => {
    if (source) { rectangleSelectionSourceRef.current = { source, lease: rectangleSelectionSourceLease }; rectangleSelectionButtonRef.current = source; }
    else if (rectangleSelectionSourceRef.current?.lease === rectangleSelectionSourceLease) { rectangleSelectionSourceRef.current = undefined; rectangleSelectionButtonRef.current = null; }
  };
  const [pixelSampleOpen, setPixelSampleOpen, pixelSampleOpeningRef] = usePointerState<PixelSampleOpening | undefined>(undefined);
  const pixelSampleButtonRef = useRef<HTMLButtonElement | null>(null);
  const pixelSampleSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const pixelSampleSourceLease = {};
  const bindPixelSampleSource = (source: HTMLButtonElement | null) => {
    if (source) { pixelSampleSourceRef.current = { source, lease: pixelSampleSourceLease }; pixelSampleButtonRef.current = source; }
    else if (pixelSampleSourceRef.current?.lease === pixelSampleSourceLease) { pixelSampleSourceRef.current = undefined; pixelSampleButtonRef.current = null; }
  };
  const [regionPlacementOpen, setRegionPlacementOpen, regionPlacementOpeningRef] = usePointerState<RegionPlacementOpening | undefined>(undefined);
  const regionPlacementButtonRef = useRef<HTMLButtonElement | null>(null);
  const regionPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const regionPlacementSourceLease = {};
  const bindRegionPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { regionPlacementSourceRef.current = { source, lease: regionPlacementSourceLease }; regionPlacementButtonRef.current = source; }
    else if (regionPlacementSourceRef.current?.lease === regionPlacementSourceLease) { regionPlacementSourceRef.current = undefined; regionPlacementButtonRef.current = null; }
  };
  useEffect(() => () => { regionPlacementOpeningRef.current?.unsubscribe?.(); }, [regionPlacementOpeningRef]);
  const [brushPlacementOpen, setBrushPlacementOpen, brushPlacementOpeningRef] = usePointerState<BrushPlacementOpening | undefined>(undefined);
  const brushPlacementButtonRef = useRef<HTMLButtonElement | null>(null);
  const brushPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const brushPlacementSourceLease = {};
  const bindBrushPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { brushPlacementSourceRef.current = { source, lease: brushPlacementSourceLease }; brushPlacementButtonRef.current = source; }
    else if (brushPlacementSourceRef.current?.lease === brushPlacementSourceLease) { brushPlacementSourceRef.current = undefined; brushPlacementButtonRef.current = null; }
  };
  useEffect(() => () => { brushPlacementOpeningRef.current?.unsubscribe?.(); }, [brushPlacementOpeningRef]);
  const [clipboardAvailable, setClipboardAvailable] = useState(Boolean(localSelectionClipboard));
  const clipboardAvailabilityEpochRef = useRef(0);
  const [mapObjectGesture, setMapObjectGesture, mapObjectGestureRef] = usePointerState<MapObjectGesture | undefined>(undefined);
  const [stampPreview, setStampPreview, stampPreviewRef] = usePointerState<Array<PixelPoint & { index: number }>>([]);
  const stampChoiceIntent = useRef(0);
  const reusableStampChoiceSourcesRef = useRef<Partial<Record<'pixel' | 'tile', { source: HTMLSelectElement; lease: object }>>>({});
  const reusableStampChoiceLease = {};
  const bindReusableStampChoice = (key: 'pixel' | 'tile') => (source: HTMLSelectElement | null) => { if (source) reusableStampChoiceSourcesRef.current[key] = { source, lease: reusableStampChoiceLease }; else if (reusableStampChoiceSourcesRef.current[key]?.lease === reusableStampChoiceLease) reusableStampChoiceSourcesRef.current[key] = undefined; };
  const ownsReusableStampChoice = (key: 'pixel' | 'tile', source: HTMLSelectElement) => source.isConnected && reusableStampChoiceSourcesRef.current[key]?.source === source && reusableStampChoiceSourcesRef.current[key]?.lease === reusableStampChoiceLease;
  const [stampChoice, updateStampChoice] = useState<ReusableStampChoice>();
  const setStampChoice = (choice: ReusableStampChoice) => { stampChoiceIntent.current += 1; updateStampChoice(choice); };
  const setActiveStampId = (id: string | undefined) => setStampChoice(id === undefined ? undefined : { kind: 'saved', id });
  const [stampCaptureOpen, setStampCaptureOpen, stampCaptureOpeningRef] = usePointerState<string | undefined>(undefined);
  const [stampLibraryOpen, setStampLibraryOpen, stampLibraryOpeningRef] = usePointerState<string | undefined>(undefined);
  const stampLibraryImportPendingRef = useRef<string | undefined>(undefined);
  const [stampPlacementOpen, setStampPlacementOpen, stampPlacementOpeningRef] = usePointerState<StampPlacementOpening | undefined>(undefined);
  const stampPlacementButtonRef = useRef<HTMLButtonElement | null>(null);
  const stampPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const stampPlacementSourceLease = {};
  const bindStampPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { stampPlacementSourceRef.current = { source, lease: stampPlacementSourceLease }; stampPlacementButtonRef.current = source; }
    else if (stampPlacementSourceRef.current?.lease === stampPlacementSourceLease) { stampPlacementSourceRef.current = undefined; stampPlacementButtonRef.current = null; }
  };
  useEffect(() => () => { stampPlacementOpeningRef.current?.unsubscribe?.(); }, [stampPlacementOpeningRef]);
  const [tileStampPreview, setTileStampPreview, tileStampPreviewRef] = usePointerState<Array<PixelPoint & { gid: number }>>([]);
  const [tileStampPlacementOpen, setTileStampPlacementOpen, tileStampPlacementOpeningRef] = usePointerState<TileStampPlacementOpening | undefined>(undefined);
  const tileStampPlacementButtonRef = useRef<HTMLButtonElement | null>(null);
  const tileStampPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const tileStampPlacementSourceLease = {};
  const bindTileStampPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { tileStampPlacementSourceRef.current = { source, lease: tileStampPlacementSourceLease }; tileStampPlacementButtonRef.current = source; }
    else if (tileStampPlacementSourceRef.current?.lease === tileStampPlacementSourceLease) { tileStampPlacementSourceRef.current = undefined; tileStampPlacementButtonRef.current = null; }
  };
  const [currentTilePlacementOpen, setCurrentTilePlacementOpen, currentTilePlacementOpeningRef] = usePointerState<CurrentTilePlacementOpening | undefined>(undefined);
  const currentTilePlacementButtonRef = useRef<HTMLButtonElement | null>(null);
  const currentTilePlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const currentTilePlacementSourceLease = {};
  const bindCurrentTilePlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { currentTilePlacementSourceRef.current = { source, lease: currentTilePlacementSourceLease }; currentTilePlacementButtonRef.current = source; }
    else if (currentTilePlacementSourceRef.current?.lease === currentTilePlacementSourceLease) { currentTilePlacementSourceRef.current = undefined; currentTilePlacementButtonRef.current = null; }
  };
  useEffect(() => () => { currentTilePlacementOpeningRef.current?.unsubscribe?.(); }, [currentTilePlacementOpeningRef]);
  const currentTilePlacementConfigurationEpochRef = useRef(0);
  const [tileObjectPlacementOpen, setTileObjectPlacementOpen, tileObjectPlacementOpeningRef] = usePointerState<TileObjectPlacementOpening | undefined>(undefined);
  const tileObjectPlacementButtonRef = useRef<HTMLButtonElement | null>(null);
  const tileObjectPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const tileObjectPlacementSourceLease = {};
  const bindTileObjectPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { tileObjectPlacementSourceRef.current = { source, lease: tileObjectPlacementSourceLease }; tileObjectPlacementButtonRef.current = source; }
    else if (tileObjectPlacementSourceRef.current?.lease === tileObjectPlacementSourceLease) { tileObjectPlacementSourceRef.current = undefined; tileObjectPlacementButtonRef.current = null; }
  };
  useEffect(() => () => { const opening = tileObjectPlacementOpeningRef.current; if (opening) { opening.retired = true; opening.unsubscribe?.(); } }, [tileObjectPlacementOpeningRef]);
  const [terrainPlacementOpen, setTerrainPlacementOpen, terrainPlacementOpeningRef] = usePointerState<TerrainPlacementOpening | undefined>(undefined);
  const terrainPlacementButtonRef = useRef<HTMLButtonElement | null>(null);
  const terrainPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const terrainPlacementSourceLease = {};
  const bindTerrainPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { terrainPlacementSourceRef.current = { source, lease: terrainPlacementSourceLease }; terrainPlacementButtonRef.current = source; }
    else if (terrainPlacementSourceRef.current?.lease === terrainPlacementSourceLease) { terrainPlacementSourceRef.current = undefined; terrainPlacementButtonRef.current = null; }
  };
  useEffect(() => () => { const opening = terrainPlacementOpeningRef.current; if (opening) opening.retired = true; }, [terrainPlacementOpeningRef]);
  const canvasCenterSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const canvasCenterSourceLease = {};
  const bindCanvasCenterSource = (source: HTMLButtonElement | null) => {
    if (source) canvasCenterSourceRef.current = { source, lease: canvasCenterSourceLease };
    else if (canvasCenterSourceRef.current?.lease === canvasCenterSourceLease) canvasCenterSourceRef.current = undefined;
  };
  const centerCanvas = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || canvasCenterSourceRef.current?.source !== source || canvasCenterSourceRef.current?.lease !== canvasCenterSourceLease
      || !mountedRef.current || !frameActions.isCurrent() || tool !== 'hand') return;
    const state = useEditorStore.getState(), current = state.snapshot?.activeDocument;
    if (state.selectedTool !== 'hand' || current?.kind !== 'pixel' || current.id !== document.id || current.activeAssetId !== document.activeAssetId) return;
    setPan({ x: 0, y: 0 });
  };
  const [coordinateNavigationOpen, setCoordinateNavigationOpen, coordinateNavigationOpeningRef] = usePointerState<CanvasCoordinateNavigationOpening | undefined>(undefined);
  const coordinateNavigationButtonRef = useRef<HTMLButtonElement | null>(null);
  const coordinateNavigationSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const coordinateNavigationSourceLease = {};
  const coordinateNavigationPoseRef = useRef<CanvasCoordinateNavigationPose | undefined>(undefined);
  const bindCoordinateNavigationSource = (source: HTMLButtonElement | null) => {
    if (source) { coordinateNavigationSourceRef.current = { source, lease: coordinateNavigationSourceLease }; coordinateNavigationButtonRef.current = source; }
    else if (coordinateNavigationSourceRef.current?.lease === coordinateNavigationSourceLease) { coordinateNavigationSourceRef.current = undefined; coordinateNavigationButtonRef.current = null; }
  };
  useEffect(() => () => { const opening = coordinateNavigationOpeningRef.current; if (opening) opening.retired = true; }, [coordinateNavigationOpeningRef]);
  const [tileStampChoice, updateTileStampChoice] = useState<ReusableStampChoice>();
  const setTileStampChoice = (choice: ReusableStampChoice) => { stampChoiceIntent.current += 1; updateTileStampChoice(choice); };
  const setActiveTileStampId = (id: string | undefined) => setTileStampChoice(id === undefined ? undefined : { kind: 'saved', id });
  const [, setLockPromise, lockPromiseRef] = usePointerState<Promise<{ acquired: boolean; lockId?: string }> | undefined>(undefined);
  const panGestureRef = useRef<{ clientX: number; clientY: number; origin: PixelPoint; pointerId: number; source: HTMLCanvasElement; owner: typeof setPan } | undefined>(undefined);
  const gestureEpochRef = useRef(0);
  const gestureContextRef = useRef<PixelGestureContext | undefined>(undefined);
  const mountedRef = useRef(true);
  const { frameId, playing, playDirection, playbackIntent, readPlaying, readFrameId, propertiesDraft, update: updateTimeline } = useSpriteTimeline(JSON.stringify([document.id, document.activeAssetId, sprite?.id]), sprite?.frameIds ?? []);
  const setFrameId = useCallback((frameId: string | undefined) => updateTimeline({ frameId }), [updateTimeline]);
  const setPlaying = (playing: boolean) => updateTimeline({ playing });
  const setPlayDirection = useCallback((playDirection: 1 | -1) => updateTimeline({ playDirection }), [updateTimeline]);
  const [tileAnimationTimeMs, setTileAnimationTimeMs] = useState(0);
  const tileAnimationClockRef = useRef<{ scope: string; epoch: number } | undefined>(undefined);
  const framePlaybackTimer = useRef<number | undefined>(undefined);
  const framePlaybackClock = useRef<{ readPlaying: typeof readPlaying; setFrameId: typeof setFrameId; intent: object; frameId?: string; playDirection: 1 | -1; nextFrameId: string; delayMs: number; nextPlayDirection?: 1 | -1; deadline: number } | undefined>(undefined);
  const [pingPong, setPingPong] = useState(false);
  const [onionSettingsOpen, setOnionSettingsOpen] = useState(false);
  const [symmetrySettingsOpen, setSymmetrySettingsOpen] = useState(false);
  const onionSettingsToggleRef = useRef<HTMLButtonElement>(null);
  const symmetrySettingsToggleRef = useRef<HTMLButtonElement>(null);
  const closeOnionSettings = (source?: HTMLElement) => { setOnionSettingsOpen(false); focusPanelTriggerOnClose(source, onionSettingsToggleRef.current); };
  const closeSymmetrySettings = (source?: HTMLElement) => { setSymmetrySettingsOpen(false); focusPanelTriggerOnClose(source, symmetrySettingsToggleRef.current); };
  const stampPlacementConfigurationEpochRef = useRef(0);
  const [wrapEditing, updateWrapEditing, wrapEditingRef] = usePointerState(false);
  const setWrapEditing = (value: boolean | ((previous: boolean) => boolean)) => {
    const next = typeof value === 'function' ? value(wrapEditingRef.current) : value;
    if (next !== wrapEditingRef.current) stampPlacementConfigurationEpochRef.current += 1;
    updateWrapEditing(next);
  };
  const [paletteTransport, setPaletteTransport, paletteTransportRef] = usePointerState({ playing: false });
  const paletteCycling = paletteTransport.playing;
  const paletteCycleTimer = useRef<number | undefined>(undefined);
  const [paletteOffset, setPaletteOffset] = useState(0);
  const [activePaletteCycleId, setActivePaletteCycleId] = useState<string>();
  const [terrainSetId, setTerrainSetId] = useState<string>();
  const [terrainColorId, setTerrainColorId] = useState<number>();
  const [terrainErase, setTerrainErase] = useState(false);
  const [terrainTilesetChoice, setTerrainTilesetChoice] = useState<CurrentMapTileScope>();
  const terrainPlacementChoice = JSON.stringify([terrainTilesetChoice, terrainSetId, terrainColorId, terrainErase]);
  useLayoutEffect(() => {
    const opening = terrainPlacementOpeningRef.current;
    if (opening && opening.choice !== terrainPlacementChoice) opening.retired = true;
  }, [terrainPlacementChoice, terrainPlacementOpeningRef]);
  const terrainChoiceSourcesRef = useRef<Partial<Record<'tileset' | 'set' | 'color', { source: HTMLSelectElement; lease: object }>>>({});
  const terrainChoiceLease = {};
  const bindTerrainChoice = (key: 'tileset' | 'set' | 'color') => (source: HTMLSelectElement | null) => { if (source) terrainChoiceSourcesRef.current[key] = { source, lease: terrainChoiceLease }; else if (terrainChoiceSourcesRef.current[key]?.lease === terrainChoiceLease) terrainChoiceSourcesRef.current[key] = undefined; };
  const ownsTerrainChoice = (key: 'tileset' | 'set' | 'color', source: HTMLSelectElement) => source.isConnected && terrainChoiceSourcesRef.current[key]?.source === source && terrainChoiceSourcesRef.current[key]?.lease === terrainChoiceLease;
  const [tileTransforms, updateTileTransforms, tileTransformsRef] = usePointerState({ hFlip: false, vFlip: false, diagonal: false });
  const setTileTransforms = (value: typeof tileTransforms | ((previous: typeof tileTransforms) => typeof tileTransforms)) => {
    const previous = tileTransformsRef.current; const next = typeof value === 'function' ? value(previous) : value;
    if (next.hFlip !== previous.hFlip || next.vFlip !== previous.vFlip || next.diagonal !== previous.diagonal) currentTilePlacementConfigurationEpochRef.current += 1;
    updateTileTransforms(next);
  };
  const [tileTransformPickerOpen, setTileTransformPickerOpen] = useState(false);
  const tileTransformToggleRef = useRef<HTMLButtonElement>(null);
  const closeTileTransformPicker = (source?: HTMLElement) => { setTileTransformPickerOpen(false); focusPanelTriggerOnClose(source, tileTransformToggleRef.current); };
  const [currentMapTileChoice, updateCurrentMapTileChoice, currentMapTileChoiceRef] = usePointerState<CurrentMapTileScope | undefined>(undefined);
  const setCurrentMapTileChoice = (value: CurrentMapTileScope | undefined | ((previous: CurrentMapTileScope | undefined) => CurrentMapTileScope | undefined)) => {
    const previous = currentMapTileChoiceRef.current; const next = typeof value === 'function' ? value(previous) : value;
    if (next?.documentId !== previous?.documentId || next?.mapId !== previous?.mapId || next?.tilesetId !== previous?.tilesetId) currentTilePlacementConfigurationEpochRef.current += 1;
    updateCurrentMapTileChoice(next);
  };
  const [currentMapTileDraft, updateCurrentMapTileDraft, currentMapTileDraftRef] = usePointerState<CurrentMapTileDraft | undefined>(undefined);
  const setCurrentMapTileDraft = (value: CurrentMapTileDraft | undefined | ((previous: CurrentMapTileDraft | undefined) => CurrentMapTileDraft | undefined)) => {
    const previous = currentMapTileDraftRef.current; const next = typeof value === 'function' ? value(previous) : value;
    if (next?.documentId !== previous?.documentId || next?.mapId !== previous?.mapId || next?.tilesetId !== previous?.tilesetId || next?.value !== previous?.value) currentTilePlacementConfigurationEpochRef.current += 1;
    updateCurrentMapTileDraft(next);
  };
  const mapTileGesturePlanRef = useRef<MapTileAuthoringPlan | undefined>(undefined);
  const wangTerrainGesturePlanRef = useRef<WangTerrainSelectionPlan | undefined>(undefined);
  const [tileObjectTilesetChoice, setTileObjectTilesetChoice] = useState<CurrentMapTileScope>();
  const [tileObjectTileDraft, setTileObjectTileDraft] = useState<CurrentMapTileDraft>();
  const tileObjectPlacementChoice = JSON.stringify([tileObjectTilesetChoice, tileObjectTileDraft]);
  useLayoutEffect(() => {
    const opening = tileObjectPlacementOpeningRef.current;
    if (opening && opening.choice !== tileObjectPlacementChoice) opening.retired = true;
  }, [tileObjectPlacementChoice, tileObjectPlacementOpeningRef]);
  const tileObjectChoiceSourcesRef = useRef<Partial<Record<'tileset' | 'tile-id', { source: HTMLSelectElement | HTMLInputElement; lease: object }>>>({});
  const tileObjectChoiceLease = {};
  const bindTileObjectChoice = (key: 'tileset' | 'tile-id') => (source: HTMLSelectElement | HTMLInputElement | null) => {
    if (source) { tileObjectChoiceSourcesRef.current[key] = { source, lease: tileObjectChoiceLease }; if (key === 'tileset') registerTileTransformFallback(source as HTMLSelectElement); }
    else if (tileObjectChoiceSourcesRef.current[key]?.lease === tileObjectChoiceLease) { tileObjectChoiceSourcesRef.current[key] = undefined; if (key === 'tileset') registerTileTransformFallback(null); }
  };
  const ownsTileObjectChoice = (key: 'tileset' | 'tile-id', source: HTMLSelectElement | HTMLInputElement) => source.isConnected && tileObjectChoiceSourcesRef.current[key]?.source === source && tileObjectChoiceSourcesRef.current[key]?.lease === tileObjectChoiceLease;
  const [bitmapTextPoint, setBitmapTextPoint, bitmapTextPointRef] = usePointerState<PixelPoint | undefined>(undefined);
  const bitmapTextButtonRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const bitmapTextButtonLease = {};
  const bindBitmapTextButton = (source: HTMLButtonElement | null) => {
    if (source) bitmapTextButtonRef.current = { source, lease: bitmapTextButtonLease };
    else if (bitmapTextButtonRef.current?.lease === bitmapTextButtonLease) bitmapTextButtonRef.current = undefined;
  };
  const [exposureGridOpen, setExposureGridOpen] = useState(false);
  const exposureGridToggleRef = useRef<HTMLButtonElement>(null);
  const closeExposureGrid = (source?: HTMLElement) => {
    setExposureGridOpen(false);
    focusPanelTriggerOnClose(source, exposureGridToggleRef.current);
  };
  const addAnimationTagRef = useRef<HTMLButtonElement>(null);
  const addFrameRef = useRef<HTMLButtonElement>(null);
  const framePaletteButtonRef = useRef<HTMLButtonElement>(null);
  const framePaletteColorRef = useRef<HTMLInputElement>(null);
  const framePaletteColorFocus = useRetiredInputFocus(JSON.stringify([document.id, sprite?.id]), framePaletteButtonRef);
  const [tagDraftState, setTagDraftState, tagDraftStateRef] = usePointerState<ScopedTagDraft | undefined>(undefined);
  const tagColorSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const tagColorLease = {};
  const tagNameSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const tagDirectionSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const tagMetadataLease = {};
  const tagSubmissions = useRef(new WeakSet<object>());
  const [selectedTagSelection, setSelectedTagSelection] = useState<ScopedAnimationTagSelection>();
  const setCanvasViewport = useEditorStore((state) => state.setCanvasViewport);
  const setCanvasAnimation = useEditorStore((state) => state.setCanvasAnimation);
  const onionSettings = useEditorStore((state) => state.onionSkinPreferences);
  const setOnionSkinPreferences = useEditorStore((state) => state.setOnionSkinPreferences);
  const updateOnionSkinSettings = (settings: Partial<OnionSkinSettings>) => {
    if (readPlaying() === undefined) return;
    setOnionSkinPreferences({ ...useEditorStore.getState().onionSkinPreferences, ...settings });
  };
  const toggleOnionSkin = (event?: ReactMouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (readPlaying() === undefined) return;
    const current = useEditorStore.getState().onionSkinPreferences;
    setOnionSkinPreferences({ ...current, enabled: !current.enabled });
  };
  const symmetryPreferences = useEditorStore((state) => state.symmetryPreferences);
  const onionSkin = onionSettings.enabled;
  const symmetry = useMemo(() => sprite
    ? effectiveSpriteSymmetry(symmetryPreferences, { documentId: document.id, spriteId: sprite.id, width: sprite.width, height: sprite.height })
    : { mode: 'none' as const, horizontalAxis: 0, verticalAxis: 0, source: 'centered-default' as const },
  [document.id, sprite, symmetryPreferences]);
  const tool = useEditorStore((state) => state.selectedTool);
  const setTool = useEditorStore((state) => state.setTool);
  const zoom = useEditorStore((state) => state.zoom);
  const setZoom = useEditorStore((state) => state.setZoom);
  const brushSize = useEditorStore((state) => state.brushSize);
  const storedPixelIndex = useEditorStore((state) => state.pixelIndex);
  const pixelIndex = paletteSelectionIndex(storedPixelIndex, document.palette.length);
  const setPixelIndex = useEditorStore((state) => state.setPixelIndex);
  const ditherConfiguration = useEditorStore((state) => state.orderedDitherPreferences.current);
  const { matrixSize: ditherMatrixSize, coverage: ditherCoverage, phaseX: ditherPhaseX, phaseY: ditherPhaseY } = ditherConfiguration;
  const ditherMixIndex = Math.min(document.palette.length - 1, useEditorStore((state) => state.ditherMixIndex));
  const applyToActiveDocument = useEditorStore((state) => state.apply);
  const notify = useEditorStore((state) => state.notify);
  const apply = useCallback((label: string, operations: CanvasOperation[], expectedDocumentRevision?: number) => {
    if (!mountedRef.current) return Promise.resolve(false);
    try {
      const pixelEditRevision = spriteCelEditDocumentRevision(document, operations) ?? pixelLibraryEditDocumentRevision(document, operations);
      return applyToActiveDocument(label, operations, document.id, expectedDocumentRevision ?? pixelEditRevision);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'The selected sprite layer is unavailable. No pixels changed.', 'warning');
      return Promise.resolve(false);
    }
  }, [applyToActiveDocument, document, notify]);
  const applyGuarded = useCallback((label: string, operations: CanvasOperation[], expectedDocumentRevision: number) => apply(label, operations, expectedDocumentRevision), [apply]);
  const currentBitmapDocument = useCallback((): PixelDocument => {
    const activeDocument = useEditorStore.getState().snapshot?.activeDocument;
    if (!activeDocument || activeDocument.id !== document.id || activeDocument.kind !== 'pixel') throw new Error('The active pixel document changed. Reopen Bitmap font assets and try again.');
    return activeDocument;
  }, [document.id]);
  const bitmapDocumentIsCurrent = useCallback((): boolean => {
    const current = useEditorStore.getState().snapshot?.activeDocument;
    return mountedRef.current && current?.kind === 'pixel' && current.id === document.id;
  }, [document.id]);
  const selectedEntityId = useEditorStore((state) => state.selectedEntityId);
  const selectedMapObjectOwner = useEditorStore((state) => state.selectedMapObjectOwner);
  const setSelectedMapObject = useEditorStore((state) => state.setSelectedMapObject);
  const selectedMapObject = useMemo(() => tilemap ? resolveMapObjectSelection(document.id, tilemap, selectedEntityId, selectedMapObjectOwner) : undefined, [document.id, tilemap, selectedEntityId, selectedMapObjectOwner]);
  const setSelectedEntity = useEditorStore((state) => state.setSelectedEntity);
  const setRightPanel = useEditorStore((state) => state.setRightPanel);
  const visibleMapLayers = useMemo(() => tilemap ? composedVisibleTilemapLayers(tilemap) : [], [tilemap]);
  const activeTileLayerEntry = useMemo(() => tilemap
    ? selectedMapObjectOwner ? undefined : resolveWritableMapTileLayer(tilemap, selectedEntityId, visibleMapLayers)
    : undefined, [tilemap, selectedEntityId, selectedMapObjectOwner, visibleMapLayers]);
  const activeObjectLayerEntry = useMemo(() => tilemap && !selectedMapObjectOwner ? visibleMapLayers.find((entry) => entry.layer.id === selectedEntityId && entry.layer.type === 'object' && !mapObjectLayerWriteError(tilemap, entry.layer.id)) : undefined, [selectedEntityId, selectedMapObjectOwner, tilemap, visibleMapLayers]);
  const playbackMap = useEditorStore((state) => state.playbacks);
  const playbacks = Object.values(playbackMap).filter((entry) => entry.documentId === document.id);
  const activeFrameId = sprite?.frameIds.includes(frameId ?? '') ? frameId : sprite?.frameIds[0];
  const frameActions = useMemo(() => createSpriteFrameActionGuard(() => {
    const current = useEditorStore.getState().snapshot?.activeDocument;
    if (!mountedRef.current || current?.kind !== 'pixel' || current.id !== document.id || current.activeAssetId !== document.activeAssetId) return false;
    const asset = current.pixelAssets[current.activeAssetId];
    const currentSpriteId = asset?.type === 'sprite' ? asset.id : asset?.type === 'tileset' ? asset.spriteAssetId : undefined;
    return currentSpriteId === sprite?.id;
  }, (retire) => observeSpriteFrameActionChoices(useEditorStore, retire)), [document.id, document.activeAssetId, sprite?.id]);
  const [frameEdit, setFrameEdit, frameEditRef] = usePointerState<{ owner: typeof frameActions } | undefined>(undefined);
  const frameEditPending = frameEdit?.owner === frameActions;
  const frameSelectionFocus = useRef<{ owner: typeof frameActions; source: HTMLButtonElement; timeline: HTMLElement; frameId: string; revisionLimit: number; ownsAction(): boolean } | undefined>(undefined);
  useLayoutEffect(() => {
    const request = frameSelectionFocus.current;
    if (!request) return;
    const dom = request.source.ownerDocument;
    const ownsFocus = dom.activeElement === request.source || (!request.source.isConnected && dom.activeElement === dom.body);
    const revision = useEditorStore.getState().snapshot?.activeDocument?.revision ?? Infinity;
    if (request.owner !== frameActions || !request.ownsAction() || frameId !== request.frameId || revision > request.revisionLimit
      || !request.timeline.isConnected || !ownsFocus) { frameSelectionFocus.current = undefined; return; }
    if (activeFrameId !== request.frameId || readFrameId() !== request.frameId) return;
    frameSelectionFocus.current = undefined;
    request.timeline.querySelector<HTMLButtonElement>('.frame-strip button[aria-current="true"]')?.focus({ preventScroll: true });
  }, [frameActions, frameId, activeFrameId, readFrameId, document.revision]);
  const [frameTimingOpening, setFrameTimingOpening, frameTimingOpeningRef] = usePointerState<{
    id: string; owner: typeof frameActions; draft: SpriteFrameRangeTimingDraft; initial: SpriteFrameRangeTiming; pending: boolean;
  } | undefined>(undefined);
  const frameTimingOpen = frameTimingOpening?.owner === frameActions ? frameTimingOpening : undefined;
  const frameTimingButtonRef = useRef<HTMLButtonElement>(null);
  const publishedAnimation = useRef<Parameters<typeof setCanvasAnimation>[0]>(undefined);
  const publishedViewport = useRef<Parameters<typeof setCanvasViewport>[0]>(undefined);
  useLayoutEffect(() => {
    frameActions.attach();
    return () => {
      frameActions.detach();
      if (framePlaybackTimer.current !== undefined) window.clearTimeout(framePlaybackTimer.current);
      framePlaybackTimer.current = undefined;
      if (publishedAnimation.current && useEditorStore.getState().canvasAnimation === publishedAnimation.current) setCanvasAnimation(undefined);
      publishedAnimation.current = undefined;
      if (publishedViewport.current && useEditorStore.getState().canvasViewport === publishedViewport.current) setCanvasViewport(undefined);
      publishedViewport.current = undefined;
    };
  }, [frameActions, setCanvasAnimation, setCanvasViewport]);
  const animationTagSpans = useMemo(() => sprite ? pixelAnimationTagSpans(sprite) : [], [sprite]);
  const selectedTagId = resolveScopedAnimationTagId(selectedTagSelection, document.id, sprite?.id, animationTagSpans.map((span) => span.tag.id));
  const tagDraftTargetExists = !tagDraftState?.draft.id || Boolean(sprite?.tags.some((tag) => tag.id === tagDraftState.draft.id));
  const tagDraftScopeCurrent = animationTagScopeMatches(tagDraftState, document.id, sprite?.id) && tagDraftState?.activeAssetId === document.activeAssetId;
  const tagDraft = tagDraftScopeCurrent && tagDraftTargetExists ? tagDraftState?.draft : undefined;
  const activeFrameIndex = sprite?.frameIds.indexOf(activeFrameId ?? '') ?? -1;
  const animationTagMemberships = useMemo(() => animationTagMembershipsForFrames(animationTagSpans, sprite?.frameIds.length ?? 0), [animationTagSpans, sprite?.frameIds.length]);
  const selectedGlyphCapture = useMemo<{ capture?: BitmapGlyphCapture; error?: string }>(() => {
    if (!glyphMapperOpen || !sprite || !activeFrameId || !selection.length) return {};
    try { return { capture: captureBitmapGlyph(selection, compositePixelReader(sprite, activeFrameId)) }; }
    catch (error) { return { error: error instanceof Error ? error.message : 'The selected glyph could not be captured.' }; }
  }, [activeFrameId, glyphMapperOpen, selection, sprite]);
  const activePaletteOverride = sprite && activeFrameId ? pixelFramePaletteOverride(sprite, activeFrameId) : undefined;
  const activeStamp = resolveReusableStamp(document.stamps, stampChoice);
  const placementStamp: PixelStamp = activeStamp ?? { id: 'builtin-plus', name: 'Built-in plus', width: 3, height: 3, anchorX: 1, anchorY: 1, cells: [{ x: 1, y: 1, index: pixelIndex }, { x: 0, y: 1, index: pixelIndex }, { x: 2, y: 1, index: pixelIndex }, { x: 1, y: 0, index: pixelIndex }, { x: 1, y: 2, index: pixelIndex }] };
  const activePaletteCycle = document.paletteCycles.find((cycle) => cycle.id === activePaletteCycleId) ?? document.paletteCycles[0];
  const attachedMapTilesets = useMemo(() => tilemap ? attachedMapTileAuthoringTilesets(document, tilemap) : [], [document, tilemap]);
  const atlasMapTilesets = attachedMapTilesets.filter((entry) => Boolean(entry.spriteAssetId));
  const imageCollectionMapTilesets = attachedMapTilesets.filter(isImageCollectionTileset);
  const authorableMapTileTilesets = [...atlasMapTilesets, ...imageCollectionMapTilesets];
  const authorableTileObjectTilesets = [...atlasMapTilesets, ...imageCollectionMapTilesets];
  const wangTerrainTilesets = [
    ...atlasMapTilesets,
    ...imageCollectionMapTilesets.filter((entry) => entry.wangSets.length > 0),
  ];
  const currentMapTileTilesetId = tilemap && currentMapTileChoice?.documentId === document.id && currentMapTileChoice.mapId === tilemap.id
    ? currentMapTileChoice.tilesetId
    : atlasMapTilesets[0]?.id ?? imageCollectionMapTilesets[0]?.id;
  const currentMapTileTileset = authorableMapTileTilesets.find((entry) => entry.id === currentMapTileTilesetId);
  const tileObjectTilesetId = tilemap && tileObjectTilesetChoice?.documentId === document.id && tileObjectTilesetChoice.mapId === tilemap.id ? tileObjectTilesetChoice.tilesetId : authorableTileObjectTilesets[0]?.id;
  const tileObjectTileset = authorableTileObjectTilesets.find((entry) => entry.id === tileObjectTilesetId);
  const terrainTilesetId = tilemap && terrainTilesetChoice?.documentId === document.id && terrainTilesetChoice.mapId === tilemap.id ? terrainTilesetChoice.tilesetId : wangTerrainTilesets[0]?.id;
  const selectedTerrainTileset = wangTerrainTilesets.find((entry) => entry.id === terrainTilesetId);
  const selectedTileId = Math.max(1, storedPixelIndex) - 1;
  const currentMapTileCollectionIds = currentMapTileTileset ? imageCollectionAuthoringTileIds(currentMapTileTileset) : [];
  const currentMapTileDefaultTileId = currentMapTileCollectionIds.length && !currentMapTileCollectionIds.includes(selectedTileId)
    ? currentMapTileCollectionIds[0]
    : selectedTileId;
  const currentMapTileDraftValue = tilemap && currentMapTileTilesetId
    ? resolveCurrentMapTileDraftValue(currentMapTileDraft, {
        documentId: document.id,
        mapId: tilemap.id,
        tilesetId: currentMapTileTilesetId,
      }, currentMapTileDefaultTileId)
    : String(currentMapTileDefaultTileId);
  const currentMapTileId = currentMapTileDraftValue.trim() ? Number(currentMapTileDraftValue) : Number.NaN;
  const tileObjectCollectionIds = tileObjectTileset ? imageCollectionAuthoringTileIds(tileObjectTileset) : [];
  const tileObjectDefaultTileId = tileObjectCollectionIds.length && !tileObjectCollectionIds.includes(selectedTileId) ? tileObjectCollectionIds[0] : selectedTileId;
  const tileObjectTileDraftValue = tilemap && tileObjectTileDraft?.documentId === document.id && tileObjectTileDraft.mapId === tilemap.id && tileObjectTileDraft.tilesetId === tileObjectTilesetId
    ? tileObjectTileDraft.value
    : String(tileObjectDefaultTileId);
  const tileObjectPlacementTileId = tileObjectTileDraftValue.trim() ? Number(tileObjectTileDraftValue) : Number.NaN;
  const terrainTileset = tool === 'tile-object'
    ? tileObjectTileset
    : tool === 'terrain'
      ? selectedTerrainTileset
      : currentMapTileTileset;
  const authoringTileId = tool === 'tile-object'
    ? tileObjectPlacementTileId
    : tool === 'terrain'
      ? selectedTileId
      : currentMapTileId;
  const validAuthoringTileId = Number.isSafeInteger(authoringTileId) && authoringTileId >= 0 ? authoringTileId : undefined;
  const tileTransformPickerAvailable = terrainTileset?.type === 'tileset' && validAuthoringTileId !== undefined && tilesetHasLocalId(terrainTileset, validAuthoringTileId);
  const tileTransformPickerVisible = tileTransformPickerOpen && tileTransformPickerAvailable && tool !== 'terrain' && Boolean(tilemap);
  const tileTransformTilesetRef = useRef<HTMLSelectElement>(null);
  const tileTransformOriginalRef = useRef<HTMLButtonElement>(null);
  const tileTransformFallbackRef = useRef<HTMLButtonElement | HTMLSelectElement | null>(null);
  const tileTransformRegistrationLeasesRef = useRef<Partial<Record<'tileset' | 'original', object>>>({});
  const tileTransformRegistrationLease = {};
  const registerTileTransformFallback = (element: HTMLSelectElement | null) => {
    if (element) { tileTransformRegistrationLeasesRef.current.tileset = tileTransformRegistrationLease; tileTransformTilesetRef.current = element; }
    else if (tileTransformRegistrationLeasesRef.current.tileset === tileTransformRegistrationLease) { tileTransformRegistrationLeasesRef.current.tileset = undefined; tileTransformTilesetRef.current = null; }
  };
  const registerTileTransformOriginal = (element: HTMLButtonElement | null) => {
    if (element) { tileTransformRegistrationLeasesRef.current.original = tileTransformRegistrationLease; tileTransformOriginalRef.current = element; }
    else if (tileTransformRegistrationLeasesRef.current.original === tileTransformRegistrationLease) { tileTransformRegistrationLeasesRef.current.original = undefined; tileTransformOriginalRef.current = null; }
  };
  useLayoutEffect(() => { tileTransformFallbackRef.current = tileTransformPickerVisible ? tileTransformOriginalRef.current : tileTransformTilesetRef.current; });
  const tileTransformFocus = useRetiredInputFocus(JSON.stringify([document.id, tilemap?.id, tool, terrainTileset?.id]), tileTransformFallbackRef);
  const terrainSet = terrainTileset?.type === 'tileset' ? terrainTileset.wangSets.find((set) => set.id === terrainSetId) ?? terrainTileset.wangSets[0] : undefined;
  const terrainColor = terrainSet?.colors.find((color) => color.id === terrainColorId) ?? terrainSet?.colors[0];
  const terrainSourceId = terrainTileset?.type === 'tileset' && validAuthoringTileId !== undefined
    ? tilesetTileSourceAssetId(terrainTileset, validAuthoringTileId)
    : undefined;
  const terrainSource = terrainSourceId ? document.pixelAssets[terrainSourceId] : undefined;
  const terrainSourceSprite = terrainSource?.type === 'sprite' ? terrainSource : undefined;
  const constrainedTileTransforms = constrainTileTransformFlags(tileTransforms, terrainTileset?.type === 'tileset' ? terrainTileset.transformations : undefined);
  const activeTileTransforms = tool === 'tile-object' ? { ...tileTransforms } : constrainedTileTransforms;
  const tileTransformCandidates = {
    hFlip: { ...activeTileTransforms, hFlip: !activeTileTransforms.hFlip },
    vFlip: { ...activeTileTransforms, vFlip: !activeTileTransforms.vFlip },
    diagonal: { ...activeTileTransforms, diagonal: !activeTileTransforms.diagonal },
  };
  const activeTileStamp = resolveReusableStamp(document.tileStamps, tileStampChoice);
  const idleCurrentTileGid = terrainTileset?.type === 'tileset' && validAuthoringTileId !== undefined && tilesetHasLocalId(terrainTileset, validAuthoringTileId)
    ? encodeTiledGid(terrainTileset.firstGid + validAuthoringTileId, activeTileTransforms)
    : 0;
  const placementTileStamp: TileStamp = activeTileStamp ?? { id: 'builtin-tile', name: 'Current tile', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, gid: idleCurrentTileGid }] };
  const selectedVariantGroup = terrainTileset?.type === 'tileset' && validAuthoringTileId !== undefined && !isImageCollectionTileset(terrainTileset) ? tileVariantGroup(terrainTileset.tiles[validAuthoringTileId]) : undefined;
  const selectedVariantCandidates = terrainTileset?.type === 'tileset' && validAuthoringTileId !== undefined && !isImageCollectionTileset(terrainTileset) ? tileVariantCandidates(terrainTileset, validAuthoringTileId) : [];
  const selectedVariantCount = selectedVariantCandidates.length;
  const variantSeed = tilemap ? Math.trunc(Number(tilemap.properties[TILE_VARIANT_SEED_PROPERTY]) || 0) : 0;
  const hasTimeline = Boolean(sprite && !tileset);
  const mapTileAnimations = useMemo(() => tilemap?.tilesetIds.flatMap((id) => {
    const candidate = document.pixelAssets[id];
    return candidate?.type === 'tileset' ? Object.values(candidate.tiles).flatMap((tile) => tile.animation.length ? [tile.animation] : []) : [];
  }) ?? [], [document.pixelAssets, tilemap]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      mapTileGesturePlanRef.current = undefined;
      wangTerrainGesturePlanRef.current = undefined;
      const pendingLocks = [lockPromiseRef.current, mapObjectGestureRef.current?.lockPromise].filter((value): value is Promise<{ acquired: boolean; lockId?: string }> => Boolean(value));
      void releasePendingPixelLocks(pendingLocks, (lockId) => window.aidraw.releaseHumanLock(lockId));
    };
  }, [lockPromiseRef, mapObjectGestureRef]);

  useEffect(() => {
    if (tilemap) { setClipboardAvailable(Boolean(localSelectionClipboard)); return; }
    let current = true;
    const refreshClipboardAvailability = () => {
      if (!current) return;
      const epoch = ++clipboardAvailabilityEpochRef.current;
      void window.aidraw.readPixelSelectionClipboard().then(
        (result) => { if (current && epoch === clipboardAvailabilityEpochRef.current) setClipboardAvailable(result.status === 'valid' || result.status === 'png'); },
        () => { if (current && epoch === clipboardAvailabilityEpochRef.current) setClipboardAvailable(false); },
      );
    };
    refreshClipboardAvailability();
    window.addEventListener('focus', refreshClipboardAvailability);
    return () => { current = false; window.removeEventListener('focus', refreshClipboardAvailability); };
  }, [document.id, sprite?.id, tilemap]);

  const paletteCycleLength = activePaletteCycle ? activePaletteCycle.toIndex - activePaletteCycle.fromIndex + 1 : document.palette.length - 1;
  const paletteCycleStepMs = activePaletteCycle?.stepMs ?? 180;
  useEffect(() => {
    if (!paletteCycling || document.palette.length <= 2 || !frameActions.isCurrent() || readPlaying() === undefined) return;
    let active = true;
    const startedAt = window.performance.now();
    let previousStep = 0;
    const timer = window.setInterval(() => {
      if (!active || !frameActions.isCurrent() || readPlaying() === undefined || paletteTransportRef.current !== paletteTransport || paletteCycleTimer.current !== timer) return;
      const elapsedSteps = Math.floor(Math.max(0, window.performance.now() - startedAt) / paletteCycleStepMs);
      if (elapsedSteps <= previousStep) return;
      const advance = (elapsedSteps - previousStep) % paletteCycleLength;
      previousStep = elapsedSteps;
      setPaletteOffset((value) => (value + advance) % paletteCycleLength);
    }, paletteCycleStepMs);
    paletteCycleTimer.current = timer;
    return () => { active = false; window.clearInterval(timer); if (paletteCycleTimer.current === timer) paletteCycleTimer.current = undefined; };
  }, [activePaletteCycle?.id, activePaletteCycle?.fromIndex, activePaletteCycle?.toIndex, activePaletteCycle?.direction, document.id, document.palette.length, frameActions, paletteCycling, paletteCycleLength, paletteCycleStepMs, paletteTransport, paletteTransportRef, readPlaying]);

  useEffect(() => {
    if (!tilemap || !mapTileAnimations.length) { tileAnimationClockRef.current = undefined; setTileAnimationTimeMs(0); return; }
    const animationSamples = mapTileAnimations.map(compileTileAnimation);
    const scope = JSON.stringify([document.id, tilemap.id]);
    if (tileAnimationClockRef.current?.scope !== scope) tileAnimationClockRef.current = { scope, epoch: window.performance.now() };
    const clock = tileAnimationClockRef.current;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let active = true;
    let timeout: number | undefined;
    const clearTimer = () => { if (timeout !== undefined) window.clearTimeout(timeout); timeout = undefined; };
    const tick = () => {
      if (!active) return;
      clearTimer();
      if (reducedMotion?.matches) { setTileAnimationTimeMs(0); return; }
      const elapsedMs = Math.max(0, Math.floor(window.performance.now() - clock.epoch));
      setTileAnimationTimeMs(elapsedMs);
      const nextBoundaryMs = animationSamples.reduce((minimum, sample) => Math.min(minimum, sample(elapsedMs)?.remainingMs ?? MAX_BROWSER_TIMEOUT_MS), MAX_BROWSER_TIMEOUT_MS);
      timeout = window.setTimeout(tick, Math.max(MIN_TILE_ANIMATION_TICK_MS, Math.min(MAX_BROWSER_TIMEOUT_MS, nextBoundaryMs)));
    };
    const restart = () => { if (!active) return; clearTimer(); clock.epoch = window.performance.now(); tick(); };
    tick();
    reducedMotion?.addEventListener('change', restart);
    return () => { active = false; clearTimer(); reducedMotion?.removeEventListener('change', restart); };
  }, [document.id, mapTileAnimations, tilemap]);

  const playbackStep = playing && sprite ? spritePlaybackStep(sprite, selectedTagId, activeFrameId, pingPong, playDirection) : undefined;
  const nextPlaybackFrameId = playbackStep?.frameId;
  const playbackDelayMs = playbackStep?.delayMs;
  const nextPlayDirection = playbackStep?.playDirection;
  useEffect(() => {
    if (!sprite || nextPlaybackFrameId === undefined || playbackDelayMs === undefined || readPlaying() !== true) { framePlaybackClock.current = undefined; return; }
    const previous = framePlaybackClock.current;
    const clock = previous && previous.readPlaying === readPlaying && previous.setFrameId === setFrameId && previous.intent === playbackIntent
      && previous.frameId === activeFrameId && previous.playDirection === playDirection && previous.nextFrameId === nextPlaybackFrameId
      && previous.delayMs === playbackDelayMs && previous.nextPlayDirection === nextPlayDirection
      ? previous : { readPlaying, setFrameId, intent: playbackIntent, frameId: activeFrameId, playDirection, nextFrameId: nextPlaybackFrameId, delayMs: playbackDelayMs, nextPlayDirection, deadline: window.performance.now() + playbackDelayMs };
    framePlaybackClock.current = clock;
    let active = true;
    let timeout: number;
    const schedule = (delay: number) => {
      timeout = window.setTimeout(tick, Math.max(0, delay));
      framePlaybackTimer.current = timeout;
    };
    const tick = () => {
      if (!active || readPlaying() !== true || framePlaybackTimer.current !== timeout) return;
      framePlaybackTimer.current = undefined;
      const now = window.performance.now();
      if (now < clock.deadline) { schedule(clock.deadline - now); return; }
      const position = spritePlaybackPositionAt(sprite, selectedTagId, clock.frameId, pingPong, clock.playDirection, clock.delayMs + now - clock.deadline);
      if (!position) return;
      const oldDirection = clock.playDirection;
      const next = spritePlaybackStep(sprite, selectedTagId, position.frameId, pingPong, position.playDirection);
      if (next) {
        Object.assign(clock, { frameId: position.frameId, playDirection: position.playDirection, nextFrameId: next.frameId, delayMs: next.delayMs, nextPlayDirection: next.playDirection, deadline: now + position.remainingMs });
        // Schedule even when elapsed complete loops leave the displayed frame unchanged.
        schedule(position.remainingMs);
      } else framePlaybackClock.current = undefined;
      if (position.playDirection !== oldDirection) setPlayDirection(position.playDirection);
      setFrameId(position.frameId);
    };
    schedule(Math.max(0, clock.deadline - window.performance.now()));
    return () => { active = false; window.clearTimeout(timeout); if (framePlaybackTimer.current === timeout) framePlaybackTimer.current = undefined; };
  }, [activeFrameId, pingPong, playDirection, playing, playbackIntent, readPlaying, selectedTagId, nextPlaybackFrameId, playbackDelayMs, nextPlayDirection, setFrameId, setPlayDirection, sprite]);

  useEffect(() => {
    if (animationTagScopeMatches(selectedTagSelection, document.id, sprite?.id) && !selectedTagId) setSelectedTagSelection(undefined);
  }, [document.id, selectedTagId, selectedTagSelection, sprite?.id]);

  useEffect(() => {
    if (tagDraftState && (!tagDraftScopeCurrent || !tagDraftTargetExists)) setTagDraftState(undefined);
  }, [setTagDraftState, tagDraftScopeCurrent, tagDraftState, tagDraftTargetExists]);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height - (hasTimeline ? EDITOR_DENSITY.timelineHeight : 0)) }));
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [hasTimeline]);

  const logical = useMemo(() => {
    if (sprite) return { width: sprite.width, height: sprite.height, gridWidth: sprite.width, gridHeight: sprite.height, unitX: 1, unitY: 1 };
    if (tilemap) {
      if (tilemap.orientation === 'isometric') {
        const extent = isometricProjectionExtent(tilemap.width, tilemap.height, 1, tilemap.tileHeight / tilemap.tileWidth);
        return { width: extent.width, height: extent.height, gridWidth: tilemap.width, gridHeight: tilemap.height, unitX: tilemap.tileWidth, unitY: tilemap.tileHeight };
      }
      const extent = orthogonalProjectionExtent(tilemap.width, tilemap.height, 1, tilemap.tileHeight / tilemap.tileWidth);
      return { width: extent.width, height: extent.height, gridWidth: tilemap.width, gridHeight: tilemap.height, unitX: tilemap.tileWidth, unitY: tilemap.tileHeight };
    }
    return { width: 1, height: 1, gridWidth: 1, gridHeight: 1, unitX: 1, unitY: 1 };
  }, [sprite, tilemap]);

  const rawFit = Math.min(Math.max(1, size.width - 120) / logical.width, Math.max(1, size.height - 100) / logical.height);
  const fit = sprite && rawFit < 1 ? rawFit : Math.max(1, Math.floor(rawFit));
  const view: PixelView = useMemo(() => {
    const requested = fit * zoom;
    const scale = sprite && requested < 1 ? requested : Math.max(1, Math.round(requested));
    return {
      scale,
      offsetX: Math.round((size.width - logical.width * scale) / 2 + pan.x),
      offsetY: Math.round((size.height - logical.height * scale) / 2 + pan.y),
      logicalWidth: logical.width,
      logicalHeight: logical.height,
    };
  }, [fit, logical, pan, size, sprite, zoom]);
  useCanvasView(view.scale / logical.unitX, fit / logical.unitX, setPan);

  const coordinateNavigationPose = useMemo<CanvasCoordinateNavigationPose | undefined>(() => {
    const source = sprite ?? tilemap;
    return source ? { documentId: document.id, activeAssetId: document.activeAssetId, source,
      geometryKey: canvasCoordinateGeometryKey(source), logical: { width: logical.width, height: logical.height }, scale: view.scale, zoom } : undefined;
  }, [document.id, document.activeAssetId, sprite, tilemap, logical, view.scale, zoom]);
  useLayoutEffect(() => {
    coordinateNavigationPoseRef.current = coordinateNavigationPose;
    return () => { if (coordinateNavigationPoseRef.current === coordinateNavigationPose) coordinateNavigationPoseRef.current = undefined; };
  }, [coordinateNavigationPose]);

  const mapLayerTranslations = useMemo(() => new Map(visibleMapLayers.map((entry) => [
    entry.layer.id,
    tilemapLayerScreenTranslation(entry, pan, tilemap ? view.scale / tilemap.tileWidth : 1),
  ])), [pan, tilemap, view.scale, visibleMapLayers]);

  useEffect(() => {
    if (!frameActions.isCurrent()) return;
    const next = { x: -view.offsetX / view.scale, y: -view.offsetY / view.scale, width: size.width / view.scale, height: size.height / view.scale };
    publishedViewport.current = next; setCanvasViewport(next);
  }, [frameActions, setCanvasViewport, size.height, size.width, view.offsetX, view.offsetY, view.scale]);

  useEffect(() => {
    if (!frameActions.isCurrent()) return;
    const activeTag = sprite?.tags.find((tag) => tag.id === selectedTagId);
    const next = sprite ? { activeAssetId: sprite.id, activeFrameId, activeTagId: activeTag?.id, playing, onionSkin, direction: animationAdvisoryDirection(activeTag?.direction, pingPong) } : undefined;
    publishedAnimation.current = next; setCanvasAnimation(next);
  }, [activeFrameId, frameActions, onionSkin, pingPong, playing, selectedTagId, setCanvasAnimation, sprite]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, size.width, size.height);
    context.save();
    context.translate(view.offsetX, view.offsetY);
    const replayMasks = collectReplayMasks(playbacks, sprite);
    drawBoundedGridChecker(
      context,
      logical.width * view.scale,
      logical.height * view.scale,
      Math.max(4, view.scale),
      { x: -view.offsetX, y: -view.offsetY, width: size.width, height: size.height },
    );
    const isometricCellHeight = tilemap?.orientation === 'isometric' ? view.scale * tilemap.tileHeight / tilemap.tileWidth : view.scale;
    const orthogonalCellHeight = tilemap?.orientation === 'orthogonal' ? view.scale * tilemap.tileHeight / tilemap.tileWidth : view.scale;
    const baseRasterViewportRegion = sprite || tilemap ? coveringRasterViewportRegion({
      viewportWidth: size.width,
      viewportHeight: size.height,
      viewOffsetX: view.offsetX,
      viewOffsetY: view.offsetY,
      layerOffsetX: 0,
      layerOffsetY: 0,
      projectionScale: sprite ? view.scale : view.scale / tilemap!.tileWidth,
    }) : undefined;
    const rasterViewportRegionForLayer = (entry: ComposedTilemapLayer) => {
      const translation = mapLayerTranslations.get(entry.layer.id) ?? { x: 0, y: 0 };
      return translation.x === 0 && translation.y === 0 ? baseRasterViewportRegion! : coveringRasterViewportRegion({
        viewportWidth: size.width,
        viewportHeight: size.height,
        viewOffsetX: view.offsetX,
        viewOffsetY: view.offsetY,
        layerOffsetX: translation.x,
        layerOffsetY: translation.y,
        projectionScale: view.scale / tilemap!.tileWidth,
      });
    };
    const activeRasterViewportRegion = tilemap && activeTileLayerEntry ? rasterViewportRegionForLayer(activeTileLayerEntry) : baseRasterViewportRegion;
    const overlayGeometry = sprite
      ? { orientation: 'orthogonal' as const, rows: sprite.height, tileWidth: 1, tileHeight: 1 }
      : tilemap
        ? { orientation: tilemap.orientation, rows: tilemap.height, tileWidth: tilemap.tileWidth, tileHeight: tilemap.tileHeight }
        : undefined;
    const overlayRegionFilter = overlayGeometry && activeRasterViewportRegion
      ? createGridRasterRegionFilter(overlayGeometry, activeRasterViewportRegion)
      : undefined;
    const selectionStrokeWidth = Math.max(1, view.scale / 8);
    const overlayProjectionScale = sprite ? view.scale : tilemap ? view.scale / tilemap.tileWidth : 1;
    const selectionRegionFilter = overlayGeometry && activeRasterViewportRegion
      ? createGridRasterRegionFilter(overlayGeometry, activeRasterViewportRegion, Math.ceil((selectionStrokeWidth / 2 + 1) / overlayProjectionScale))
      : undefined;
    const gridCellRect = (point: PixelPoint): IsometricCellRect => tilemap?.orientation === 'isometric'
      ? isometricCellRect(point.x, point.y, tilemap.height, view.scale, isometricCellHeight)
      : tilemap?.orientation === 'orthogonal'
        ? orthogonalCellRect(point.x, point.y, view.scale, orthogonalCellHeight)
        : { x: point.x * view.scale, y: point.y * view.scale, width: view.scale, height: view.scale };
    const fillRasterRect = (x: number, y: number, width: number, height: number): void => {
      if (sprite && view.scale < 1) {
        const transform = context.getTransform();
        const left = Math.ceil(x * transform.a + transform.e - 0.5);
        const top = Math.ceil(y * transform.d + transform.f - 0.5);
        const right = Math.ceil((x + width) * transform.a + transform.e - 0.5);
        const bottom = Math.ceil((y + height) * transform.d + transform.f - 0.5);
        if (right <= left || bottom <= top) return;
        context.save();
        try { context.setTransform(1, 0, 0, 1, 0, 0); context.fillRect(left, top, right - left, bottom - top); }
        finally { context.restore(); }
      } else context.fillRect(x, y, width, height);
    };
    const fillGridCell = (point: PixelPoint): void => {
      const rect = gridCellRect(point);
      if (tilemap?.orientation === 'isometric') { traceIsometricCell(context, rect); context.fill(); }
      else fillRasterRect(rect.x, rect.y, rect.width, rect.height);
    };
    const strokeGridCell = (point: PixelPoint): void => {
      const rect = gridCellRect(point);
      if (tilemap?.orientation === 'isometric') { traceIsometricCell(context, rect); context.stroke(); }
      else {
        const inset = Math.min(0.5, rect.width / 2, rect.height / 2);
        context.strokeRect(rect.x + inset, rect.y + inset, rect.width - inset * 2, rect.height - inset * 2);
      }
    };
    const gridCellCenter = (point: PixelPoint): PixelPoint => {
      const rect = gridCellRect(point);
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    };

    if (sprite && activeFrameId) {
      const paletteColor = (index: number, targetFrame = activeFrameId) => {
        if (!index) return document.palette[0]?.color ?? '#00000000';
        const cycled = paletteCycling && document.palette.length > 1
          ? activePaletteCycle ? cycledPaletteIndex(index, activePaletteCycle, paletteOffset) : 1 + ((index - 1 + paletteOffset) % (document.palette.length - 1))
          : index;
        return (pixelFramePaletteOverride(sprite, targetFrame) ?? document.palette)[cycled]?.color ?? '#ff00ff';
      };
      const drawFrame = (targetFrame: string, alpha: number, tint?: string, source = baseRasterViewportRegion!) => {
        context.save();
        try {
          const options: DrawPixelSpriteRegionOptions = {
            invalidChunk: 'skip',
            opacityMultiplier: alpha,
            colorForIndex: (index) => tint === undefined ? paletteColor(index, targetFrame) : tint + paletteColor(index, targetFrame).slice(7),
            skipPixel: (cel, x, y) => replayMasks.celPixels.get(cel.id)?.has(replayPointKey(x, y)) ?? false,
          };
          if (view.scale < 1) {
            const transform = context.getTransform();
            const scaleX = transform.a * view.scale; const scaleY = transform.d * view.scale;
            context.setTransform(1, 0, 0, 1, 0, 0);
            drawPixelSpriteSampledRegion(context, sprite, targetFrame, document.palette,
              { x: -transform.e / scaleX, y: -transform.f / scaleY, width: canvas.width / scaleX, height: canvas.height / scaleY },
              canvas.width, canvas.height, options);
          } else {
            context.translate(source.x * view.scale, source.y * view.scale); context.scale(view.scale, view.scale);
            drawPixelSpriteRegion(context, sprite, targetFrame, document.palette, source, options);
          }
        } finally { context.restore(); }
      };
      if (onionSkin && sprite.frameIds.length > 1) {
        for (const onionLayer of onionSkinLayers(sprite.frameIds, activeFrameId, onionSettings)) drawFrame(onionLayer.frameId, onionLayer.opacity, onionLayer.tint);
      }
      drawFrame(activeFrameId, 1);
      if (wrapEditing) {
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const offsetX = Number(dx) * sprite.width; const offsetY = Number(dy) * sprite.height;
          const source = baseRasterViewportRegion!;
          context.save(); context.translate(offsetX * view.scale, offsetY * view.scale);
          const shiftedSource = { ...source, x: source.x - offsetX, y: source.y - offsetY };
          try { drawFrame(activeFrameId, 0.25, undefined, shiftedSource); } finally { context.restore(); }
        }
      }
      context.globalCompositeOperation = 'source-over';
      if (tileset) {
        context.globalAlpha = 1; context.strokeStyle = 'rgba(45, 36, 59, .55)'; context.lineWidth = 1.5;
        context.beginPath();
        for (let x = 0; x <= sprite.width; x += tileset.tileWidth) { context.moveTo(x * view.scale + 0.5, 0); context.lineTo(x * view.scale + 0.5, sprite.height * view.scale); }
        for (let y = 0; y <= sprite.height; y += tileset.tileHeight) { context.moveTo(0, y * view.scale + 0.5); context.lineTo(sprite.width * view.scale, y * view.scale + 0.5); }
        context.stroke();
      }
      if (symmetry.mode !== 'none') {
        context.save();
        context.globalAlpha = 1;
        context.strokeStyle = '#ff5c93';
        context.lineWidth = 1.5;
        context.setLineDash([5, 3]);
        context.beginPath();
        if (symmetry.mode === 'horizontal' || symmetry.mode === 'both') {
          const x = (symmetry.horizontalAxis + 0.5) * view.scale;
          context.moveTo(x, 0); context.lineTo(x, sprite.height * view.scale);
        }
        if (symmetry.mode === 'vertical' || symmetry.mode === 'both') {
          const y = (symmetry.verticalAxis + 0.5) * view.scale;
          context.moveTo(0, y); context.lineTo(sprite.width * view.scale, y);
        }
        context.stroke();
        context.restore();
      }
    } else if (tilemap) {
      const mapSources = new BoundedResourceCache<SpriteRegionBitmap>(MAX_MAP_TILE_SOURCE_CACHE_ENTRIES, MAX_MAP_TILE_SOURCE_CACHE_BYTES, (source) => { source.canvas.width = 1; source.canvas.height = 1; });
      const orthogonalArtworkEnvelope = tilemap.orientation === 'orthogonal' ? orthogonalMapTileArtworkEnvelope(document, tilemap) : undefined;
      const isometricArtworkEnvelope = tilemap.orientation === 'isometric' ? isometricMapTileArtworkEnvelope(document, tilemap) : undefined;
      const animatedLocalIds = new Map<string, number>();
      const animatedLocalId = (resolved: NonNullable<ReturnType<typeof resolveTilesetForGid>>) => {
        const key = `${resolved.tileset.id}\0${resolved.localId}`; const cached = animatedLocalIds.get(key); if (cached !== undefined) return cached;
        const sampled = tileAnimationFrameAt(resolved.tileset.tiles[resolved.localId]?.animation ?? [], tileAnimationTimeMs)?.tileId ?? resolved.localId; animatedLocalIds.set(key, sampled); return sampled;
      };
      try { for (const entry of visibleMapLayers) {
        const { layer } = entry;
        const { x: layerOffsetX, y: layerOffsetY } = mapLayerTranslations.get(layer.id) ?? { x: 0, y: 0 };
        context.save(); context.translate(layerOffsetX, layerOffsetY);
        if (layer.type === 'object') {
          context.globalAlpha = entry.opacity;
          const matrix = tilemap.orientation === 'isometric'
            ? isometricObjectMatrix(tilemap.height, tilemap.tileWidth, tilemap.tileHeight, view.scale, isometricCellHeight)
            : orthogonalObjectMatrix(tilemap.tileWidth, tilemap.tileHeight, view.scale, orthogonalCellHeight);
          const viewport = { x: -view.offsetX - layerOffsetX, y: -view.offsetY - layerOffsetY, width: size.width, height: size.height };
          const unitScale = tilemap.orientation === 'orthogonal' ? view.scale / tilemap.tileWidth : view.scale / Math.max(tilemap.tileWidth, tilemap.tileHeight);
          for (const source of layer.objects ?? []) {
            const object = mapObjectGesture?.layerId === layer.id && mapObjectGesture.objectId === source.id ? previewMapObject(mapObjectGesture) : source; const selected = selectedMapObject?.layerId === layer.id && selectedMapObject.object.id === object.id;
            if (object.type !== 'tile') {
              if (!mapObjectIntersectsRasterRegion(object, matrix, viewport, { selected, unitScale })) continue;
              context.save(); context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f); drawMapObjectOverlay(context, object, { selected, unitScale }); context.restore();
              continue;
            }
            const decoded = decodeTiledGid(object.gid);
            const resolved = resolveTilesetForGid(document, tilemap, decoded.gid);
            let renderedSource: ReturnType<typeof resolveRenderedTilesetTileSource> | undefined;
            try {
              if (resolved) {
                const localId = animatedLocalId(resolved);
                renderedSource = { localId, ...resolveTilesetTileSource(document, resolved.tileset, localId) };
              }
            } catch { renderedSource = undefined; }
            const placement = tileObjectArtworkPlacement(object, tilemap.orientation, matrix, view.scale / tilemap.tileWidth, resolved?.tileset, renderedSource?.rect);
            if (!tileObjectArtworkIntersects(placement, viewport, selected ? 5 : 0)) continue;
            const sourcePlan = renderedSource ? pixelSpriteRegionPlan(renderedSource.sprite, renderedSource.rect) : undefined; const frameId = renderedSource?.sprite.frameIds[0];
            const mapSource = renderedSource && sourcePlan && frameId
              ? mapSources.acquire(`${renderedSource.sprite.id}\0${frameId}\0${renderedSource.rect.x},${renderedSource.rect.y},${renderedSource.rect.width},${renderedSource.rect.height}`, sourcePlan.render.width * sourcePlan.render.height * 4, () => spriteRegionBitmap(renderedSource.sprite, frameId, document.palette, renderedSource.rect))
              : undefined;
            try {
              context.save(); context.translate(placement.center.x, placement.center.y); context.transform(placement.transform.a, placement.transform.b, placement.transform.c, placement.transform.d, 0, 0);
              if (mapSource) { const sampled = mapSource.value; context.drawImage(sampled.canvas, sampled.sample.x, sampled.sample.y, sampled.sample.width, sampled.sample.height, -placement.width / 2, -placement.height / 2, placement.width, placement.height); }
              else { context.fillStyle = tileObjectFallbackColor(decoded.gid); context.fillRect(-placement.width / 2, -placement.height / 2, placement.width, placement.height); }
              context.restore();
            } finally { mapSource?.release(); }
            if (selected) {
              context.save(); context.strokeStyle = '#7454d8'; context.fillStyle = '#fff'; context.lineWidth = 2; context.setLineDash([]); context.beginPath(); context.moveTo(placement.corners[0].x, placement.corners[0].y); for (const corner of placement.corners.slice(1)) context.lineTo(corner.x, corner.y); context.closePath(); context.stroke(); context.fillRect(placement.resizeHandle.x - 4, placement.resizeHandle.y - 4, 8, 8); context.strokeRect(placement.resizeHandle.x - 4, placement.resizeHandle.y - 4, 8, 8); context.restore();
            }
          }
          context.restore(); continue;
        }
        if (layer.type !== 'tile' || !layer.chunks) { context.restore(); continue; }
        const hiddenCells = replayMasks.tileCells.get(replayTileLayerKey(tilemap.id, layer.id));
        const layerViewportRegion = rasterViewportRegionForLayer(entry);
        const candidateChunks = tilemapChunksIntersectingRegion(Object.values(layer.chunks), {
          orientation: tilemap.orientation,
          rows: tilemap.height,
          tileWidth: tilemap.tileWidth,
          tileHeight: tilemap.tileHeight,
          orthogonalArtworkEnvelope,
          isometricArtworkEnvelope,
        }, layerViewportRegion);
        context.globalAlpha = entry.opacity;
        const drawCell = (x: number, y: number, raw: number) => {
          const decoded = decodeTiledGid(raw); if (!decoded.gid || hiddenCells?.has(replayPointKey(x, y))) return;
          const resolved = resolveTilesetForGid(document, tilemap, decoded.gid);
          const visibleLocalId = resolved ? animatedLocalId(resolved) : undefined;
          const mapSourceAssetId = resolved && visibleLocalId !== undefined ? tilesetTileSourceAssetId(resolved.tileset, visibleLocalId) : undefined;
          const mapSourceAsset = mapSourceAssetId ? document.pixelAssets[mapSourceAssetId] : undefined;
          const sourceIsRenderable = mapSourceAsset?.type === 'sprite';
          const canonicalRect = tilemap.orientation === 'isometric'
            ? isometricCellRect(x, y, tilemap.height, tilemap.tileWidth, tilemap.tileHeight)
            : orthogonalCellRect(x, y, tilemap.tileWidth, tilemap.tileHeight);
          const canonicalPlacement = resolved && sourceIsRenderable
            ? tilemap.orientation === 'isometric'
              ? isometricTileArtworkPlacement(
                canonicalRect,
                tilemap.tileWidth,
                tilemap.tileHeight,
                renderedTilesetArtworkSize(resolved.tileset, mapSourceAsset),
                decoded,
                resolved.tileset.tileOffset,
              )
              : orthogonalTileArtworkPlacement(
                canonicalRect,
                tilemap.tileWidth,
                tilemap.tileHeight,
                renderedTilesetArtworkSize(resolved.tileset, mapSourceAsset),
                decoded,
                resolved.tileset.tileOffset,
              )
            : undefined;
          const canonicalIntersects = canonicalPlacement
            ? tilemap.orientation === 'isometric'
              ? isometricTileArtworkIntersects(canonicalPlacement.bounds, layerViewportRegion)
              : orthogonalTileArtworkIntersects(canonicalPlacement.bounds, layerViewportRegion)
            : canonicalRect.x + canonicalRect.width > layerViewportRegion.x
              && canonicalRect.y + canonicalRect.height > layerViewportRegion.y
              && canonicalRect.x < layerViewportRegion.x + layerViewportRegion.width
              && canonicalRect.y < layerViewportRegion.y + layerViewportRegion.height;
          if (!canonicalIntersects) return;
          const sourceRect = resolved && visibleLocalId !== undefined ? tilesetTileSourceRect(resolved.tileset, visibleLocalId, mapSourceAsset?.type === 'sprite' ? mapSourceAsset : undefined) : undefined;
          const sourcePlan = mapSourceAsset?.type === 'sprite' && sourceRect ? pixelSpriteRegionPlan(mapSourceAsset, sourceRect) : undefined; const frameId = mapSourceAsset?.type === 'sprite' ? mapSourceAsset.frameIds[0] : undefined;
          const mapSource = mapSourceAsset?.type === 'sprite' && sourceRect && sourcePlan && frameId
            ? mapSources.acquire(`${mapSourceAsset.id}\0${frameId}\0${sourceRect.x},${sourceRect.y},${sourceRect.width},${sourceRect.height}`, sourcePlan.render.width * sourcePlan.render.height * 4, () => spriteRegionBitmap(mapSourceAsset, frameId, document.palette, sourceRect))
            : undefined;
          const drawTile = (artworkPlacement?: OrthogonalTileArtworkPlacement | IsometricTileArtworkPlacement) => { if (!mapSource || !resolved || !sourceRect || !artworkPlacement) return false; const sampled = mapSource.value; context.save(); try { context.translate(artworkPlacement.centerX, artworkPlacement.centerY); context.transform(artworkPlacement.transform.a, artworkPlacement.transform.b, artworkPlacement.transform.c, artworkPlacement.transform.d, 0, 0); context.drawImage(sampled.canvas, sampled.sample.x, sampled.sample.y, sampled.sample.width, sampled.sample.height, -artworkPlacement.width / 2, -artworkPlacement.height / 2, artworkPlacement.width, artworkPlacement.height); } finally { context.restore(); } return true; };
          const visibleGid = resolved && visibleLocalId !== undefined ? resolved.tileset.firstGid + visibleLocalId : decoded.gid;
          try {
            if (tilemap.orientation === 'orthogonal') {
              const rect = gridCellRect({ x, y });
              const placement = resolved && sourceIsRenderable ? orthogonalTileArtworkPlacement(rect, tilemap.tileWidth, tilemap.tileHeight, renderedTilesetArtworkSize(resolved.tileset, mapSourceAsset), decoded, resolved.tileset.tileOffset) : undefined;
              if (!drawTile(placement)) { context.fillStyle = `hsl(${visibleGid * 47 % 360} 52% 62%)`; context.fillRect(rect.x, rect.y, rect.width, rect.height); }
            } else {
              const rect = gridCellRect({ x, y });
              const placement = resolved && sourceIsRenderable ? isometricTileArtworkPlacement(rect, tilemap.tileWidth, tilemap.tileHeight, renderedTilesetArtworkSize(resolved.tileset, mapSourceAsset), decoded, resolved.tileset.tileOffset) : undefined;
              if (!drawTile(placement)) { context.fillStyle = `hsl(${visibleGid * 47 % 360} 52% 62%)`; traceIsometricCell(context, rect); context.fill(); }
            }
          } finally { mapSource?.release(); }
        };
        if (tilemap.orientation === 'isometric') for (const cell of isometricTileRenderCells(candidateChunks, safeDecodeTilemapChunk)) drawCell(cell.x, cell.y, cell.raw);
        else for (const chunk of candidateChunks) {
          const values = safeDecodeTilemapChunk(chunk); if (!values) continue;
          for (let localY = 0; localY < 32; localY += 1) for (let localX = 0; localX < 32; localX += 1) drawCell(chunk.x + localX, chunk.y + localY, values[localY * 32 + localX] ?? 0);
        }
        context.restore();
      } } finally { mapSources.clear(); }
    }

    const activeTileLayerTranslation = activeTileLayerEntry ? mapLayerTranslations.get(activeTileLayerEntry.layer.id) ?? { x: 0, y: 0 } : { x: 0, y: 0 };
    if (tilemap) { context.save(); context.translate(activeTileLayerTranslation.x, activeTileLayerTranslation.y); }
    if (preview.length || bulkPreview.length) {
      context.globalAlpha = 0.78;
      if (bulkPreview.length) {
        for (const run of bulkPreview) {
          const range = overlayRegionFilter?.runOffsets(run.x, run.y, run.length) ?? { start: 0, end: run.length };
          if (range.end <= range.start) continue;
          context.fillStyle = run.index === 0 ? '#ffffff80' : document.palette[run.index]?.color ?? '#ff00ff';
          fillRasterRect((run.x + range.start) * view.scale, run.y * view.scale, (range.end - range.start) * view.scale, view.scale);
        }
      } else if (tool === 'stamp' && tileStampPreview.length) for (const point of tileStampPreview) {
        if (overlayRegionFilter && !overlayRegionFilter.cellIntersects(point.x, point.y)) continue;
        const gid = decodeTiledGid(point.gid).gid; context.fillStyle = gid === 0 ? '#ffffff80' : 'hsl(' + (gid * 47 % 360) + ' 52% 62%)';
        fillGridCell(point);
      } else if (tool === 'stamp' && stampPreview.length) for (const point of stampPreview) {
        if (overlayRegionFilter && !overlayRegionFilter.cellIntersects(point.x, point.y)) continue;
        context.fillStyle = point.index === 0 ? '#ffffff80' : document.palette[point.index]?.color ?? '#ff00ff';
        fillRasterRect(point.x * view.scale, point.y * view.scale, view.scale, view.scale);
      } else if (tool === 'dither') {
        for (const point of preview) {
          if (!(sprite && wrapEditing) && (point.x < 0 || point.y < 0 || point.x >= logical.gridWidth || point.y >= logical.gridHeight)) continue;
          if (overlayRegionFilter && !overlayRegionFilter.cellIntersects(point.x, point.y)) continue;
          const sample = sprite && wrapEditing ? wrapPixelPoint(point, sprite.width, sprite.height) : point;
          const index = orderedDitherIndex(sample.x, sample.y, ditherMixIndex, pixelIndex, ditherCoverage, ditherMatrixSize, ditherPhaseX, ditherPhaseY);
          context.fillStyle = index === 0 ? '#ffffff80' : (activePaletteOverride ?? document.palette)[index]?.color ?? '#ff00ff';
          fillRasterRect(point.x * view.scale, point.y * view.scale, view.scale, view.scale);
        }
      } else {
        const drawIndex = tool === 'eraser' ? 0 : pixelIndex;
        context.fillStyle = drawIndex === 0 ? '#ffffff80' : document.palette[drawIndex]?.color ?? '#ff00ff';
        for (const point of preview) if (((sprite && wrapEditing) || (point.x >= 0 && point.y >= 0 && point.x < logical.gridWidth && point.y < logical.gridHeight)) && (!overlayRegionFilter || overlayRegionFilter.cellIntersects(point.x, point.y))) fillGridCell(point);
      }
    }

    if (tool === 'lasso' && lassoPath.length > 1) {
      context.globalAlpha = 1; context.strokeStyle = '#6e58c7'; context.lineWidth = Math.max(1, view.scale / 7); context.setLineDash([Math.max(2, view.scale / 2), Math.max(2, view.scale / 3)]); context.beginPath();
      const first = gridCellCenter(lassoPath[0]); context.moveTo(first.x, first.y); for (const point of lassoPath.slice(1)) { const center = gridCellCenter(point); context.lineTo(center.x, center.y); } context.closePath(); context.stroke(); context.setLineDash([]);
    }

    if (selection.length) {
      context.globalAlpha = 1; context.strokeStyle = '#ffffff'; context.lineWidth = selectionStrokeWidth; context.setLineDash([Math.max(2, view.scale / 3), Math.max(2, view.scale / 3)]);
      context.lineDashOffset = -(Date.now() / 120) % 8;
      const offset = selectionOffset ?? { x: 0, y: 0 };
      const selectedPoints: PixelPoint[] = [];
      for (const point of selection) {
        const selected = { x: point.x + offset.x, y: point.y + offset.y };
        if (!selectionRegionFilter || selectionRegionFilter.cellIntersects(selected.x, selected.y)) selectedPoints.push(selected);
      }
      for (const point of selectedPoints) strokeGridCell(point);
      context.strokeStyle = '#4f3f68'; context.lineDashOffset += Math.max(2, view.scale / 3); for (const point of selectedPoints) strokeGridCell(point); context.setLineDash([]);
    }
    if (tilemap) context.restore();

    for (const playback of playbacks) {
      context.globalAlpha = 1;
      for (const operation of playback.operations) {
        if (operation.kind === 'pixel.cel.set' && sprite && operation.spriteId === sprite.id) {
          const targetCel = sprite.cels[operation.celId];
          if (!targetCel || targetCel.frameId !== activeFrameId) continue;
          const changes = Array.isArray(operation.changes) ? operation.changes : [];
          for (const change of changes) {
            if (![change.x, change.y, change.index].every(Number.isFinite)) continue;
            if (overlayRegionFilter && !overlayRegionFilter.cellIntersects(change.x, change.y)) continue;
            context.fillStyle = change.index === 0 ? '#ffffff80' : document.palette[change.index]?.color ?? playback.actor.color;
            fillRasterRect(change.x * view.scale, change.y * view.scale, view.scale, view.scale);
          }
        } else if (operation.kind === 'pixel.cel.region' && sprite && operation.spriteId === sprite.id) {
          const targetCel = sprite.cels[operation.celId];
          if (!targetCel || targetCel.frameId !== activeFrameId) continue;
          for (const run of operation.runs) {
            if (![run.x, run.y, run.length, run.index].every(Number.isFinite)) continue;
            const range = overlayRegionFilter?.runOffsets(run.x, run.y, run.length) ?? { start: 0, end: run.length };
            if (range.end <= range.start) continue;
            context.fillStyle = run.index === 0 ? '#ffffff80' : document.palette[run.index]?.color ?? playback.actor.color;
            fillRasterRect((run.x + range.start) * view.scale, run.y * view.scale, (range.end - range.start) * view.scale, view.scale);
          }
        } else if (operation.kind === 'pixel.tilemap.set' && tilemap && operation.mapId === tilemap.id) {
          const replayEntry = visibleMapLayers.find((entry) => entry.layer.id === operation.layerId);
          if (!replayEntry) continue;
          const replayTranslation = mapLayerTranslations.get(operation.layerId) ?? { x: 0, y: 0 };
          const replayFilter = createGridRasterRegionFilter(overlayGeometry!, rasterViewportRegionForLayer(replayEntry));
          context.save(); context.translate(replayTranslation.x, replayTranslation.y);
          const changes = Array.isArray(operation.changes) ? operation.changes : [];
          for (const change of changes) {
            if (![change.x, change.y, change.gid].every(Number.isFinite)) continue;
            if (!replayFilter.cellIntersects(change.x, change.y)) continue;
            context.fillStyle = change.gid === 0 ? '#ffffff80' : `hsl(${(change.gid * 47) % 360} 52% 62%)`;
            fillGridCell(change);
          }
          context.restore();
        } else if (operation.kind === 'pixel.tilemap.region' && tilemap && operation.mapId === tilemap.id) {
          const replayEntry = visibleMapLayers.find((entry) => entry.layer.id === operation.layerId);
          if (!replayEntry) continue;
          const replayTranslation = mapLayerTranslations.get(operation.layerId) ?? { x: 0, y: 0 };
          const replayFilter = createGridRasterRegionFilter(overlayGeometry!, rasterViewportRegionForLayer(replayEntry));
          context.save(); context.translate(replayTranslation.x, replayTranslation.y);
          for (const run of operation.runs) {
            if (![run.x, run.y, run.length, run.gid].every(Number.isFinite)) continue;
            const range = replayFilter.runOffsets(run.x, run.y, run.length);
            if (range.end <= range.start) continue;
            context.fillStyle = run.gid === 0 ? '#ffffff80' : `hsl(${(run.gid * 47) % 360} 52% 62%)`;
            for (let offset = range.start; offset < range.end; offset += 1) fillGridCell({ x: run.x + offset, y: run.y });
          }
          context.restore();
        }
      }
    }

    if (view.scale >= 8 && (sprite || tilemap?.orientation === 'orthogonal')) {
      context.globalAlpha = 1; context.strokeStyle = 'rgba(45, 36, 59, .14)'; context.lineWidth = 1;
      context.beginPath();
      const columnWidth = view.scale;
      const rowHeight = tilemap?.orientation === 'orthogonal' ? orthogonalCellHeight : view.scale;
      const columnCount = tilemap?.orientation === 'orthogonal' ? tilemap.width : logical.gridWidth;
      const rowCount = tilemap?.orientation === 'orthogonal' ? tilemap.height : logical.gridHeight;
      const gridRange = tilemap?.orientation === 'orthogonal' && baseRasterViewportRegion ? tilemapGridLineRange(baseRasterViewportRegion, { columns: tilemap.width, rows: tilemap.height, tileWidth: tilemap.tileWidth, tileHeight: tilemap.tileHeight }) : { columnStart: 0, columnEnd: columnCount, rowStart: 0, rowEnd: rowCount };
      for (let x = gridRange.columnStart; x <= gridRange.columnEnd; x += 1) { context.moveTo(x * columnWidth + 0.5, 0); context.lineTo(x * columnWidth + 0.5, rowCount * rowHeight); }
      for (let y = gridRange.rowStart; y <= gridRange.rowEnd; y += 1) { context.moveTo(0, y * rowHeight + 0.5); context.lineTo(columnCount * columnWidth, y * rowHeight + 0.5); }
      context.stroke();
    }
    context.restore();
  }, [activeFrameId, activePaletteCycle, activePaletteOverride, activeTileLayerEntry, bulkPreview, ditherCoverage, ditherMatrixSize, ditherMixIndex, ditherPhaseX, ditherPhaseY, document, lassoPath, logical, mapLayerTranslations, mapObjectGesture, onionSettings, onionSkin, paletteCycling, paletteOffset, pixelIndex, playbacks, preview, selectedEntityId, selectedMapObjectOwner, selectedMapObject, selection, selectionOffset, size, sprite, stampPreview, symmetry, tileAnimationTimeMs, tilemap, tileStampPreview, tileset, tool, view, visibleMapLayers, wrapEditing]);

  const toPixel = (event: ReactPointerEvent<HTMLCanvasElement>): PixelPoint => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const translation = activeTileLayerEntry ? mapLayerTranslations.get(activeTileLayerEntry.layer.id) ?? { x: 0, y: 0 } : { x: 0, y: 0 };
    const layerView = { ...view, offsetX: view.offsetX + translation.x, offsetY: view.offsetY + translation.y };
    if (tilemap?.orientation === 'isometric') return clientPointToIsometricTile(event.clientX, event.clientY, bounds, size, layerView, tilemap.height, view.scale * tilemap.tileHeight / tilemap.tileWidth);
    if (tilemap?.orientation === 'orthogonal') return clientPointToOrthogonalTile(event.clientX, event.clientY, bounds, size, layerView, view.scale * tilemap.tileHeight / tilemap.tileWidth);
    return clientPointToPixel(event.clientX, event.clientY, bounds, size, view);
  };

  const toLayerMapObjectPoint = (event: ReactPointerEvent<HTMLCanvasElement>, entry: ComposedTilemapLayer): PixelPoint => {
    if (!tilemap) return { x: 0, y: 0 };
    const bounds = event.currentTarget.getBoundingClientRect();
    const translation = mapLayerTranslations.get(entry.layer.id) ?? { x: 0, y: 0 };
    return clientPointToTilemapObjectAnchor(event.clientX, event.clientY, bounds, size, view, {
      orientation: tilemap.orientation, mapHeight: tilemap.height, tileWidth: tilemap.tileWidth, tileHeight: tilemap.tileHeight, layerTranslation: translation,
    });
  };

  const toLayerRasterPoint = (event: ReactPointerEvent<HTMLCanvasElement>, entry: ComposedTilemapLayer): PixelPoint => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const translation = mapLayerTranslations.get(entry.layer.id) ?? { x: 0, y: 0 };
    return {
      x: (event.clientX - bounds.left) * size.width / bounds.width - view.offsetX - translation.x,
      y: (event.clientY - bounds.top) * size.height / bounds.height - view.offsetY - translation.y,
    };
  };

  const withSymmetry = <T extends PixelPoint>(points: readonly T[]): T[] => expandSpriteSymmetry(points, symmetry);
  const saveSymmetryAxes = (horizontalAxis: number, verticalAxis: number): boolean => {
    if (!sprite) return false;
    const state = useEditorStore.getState();
    const currentDocument = state.snapshot?.activeDocument;
    const currentSprite = currentDocument?.kind === 'pixel' ? currentDocument.pixelAssets[currentDocument.activeAssetId] : undefined;
    if (currentDocument?.id !== document.id || currentSprite?.type !== 'sprite' || currentSprite.id !== sprite.id || currentSprite.width !== sprite.width || currentSprite.height !== sprite.height) return false;
    const target = { documentId: document.id, spriteId: sprite.id, width: sprite.width, height: sprite.height };
    const currentAxes = effectiveSpriteSymmetry(state.symmetryPreferences, target);
    if (currentAxes.horizontalAxis !== symmetry.horizontalAxis || currentAxes.verticalAxis !== symmetry.verticalAxis) return false;
    state.setSpriteSymmetryPreferences(withSpriteSymmetryAxes(state.symmetryPreferences, {
      ...target,
      horizontalAxis,
      verticalAxis,
    }));
    return true;
  };
  const saveSymmetryMode = (mode: typeof symmetry.mode) => {
    const state = useEditorStore.getState();
    state.setSpriteSymmetryPreferences(withSpriteSymmetryMode(state.symmetryPreferences, mode));
  };

  const beginSelectionAction = (): PixelSelectionAction => {
    void cancelGesture(); pauseFramePlayback(); frameActions.supersede();
    return {
      context: { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite?.id ?? tilemap?.id ?? '', frameId: sprite ? activeFrameId : undefined, entityId: selectedEntityId, mapObjectSelection: selectedMapObjectOwner, tool },
      selection, epoch: gestureEpochRef.current,
    };
  };
  const selectionActionCurrent = (action: PixelSelectionAction, committed = false) => pixelSelectionActionMatches(action, { context: readGestureContext(), selection: selectionRef.current, epoch: gestureEpochRef.current }, committed);
  const selectionViewIsCurrent = () => {
    if (!frameActions.isCurrent() || !selection.length || selection !== selectionRef.current || (sprite && readFrameId() !== activeFrameId)) return false;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite?.id ?? tilemap?.id ?? '', frameId: sprite ? activeFrameId : undefined, entityId: selectedEntityId, tool };
    return pixelGestureContextMatches(context, readGestureContext());
  };
  const prepareSelectionMove = (event?: ReactMouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (!selectionViewIsCurrent()) return;
    beginSelectionAction();
    setTool('select');
    canvasRef.current?.focus({ preventScroll: true });
    notify('Drag inside the selection or use arrow keys to move it. Shift+arrow moves ten cells.', 'info');
  };
  const openSelectionScale = (event?: ReactMouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    if (selectionScaleOpeningRef.current || !selectionViewIsCurrent()) return;
    setSelectionScaleOpen({ id: createId('selection-scale'), action: beginSelectionAction() });
  };
  const closeSelectionScale = () => {
    if (!selectionScaleOpen || selectionScaleOpeningRef.current !== selectionScaleOpen || !frameActions.isCurrent()) return;
    if (selectionActionCurrent(selectionScaleOpen.action)) void cancelGesture();
    setSelectionScaleOpen(undefined);
  };
  const applySelectionAction = async (action: PixelSelectionAction, label: string, operations: CanvasOperation[], expectedRevision = action.context.documentRevision): Promise<boolean> => {
    if (!selectionActionCurrent(action)) return false;
    const committed = await applyGuarded(label, operations, expectedRevision);
    return committed && selectionActionCurrent(action, true);
  };

  const runSelectionCommand = async (action: () => Promise<unknown>): Promise<void> => {
    try { await action(); }
    catch { if (frameActions.isCurrent()) notify('Could not confirm the selection action. Check the canvas before trying again.', 'warning'); }
  };

  const beginStampAction = () => {
    const action = beginSelectionAction(); const intent = ++stampChoiceIntent.current;
    return (committed = false) => intent === stampChoiceIntent.current && selectionActionCurrent(action, committed);
  };
  const stampPlacementCurrent = (opening: StampPlacementOpening, committed = false) =>
    mountedRef.current && stampPlacementOpeningRef.current === opening && !opening.retired && opening.ownsAction()
    && frameEditRef.current?.owner !== frameActions && opening.choiceIntent === stampChoiceIntent.current
    && opening.configurationEpoch === stampPlacementConfigurationEpochRef.current && opening.wrap === wrapEditingRef.current
    && readFrameId() === opening.action.context.frameId && selectionActionCurrent(opening.action, committed);
  const closeStampPlacement = (opening: StampPlacementOpening) => {
    if (stampPlacementOpeningRef.current !== opening) return;
    opening.unsubscribe?.(); opening.retired = true; setStampPlacementOpen(undefined);
  };
  const openStampPlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || stampPlacementSourceRef.current?.source !== source || stampPlacementSourceRef.current?.lease !== stampPlacementSourceLease
      || !mountedRef.current || !sprite || tool !== 'stamp' || !isCurrentFrameSource() || frameEditRef.current?.owner === frameActions || stampPlacementOpeningRef.current) return;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite.id, frameId: activeFrameId, entityId: selectedEntityId, tool };
    if (!activeFrameId || readFrameId() !== activeFrameId || !pixelGestureContextMatches(context, readGestureContext()) || !editableSpriteLayer(sprite, selectedEntityId)) return;
    const action = beginSelectionAction();
    const opening: StampPlacementOpening = {
      id: createId('stamp-placement'), action, stamp: structuredClone(placementStamp), size: { width: sprite.width, height: sprite.height },
      colors: (activePaletteOverride ?? document.palette).map(entry => entry.color), wrap: wrapEditingRef.current, symmetry: { ...symmetry },
      builtIn: !activeStamp, paletteIndex: pixelIndex, choiceIntent: stampChoiceIntent.current, configurationEpoch: stampPlacementConfigurationEpochRef.current,
      ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false,
    };
    opening.unsubscribe = useEditorStore.subscribe(state => {
      const axes = effectiveSpriteSymmetry(state.symmetryPreferences, { documentId: action.context.documentId, spriteId: action.context.assetId, ...opening.size });
      if (axes.mode !== opening.symmetry.mode || axes.horizontalAxis !== opening.symmetry.horizontalAxis || axes.verticalAxis !== opening.symmetry.verticalAxis
        || (opening.builtIn && paletteSelectionIndex(state.pixelIndex, document.palette.length) !== opening.paletteIndex)) opening.retired = true;
    });
    setStampCaptureOpen(undefined); setStampLibraryOpen(undefined);
    setStampPlacementOpen(opening);
  };
  const stampPlacementError = (opening: StampPlacementOpening, value: string): string | undefined => {
    if (!stampPlacementCurrent(opening)) return 'The stamp, target or placement settings changed. Reopen Place stamp.';
    const anchor = parsePixelStampAnchor(value);
    if (!anchor) return 'Enter whole X, Y coordinates between -16777216 and 16777216.';
    try { return planPixelStampPlacement(opening.stamp, anchor, opening.size, opening.wrap, opening.symmetry).length ? undefined : 'The stamp falls outside the sprite. Change the anchor or reopen with Wrap edit.'; }
    catch (error) { return error instanceof Error ? error.message : 'The stamp could not be placed.'; }
  };
  const previewStampPlacement = (opening: StampPlacementOpening, value: string) => {
    const anchor = parsePixelStampAnchor(value);
    if (!anchor) return <span>Enter an X, Y anchor to preview the stamp.</span>;
    let cells: ReturnType<typeof planPixelStampPlacement>;
    try { cells = planPixelStampPlacement(opening.stamp, anchor, opening.size, opening.wrap, opening.symmetry); }
    catch { return <span>The stamp preview is unavailable.</span>; }
    const bounds = pixelSelectionBounds(cells);
    return <><strong>{opening.stamp.name}</strong><span>{opening.stamp.width} × {opening.stamp.height}px · anchor {anchor.x}, {anchor.y} · {cells.length} addressed cells{opening.wrap ? ' · Wrap edit' : ''}</span>
      {bounds && cells.length <= 20_000 && <svg role="img" aria-label="Stamp placement preview" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="240" height="160" style={{ imageRendering: 'pixelated' }}>{cells.map(cell => <rect key={`${cell.x},${cell.y}`} x={cell.x} y={cell.y} width="1" height="1" fill={cell.index === 0 ? '#ffffff80' : opening.colors[cell.index] ?? '#ff00ff'} />)}</svg>}
      <small>{cells.length > 20_000 ? 'Large footprint: cell count shown. ' : ''}Index-zero cells erase existing pixels.</small></>;
  };
  const paintPlacedStamp = async (opening: StampPlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = stampPlacementError(opening, value); if (error) throw new Error(error);
    const anchor = parsePixelStampAnchor(value)!;
    const cells = planPixelStampPlacement(opening.stamp, anchor, opening.size, opening.wrap, opening.symmetry);
    const bounds = pixelSelectionBounds(cells)!;
    const layerId = sprite && editableSpriteLayer(sprite, opening.action.context.entityId)?.id;
    const cel = sprite && layerId && opening.action.context.frameId ? celFor(sprite, layerId, opening.action.context.frameId) : undefined;
    if (!sprite || !cel) throw new Error('The writable cel is unavailable. Reopen Place stamp.');
    opening.pending = true;
    let lock: Awaited<ReturnType<typeof window.aidraw.acquireHumanLock>> | undefined;
    try {
      lock = await window.aidraw.acquireHumanLock({ documentId: opening.action.context.documentId, region: { kind: 'pixel', assetId: opening.action.context.assetId, ...bounds } });
      if (!stampPlacementCurrent(opening)) throw new Error('The stamp, target or placement settings changed. Reopen Place stamp.');
      if (!lock.acquired) throw new Error(lock.reason ?? 'The addressed pixels are busy. The stamp was not applied.');
      const committed = await applySelectionAction(opening.action, 'Place pixel stamp', [{ kind: 'pixel.cel.set', spriteId: opening.action.context.assetId, celId: cel.id, changes: cells, expectedRevision: cel.revision }]);
      if (committed && stampPlacementCurrent(opening, true)) closeStampPlacement(opening);
      else if (stampPlacementCurrent(opening)) throw new Error('The stamp was not applied. Check the canvas before trying again.');
    } finally {
      opening.pending = false;
      if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId);
    }
  };
  const rectangleSelectionMapLayer = (map: PixelTilemap, layerId: string | undefined) => composedVisibleTilemapLayers(map).find(entry => entry.layer.id === layerId && entry.layer.type === 'tile')?.layer;
  const rectangleSelectionCurrent = (opening: RectangleSelectionOpening, selectedPoints?: PixelPoint[]) => {
    if (!mountedRef.current || rectangleSelectionOpeningRef.current !== opening || opening.retired || !opening.ownsAction() || frameEditRef.current?.owner === frameActions
      || readFrameId() !== opening.action.context.frameId || !selectionActionCurrent(selectedPoints ? { ...opening.action, selection: selectedPoints } : opening.action)) return false;
    if (opening.wand && (opening.wand.configurationEpoch !== stampPlacementConfigurationEpochRef.current || opening.wand.wrap !== wrapEditingRef.current)) return false;
    if (opening.kind === 'pixel') return true;
    const current = useEditorStore.getState().snapshot?.activeDocument; const map = current?.kind === 'pixel' ? current.pixelAssets[current.activeAssetId] : undefined;
    const layer = map?.type === 'tilemap' && map.id === opening.action.context.assetId ? rectangleSelectionMapLayer(map, opening.layerId) : undefined;
    return Boolean(layer && layer.revision === opening.layerRevision);
  };
  const closeRectangleSelection = (opening: RectangleSelectionOpening) => {
    if (rectangleSelectionOpeningRef.current !== opening) return;
    opening.retired = true; setRectangleSelectionOpen(undefined);
  };
  const openRectangleSelection = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || rectangleSelectionSourceRef.current?.source !== source || rectangleSelectionSourceRef.current?.lease !== rectangleSelectionSourceLease
      || !mountedRef.current || (!sprite && !tilemap) || (tool !== 'select' && tool !== 'lasso' && !(sprite && tool === 'wand')) || (sprite && (!activeFrameId || !isCurrentFrameSource())) || (!sprite && !frameActions.isCurrent()) || frameEditRef.current?.owner === frameActions
      || rectangleSelectionOpeningRef.current || pixelSampleOpeningRef.current || regionPlacementOpeningRef.current || brushPlacementOpeningRef.current || stampPlacementOpeningRef.current || tileStampPlacementOpeningRef.current || currentTilePlacementOpeningRef.current) return;
    const target = sprite ?? tilemap!;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: target.id, frameId: sprite ? activeFrameId : undefined, entityId: selectedEntityId, tool };
    if (!pixelGestureContextMatches(context, readGestureContext())) return;
    if (tool === 'wand' && wrapEditing !== wrapEditingRef.current) return;
    let layer: ReturnType<typeof rectangleSelectionMapLayer>;
    if (!sprite) {
      const current = useEditorStore.getState().snapshot?.activeDocument;
      if (current?.kind !== 'pixel' || current.pixelAssets[current.activeAssetId] !== tilemap) return;
      layer = rectangleSelectionMapLayer(tilemap!, selectedEntityId);
      if (!layer) { notify('Select a visible tile layer before selecting grid cells at coordinates.', 'warning'); return; }
    }
    const action = beginSelectionAction();
    setRectangleSelectionOpen({ id: createId('rectangle-selection'), action, size: { width: target.width, height: target.height }, kind: sprite ? 'pixel' : 'tile',
      infinite: !sprite && tilemap!.infinite, layerId: layer?.id, layerRevision: layer?.revision, lasso: tool === 'lasso',
      wand: tool === 'wand' ? { read: compositePixelReader(sprite!, activeFrameId!), wrap: wrapEditingRef.current, configurationEpoch: stampPlacementConfigurationEpochRef.current } : undefined,
      ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false });
  };
  const lassoSelectionPoints = (opening: RectangleSelectionOpening, value: string) => {
    if (value.length > 131_072) throw new Error('The polygon coordinate draft is too long. Use up to 4,096 vertices.');
    const parts = value.split(';');
    if (parts.length < 3 || parts.length > MAX_GRID_LASSO_VERTICES) throw new Error('Enter three through 4,096 X, Y vertices separated by semicolons.');
    const parsed = parts.map(parsePixelStampAnchor);
    if (parsed.some(point => !point)) throw new Error('Enter whole signed X, Y vertices between -16777216 and 16777216, separated by semicolons.');
    const vertices = parsed as PixelPoint[];
    if (new Set(vertices.map(point => `${point.x},${point.y}`)).size < 3) throw new Error('Enter at least three distinct polygon vertices.');
    const points = rasterizeGridLasso(vertices).filter(point => opening.infinite || (point.x >= 0 && point.y >= 0 && point.x < opening.size.width && point.y < opening.size.height));
    if (!points.length) throw new Error('The polygon falls outside the finite canvas. Change the vertices.');
    opening.lassoVertices = vertices; return points;
  };
  const wandSelectionPoints = (opening: RectangleSelectionOpening, value: string) => {
    const entered = parsePixelStampAnchor(value); if (!entered) throw new Error('Enter whole X, Y pixel coordinates between -16777216 and 16777216.');
    const wand = opening.wand; if (!wand) throw new Error('Reopen Select connected pixels at coordinates.');
    const seed = wand.wrap ? wrapPixelPoint(entered, opening.size.width, opening.size.height) : entered;
    if (seed.x < 0 || seed.y < 0 || seed.x >= opening.size.width || seed.y >= opening.size.height) throw new Error('The seed is outside the sprite. Change the coordinate or reopen with Wrap edit.');
    const result = floodPixelRegion({ ...opening.size, start: seed, read: wand.read });
    if (!result.ok) throw new Error(pixelToolLimitMessage('Magic-wand selection', result));
    const points = pixelRegionPoints(result.runs); if (!points.length) throw new Error('No connected pixels were selected.');
    wand.preview = { seed, sourceIndex: wand.read(seed.x, seed.y), runs: result.runs }; return points;
  };
  const rectangleSelectionPoints = (opening: RectangleSelectionOpening, value: string) => {
    if (opening.cached?.value === value) return opening.cached.points;
    if (opening.lasso) { const points = lassoSelectionPoints(opening, value); opening.cached = { value, points }; return points; }
    if (opening.wand) { const points = wandSelectionPoints(opening, value); opening.cached = { value, points }; return points; }
    const coordinates = parsePixelShapeCoordinates(value); if (!coordinates) throw new Error('Enter start X, Y; end X, Y as whole coordinates between -16777216 and 16777216.');
    const points = rasterizeGridRectangle(coordinates.start, coordinates.end, opening.infinite ? undefined : opening.size);
    if (!points.length) throw new Error(opening.kind === 'tile' ? 'The rectangle falls outside the finite map. Change the endpoints.' : 'The rectangle falls outside the sprite. Change the endpoints.');
    opening.cached = { value, points }; return points;
  };
  const rectangleSelectionError = (opening: RectangleSelectionOpening, value: string): string | undefined => {
    if (!rectangleSelectionCurrent(opening)) return opening.lasso ? 'The selection, frame or target changed. Reopen Select polygon at coordinates.' : opening.wand ? 'The selection, frame, target or Wrap setting changed. Reopen Select connected pixels at coordinates.' : 'The selection, frame or target changed. Reopen Select rectangle at coordinates.';
    try { rectangleSelectionPoints(opening, value); }
    catch (error) { return error instanceof Error ? error.message : 'The rectangle selection could not be planned.'; }
  };
  const previewRectangleSelection = (opening: RectangleSelectionOpening, value: string) => {
    try {
      const points = rectangleSelectionPoints(opening, value), bounds = pixelSelectionBounds(points)!;
      if (opening.lasso && opening.lassoVertices) return <><span>{points.length} selected {opening.kind === 'tile' ? 'tiles' : 'pixels'} · {opening.lassoVertices.length} polygon vertices · {opening.infinite ? 'logical' : 'clipped'} bounds {bounds.x}, {bounds.y}, {bounds.width} × {bounds.height}</span>
        <svg role="img" aria-label="Lasso polygon outline preview" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="240" height="160"><polygon points={[...new Map(opening.lassoVertices.map(point => [`${point.x},${point.y}`, point] as const)).values()].map(point => `${point.x + 0.5},${point.y + 0.5}`).join(' ')} fill="none" stroke="#55aaff" strokeWidth="0.05" /></svg>
        <small>Outline preview. This replaces the grid selection; canvas contents stay unchanged. Lasso work limits apply before finite clipping. Wrap and symmetry do not affect selection.</small></>;
      const wand = opening.wand?.preview;
      if (wand) return <><span>Seed {wand.seed.x}, {wand.seed.y} · index {wand.sourceIndex} · {points.length} connected pixels · {wand.runs.length} row runs</span>
        {wand.runs.length <= 20_000 && <svg role="img" aria-label="Connected pixel selection preview" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="240" height="160">{wand.runs.map((run, i) => <rect key={i} x={run.x} y={run.y} width={run.length} height="1" fill="#55aaff" />)}</svg>}
        <small>{wand.runs.length > 20_000 ? 'Large selection: cell and run counts shown. ' : ''}This replaces the grid selection. Pixel contents stay unchanged; Wrap normalizes only the seed.</small></>;
      return <><span>{points.length} selected {opening.kind === 'tile' ? 'tiles' : 'pixels'} · {opening.infinite ? 'logical' : 'clipped'} bounds {bounds.x}, {bounds.y}, {bounds.width} × {bounds.height}</span><svg role="img" aria-label="Rectangle selection bounds preview" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="240" height="160"><rect x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} fill="#55aaff50" stroke="#55aaff" strokeWidth="0.05" /></svg><small>This replaces the grid selection. Canvas contents stay unchanged.</small></>;
    } catch { return <span>{opening.lasso ? 'Enter at least three X, Y vertices separated by semicolons to preview a closed lasso.' : opening.wand ? 'Enter an X, Y seed to preview connected pixels.' : opening.infinite ? 'Enter start X, Y; end X, Y to preview a logical tile rectangle.' : 'Enter start X, Y; end X, Y to preview a clipped rectangle.'}</span>; }
  };
  const confirmRectangleSelection = async (opening: RectangleSelectionOpening, value: string) => {
    if (opening.pending) return;
    const error = rectangleSelectionError(opening, value); if (error) throw new Error(error);
    const points = rectangleSelectionPoints(opening, value); opening.pending = true;
    try {
      lassoDraftRef.current = undefined; setSelectionOffset(undefined); setLassoPath([]); setSelection(points);
      if (rectangleSelectionCurrent(opening, points)) closeRectangleSelection(opening);
    } finally { opening.pending = false; }
  };
  const pixelSampleCurrent = (opening: PixelSampleOpening) => mountedRef.current && pixelSampleOpeningRef.current === opening && !opening.retired && opening.ownsAction()
    && frameEditRef.current?.owner !== frameActions && opening.configurationEpoch === stampPlacementConfigurationEpochRef.current && opening.wrap === wrapEditingRef.current
    && readFrameId() === opening.action.context.frameId && selectionActionCurrent(opening.action);
  const closePixelSample = (opening: PixelSampleOpening) => {
    if (pixelSampleOpeningRef.current !== opening) return;
    opening.retired = true; setPixelSampleOpen(undefined);
  };
  const openPixelSample = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || pixelSampleSourceRef.current?.source !== source || pixelSampleSourceRef.current?.lease !== pixelSampleSourceLease
      || !mountedRef.current || !sprite || tool !== 'eyedropper' || !activeFrameId || !isCurrentFrameSource() || frameEditRef.current?.owner === frameActions
      || pixelSampleOpeningRef.current || regionPlacementOpeningRef.current || brushPlacementOpeningRef.current || stampPlacementOpeningRef.current || tileStampPlacementOpeningRef.current || currentTilePlacementOpeningRef.current) return;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite.id, frameId: activeFrameId, entityId: selectedEntityId, tool };
    if (!pixelGestureContextMatches(context, readGestureContext()) || wrapEditing !== wrapEditingRef.current) return;
    const action = beginSelectionAction();
    setPixelSampleOpen({ id: createId('pixel-sample'), action, size: { width: sprite.width, height: sprite.height }, read: compositePixelReader(sprite, activeFrameId),
      colors: (activePaletteOverride ?? document.palette).map(entry => entry.color), paletteLength: document.palette.length, wrap: wrapEditingRef.current,
      configurationEpoch: stampPlacementConfigurationEpochRef.current, ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false });
  };
  const pixelSampleValue = (opening: PixelSampleOpening, value: string) => {
    const entered = parsePixelStampAnchor(value); if (!entered) throw new Error('Enter whole X, Y pixel coordinates between -16777216 and 16777216.');
    const point = opening.wrap ? wrapPixelPoint(entered, opening.size.width, opening.size.height) : entered;
    if (point.x < 0 || point.y < 0 || point.x >= opening.size.width || point.y >= opening.size.height) throw new Error('The sample is outside the sprite. Change the coordinate or reopen with Wrap edit.');
    const index = opening.read(point.x, point.y);
    if (!Number.isInteger(index) || index < 0 || index >= opening.paletteLength) throw new Error('The sampled palette index is unavailable. Inspect the source before reopening.');
    const color = opening.colors[index]; if (!color) throw new Error('The sampled palette color is unavailable. Inspect the source before reopening.');
    return { point, index, color };
  };
  const pixelSampleError = (opening: PixelSampleOpening, value: string): string | undefined => {
    if (!pixelSampleCurrent(opening)) return 'The sampled frame, target or Wrap setting changed. Reopen Sample color at coordinates.';
    try { pixelSampleValue(opening, value); }
    catch (error) { return error instanceof Error ? error.message : 'The pixel could not be sampled.'; }
  };
  const previewPixelSample = (opening: PixelSampleOpening, value: string) => {
    try { const sample = pixelSampleValue(opening, value); return <><span>Pixel {sample.point.x}, {sample.point.y} · palette index {sample.index}</span><span className="palette-swatch" style={{ background: sample.color }} aria-label={`Sampled color ${sample.color}`} /><small>{sample.index === 0 ? 'Transparent palette index zero.' : sample.color} Use palette index changes the chosen paint color.</small></>; }
    catch { return <span>Enter X, Y to preview one pixel from the captured visible frame.</span>; }
  };
  const confirmPixelSample = async (opening: PixelSampleOpening, value: string) => {
    if (opening.pending) return;
    const error = pixelSampleError(opening, value); if (error) throw new Error(error);
    const sample = pixelSampleValue(opening, value); opening.pending = true;
    try {
      setPixelIndex(sample.index);
      if (!pixelSampleCurrent(opening)) return;
      useEditorStore.getState().setColor(sample.color.slice(0, 7));
      if (pixelSampleCurrent(opening)) closePixelSample(opening);
    }
    finally { opening.pending = false; }
  };
  const regionPlacementCurrent = (opening: RegionPlacementOpening, committed = false) => {
    if (!mountedRef.current || regionPlacementOpeningRef.current !== opening || opening.retired || !opening.ownsAction() || frameEditRef.current?.owner === frameActions
      || opening.configurationEpoch !== stampPlacementConfigurationEpochRef.current || opening.wrap !== wrapEditingRef.current || readFrameId() !== opening.action.context.frameId || !selectionActionCurrent(opening.action, committed)) return false;
    const live = currentTimelineSprite(); const layer = live && editableSpriteLayer(live, opening.action.context.entityId);
    const cel = live && layer && opening.action.context.frameId ? pixelRawCelForFrame(live, layer.id, opening.action.context.frameId) : undefined;
    return Boolean(live && live.width === opening.size.width && live.height === opening.size.height && cel?.id === opening.celId && !cel.linkedToCelId && cel.revision === opening.celRevision + (committed ? 1 : 0));
  };
  const closeRegionPlacement = (opening: RegionPlacementOpening) => {
    if (regionPlacementOpeningRef.current !== opening) return;
    opening.unsubscribe?.(); opening.retired = true; setRegionPlacementOpen(undefined);
  };
  const openRegionPlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || regionPlacementSourceRef.current?.source !== source || regionPlacementSourceRef.current?.lease !== regionPlacementSourceLease
      || !mountedRef.current || !sprite || (tool !== 'fill' && tool !== 'replace') || !isCurrentFrameSource() || frameEditRef.current?.owner === frameActions
      || regionPlacementOpeningRef.current || brushPlacementOpeningRef.current || stampPlacementOpeningRef.current || tileStampPlacementOpeningRef.current || currentTilePlacementOpeningRef.current) return;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite.id, frameId: activeFrameId, entityId: selectedEntityId, tool };
    const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id; const cel = layerId && activeFrameId ? pixelRawCelForFrame(sprite, layerId, activeFrameId) : undefined;
    if (!cel || cel.linkedToCelId || !pixelGestureContextMatches(context, readGestureContext()) || wrapEditing !== wrapEditingRef.current || paletteSelectionIndex(useEditorStore.getState().pixelIndex, document.palette.length) !== pixelIndex) return;
    const action = beginSelectionAction();
    const opening: RegionPlacementOpening = { id: createId('region-placement'), action, tool, paletteIndex: pixelIndex, colors: (activePaletteOverride ?? document.palette).map(entry => entry.color),
      size: { width: sprite.width, height: sprite.height }, read: compositePixelReader(sprite, activeFrameId!), celId: cel.id, celRevision: cel.revision,
      wrap: wrapEditingRef.current, configurationEpoch: stampPlacementConfigurationEpochRef.current, ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false };
    opening.unsubscribe = useEditorStore.subscribe(state => { if (paletteSelectionIndex(state.pixelIndex, document.palette.length) !== opening.paletteIndex) opening.retired = true; });
    setRegionPlacementOpen(opening);
  };
  const regionPlacementPlan = (opening: RegionPlacementOpening, value: string) => {
    if (opening.cached?.value === value) return opening.cached.plan;
    const entered = parsePixelStampAnchor(value); if (!entered) throw new Error('Enter whole X, Y pixel coordinates between -16777216 and 16777216.');
    const seed = opening.wrap ? wrapPixelPoint(entered, opening.size.width, opening.size.height) : entered;
    if (seed.x < 0 || seed.y < 0 || seed.x >= opening.size.width || seed.y >= opening.size.height) throw new Error('The seed is outside the sprite. Change the coordinate or reopen with Wrap edit.');
    const sourceIndex = opening.read(seed.x, seed.y);
    if (sourceIndex === opening.paletteIndex) throw new Error('The source and replacement palette indices are identical. Choose another palette index and reopen.');
    const result = opening.tool === 'fill' ? floodPixelRegion({ ...opening.size, start: seed, read: opening.read }) : replacePixelRegion({ ...opening.size, matchIndex: sourceIndex, read: opening.read });
    if (!result.ok) throw new Error(pixelToolLimitMessage(opening.tool === 'fill' ? 'Pixel flood fill' : 'Pixel color replacement', result));
    if (!result.runs.length) throw new Error('The pixel operation would not change any cells.');
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const run of result.runs) { minX = Math.min(minX, run.x); minY = Math.min(minY, run.y); maxX = Math.max(maxX, run.x + run.length - 1); maxY = Math.max(maxY, run.y); }
    const plan = { seed, sourceIndex, cellCount: result.cellCount, runs: result.runs.map(run => ({ ...run, index: opening.paletteIndex })), bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } };
    opening.cached = { value, plan }; return plan;
  };
  const regionPlacementError = (opening: RegionPlacementOpening, value: string): string | undefined => {
    if (!regionPlacementCurrent(opening)) return 'The target, palette or Wrap setting changed. Reopen the coordinate action.';
    try { regionPlacementPlan(opening, value); }
    catch (error) { return error instanceof Error ? error.message : 'The pixel region could not be planned.'; }
  };
  const previewRegionPlacement = (opening: RegionPlacementOpening, value: string) => {
    let plan: ReturnType<typeof regionPlacementPlan>;
    try { plan = regionPlacementPlan(opening, value); }
    catch { return <span>Enter an X, Y seed to preview the captured pixel region.</span>; }
    return <><strong>{opening.tool === 'fill' ? 'Connected fill region' : 'Matching color across the frame'}</strong><span>Seed {plan.seed.x}, {plan.seed.y} · index {plan.sourceIndex} → {opening.paletteIndex} · {plan.cellCount} addressed cells · {plan.runs.length} row runs</span>
      {plan.runs.length <= 20_000 && <svg role="img" aria-label="Pixel region placement preview" viewBox={`${plan.bounds.x} ${plan.bounds.y} ${plan.bounds.width} ${plan.bounds.height}`} width="240" height="160" style={{ imageRendering: 'pixelated' }}>{plan.runs.map((run, i) => <rect key={i} x={run.x} y={run.y} width={run.length} height="1" fill={opening.paletteIndex === 0 ? '#ffffff80' : opening.colors[opening.paletteIndex] ?? '#ff00ff'} />)}</svg>}
      <small>{plan.runs.length > 20_000 ? 'Large region: cell and run counts shown. ' : ''}Regions read the captured visible composite and write only the selected cel.{opening.paletteIndex === 0 ? ' Index zero erases existing pixels.' : ''}</small></>;
  };
  const paintRegionPlacement = async (opening: RegionPlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = regionPlacementError(opening, value); if (error) throw new Error(error);
    const plan = regionPlacementPlan(opening, value); opening.pending = true;
    let lock: Awaited<ReturnType<typeof window.aidraw.acquireHumanLock>> | undefined;
    try {
      lock = await window.aidraw.acquireHumanLock({ documentId: opening.action.context.documentId, region: { kind: 'pixel', assetId: opening.action.context.assetId, ...plan.bounds } });
      if (!regionPlacementCurrent(opening)) throw new Error('The target, palette or Wrap setting changed. Reopen the coordinate action.');
      if (!lock.acquired) throw new Error(lock.reason ?? 'The addressed pixels are busy. The region was not applied.');
      const committed = await applySelectionAction(opening.action, opening.tool === 'fill' ? 'Fill at coordinates' : 'Replace color at coordinates', [{ kind: 'pixel.cel.region', spriteId: opening.action.context.assetId, celId: opening.celId, runs: plan.runs, expectedRevision: opening.celRevision }]);
      if (committed && regionPlacementCurrent(opening, true)) closeRegionPlacement(opening);
      else if (regionPlacementCurrent(opening)) throw new Error('The pixel region was not applied. Check the canvas before trying again.');
    } finally {
      try { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      finally { opening.pending = false; }
    }
  };
  const brushPlacementCurrent = (opening: BrushPlacementOpening, committed = false) =>
    mountedRef.current && brushPlacementOpeningRef.current === opening && !opening.retired && opening.ownsAction()
    && frameEditRef.current?.owner !== frameActions && opening.configurationEpoch === stampPlacementConfigurationEpochRef.current
    && opening.wrap === wrapEditingRef.current && readFrameId() === opening.action.context.frameId && selectionActionCurrent(opening.action, committed);
  const closeBrushPlacement = (opening: BrushPlacementOpening) => {
    if (brushPlacementOpeningRef.current !== opening) return;
    opening.unsubscribe?.(); opening.retired = true; setBrushPlacementOpen(undefined);
  };
  const openBrushPlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || brushPlacementSourceRef.current?.source !== source || brushPlacementSourceRef.current?.lease !== brushPlacementSourceLease
      || !mountedRef.current || !sprite || (tool !== 'pencil' && tool !== 'eraser' && tool !== 'line' && tool !== 'rectangle' && tool !== 'ellipse') || !isCurrentFrameSource() || frameEditRef.current?.owner === frameActions
      || brushPlacementOpeningRef.current || stampPlacementOpeningRef.current || tileStampPlacementOpeningRef.current) return;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite.id, frameId: activeFrameId, entityId: selectedEntityId, tool };
    if (!activeFrameId || readFrameId() !== activeFrameId || !pixelGestureContextMatches(context, readGestureContext()) || !editableSpriteLayer(sprite, selectedEntityId)) return;
    const shape = tool === 'line' || tool === 'rectangle' || tool === 'ellipse';
    const diameter = shape ? 1 : Math.max(1, Math.round(brushSize)); const state = useEditorStore.getState();
    const axes = effectiveSpriteSymmetry(state.symmetryPreferences, { documentId: document.id, spriteId: sprite.id, width: sprite.width, height: sprite.height });
    if ((!shape && Math.max(1, Math.round(state.brushSize)) !== diameter) || wrapEditing !== wrapEditingRef.current
      || axes.mode !== symmetry.mode || axes.horizontalAxis !== symmetry.horizontalAxis || axes.verticalAxis !== symmetry.verticalAxis
      || (tool !== 'eraser' && paletteSelectionIndex(state.pixelIndex, document.palette.length) !== pixelIndex)) return;
    let stencil: PixelPoint[];
    try { assertPixelPreviewWork(diameter * diameter); stencil = brushPoints({ x: 0, y: 0 }, diameter); }
    catch { notify('The brush footprint is unavailable. Choose a smaller valid brush size.', 'warning'); return; }
    const action = beginSelectionAction();
    const opening: BrushPlacementOpening = { id: createId('brush-placement'), action, stencil, diameter, tool, paletteIndex: tool === 'eraser' ? 0 : pixelIndex,
      size: { width: sprite.width, height: sprite.height }, colors: (activePaletteOverride ?? document.palette).map(entry => entry.color), wrap: wrapEditingRef.current,
      symmetry: { ...symmetry }, configurationEpoch: stampPlacementConfigurationEpochRef.current, ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false };
    opening.unsubscribe = useEditorStore.subscribe(state => {
      const axes = effectiveSpriteSymmetry(state.symmetryPreferences, { documentId: action.context.documentId, spriteId: action.context.assetId, ...opening.size });
      if (((opening.tool === 'pencil' || opening.tool === 'eraser') && Math.max(1, Math.round(state.brushSize)) !== opening.diameter) || axes.mode !== opening.symmetry.mode || axes.horizontalAxis !== opening.symmetry.horizontalAxis || axes.verticalAxis !== opening.symmetry.verticalAxis
        || (opening.tool !== 'eraser' && paletteSelectionIndex(state.pixelIndex, document.palette.length) !== opening.paletteIndex)) opening.retired = true;
    });
    setBrushPlacementOpen(opening);
  };
  const brushPlacementCells = (opening: BrushPlacementOpening, value: string) => {
    const copies = opening.symmetry.mode === 'both' ? 4 : opening.symmetry.mode === 'none' ? 1 : 2;
    let authored: PixelPoint[];
    if (opening.tool === 'line' || opening.tool === 'rectangle' || opening.tool === 'ellipse') {
      const coordinates = parsePixelShapeCoordinates(value); if (!coordinates) throw new Error('Enter start X, Y; end X, Y as whole coordinates between -16777216 and 16777216.');
      const { start, end } = coordinates; const lineLength = pixelPreviewLineLength(start, end);
      const shapeCells = opening.tool === 'line' ? lineLength : 2 * (Math.abs(end.x - start.x) + Math.abs(end.y - start.y) + 2);
      assertPixelPreviewWork(shapeCells * copies);
      authored = frameChanges(opening.tool, start, end);
    } else {
      const anchor = parsePixelStampAnchor(value); if (!anchor) throw new Error('Enter whole X, Y pixel coordinates between -16777216 and 16777216.');
      assertPixelPreviewWork(opening.stencil.length * copies);
      authored = opening.stencil.map(offset => ({ x: anchor.x + offset.x, y: anchor.y + offset.y }));
    }
    const reflected = expandSpriteSymmetry(authored, opening.symmetry);
    const points = opening.wrap ? wrapPixelPoints(reflected, opening.size.width, opening.size.height) : reflected.filter(point => point.x >= 0 && point.y >= 0 && point.x < opening.size.width && point.y < opening.size.height);
    return uniqueChanges(points, opening.paletteIndex);
  };
  const brushPlacementError = (opening: BrushPlacementOpening, value: string): string | undefined => {
    if (!brushPlacementCurrent(opening)) return 'The brush, target or placement settings changed. Reopen the coordinate action.';
    try { return brushPlacementCells(opening, value).length ? undefined : 'The brush falls outside the sprite. Change the center or reopen with Wrap edit.'; }
    catch (error) { return error instanceof Error ? error.message : 'The brush could not be placed.'; }
  };
  const previewBrushPlacement = (opening: BrushPlacementOpening, value: string) => {
    let cells: ReturnType<typeof brushPlacementCells>;
    try { cells = brushPlacementCells(opening, value); }
    catch { return <span>{['line', 'rectangle', 'ellipse'].includes(opening.tool) ? 'Enter start X, Y; end X, Y to preview the outline.' : 'Enter an X, Y center to preview the brush footprint.'}</span>; }
    const shape = ['line', 'rectangle', 'ellipse'].includes(opening.tool); const bounds = pixelSelectionBounds(cells);
    const coordinates = shape ? parsePixelShapeCoordinates(value)! : undefined; const anchor = coordinates?.start ?? parsePixelStampAnchor(value)!;
    return <><strong>{shape ? opening.tool : opening.tool === 'eraser' ? 'Eraser' : 'Pencil'} footprint</strong><span>{shape ? `1px outline · from ${anchor.x}, ${anchor.y} to ${coordinates!.end.x}, ${coordinates!.end.y}` : `${opening.diameter}px brush · center ${anchor.x}, ${anchor.y}`} · {cells.length} addressed cells{opening.wrap ? ' · Wrap edit' : ''}</span>
      {bounds && cells.length <= 20_000 && <svg role="img" aria-label="Brush placement preview" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="240" height="160" style={{ imageRendering: 'pixelated' }}>{cells.map(cell => <rect key={`${cell.x},${cell.y}`} x={cell.x} y={cell.y} width="1" height="1" fill={cell.index === 0 ? '#ffffff80' : opening.colors[cell.index] ?? '#ff00ff'} />)}</svg>}
      <small>{cells.length > 20_000 ? 'Large footprint: cell count shown. ' : ''}{opening.paletteIndex === 0 ? 'Index zero erases existing pixels.' : `Palette index ${opening.paletteIndex}`}</small></>;
  };
  const paintPlacedBrush = async (opening: BrushPlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = brushPlacementError(opening, value); if (error) throw new Error(error);
    const cells = brushPlacementCells(opening, value), bounds = pixelSelectionBounds(cells)!;
    const layerId = sprite && editableSpriteLayer(sprite, opening.action.context.entityId)?.id;
    const cel = sprite && layerId && opening.action.context.frameId ? celFor(sprite, layerId, opening.action.context.frameId) : undefined;
    if (!sprite || !cel) throw new Error('The writable cel is unavailable. Reopen the coordinate action.');
    opening.pending = true; let lock: Awaited<ReturnType<typeof window.aidraw.acquireHumanLock>> | undefined;
    try {
      lock = await window.aidraw.acquireHumanLock({ documentId: opening.action.context.documentId, region: { kind: 'pixel', assetId: opening.action.context.assetId, ...bounds } });
      if (!brushPlacementCurrent(opening)) throw new Error('The brush, target or placement settings changed. Reopen the coordinate action.');
      if (!lock.acquired) throw new Error(lock.reason ?? 'The addressed pixels are busy. The brush was not applied.');
      const committed = await applySelectionAction(opening.action, opening.tool === 'eraser' ? 'Erase at coordinates' : ['line', 'rectangle', 'ellipse'].includes(opening.tool) ? `Draw ${opening.tool} at coordinates` : 'Paint at coordinates', [{ kind: 'pixel.cel.set', spriteId: opening.action.context.assetId, celId: cel.id, changes: cells, expectedRevision: cel.revision }]);
      if (committed && brushPlacementCurrent(opening, true)) closeBrushPlacement(opening);
      else if (brushPlacementCurrent(opening)) throw new Error('The brush was not applied. Check the canvas before trying again.');
    } finally {
      try { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      finally { opening.pending = false; }
    }
  };
  const openStampDialog = (library: boolean) => {
    void cancelGesture(); pauseFramePlayback(); frameActions.supersede(); stampChoiceIntent.current += 1;
    setStampCaptureOpen(library ? undefined : createId('stamp-capture-dialog'));
    setStampLibraryOpen(library ? createId('stamp-library-dialog') : undefined);
  };

  const transformSelection = async (transform: PixelSelectionTransform, offset: PixelPoint = { x: 0, y: 0 }) => {
    if (!selection.length) return;
    const action = beginSelectionAction(); if (!selectionActionCurrent(action)) return;
    if (tilemap) {
      const layer = activeTileLayerEntry?.layer;
      if (!layer || layer.type !== 'tile' || !layer.chunks) return;
      const result = transformGridSelection(selection, (x, y) => readTileAt(layer.chunks!, x, y), transform, tilemap.infinite ? undefined : { width: tilemap.width, height: tilemap.height }, offset, 0);
      const bounds = pixelSelectionBounds([...selection, ...result.selection]); if (!bounds) return;
      const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'tile', assetId: tilemap.id, ...bounds } }); if (!lock.acquired) { if (selectionActionCurrent(action)) notify(`${lock.reason ?? 'The selected cells are busy.'} The selection action was not applied.`, 'warning'); return; }
      try {
        if (await applySelectionAction(action, transform.replaceAll('-', ' ') + ' tile selection', [{ kind: 'pixel.tilemap.set', mapId: tilemap.id, layerId: layer.id, changes: result.changes.map((entry) => ({ x: entry.x, y: entry.y, gid: entry.value })), expectedRevision: layer.revision }])) {
          setSelection(result.selection); if (result.dropped) notify(result.dropped + ' selected tile' + (result.dropped === 1 ? '' : 's') + ' fell outside the finite map and was clipped.', 'warning');
        }
      } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      return;
    }
    if (!sprite || !activeFrameId) return;
    const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id; const cel = layerId ? celFor(sprite, layerId, activeFrameId) : undefined;
    if (!cel) return;
    const result = transformPixelSelection(selection, (x, y) => readPixel(cel, x, y), transform, { width: sprite.width, height: sprite.height }, offset);
    const destination = result.destinationBounds; const source = result.sourceBounds;
    const left = Math.min(source.x, destination?.x ?? source.x); const top = Math.min(source.y, destination?.y ?? source.y); const right = Math.max(source.x + source.width, destination ? destination.x + destination.width : source.x + source.width); const bottom = Math.max(source.y + source.height, destination ? destination.y + destination.height : source.y + source.height);
    const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'pixel', assetId: sprite.id, x: left, y: top, width: right - left, height: bottom - top } });
    if (!lock.acquired) { if (selectionActionCurrent(action)) notify(`${lock.reason ?? 'The selected cells are busy.'} The selection action was not applied.`, 'warning'); return; }
    try {
      if (await applySelectionAction(action, `${transform.replaceAll('-', ' ')} selection`, [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: result.changes, expectedRevision: cel.revision }])) {
        setSelection(result.selection);
        if (result.dropped) notify(`${result.dropped} selected pixel${result.dropped === 1 ? '' : 's'} fell outside the sprite and were clipped.`, 'warning');
      }
    } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
  };

  const changeVariantSeed = (seed: number, label: string) => {
    if (!tilemap || seed === variantSeed) return false;
    const map = structuredClone(tilemap);
    map.properties[TILE_VARIANT_SEED_PROPERTY] = seed;
    return apply(label, [{ kind: 'pixel.asset.replace', asset: map, expectedRevision: tilemap.revision }], document.revision);
  };

  const deleteSelection = async (action = beginSelectionAction()) => {
    if (!selection.length || !selectionActionCurrent(action)) return;
    if (tilemap) {
      const layer = activeTileLayerEntry?.layer; const bounds = pixelSelectionBounds(selection);
      if (!layer || layer.type !== 'tile' || !bounds) return;
      const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'tile', assetId: tilemap.id, ...bounds } }); if (!lock.acquired) { if (selectionActionCurrent(action)) notify(`${lock.reason ?? 'The selected cells are busy.'} The selection action was not applied.`, 'warning'); return; }
      try { if (await applySelectionAction(action, 'Delete selected tiles', [{ kind: 'pixel.tilemap.set', mapId: tilemap.id, layerId: layer.id, changes: selection.map((point) => ({ ...point, gid: 0 })), expectedRevision: layer.revision }])) setSelection([]); }
      finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      return;
    }
    if (!sprite || !activeFrameId) return;
    const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id; const cel = layerId ? celFor(sprite, layerId, activeFrameId) : undefined; const bounds = pixelSelectionBounds(selection);
    if (!cel || !bounds) return;
    const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'pixel', assetId: sprite.id, ...bounds } });
    if (!lock.acquired) { if (selectionActionCurrent(action)) notify(`${lock.reason ?? 'The selected cells are busy.'} The selection action was not applied.`, 'warning'); return; }
    try { if (await applySelectionAction(action, 'Delete selected pixels', [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: uniqueChanges(selection, 0), expectedRevision: cel.revision }])) setSelection([]); }
    finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
  };

  const copyLocalSelection = async (): Promise<boolean> => {
    if (!selection.length) { notify('Select pixels or tiles before copying.', 'warning'); return false; }
    if (tilemap) {
      const layer = activeTileLayerEntry?.layer;
      if (!layer || layer.type !== 'tile' || !layer.chunks) return false;
      try { localSelectionClipboard = createTileSelectionClipboard(document, tilemap, captureGridSelection(selection, (x, y) => readTileAt(layer.chunks!, x, y))); }
      catch (error) { notify(error instanceof Error ? error.message : 'The tile selection could not be copied. The previous tile clipboard was kept.', 'warning'); return false; }
      setClipboardAvailable(true);
      notify(`Copied ${selection.length} selected tile${selection.length === 1 ? '' : 's'} to this project's tile clipboard.`, 'success'); return true;
    }
    if (!sprite || !activeFrameId) return false;
    const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id; const cel = layerId ? celFor(sprite, layerId, activeFrameId) : undefined; if (!cel) return false;
    const activePalette = pixelFramePaletteOverride(sprite, activeFrameId) ?? document.palette;
    const fragment: PixelSelectionFragment = {
      version: 1,
      kind: 'pixel-selection',
      sourceDocumentId: document.id,
      grid: captureGridSelection(selection, (x, y) => readPixel(cel, x, y)),
      palette: activePalette.map((entry) => entry.color),
    };
    try {
      await window.aidraw.writePixelSelectionClipboard(fragment);
      if (!frameActions.isCurrent()) return true;
      clipboardAvailabilityEpochRef.current += 1;
      setClipboardAvailable(true);
      notify(`Copied ${selection.length} selected pixel${selection.length === 1 ? '' : 's'} as private indexed data plus a standard PNG.`, 'success');
      return true;
    } catch (error) {
      if (frameActions.isCurrent()) notify(error instanceof Error ? error.message : 'The indexed pixel selection and standard PNG could not be written to the system clipboard.', 'warning');
      return false;
    }
  };

  const cutLocalSelection = async () => {
    const action = beginSelectionAction(); if (!selectionActionCurrent(action)) return;
    if (await copyLocalSelection() && selectionActionCurrent(action)) await deleteSelection(action);
  };

  const pasteLocalSelection = async () => {
    const action = beginSelectionAction(); if (!selectionActionCurrent(action)) return;
    if (tilemap) {
      const clipboard = localSelectionClipboard;
      if (!clipboard) { notify('This project has no copied tile selection.', 'warning'); return; }
      const origin = cursor ?? { x: clipboard.grid.originX, y: clipboard.grid.originY };
      try { assertTileSelectionClipboardCompatible(document, tilemap, clipboard); }
      catch (error) { notify(error instanceof Error ? error.message : 'The copied tiles are not compatible with this map. Nothing was pasted.', 'warning'); return; }
      const layer = activeTileLayerEntry?.layer; if (!layer || layer.type !== 'tile') return;
      const placed = placeGridClipboard(clipboard.grid, origin, tilemap.infinite ? undefined : { width: tilemap.width, height: tilemap.height }); const bounds = pixelSelectionBounds(placed.selection);
      if (!bounds) { notify('The pasted tile selection falls outside this finite map.', 'warning'); return; }
      const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'tile', assetId: tilemap.id, ...bounds } }); if (!lock.acquired) { if (selectionActionCurrent(action)) notify(`${lock.reason ?? 'The selected cells are busy.'} The selection action was not applied.`, 'warning'); return; }
      try {
        if (await applySelectionAction(action, 'Paste tile selection', [{ kind: 'pixel.tilemap.set', mapId: tilemap.id, layerId: layer.id, changes: placed.changes.map((entry) => ({ x: entry.x, y: entry.y, gid: entry.value })), expectedRevision: layer.revision }])) {
          setSelection(placed.selection);
          if (placed.dropped) notify(`${placed.dropped} pasted tile${placed.dropped === 1 ? '' : 's'} fell outside the finite map.`, 'warning');
        }
      } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      return;
    }
    if (!sprite || !activeFrameId) return;
    const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id; const cel = layerId ? celFor(sprite, layerId, activeFrameId) : undefined; if (!cel) return;
    let clipboard: Awaited<ReturnType<typeof window.aidraw.readPixelSelectionClipboard>>;
    try {
      clipboard = await window.aidraw.readPixelSelectionClipboard({
        documentId: document.id,
        expectedDocumentRevision: document.revision,
        spriteId: sprite.id,
        frameId: activeFrameId,
        celId: cel.id,
        origin: cursor ?? { x: 0, y: 0 },
      });
    }
    catch { if (frameActions.isCurrent() && selectionActionCurrent(action)) notify('The system clipboard could not be read safely.', 'warning'); return; }
    if (!selectionActionCurrent(action)) return;
    let plan: ReturnType<typeof planPixelSelectionPaste>;
    const standardPng = clipboard.status === 'png';
    if (clipboard.status === 'valid') {
      try {
        plan = planPixelSelectionPaste({
          document,
          spriteId: sprite.id,
          frameId: activeFrameId,
          celId: cel.id,
          origin: cursor ?? { x: clipboard.fragment.grid.originX, y: clipboard.fragment.grid.originY },
        }, clipboard.fragment);
      } catch (error) {
        notify(error instanceof Error ? error.message : 'The indexed pixel selection cannot be pasted.', 'warning');
        return;
      }
    } else if (clipboard.status === 'png' && clipboard.plan) {
      plan = clipboard.plan;
    } else {
      notify(clipboard.status === 'png' ? 'The standard PNG paste plan is unavailable.' : clipboard.message, 'warning');
      return;
    }
    const expectedPngDocumentRevision = standardPng ? plan.expectedDocumentRevision : undefined;
    if (standardPng && expectedPngDocumentRevision === undefined) { notify('The standard PNG paste plan is missing its document revision guard.', 'warning'); return; }
    const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'pixel', assetId: sprite.id, ...plan.bounds } }); if (!lock.acquired) { if (selectionActionCurrent(action)) notify(`${lock.reason ?? 'The selected cells are busy.'} The selection action was not applied.`, 'warning'); return; }
    try {
      let committed: boolean;
      if (standardPng) {
        if (expectedPngDocumentRevision === undefined) return;
        committed = await applySelectionAction(action, 'Paste standard PNG selection', plan.operations, expectedPngDocumentRevision);
      } else committed = await applySelectionAction(action, 'Paste pixel selection', plan.operations);
      if (committed) {
        setSelection(plan.selection);
        if (standardPng) notify('Pasted the standard PNG through the active frame palette; bitmap transparency became clear selected cells.', 'success');
        if (plan.dropped) notify(`${plan.dropped} pasted pixel${plan.dropped === 1 ? '' : 's'} fell outside the sprite.`, 'warning');
      }
    } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
  };

  const scaleSelection = async (scaleX: number, scaleY: number) => {
    const opening = selectionScaleOpen;
    if (!opening || selectionScaleOpeningRef.current !== opening || opening.pending || !frameActions.isCurrent()) return;
    const action = opening.action;
    if (!selectionViewIsCurrent() || !selectionActionCurrent(action)) { notify('The selection or its source changed. Close Scale and reopen it on the selection you want to edit.', 'warning'); return; }
    if (scaleX === 1 && scaleY === 1) { setSelectionScaleOpen(undefined); return; }
    opening.pending = true;
    const finish = (result: ReturnType<typeof scaleGridSelection>, committed: boolean) => {
      if (selectionScaleOpeningRef.current !== opening || !frameActions.isCurrent()) return;
      if (!committed) { notify('The selection was not scaled. Your scale entry was kept.', 'warning'); return; }
      setSelection(result.selection); setSelectionScaleOpen(undefined);
      if (result.dropped) notify(`${result.dropped} scaled ${tilemap ? 'tile' : 'pixel'}${result.dropped === 1 ? '' : 's'} fell outside the ${tilemap ? 'finite map' : 'sprite'}.`, 'warning');
    };
    try {
      if (tilemap) {
        const layer = activeTileLayerEntry?.layer; if (!layer || layer.type !== 'tile' || !layer.chunks) return;
        const result = scaleGridSelection(selection, (x, y) => readTileAt(layer.chunks!, x, y), scaleX, scaleY, tilemap.infinite ? undefined : { width: tilemap.width, height: tilemap.height }, 0); const bounds = pixelSelectionBounds([...selection, ...result.selection]); if (!bounds) return;
        const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'tile', assetId: tilemap.id, ...bounds } }); if (!lock.acquired) { finish(result, false); return; }
        try { finish(result, await applySelectionAction(action, `Scale tile selection ${scaleX}×${scaleY}`, [{ kind: 'pixel.tilemap.set', mapId: tilemap.id, layerId: layer.id, changes: result.changes.map((entry) => ({ x: entry.x, y: entry.y, gid: entry.value })), expectedRevision: layer.revision }])); }
        finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
        return;
      }
      if (!sprite || !activeFrameId) return; const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id; const cel = layerId ? celFor(sprite, layerId, activeFrameId) : undefined; if (!cel) return;
      const result = scaleGridSelection(selection, (x, y) => readPixel(cel, x, y), scaleX, scaleY, { width: sprite.width, height: sprite.height }, 0); const bounds = pixelSelectionBounds([...selection, ...result.selection]); if (!bounds) return;
      const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'pixel', assetId: sprite.id, ...bounds } }); if (!lock.acquired) { finish(result, false); return; }
      try { finish(result, await applySelectionAction(action, `Scale pixel selection ${scaleX}×${scaleY}`, [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: result.changes.map((entry) => ({ x: entry.x, y: entry.y, index: entry.value })), expectedRevision: cel.revision }])); }
      finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
    } finally { opening.pending = false; }
  };

  const captureSelectionAsStamp = async (name: string) => {
    const opening = stampCaptureOpen;
    if (!selection.length || !opening || stampCaptureOpeningRef.current !== opening) return;
    const current = beginStampAction(); if (!current()) return;
    if (tilemap) {
      const layer = activeTileLayerEntry?.layer;
      if (!layer || layer.type !== 'tile' || !layer.chunks) return;
      const stamp = captureTileStamp(createId('tile-stamp'), name, selection, (x, y) => readTileAt(layer.chunks!, x, y));
      if (await apply('Save reusable tile stamp', [{ kind: 'pixel.tile-stamps.replace', stamps: [...document.tileStamps, stamp] }]) && current(true) && stampCaptureOpeningRef.current === opening) { setActiveTileStampId(stamp.id); setStampCaptureOpen(undefined); }
      return;
    }
    if (!sprite || !activeFrameId) return;
    const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id; const cel = layerId ? celFor(sprite, layerId, activeFrameId) : undefined;
    if (!cel) return;
    const stamp = capturePixelStamp(createId('stamp'), name, selection, (x, y) => readPixel(cel, x, y));
    if (await apply('Save reusable pixel stamp', [{ kind: 'pixel.stamps.replace', stamps: [...document.stamps, stamp] }]) && current(true) && stampCaptureOpeningRef.current === opening) { setActiveStampId(stamp.id); setStampCaptureOpen(undefined); }
  };

  const transformActiveStamp = async (transform: PixelStampTransform) => {
    const current = beginStampAction(); if (!current()) return;
    if (tilemap) {
      if (!activeTileStamp) return;
      const stamps = document.tileStamps.map((stamp) => stamp.id === activeTileStamp.id ? transformTileStamp(stamp, transform) : stamp);
      await apply(transform.replaceAll('-', ' ') + ' tile stamp', [{ kind: 'pixel.tile-stamps.replace', stamps }]); return;
    }
    if (!activeStamp) return;
    const stamps = document.stamps.map((stamp) => stamp.id === activeStamp.id ? transformPixelStamp(stamp, transform) : stamp);
    await apply(`${transform.replaceAll('-', ' ')} stamp`, [{ kind: 'pixel.stamps.replace', stamps }]);
  };

  const deleteActiveStamp = async (button?: HTMLButtonElement) => {
    const current = beginStampAction(); if (!current()) return;
    const hadFocus = Boolean(button && window.document.activeElement === button);
    const choice = button?.parentElement?.querySelector<HTMLSelectElement>('select[aria-label="Active reusable stamp"], select[aria-label="Active reusable tile stamp"]');
    const restoreChoiceFocus = () => {
      const focused = window.document.activeElement;
      if (hadFocus && choice?.isConnected && (focused === button || (!button?.isConnected && focused === window.document.body))) choice.focus({ preventScroll: true });
    };
    if (tilemap) {
      if (!activeTileStamp) return;
      const stamps = document.tileStamps.filter((stamp) => stamp.id !== activeTileStamp.id);
      if (await apply('Delete reusable tile stamp', [{ kind: 'pixel.tile-stamps.replace', stamps }]) && current(true)) { restoreChoiceFocus(); setActiveTileStampId(stamps[0]?.id); }
      return;
    }
    if (!activeStamp) return;
    const stamps = document.stamps.filter((stamp) => stamp.id !== activeStamp.id);
    if (await apply('Delete reusable pixel stamp', [{ kind: 'pixel.stamps.replace', stamps }]) && current(true)) { restoreChoiceFocus(); setActiveStampId(stamps[0]?.id); }
  };

  const cancelGesture = useCallback((): Promise<void> => {
    const pendingLocks = [lockPromiseRef.current, mapObjectGestureRef.current?.lockPromise].filter((value): value is Promise<{ acquired: boolean; lockId?: string }> => Boolean(value));
    return cancelPixelGesture(() => {
      gestureEpochRef.current += 1;
      selectionNudgePendingRef.current = undefined;
      gestureContextRef.current = undefined;
      panGestureRef.current = undefined;
      lockPromiseRef.current = undefined; mapObjectGestureRef.current = undefined;
      mapTileGesturePlanRef.current = undefined;
      wangTerrainGesturePlanRef.current = undefined;
      lassoDraftRef.current = undefined;
      setStart(undefined); setPreview([]); setBulkPreview([]); setLassoPath([]); setStampPreview([]); setTileStampPreview([]); setSelectionOffset(undefined); setLockPromise(undefined); setMapObjectGesture(undefined);
    }, pendingLocks, (lockId) => window.aidraw.releaseHumanLock(lockId));
  }, [lockPromiseRef, mapObjectGestureRef, setStart, setPreview, setBulkPreview, setLassoPath, setStampPreview, setTileStampPreview, setSelectionOffset, setLockPromise, setMapObjectGesture]);

  useLayoutEffect(() => () => {
    void cancelGesture();
    setSelection([]); setCursor(undefined); setBitmapTextPoint(undefined); setSelectionScaleOpen(undefined); setGlyphMapperOpen(undefined); setGlyphSheetMapperOpen(undefined); setStampCaptureOpen(undefined); setStampLibraryOpen(undefined);
  }, [cancelGesture, document.id, document.activeAssetId, sprite?.id, setSelection, setCursor, setBitmapTextPoint, setSelectionScaleOpen, setStampCaptureOpen, setStampLibraryOpen]);

  useLayoutEffect(() => () => { setBitmapTextPoint(undefined); setGlyphMapperOpen(undefined); setGlyphSheetMapperOpen(undefined); setStampCaptureOpen(undefined); }, [activeFrameId, selectedEntityId, tool, setBitmapTextPoint, setStampCaptureOpen]);

  const readGestureContext = (): PixelGestureContext | undefined => {
    const state = useEditorStore.getState(); const current = state.snapshot?.activeDocument;
    if (current?.kind !== 'pixel') return undefined;
    const active = current.pixelAssets[current.activeAssetId];
    const targetId = active?.type === 'tileset' ? active.spriteAssetId : active?.id;
    if (!targetId) return undefined;
    return { documentId: current.id, documentRevision: current.revision, activeAssetId: current.activeAssetId, assetId: targetId, frameId: sprite ? activeFrameId : undefined, entityId: state.selectedEntityId, mapObjectSelection: state.selectedMapObjectOwner, tool: state.selectedTool };
  };

  const placeTileObject = async (event: ReactPointerEvent<HTMLCanvasElement>): Promise<void> => {
    if (!tilemap || selectedMapObjectOwner || event.button !== 0) return;
    const action = beginSelectionAction();
    if (!selectionActionCurrent(action)) return;
    const snapshot = useEditorStore.getState().snapshot;
    const liveDocument = snapshot?.activeDocument;
    if (!liveDocument || liveDocument.kind !== 'pixel' || liveDocument.id !== document.id) { notify('The active pixel document changed. Re-select the object layer and try again.', 'warning'); return; }
    const liveMap = liveDocument.pixelAssets[tilemap.id];
    if (!liveMap || liveMap.type !== 'tilemap' || liveMap.revision !== tilemap.revision) { notify('The map changed before tile-object placement. Re-observe the layer and try again.', 'warning'); return; }
    const liveEntry = composedVisibleTilemapLayers(liveMap).find((entry) => entry.layer.id === selectedEntityId && entry.layer.type === 'object');
    if (!liveEntry) { notify('Select one visible, unlocked object layer before placing a tile object. No other layer was chosen.', 'warning'); return; }
    if (!tileObjectTilesetId || !tileObjectTileset || tileObjectTileset.id !== tileObjectTilesetId) { notify('The selected tile-object tileset is no longer rendered. Re-observe the tileset and try again.', 'warning'); return; }
    let liveTileset: typeof tileObjectTileset;
    try { liveTileset = requireTileObjectPlacementTileset(liveDocument, liveMap, tileObjectTilesetId, tileObjectTileset.revision); }
    catch (error) { notify(`${error instanceof Error ? error.message : 'The selected tile-object tileset is no longer current.'} Re-observe its tile range and transform permissions, then try again.`, 'warning'); return; }
    const bounds = event.currentTarget.getBoundingClientRect();
    const layerTranslation = tilemapLayerScreenTranslation(liveEntry, pan, view.scale / liveMap.tileWidth);
    const point = clientPointToTilemapObjectAnchor(event.clientX, event.clientY, bounds, size, view, {
      orientation: liveMap.orientation, mapHeight: liveMap.height, tileWidth: liveMap.tileWidth, tileHeight: liveMap.tileHeight, layerTranslation,
    });
    let plan: ReturnType<typeof planTileObjectCreation>;
    try {
      plan = planTileObjectCreation(liveDocument, {
        mapId: liveMap.id,
        layerId: liveEntry.layer.id,
        tilesetId: tileObjectTilesetId,
        tileId: tileObjectPlacementTileId,
        transforms: activeTileTransforms,
        point,
        objectId: createId('map-tile-object'),
      });
    } catch (error) {
      notify(`${error instanceof Error ? error.message : 'The tile object could not be admitted.'} No map object was created.`, 'warning');
      return;
    }
    try {
      const lock = await window.aidraw.acquireHumanLock({ documentId: liveDocument.id, objectIds: [liveMap.id, liveTileset.id] });
      if (!lock.acquired) { if (frameActions.isCurrent() && selectionActionCurrent(action)) notify(lock.reason ?? 'The complete map is busy. No tile object was created.', 'warning'); return; }
      try {
        if (!selectionActionCurrent(action)) return;
        const lockedDocument = useEditorStore.getState().snapshot?.activeDocument;
        if (!lockedDocument || lockedDocument.kind !== 'pixel' || lockedDocument.id !== liveDocument.id) { notify('The active document changed while tile-object placement waited for its lock. Nothing was submitted.', 'warning'); return; }
        const lockedMap = lockedDocument.pixelAssets[liveMap.id];
        if (!lockedMap || lockedMap.type !== 'tilemap' || lockedMap.revision !== plan.expectedRevision || !lockedMap.tilesetIds.includes(liveTileset.id)) { notify('The map changed while tile-object placement waited for its lock. Re-observe it and try again.', 'warning'); return; }
        if (plan.expectedDocumentRevision !== undefined && lockedDocument.revision !== plan.expectedDocumentRevision) { notify('The image-collection project changed while tile-object placement waited for its lock. Re-observe it and try again.', 'warning'); return; }
        try { requireTileObjectPlacementTileset(lockedDocument, lockedMap, liveTileset.id, liveTileset.revision); }
        catch (error) { notify(`${error instanceof Error ? error.message : 'The selected tileset changed while placement waited for its lock.'} Re-observe it and try again.`, 'warning'); return; }
        const operations: CanvasOperation[] = [plan.operation];
        const committed = await applyGuarded('Place tile object', operations, plan.expectedDocumentRevision ?? action.context.documentRevision);
        if (committed && selectionActionCurrent(action, true)) {
          setSelectedMapObject({ documentId: document.id, mapId: tilemap.id, layerId: liveEntry.layer.id, objectId: plan.object.id }); setRightPanel('layers'); setTool('select');
        }
      } finally {
        if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId);
      }
    } catch { if (frameActions.isCurrent()) notify('Could not confirm tile-object placement. Check the map before trying again.', 'warning'); }
  };

  const coordinateNavigationPoseLive = (pose: CanvasCoordinateNavigationPose | undefined) => {
    if (!pose || !mountedRef.current || !frameActions.isCurrent()) return false;
    const state = useEditorStore.getState(), current = state.snapshot?.activeDocument;
    if (state.selectedTool !== 'hand' || current?.kind !== 'pixel' || current.id !== pose.documentId
      || current.activeAssetId !== pose.activeAssetId || state.zoom !== pose.zoom) return false;
    const active = current.pixelAssets[current.activeAssetId];
    const source = active?.type === 'tileset' ? (active.spriteAssetId ? current.pixelAssets[active.spriteAssetId] : undefined) : active;
    return (source?.type === 'sprite' || source?.type === 'tilemap') && source.id === pose.source.id && source.type === pose.source.type
      && canvasCoordinateGeometryKey(source) === pose.geometryKey
      && [pose.logical.width, pose.logical.height, pose.scale].every(value => Number.isFinite(value) && value > 0);
  };
  const coordinateNavigationCurrent = (opening: CanvasCoordinateNavigationOpening, pose: CanvasCoordinateNavigationPose | undefined, committed = false) => {
    return coordinateNavigationOpeningRef.current === opening && !opening.retired && opening.ownsAction() && coordinateNavigationPoseLive(pose)
      && pose!.documentId === opening.documentId && pose!.activeAssetId === opening.activeAssetId && pose!.source.id === opening.sourceId && pose!.source.type === opening.sourceType
      && (!committed || coordinateNavigationPoseRef.current === pose);
  };
  const closeCoordinateNavigation = (opening: CanvasCoordinateNavigationOpening) => {
    if (coordinateNavigationOpeningRef.current !== opening) return;
    opening.retired = true; setCoordinateNavigationOpen(undefined);
  };
  const openCoordinateNavigation = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget, pose = coordinateNavigationPose;
    if (event.defaultPrevented || !source.isConnected || coordinateNavigationSourceRef.current?.source !== source || coordinateNavigationSourceRef.current?.lease !== coordinateNavigationSourceLease
      || tool !== 'hand' || !pose || coordinateNavigationPoseRef.current !== pose || !coordinateNavigationPoseLive(pose) || coordinateNavigationOpeningRef.current) return;
    setCoordinateNavigationOpen({ id: createId('coordinate-navigation'), documentId: pose.documentId, activeAssetId: pose.activeAssetId, sourceId: pose.source.id, sourceType: pose.source.type,
      ownsAction: frameActions.captureCurrentAction(), setPan, retired: false });
  };
  const coordinateNavigationPlan = (opening: CanvasCoordinateNavigationOpening, pose: CanvasCoordinateNavigationPose | undefined, value: string, committed = false) => {
    if (!coordinateNavigationCurrent(opening, pose, committed)) throw new Error('The canvas changed. Reopen Go to coordinates.');
    if (value.length > 48) throw new Error('Use a coordinate draft of at most 48 characters.');
    const anchor = parseTileStampAnchor(value);
    if (!anchor) throw new Error('Enter whole X, Y coordinates between -16777216 and 16777216.');
    const source = pose!.source;
    const rect = source.type === 'sprite' ? { x: anchor.x, y: anchor.y, width: 1, height: 1 }
      : source.orientation === 'isometric' ? isometricCellRect(anchor.x, anchor.y, source.height, 1, source.tileHeight / source.tileWidth)
      : orthogonalCellRect(anchor.x, anchor.y, 1, source.tileHeight / source.tileWidth);
    const pan = { x: (pose!.logical.width / 2 - rect.x - rect.width / 2) * pose!.scale,
      y: (pose!.logical.height / 2 - rect.y - rect.height / 2) * pose!.scale };
    if (!Number.isFinite(pan.x) || !Number.isFinite(pan.y)) throw new Error('The canvas view is unavailable.');
    return { anchor, pan };
  };
  const coordinateNavigationError = (opening: CanvasCoordinateNavigationOpening, pose: CanvasCoordinateNavigationPose | undefined, value: string) => {
    try { coordinateNavigationPlan(opening, pose, value); return undefined; }
    catch (error) { return error instanceof Error ? error.message : 'The canvas view is unavailable.'; }
  };
  const previewCoordinateNavigation = (opening: CanvasCoordinateNavigationOpening, pose: CanvasCoordinateNavigationPose | undefined, value: string) => {
    if (coordinateNavigationError(opening, pose, value)) return undefined;
    const { anchor } = coordinateNavigationPlan(opening, pose, value);
    return <p>Center on {anchor.x}, {anchor.y} {opening.sourceType === 'sprite' ? 'pixels' : 'global grid tiles'}.</p>;
  };
  const goToCoordinates = (opening: CanvasCoordinateNavigationOpening, pose: CanvasCoordinateNavigationPose | undefined, value: string) => {
    const { pan } = coordinateNavigationPlan(opening, pose, value, true);
    opening.setPan(pan); closeCoordinateNavigation(opening);
  };

  const terrainPlacementCurrent = (opening: TerrainPlacementOpening, committed = false) => {
    if (!mountedRef.current || terrainPlacementOpeningRef.current !== opening || opening.retired || !opening.ownsAction() || !selectionActionCurrent(opening.action, committed)) return false;
    const state = useEditorStore.getState(), current = state.snapshot?.activeDocument;
    const map = current?.kind === 'pixel' ? current.pixelAssets[opening.map.id] : undefined;
    if (map?.type !== 'tilemap' || (map.revision !== opening.terrain.mapRevision && (!committed || map.revision !== opening.terrain.mapRevision + 1))) return false;
    const layer = resolveWritableMapTileLayer(map, state.selectedEntityId)?.layer;
    const tileset = current?.kind === 'pixel' ? current.pixelAssets[opening.terrain.tilesetId] : undefined;
    return layer?.type === 'tile' && Boolean(layer.chunks) && layer.id === opening.layerId
      && (layer.revision === opening.layerRevision || (committed && layer.revision === opening.layerRevision + 1))
      && tileset?.type === 'tileset' && tileset.revision === opening.terrain.tilesetRevision && map.tilesetIds.includes(tileset.id);
  };
  const closeTerrainPlacement = (opening: TerrainPlacementOpening) => {
    if (terrainPlacementOpeningRef.current !== opening) return;
    opening.retired = true; setTerrainPlacementOpen(undefined);
  };
  const openTerrainPlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || terrainPlacementSourceRef.current?.source !== source || terrainPlacementSourceRef.current?.lease !== terrainPlacementSourceLease
      || !mountedRef.current || !frameActions.isCurrent() || !tilemap || tool !== 'terrain' || !activeTileLayerEntry || terrainPlacementOpeningRef.current) return;
    const current = useEditorStore.getState().snapshot?.activeDocument;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: tilemap.id, frameId: undefined, entityId: selectedEntityId, tool };
    const layer = activeTileLayerEntry.layer;
    if (current?.kind !== 'pixel' || current.pixelAssets[current.activeAssetId] !== tilemap || !pixelGestureContextMatches(context, readGestureContext()) || layer.type !== 'tile' || !layer.chunks
      || resolveWritableMapTileLayer(tilemap, selectedEntityId)?.layer !== layer) return;
    let terrain: WangTerrainSelectionPlan;
    try { const observed = observeWangTerrainGesturePlan(); if (!observed) return; terrain = observed; }
    catch (error) { notify(error instanceof Error ? error.message : 'The selected Wang terrain is unavailable.', 'warning'); return; }
    const action = beginSelectionAction();
    setTerrainPlacementOpen({ id: createId('terrain-placement'), action, document: current, map: tilemap, terrain, layerId: layer.id, layerRevision: layer.revision,
      erase: terrainErase, choice: terrainPlacementChoice, ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false });
  };
  const terrainPlacementChanges = (opening: TerrainPlacementOpening, value: string) => {
    if (value.length > 48) throw new Error('Use a coordinate draft of at most 48 characters.');
    const anchor = parseTileStampAnchor(value); if (!anchor) throw new Error('Enter whole X, Y tile coordinates between -16777216 and 16777216.');
    const key = JSON.stringify([anchor.x, anchor.y]); if (opening.cached?.key === key) return opening.cached;
    const layer = opening.map.layers[opening.layerId];
    const tileAt = (x: number, y: number) => {
      const gid = decodeTiledGid(readTileAt(layer.chunks!, x, y)).gid;
      if (gid === 0) return undefined;
      const resolved = resolveTilesetForGid(opening.document, opening.map, gid);
      if (!resolved || resolved.tileset.id !== opening.terrain.tilesetId) throw new Error('Terrain cell (' + x + ', ' + y + ') contains a tile outside the captured tileset.');
      return resolved.localId;
    };
    const contains = (x: number, y: number) => opening.map.infinite || (x >= 0 && y >= 0 && x < opening.map.width && y < opening.map.height);
    const planned = planWangTerrainStroke(opening.terrain.wangSet, [anchor], opening.terrain.colorId, tileAt, { erase: opening.erase, contains });
    if (planned.status === 'unmatched') throw new Error(planned.unmatched.length + ' terrain cells need exact Wang mappings. Add those mappings before retrying; the complete plan was refused.');
    const changes = planned.changes.map(point => ({ x: point.x, y: point.y, gid: point.tileId + opening.terrain.tileset.firstGid }));
    if (!changes.length) throw new Error('The terrain already matches the captured choice. No tiles need changing.');
    opening.cached = { key, anchor, changes, targetChangeCount: planned.targetChangeCount, repairChangeCount: planned.repairChangeCount }; return opening.cached;
  };
  const terrainPlacementError = (opening: TerrainPlacementOpening, value: string): string | undefined => {
    if (!terrainPlacementCurrent(opening)) return 'The map, layer or terrain choice changed. Reopen terrain placement at coordinates.';
    try { terrainPlacementChanges(opening, value); return undefined; }
    catch (error) { return error instanceof Error ? error.message : 'The Wang terrain could not be planned.'; }
  };
  const previewTerrainPlacement = (opening: TerrainPlacementOpening, value: string) => {
    try {
      const placed = terrainPlacementChanges(opening, value), bounds = pixelSelectionBounds(placed.changes)!;
      return <><span>{opening.terrain.tileset.name} · {opening.terrain.wangSet.name} · anchor {placed.anchor.x}, {placed.anchor.y} · {placed.changes.length} changed tiles · {placed.repairChangeCount} neighboring repairs</span>
        {placed.changes.length <= 20_000 && <svg role="img" aria-label="Logical Wang terrain changes preview" viewBox={bounds.x + ' ' + bounds.y + ' ' + bounds.width + ' ' + bounds.height} width="240" height="160">{placed.changes.map((point, i) => <rect key={i} x={point.x} y={point.y} width="1" height="1" fill="#55aaff" />)}</svg>}
        <small>{placed.changes.length > 20_000 ? 'Large repair: count and bounds shown. ' : ''}Bounds {bounds.x}, {bounds.y}, {bounds.width} × {bounds.height}. The captured weighted plan is retained for this coordinate. Brush size, Wrap and symmetry do not affect the single target.</small></>;
    } catch (error) { return <span>{error instanceof Error ? error.message : 'Enter X, Y to preview one Wang terrain target and its repairs.'}</span>; }
  };
  const applyTerrainPlacement = async (opening: TerrainPlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = terrainPlacementError(opening, value); if (error) throw new Error(error);
    const request = { mapId: opening.map.id, tilesetId: opening.terrain.tilesetId, wangSetId: opening.terrain.wangSet.id, colorId: opening.terrain.colorId };
    const sourceCurrent = () => {
      const current = useEditorStore.getState().snapshot?.activeDocument;
      return current?.kind === 'pixel' && wangTerrainSelectionPlansMatch(opening.terrain, planWangTerrainSelection(current, request));
    };
    if (!sourceCurrent()) throw new Error('The Wang metadata or tile sources changed. Reopen terrain placement at coordinates.');
    const placed = terrainPlacementChanges(opening, value), bounds = pixelSelectionBounds(placed.changes)!; opening.pending = true;
    let lock: Awaited<ReturnType<typeof window.aidraw.acquireHumanLock>> | undefined;
    try {
      lock = await window.aidraw.acquireHumanLock({ documentId: opening.action.context.documentId, region: { kind: 'tile', assetId: opening.map.id, ...bounds } });
      if (!terrainPlacementCurrent(opening) || !sourceCurrent()) throw new Error('The map, layer or terrain choice changed. Reopen terrain placement at coordinates.');
      if (!lock.acquired) throw new Error(lock.reason ?? 'The terrain cells are busy. No terrain was applied.');
      const committed = await applySelectionAction(opening.action, opening.erase ? 'Erase terrain at coordinates' : 'Paint terrain at coordinates', [{ kind: 'pixel.tilemap.set', mapId: opening.map.id, layerId: opening.layerId, changes: placed.changes, expectedRevision: opening.layerRevision }]);
      if (committed && terrainPlacementCurrent(opening, true)) closeTerrainPlacement(opening);
      else if (terrainPlacementCurrent(opening)) throw new Error('The terrain was not applied. Check the map before trying again.');
    } finally {
      try { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      finally { opening.pending = false; }
    }
  };

  const tileObjectPlacementCurrent = (opening: TileObjectPlacementOpening, committed = false) => {
    if (!mountedRef.current || tileObjectPlacementOpeningRef.current !== opening || opening.retired || !opening.ownsAction()
      || currentTilePlacementConfigurationEpochRef.current !== opening.transformEpoch || !selectionActionCurrent(opening.action, committed)) return false;
    const state = useEditorStore.getState(), current = state.snapshot?.activeDocument;
    const map = current?.kind === 'pixel' ? current.pixelAssets[opening.request.mapId] : undefined;
    if (current?.kind !== 'pixel' || map?.type !== 'tilemap' || state.pixelIndex !== opening.pixelIndex
      || (map.revision !== opening.plan.expectedRevision && (!committed || map.revision !== opening.plan.expectedRevision + 1))
      || state.selectedEntityId !== opening.request.layerId || mapObjectLayerWriteError(map, opening.request.layerId)) return false;
    try { requireTileObjectPlacementTileset(current, map, opening.request.tilesetId, opening.tilesetRevision); return true; }
    catch { return false; }
  };
  const closeTileObjectPlacement = (opening: TileObjectPlacementOpening) => {
    if (tileObjectPlacementOpeningRef.current !== opening) return;
    opening.retired = true; opening.unsubscribe?.(); setTileObjectPlacementOpen(undefined);
  };
  const openTileObjectPlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || tileObjectPlacementSourceRef.current?.source !== source || tileObjectPlacementSourceRef.current?.lease !== tileObjectPlacementSourceLease
      || !mountedRef.current || !frameActions.isCurrent() || !tilemap || tool !== 'tile-object' || !tileObjectTileset || !activeObjectLayerEntry || tileObjectPlacementOpeningRef.current) return;
    const state = useEditorStore.getState(), current = state.snapshot?.activeDocument;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: tilemap.id, frameId: undefined, entityId: selectedEntityId, tool };
    if (current?.kind !== 'pixel' || current.pixelAssets[current.activeAssetId] !== tilemap || !pixelGestureContextMatches(context, readGestureContext()) || mapObjectLayerWriteError(tilemap, selectedEntityId ?? '')) return;
    const request = { mapId: tilemap.id, layerId: activeObjectLayerEntry.layer.id, tilesetId: tileObjectTileset.id, tileId: tileObjectPlacementTileId, transforms: { ...activeTileTransforms }, point: { x: 0, y: 0 }, objectId: createId('map-tile-object') };
    let plan: ReturnType<typeof planTileObjectCreation>;
    try { requireTileObjectPlacementTileset(current, tilemap, tileObjectTileset.id, tileObjectTileset.revision); plan = planTileObjectCreation(current, request); }
    catch (error) { notify(error instanceof Error ? error.message : 'The selected tile object is unavailable.', 'warning'); return; }
    const action = beginSelectionAction();
    const opening: TileObjectPlacementOpening = { id: createId('tile-object-placement'), action, request, plan, tilesetName: tileObjectTileset.name, tilesetRevision: tileObjectTileset.revision,
      choice: tileObjectPlacementChoice, transformEpoch: currentTilePlacementConfigurationEpochRef.current, pixelIndex: state.pixelIndex, ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false };
    opening.unsubscribe = useEditorStore.subscribe(() => { if (useEditorStore.getState().pixelIndex !== opening.pixelIndex) opening.retired = true; });
    setTileObjectPlacementOpen(opening);
  };
  const tileObjectPlacementError = (opening: TileObjectPlacementOpening, value: string): string | undefined => {
    if (!tileObjectPlacementCurrent(opening)) return 'The map, object layer or tile choice changed. Reopen Place tile object at coordinates.';
    return parseTileObjectCoordinates(value) ? undefined : 'Enter decimal X, Y map-pixel coordinates between -16777216 and 16777216.';
  };
  const previewTileObjectPlacement = (opening: TileObjectPlacementOpening, value: string) => {
    const point = parseTileObjectCoordinates(value);
    if (!point) return <span>Enter X, Y to preview the tile-object anchor.</span>;
    return <><span>{opening.tilesetName} · local tile ID {opening.request.tileId} · map-pixel anchor {point.x}, {point.y}</span>
      <small>One captured tile object · {opening.plan.object.width} × {opening.plan.object.height} pixels · GID {opening.plan.object.gid}. The anchor is local to the selected object layer. No tile-grid snapping or map-edge clipping.</small></>;
  };
  const placeTileObjectAtCoordinates = async (opening: TileObjectPlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = tileObjectPlacementError(opening, value); if (error) throw new Error(error);
    const current = useEditorStore.getState().snapshot?.activeDocument;
    if (current?.kind !== 'pixel') throw new Error('The active map changed. Reopen Place tile object at coordinates.');
    const plan = planTileObjectCreation(current, { ...opening.request, point: parseTileObjectCoordinates(value)! });
    if (plan.object.gid !== opening.plan.object.gid || plan.object.width !== opening.plan.object.width || plan.object.height !== opening.plan.object.height) throw new Error('The captured tile source changed. Reopen Place tile object at coordinates.');
    opening.pending = true;
    let lock: Awaited<ReturnType<typeof window.aidraw.acquireHumanLock>> | undefined;
    try {
      lock = await window.aidraw.acquireHumanLock({ documentId: opening.action.context.documentId, objectIds: [opening.request.mapId, opening.request.tilesetId] });
      if (!tileObjectPlacementCurrent(opening)) throw new Error('The map, object layer or tile choice changed. Reopen Place tile object at coordinates.');
      if (!lock.acquired) throw new Error(lock.reason ?? 'The map or tileset is busy. No tile object was created.');
      const committed = await applySelectionAction(opening.action, 'Place tile object at coordinates', [plan.operation]);
      if (committed && tileObjectPlacementCurrent(opening, true)) { closeTileObjectPlacement(opening); setSelectedMapObject({ documentId: document.id, mapId: opening.request.mapId, layerId: opening.request.layerId, objectId: plan.object.id }); setRightPanel('layers'); setTool('select'); }
      else if (tileObjectPlacementCurrent(opening)) throw new Error('The tile object was not applied. Check the map before trying again.');
    } finally {
      try { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      finally { opening.pending = false; }
    }
  };

  const tileStampPlacementCurrent = (opening: TileStampPlacementOpening, committed = false) => {
    if (!mountedRef.current || tileStampPlacementOpeningRef.current !== opening || opening.retired || !opening.ownsAction()
      || stampChoiceIntent.current !== opening.choiceIntent || !selectionActionCurrent(opening.action, committed)) return false;
    const state = useEditorStore.getState(); const current = state.snapshot?.activeDocument;
    const map = current?.kind === 'pixel' ? current.pixelAssets[current.activeAssetId] : undefined;
    if (map?.type !== 'tilemap' || map.id !== opening.action.context.assetId) return false;
    const layer = resolveWritableMapTileLayer(map, state.selectedEntityId)?.layer;
    return layer?.type === 'tile' && Boolean(layer.chunks) && layer.id === opening.layerId
      && (layer.revision === opening.layerRevision || (committed && layer.revision === opening.layerRevision + 1));
  };
  const closeTileStampPlacement = (opening: TileStampPlacementOpening) => {
    if (tileStampPlacementOpeningRef.current !== opening) return;
    opening.retired = true; setTileStampPlacementOpen(undefined);
  };
  const openTileStampPlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || tileStampPlacementSourceRef.current?.source !== source || tileStampPlacementSourceRef.current?.lease !== tileStampPlacementSourceLease
      || !mountedRef.current || !frameActions.isCurrent() || !tilemap || !activeTileStamp || tool !== 'stamp' || tileStampPlacementOpeningRef.current || stampPlacementOpeningRef.current) return;
    const current = useEditorStore.getState().snapshot?.activeDocument;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: tilemap.id, frameId: undefined, entityId: selectedEntityId, tool };
    const layer = activeTileLayerEntry?.layer;
    if (current?.kind !== 'pixel' || current.pixelAssets[current.activeAssetId] !== tilemap || !pixelGestureContextMatches(context, readGestureContext()) || layer?.type !== 'tile' || !layer.chunks
      || resolveWritableMapTileLayer(tilemap, selectedEntityId)?.layer !== layer) return;
    const action = beginSelectionAction();
    const opening: TileStampPlacementOpening = { id: createId('tile-stamp-placement'), action, stamp: structuredClone(activeTileStamp),
      map: { width: tilemap.width, height: tilemap.height, infinite: tilemap.infinite, orientation: tilemap.orientation }, layerId: layer.id, layerRevision: layer.revision,
      choiceIntent: stampChoiceIntent.current, ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false };
    setStampCaptureOpen(undefined); setStampLibraryOpen(undefined); setTileStampPlacementOpen(opening);
  };
  const tileStampPlacementError = (opening: TileStampPlacementOpening, value: string): string | undefined => {
    if (!tileStampPlacementCurrent(opening)) return 'The map, layer or saved stamp changed. Reopen Place saved stamp.';
    const anchor = parseTileStampAnchor(value); if (!anchor) return 'Enter whole X, Y tile coordinates between -16777216 and 16777216.';
    try { return planTileStampPlacement(opening.stamp, anchor, opening.map).changes.length ? undefined : 'The stamp falls outside the finite map. Change the anchor.'; }
    catch (error) { return error instanceof Error ? error.message : 'The saved map stamp could not be placed.'; }
  };
  const previewTileStampPlacement = (opening: TileStampPlacementOpening, value: string) => {
    const anchor = parseTileStampAnchor(value); if (!anchor) return <span>Enter an X, Y tile anchor to preview the footprint.</span>;
    let placed: ReturnType<typeof planTileStampPlacement>;
    try { placed = planTileStampPlacement(opening.stamp, anchor, opening.map); }
    catch { return <span>The tile stamp footprint is unavailable.</span>; }
    const bounds = pixelSelectionBounds(placed.changes);
    return <><strong>{opening.stamp.name}</strong><span>{opening.stamp.width} × {opening.stamp.height} tiles · anchor {anchor.x}, {anchor.y} · {placed.changes.length} addressed cells · {opening.map.orientation}{opening.map.infinite ? ' infinite map' : ' finite map'}{placed.dropped ? ` · ${placed.dropped} clipped cells` : ''}</span>
      {bounds && placed.changes.length <= 20_000 && <svg role="img" aria-label="Tile stamp footprint" viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="240" height="160">{placed.changes.map(cell => <rect key={`${cell.x},${cell.y}`} x={cell.x} y={cell.y} width="1" height="1" fill={cell.gid === 0 ? '#ffffff80' : '#64748b'}><title>GID {cell.gid === 0 ? '0 (empty)' : `0x${cell.gid.toString(16).padStart(8, '0')}`}</title></rect>)}</svg>}
      <small>{placed.changes.length > 20_000 ? 'Large footprint: cell count shown. ' : ''}Logical tile coordinates · empty cells erase existing tiles.</small></>;
  };
  const paintPlacedTileStamp = async (opening: TileStampPlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = tileStampPlacementError(opening, value); if (error) throw new Error(error);
    const placed = planTileStampPlacement(opening.stamp, parseTileStampAnchor(value)!, opening.map);
    const bounds = pixelSelectionBounds(placed.changes)!; opening.pending = true;
    let lock: Awaited<ReturnType<typeof window.aidraw.acquireHumanLock>> | undefined;
    try {
      lock = await window.aidraw.acquireHumanLock({ documentId: opening.action.context.documentId, region: { kind: 'tile', assetId: opening.action.context.assetId, ...bounds } });
      if (!tileStampPlacementCurrent(opening)) throw new Error('The map, layer or saved stamp changed. Reopen Place saved stamp.');
      if (!lock.acquired) throw new Error(lock.reason ?? 'The addressed tiles are busy. The stamp was not applied.');
      const committed = await applySelectionAction(opening.action, 'Place saved tile stamp', [{ kind: 'pixel.tilemap.set', mapId: opening.action.context.assetId, layerId: opening.layerId, changes: placed.changes, expectedRevision: opening.layerRevision }]);
      if (committed && tileStampPlacementCurrent(opening, true)) closeTileStampPlacement(opening);
      else if (tileStampPlacementCurrent(opening)) throw new Error('The stamp was not applied. Check the map before trying again.');
    } finally {
      try { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      finally { opening.pending = false; }
    }
  };
  const readCurrentTilePlacementPlan = (): MapTileAuthoringPlan => {
    const state = useEditorStore.getState(); const current = state.snapshot?.activeDocument;
    const map = current?.kind === 'pixel' ? current.pixelAssets[current.activeAssetId] : undefined;
    if (!tilemap || current?.kind !== 'pixel' || current.id !== document.id || map?.type !== 'tilemap' || map.id !== tilemap.id) throw new Error('The active map changed. Reopen Place Current tile.');
    const attached = attachedMapTileAuthoringTilesets(current, map);
    const authorable = [...attached.filter(entry => Boolean(entry.spriteAssetId)), ...attached.filter(isImageCollectionTileset)];
    const choice = currentMapTileChoiceRef.current;
    const tilesetId = choice?.documentId === current.id && choice.mapId === map.id ? choice.tilesetId : authorable[0]?.id;
    const tileset = authorable.find(entry => entry.id === tilesetId); if (!tileset) throw new Error('Choose one exact attached Current tile tileset.');
    const selectedTileId = Math.max(1, state.pixelIndex) - 1; const collectionIds = imageCollectionAuthoringTileIds(tileset);
    const defaultTileId = collectionIds.length && !collectionIds.includes(selectedTileId) ? collectionIds[0] : selectedTileId;
    const value = resolveCurrentMapTileDraftValue(currentMapTileDraftRef.current, { documentId: current.id, mapId: map.id, tilesetId: tileset.id }, defaultTileId);
    const tileId = value.trim() ? Number(value) : Number.NaN;
    return planMapTileAuthoringSelection(current, { mapId: map.id, tilesetId: tileset.id, tileId, transforms: constrainTileTransformFlags(tileTransformsRef.current, tileset.transformations) });
  };
  const currentTilePlacementCurrent = (opening: CurrentTilePlacementOpening, committed = false) => {
    if (!mountedRef.current || currentTilePlacementOpeningRef.current !== opening || opening.retired || !opening.ownsAction()
      || (!opening.erase && (stampChoiceIntent.current !== opening.choiceIntent || currentTilePlacementConfigurationEpochRef.current !== opening.configurationEpoch)) || !selectionActionCurrent(opening.action, committed)) return false;
    const state = useEditorStore.getState(); const current = state.snapshot?.activeDocument;
    const map = current?.kind === 'pixel' ? current.pixelAssets[current.activeAssetId] : undefined;
    if (map?.type !== 'tilemap' || map.id !== opening.action.context.assetId) return false;
    const layer = resolveWritableMapTileLayer(map, state.selectedEntityId)?.layer;
    return layer?.type === 'tile' && Boolean(layer.chunks) && layer.id === opening.layerId
      && (layer.revision === opening.layerRevision || (committed && layer.revision === opening.layerRevision + 1));
  };
  const closeCurrentTilePlacement = (opening: CurrentTilePlacementOpening) => {
    if (currentTilePlacementOpeningRef.current !== opening) return;
    opening.unsubscribe?.(); opening.retired = true; setCurrentTilePlacementOpen(undefined);
  };
  const openCurrentTilePlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget; const erase = tool === 'eraser'; const shape = tool === 'line' || tool === 'rectangle' || tool === 'ellipse' ? tool : undefined;
    if (event.defaultPrevented || !source.isConnected || currentTilePlacementSourceRef.current?.source !== source || currentTilePlacementSourceRef.current?.lease !== currentTilePlacementSourceLease
      || !mountedRef.current || !frameActions.isCurrent() || !tilemap || (!erase && !shape && tool !== 'pencil' && (activeTileStamp || tool !== 'stamp')) || currentTilePlacementOpeningRef.current || tileStampPlacementOpeningRef.current || stampPlacementOpeningRef.current || brushPlacementOpeningRef.current) return;
    const current = useEditorStore.getState().snapshot?.activeDocument;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: tilemap.id, frameId: undefined, entityId: selectedEntityId, tool };
    const layer = activeTileLayerEntry?.layer;
    if (current?.kind !== 'pixel' || current.pixelAssets[current.activeAssetId] !== tilemap || !pixelGestureContextMatches(context, readGestureContext()) || layer?.type !== 'tile' || !layer.chunks
      || resolveWritableMapTileLayer(tilemap, selectedEntityId)?.layer !== layer) return;
    let plan: MapTileAuthoringPlan | undefined;
    if (!erase) {
      try { const observed = observeMapTileGesturePlan(); if (!observed) return; plan = readCurrentTilePlacementPlan(); if (!mapTileAuthoringPlansMatch(observed, plan)) return; }
      catch (error) { notify(error instanceof Error ? error.message : 'The Current tile is unavailable.', 'warning'); return; }
    }
    const action = beginSelectionAction();
    const opening: CurrentTilePlacementOpening = { id: createId('current-tile-placement'), action, plan, erase, shape,
      stamp: { id: 'current-tile-preview', name: erase ? 'Tile eraser' : 'Current tile', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, gid: erase ? 0 : plan!.rawGid }] },
      map: { width: tilemap.width, height: tilemap.height, infinite: tilemap.infinite, orientation: tilemap.orientation }, layerId: layer.id, layerRevision: layer.revision,
      choiceIntent: stampChoiceIntent.current, configurationEpoch: currentTilePlacementConfigurationEpochRef.current, ownsAction: frameActions.captureCurrentAction(), retired: false, pending: false };
    if (plan) {
      const capturedPlan = plan;
      opening.unsubscribe = useEditorStore.subscribe(() => {
        try { const live = readCurrentTilePlacementPlan(); if (live.tilesetId !== capturedPlan.tilesetId || live.tileId !== capturedPlan.tileId || live.rawGid !== capturedPlan.rawGid || live.sourceId !== capturedPlan.sourceId) opening.retired = true; }
        catch { opening.retired = true; }
      });
    }
    setStampCaptureOpen(undefined); setStampLibraryOpen(undefined); setCurrentTilePlacementOpen(opening);
  };
  const currentTileShapeChanges = (opening: CurrentTilePlacementOpening, value: string) => {
    if (opening.cachedShape?.value === value) return opening.cachedShape.changes;
    if (value.length > 96) throw new Error('Use a coordinate draft of at most 96 characters.');
    const coordinates = parsePixelShapeCoordinates(value); if (!coordinates) throw new Error('Enter start X, Y; end X, Y as whole tile coordinates between -16777216 and 16777216.');
    const { start, end } = coordinates; const lineLength = pixelPreviewLineLength(start, end);
    const shapeCells = opening.shape === 'line' ? lineLength : 2 * (Math.abs(end.x - start.x) + Math.abs(end.y - start.y) + 2);
    assertPixelPreviewWork(shapeCells);
    const points = frameChanges(opening.shape!, start, end).filter(point => opening.map.infinite || (point.x >= 0 && point.y >= 0 && point.x < opening.map.width && point.y < opening.map.height));
    const changes = mergePixelPreviewPoints([], points).map(point => ({ ...point, gid: opening.plan!.rawGid }));
    if (!changes.length) throw new Error('The outline falls outside the finite map. Change the endpoints.');
    opening.cachedShape = { value, changes }; return changes;
  };
  const currentTilePlacementError = (opening: CurrentTilePlacementOpening, value: string): string | undefined => {
    if (!currentTilePlacementCurrent(opening)) return opening.shape ? `The map, layer or Current tile choice changed. Reopen Draw tile ${opening.shape} at coordinates.` : opening.erase ? 'The map or layer changed. Reopen Erase tile at coordinates.' : 'The map, layer or Current tile choice changed. Reopen Place Current tile.';
    if (opening.shape) {
      try { currentTileShapeChanges(opening, value); return undefined; }
      catch (error) { return error instanceof Error ? error.message : 'The tile outline could not be planned.'; }
    }
    const anchor = parseTileStampAnchor(value); if (!anchor) return 'Enter whole X, Y tile coordinates between -16777216 and 16777216.';
    try { return planTileStampPlacement(opening.stamp, anchor, opening.map).changes.length ? undefined : 'The coordinate is outside the finite map. Change the anchor.'; }
    catch (error) { return error instanceof Error ? error.message : 'The Current tile could not be placed.'; }
  };
  const previewCurrentTilePlacement = (opening: CurrentTilePlacementOpening, value: string) => {
    if (opening.shape) {
      try {
        const changes = currentTileShapeChanges(opening, value), bounds = pixelSelectionBounds(changes)!;
        return <><span>{opening.plan!.tileset.name} · local tile ID {opening.plan!.tileId} · {changes.length} tiles · {opening.map.infinite ? 'logical' : 'clipped'} bounds {bounds.x}, {bounds.y}, {bounds.width} × {bounds.height}</span>
          {changes.length <= 20_000 && <svg role="img" aria-label={`Map ${opening.shape} tile footprint preview`} viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`} width="240" height="160">{changes.map((point, i) => <rect key={i} x={point.x} y={point.y} width="1" height="1" fill="#55aaff" />)}</svg>}
          <small>{changes.length > 20_000 ? 'Large outline: tile count and bounds shown. ' : ''}Every cell uses the captured Current tile. Brush size, Wrap, symmetry and tile variants do not affect this outline.</small></>;
      } catch { return <span>Enter start X, Y; end X, Y to preview a tile outline.</span>; }
    }
    return <>{opening.erase ? <span>One addressed tile will be cleared.</span> : <span>{opening.plan!.tileset.name} · local tile ID {opening.plan!.tileId}{opening.plan!.imageCollection ? ' · image collection' : ' · atlas'}</span>}{previewTileStampPlacement(opening, value)}</>;
  };
  const paintCurrentTilePlacement = async (opening: CurrentTilePlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = currentTilePlacementError(opening, value); if (error) throw new Error(error);
    const placed = opening.shape ? { changes: currentTileShapeChanges(opening, value) } : planTileStampPlacement(opening.stamp, parseTileStampAnchor(value)!, opening.map);
    const bounds = pixelSelectionBounds(placed.changes)!; opening.pending = true;
    let lock: Awaited<ReturnType<typeof window.aidraw.acquireHumanLock>> | undefined;
    try {
      lock = await window.aidraw.acquireHumanLock({ documentId: opening.action.context.documentId, region: { kind: 'tile', assetId: opening.action.context.assetId, ...bounds } });
      if (!currentTilePlacementCurrent(opening)) throw new Error(opening.shape ? `The map, layer or Current tile choice changed. Reopen Draw tile ${opening.shape} at coordinates.` : opening.erase ? 'The map or layer changed. Reopen Erase tile at coordinates.' : 'The map, layer or Current tile choice changed. Reopen Place Current tile.');
      if (!lock.acquired) throw new Error(lock.reason ?? (opening.shape ? 'The tile outline is busy. Nothing was painted.' : opening.erase ? 'The addressed tile is busy. Nothing was erased.' : 'The addressed tile is busy. The Current tile was not applied.'));
      const committed = await applySelectionAction(opening.action, opening.shape ? `Draw tile ${opening.shape} at coordinates` : opening.erase ? 'Erase tile at coordinates' : 'Place Current tile', [{ kind: 'pixel.tilemap.set', mapId: opening.action.context.assetId, layerId: opening.layerId, changes: placed.changes, expectedRevision: opening.layerRevision }]);
      if (committed && currentTilePlacementCurrent(opening, true)) closeCurrentTilePlacement(opening);
      else if (currentTilePlacementCurrent(opening)) throw new Error(opening.shape ? 'The tile outline was not applied. Check the map before trying again.' : opening.erase ? 'The tile was not erased. Check the map before trying again.' : 'The Current tile was not applied. Check the map before trying again.');
    } finally {
      try { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      finally { opening.pending = false; }
    }
  };
  const observeMapTileGesturePlan = (): MapTileAuthoringPlan | undefined => {
    if (!tilemap || tool === 'eraser' || tool === 'terrain' || tool === 'tile-object' || tool === 'select' || (tool === 'stamp' && activeTileStamp)) return undefined;
    if (!currentMapTileTilesetId || !currentMapTileTileset) throw new Error('No exact attached tileset is selected for the Current tile choice.');
    const request = {
      mapId: tilemap.id,
      tilesetId: currentMapTileTilesetId,
      tileId: currentMapTileId,
      transforms: activeTileTransforms,
    };
    const observed = planMapTileAuthoringSelection(document, request);
    const liveDocument = useEditorStore.getState().snapshot?.activeDocument;
    if (!liveDocument || liveDocument.kind !== 'pixel' || liveDocument.id !== document.id) {
      throw new Error('The active pixel document changed before tile authoring.');
    }
    const current = planMapTileAuthoringSelection(liveDocument, request);
    if (!mapTileAuthoringPlansMatch(observed, current)) {
      throw new Error('The visible map, tileset, source sprite, or transform policy changed before tile authoring.');
    }
    return current;
  };

  const observeWangTerrainGesturePlan = (): WangTerrainSelectionPlan | undefined => {
    if (!tilemap || tool !== 'terrain') return undefined;
    if (!terrainTileset || !terrainSet || !terrainColor) throw new Error('Choose one exact attached tileset, Wang set, and Wang color before painting terrain.');
    const request = { mapId: tilemap.id, tilesetId: terrainTileset.id, wangSetId: terrainSet.id, colorId: terrainColor.id };
    const observed = planWangTerrainSelection(document, request);
    const liveDocument = useEditorStore.getState().snapshot?.activeDocument;
    if (!liveDocument || liveDocument.kind !== 'pixel' || liveDocument.id !== document.id) throw new Error('The active pixel document changed before Wang terrain authoring.');
    const current = planWangTerrainSelection(liveDocument, request);
    if (!wangTerrainSelectionPlansMatch(observed, current)) throw new Error('The visible map, Wang metadata, attached range, or collection source changed before terrain authoring.');
    return current;
  };

  const updatePreview = (from: PixelPoint, point: PixelPoint): void => {
    const cursor = cursorRef.current;
    const selection = selectionRef.current;
    if (tool === 'select') {
      try { setPreview(rasterizeGridRectangle(from, point, tilemap?.infinite ? undefined : { width: logical.gridWidth, height: logical.gridHeight })); }
      catch (error) {
        notify(`${error instanceof Error ? error.message : 'Rectangle selection could not be evaluated.'} Selection was unchanged.`, 'warning');
        void cancelGesture();
      }
      return;
    }
    try {
      const copies = symmetry.mode === 'both' ? 4 : symmetry.mode === 'none' ? 1 : 2;
      if (['line', 'rectangle', 'ellipse'].includes(tool)) {
        const lineLength = pixelPreviewLineLength(from, point);
        const shapeCells = tool === 'line' ? lineLength : 2 * (Math.abs(point.x - from.x) + Math.abs(point.y - from.y) + 2);
        assertPixelPreviewWork(shapeCells * copies);
        setPreview(withSymmetry(frameChanges(tool, from, point)));
        return;
      }
      const lineLength = pixelPreviewLineLength(cursor ?? point, point);
      if (tool === 'stamp' && sprite) assertPixelPreviewWork(lineLength * placementStamp.cells.length * copies);
      else if (tool === 'stamp' && tilemap) assertPixelPreviewWork(lineLength * placementTileStamp.cells.length);
      const line = cursor ? bresenham(cursor.x, cursor.y, point.x, point.y) : [point];
      if (tool === 'stamp' && sprite) {
        const placed = withSymmetry(line.flatMap((entry) => placePixelStamp(placementStamp, entry.x, entry.y, wrapEditing ? undefined : { width: sprite.width, height: sprite.height }).changes));
        const next = mergePixelPreviewPoints(stampPreviewRef.current, placed);
        setStampPreview(next); setPreview(next.map(({ x, y }) => ({ x, y })));
        return;
      }
      if (tool === 'stamp' && tilemap) {
        const bounds = tilemap.infinite ? undefined : { width: tilemap.width, height: tilemap.height };
        const gesturePlan = mapTileGesturePlanRef.current;
        const exactPlacementStamp = activeTileStamp ?? (gesturePlan
          ? { ...placementTileStamp, cells: [{ x: 0, y: 0, gid: gesturePlan.rawGid }] }
          : placementTileStamp);
        const placed = line.flatMap((entry) => placeTileStamp(exactPlacementStamp, entry.x, entry.y, bounds).changes);
        const next = mergePixelPreviewPoints(tileStampPreviewRef.current, placed);
        setTileStampPreview(next); setPreview(next.map(({ x, y }) => ({ x, y })));
        return;
      }
      const diameter = Math.max(1, Math.round(brushSize));
      assertPixelPreviewWork(diameter * diameter);
      const stencil = brushPoints({ x: 0, y: 0 }, diameter);
      assertPixelPreviewWork(lineLength * stencil.length * copies);
      const points = line.flatMap((entry) => stencil.map((offset) => ({ x: entry.x + offset.x, y: entry.y + offset.y })));
      const symmetric = withSymmetry(points);
      const constrained = tool === 'dither' && selection.length ? filterSelectedPoints(symmetric, selection) : symmetric;
      if (tool === 'pencil' && brushSize === 1) {
        assertPixelPreviewWork(previewRef.current.length + constrained.length);
        setPreview(pixelPerfectStrokePoints([...previewRef.current, ...constrained]));
      } else setPreview(mergePixelPreviewPoints(previewRef.current, constrained));
    } catch (error) {
      notify(`${error instanceof Error ? error.message : 'Stroke preview could not be evaluated.'} Nothing was applied.`, 'warning');
      void cancelGesture();
    }
  };

  const commitGridSelection = (points: PixelPoint[]) => {
    try { setSelection(combineGridSelection(selectionRef.current, points, selectionCombination.current)); }
    catch (error) { notify(`${error instanceof Error ? error.message : 'Selection could not be combined.'} Selection was unchanged.`, 'warning'); }
  };

  const editMapPoint = async (layerId: string, object: MapObject, label: string) => {
    if (!tilemap || object.type === 'tile') return;
    const action = beginSelectionAction();
    if (!selectionActionCurrent(action)) return;
    const layer = tilemap.layers[layerId];
    if (layer?.type !== 'object' || !layer.objects?.some((entry) => entry.id === object.id)) return;
    const objects = layer.objects.map((entry) => entry.id === object.id ? object : entry);
    try {
      const operation = mapObjectReplacementOperation(tilemap, layerId, objects);
      await runCurrentPixelLockAction(
        window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [tilemap.id] }),
        () => selectionActionCurrent(action),
        () => applyGuarded(label, [operation], action.context.documentRevision),
        (lockId) => window.aidraw.releaseHumanLock(lockId),
      );
    } catch { if (frameActions.isCurrent()) notify('Could not confirm the map-point update. Check the object before trying again.', 'warning'); }
  };

  const acquireGestureLock = async (request: HumanLockRequest): Promise<{ acquired: boolean; lockId?: string; reason?: string }> => {
    const epoch = gestureEpochRef.current;
    try {
      const lock = await window.aidraw.acquireHumanLock(request);
      if (!lock.acquired && epoch === gestureEpochRef.current && frameActions.isCurrent()) {
        notify(lock.reason ?? 'The drawing lock is unavailable. The unfinished gesture was cancelled.', 'warning');
        void cancelGesture();
      }
      return lock;
    } catch {
      if (epoch === gestureEpochRef.current && frameActions.isCurrent()) {
        notify('Could not acquire the drawing lock. The unfinished gesture was cancelled.', 'warning');
        // Do not await cleanup here: it may be waiting for this same lock promise.
        void cancelGesture();
      }
      return { acquired: false };
    }
  };

  const runGestureAction = async (action: () => Promise<unknown>): Promise<void> => {
    if (!mountedRef.current || !frameActions.isCurrent()) return;
    let epoch = gestureEpochRef.current;
    try {
      const pending = action();
      epoch = gestureEpochRef.current;
      await pending;
    } catch {
      if (!frameActions.isCurrent()) return;
      if (epoch === gestureEpochRef.current) void cancelGesture();
      notify('Could not confirm the drawing action. Check the canvas before trying again.', 'warning');
    }
  };

  const onPointerDown = async (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if ((tool === 'zoom' || tool === 'hand' || event.button === 1) && (event.defaultPrevented || event.currentTarget !== canvasRef.current
      || !event.currentTarget.isConnected || useEditorStore.getState().selectedTool !== tool)) return;
    void cancelGesture();
    const selection = selectionRef.current;
    mapTileGesturePlanRef.current = undefined;
    wangTerrainGesturePlanRef.current = undefined;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toPixel(event);
    const spritePoint = sprite && wrapEditing ? wrapPixelPoint(point, sprite.width, sprite.height) : point;
    if (tool === 'zoom') { setZoom(useEditorStore.getState().zoom * (event.shiftKey ? 0.5 : 2)); return; }
    if (tool === 'hand' || event.button === 1) { panGestureRef.current = { clientX: event.clientX, clientY: event.clientY, origin: pan, pointerId: event.pointerId, source: event.currentTarget, owner: setPan }; setStart(point); setCursor(point); return; }
    if (!sprite && !tilemap) return;
    const context: PixelGestureContext = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite?.id ?? tilemap!.id, frameId: sprite ? activeFrameId : undefined, entityId: selectedEntityId, mapObjectSelection: selectedMapObjectOwner, tool };
    if (!pixelGestureContextMatches(context, readGestureContext())) { notify('The canvas changed before the gesture began. Try again on the current canvas.', 'warning'); return; }
    gestureContextRef.current = context;
    if (sprite) { frameActions.supersede(); pauseFramePlayback(); }
    if (tilemap && !isMapCanvasTool(tool)) {
      notify('This tool is available for sprites only. Choose a map tool; no map cell changed.', 'warning');
      return;
    }
    if (tilemap && selectedMapObjectOwner && tool !== 'select') { notify('Select a map layer before using this tool.', 'warning'); return; }
    if (tilemap && tool === 'tile-object') { await placeTileObject(event); return; }
    if (tilemap && tool === 'select') {
      const objectLayers = visibleMapLayers.filter((entry) => entry.layer.type === 'object' && !mapObjectLayerWriteError(tilemap, entry.layer.id));
      let hit: { layer: typeof tilemap.layers[string]; object: MapObject; point: PixelPoint; rasterPoint: PixelPoint; tilePlacement?: ReturnType<typeof tileObjectArtworkPlacement> } | undefined;
      for (const entry of [...objectLayers].reverse()) {
        const layer = entry.layer; const mapPoint = toLayerMapObjectPoint(event, entry); const rasterPoint = toLayerRasterPoint(event, entry);
        const matrix = tilemap.orientation === 'isometric'
          ? isometricObjectMatrix(tilemap.height, tilemap.tileWidth, tilemap.tileHeight, view.scale, view.scale * tilemap.tileHeight / tilemap.tileWidth)
          : orthogonalObjectMatrix(tilemap.tileWidth, tilemap.tileHeight, view.scale, view.scale * tilemap.tileHeight / tilemap.tileWidth);
        const unitScale = tilemap.orientation === 'orthogonal' ? view.scale / tilemap.tileWidth : view.scale / Math.max(tilemap.tileWidth, tilemap.tileHeight); const tolerance = 9 / Math.max(0.001, unitScale);
        for (const candidate of [...(layer.objects ?? [])].reverse()) {
          if (candidate.type !== 'tile') {
            const atResizeHandle = selectedMapObject?.layerId === layer.id && selectedMapObject.object.id === candidate.id && (candidate.type === 'rectangle' || candidate.type === 'ellipse') && Math.hypot(mapPoint.x - (candidate.x + (candidate.width ?? 1)), mapPoint.y - (candidate.y + (candidate.height ?? 1))) <= tolerance;
            if (atResizeHandle || mapObjectAtPoint(candidate, mapPoint, tolerance)) { hit = { layer, object: candidate, point: mapPoint, rasterPoint }; break; }
            continue;
          }
          const resolved = resolveTilesetForGid(document, tilemap, decodeTiledGid(candidate.gid).gid);
          let renderedSource: ReturnType<typeof resolveRenderedTilesetTileSource> | undefined;
          try { renderedSource = resolved ? resolveRenderedTilesetTileSource(document, resolved.tileset, resolved.localId, tileAnimationTimeMs) : undefined; } catch { renderedSource = undefined; }
          const placement = tileObjectArtworkPlacement(candidate, tilemap.orientation, matrix, view.scale / tilemap.tileWidth, resolved?.tileset, renderedSource?.rect);
          if (tileObjectArtworkContainsPoint(placement, rasterPoint, 9)) { hit = { layer, object: candidate, point: mapPoint, rasterPoint, tilePlacement: placement }; break; }
        }
        if (hit) break;
      }
      if (hit) {
        const objectBounds = hit.object.type === 'tile' ? { x: hit.object.x - hit.object.width, y: hit.object.y - hit.object.height, width: hit.object.width * 2, height: hit.object.height * 2 } : mapObjectBounds(hit.object); const unitScale = tilemap.orientation === 'orthogonal' ? view.scale / tilemap.tileWidth : view.scale / Math.max(tilemap.tileWidth, tilemap.tileHeight); const handleThreshold = 9 / Math.max(0.001, unitScale); const pointIndex = selectedMapObject?.layerId === hit.layer.id && selectedMapObject.object.id === hit.object.id && (hit.object.type === 'polygon' || hit.object.type === 'polyline') && hit.object.points ? hit.object.points.findIndex((entry) => Math.hypot(hit.object.x + entry.x - hit.point.x, hit.object.y + entry.y - hit.point.y) <= handleThreshold) : -1; const atHandle = selectedMapObject?.layerId === hit.layer.id && selectedMapObject.object.id === hit.object.id && (hit.object.type === 'tile' ? Boolean(hit.tilePlacement && Math.hypot(hit.rasterPoint.x - hit.tilePlacement.resizeHandle.x, hit.rasterPoint.y - hit.tilePlacement.resizeHandle.y) <= 9) : (hit.object.type === 'rectangle' || hit.object.type === 'ellipse') && Math.hypot(hit.point.x - (hit.object.x + (hit.object.width ?? 1)), hit.point.y - (hit.object.y + (hit.object.height ?? 1))) <= handleThreshold);
        if (hit.object.type !== 'tile' && selectedMapObject?.layerId === hit.layer.id && selectedMapObject.object.id === hit.object.id && pointIndex >= 0 && event.ctrlKey) {
          const minimum = hit.object.type === 'polygon' ? 3 : 2;
          if (!hit.object.points || hit.object.points.length <= minimum) return;
          void editMapPoint(hit.layer.id, deleteMapObjectPoint(hit.object, pointIndex), 'Delete map object point');
          return;
        }
        if (hit.object.type !== 'tile' && selectedMapObject?.layerId === hit.layer.id && selectedMapObject.object.id === hit.object.id && pointIndex < 0 && event.altKey && hit.object.points) {
          const nearest = nearestMapObjectSegment(hit.object, hit.point);
          if (nearest && nearest.distance <= handleThreshold) {
            void editMapPoint(hit.layer.id, insertMapObjectPoint(hit.object, nearest.segmentIndex, nearest.point), 'Insert map object point');
            return;
          }
        }
        if (hit.object.type === 'tile') {
          try { requireWritableTileObject(tilemap, hit.layer.id, hit.object.id); }
          catch (error) { notify(`${error instanceof Error ? error.message : 'This tile object is not writable.'} Nothing was moved or resized.`, 'warning'); return; }
        }
        const region = { x: Math.floor(objectBounds.x / tilemap.tileWidth), y: Math.floor(objectBounds.y / tilemap.tileHeight), width: Math.max(1, Math.ceil(objectBounds.width / tilemap.tileWidth)), height: Math.max(1, Math.ceil(objectBounds.height / tilemap.tileHeight)) };
        setSelectedMapObject({ documentId: document.id, mapId: tilemap.id, layerId: hit.layer.id, objectId: hit.object.id });
        gestureContextRef.current = { ...context, entityId: hit.object.id, mapObjectSelection: useEditorStore.getState().selectedMapObjectOwner };
        setMapObjectGesture({ layerId: hit.layer.id, objectId: hit.object.id, mode: pointIndex >= 0 ? 'point' : atHandle ? 'resize' : 'move', pointIndex: pointIndex >= 0 ? pointIndex : undefined, start: hit.point, current: hit.point, original: structuredClone(hit.object), lockPromise: acquireGestureLock({ documentId: document.id, objectIds: [tilemap.id], region: { kind: 'tile', assetId: tilemap.id, ...region } }) }); setSelection([]); setCursor(point); return;
      }
    }
    if (tool === 'eyedropper' && sprite && activeFrameId) {
      const value = pixelAt(sprite, activeFrameId, spritePoint.x, spritePoint.y);
      setPixelIndex(value);
      const color = (pixelFramePaletteOverride(sprite, activeFrameId) ?? document.palette)[value]?.color;
      if (color) useEditorStore.getState().setColor(color.slice(0, 7));
      return;
    }
    const combination: SelectionCombination = event.shiftKey && event.altKey ? 'intersect' : event.shiftKey ? 'add' : event.altKey ? 'subtract' : 'replace'; selectionCombination.current = combination;
    if (tool === 'wand' && sprite && activeFrameId) {
      if (spritePoint.x < 0 || spritePoint.y < 0 || spritePoint.x >= sprite.width || spritePoint.y >= sprite.height) return;
      const selected = floodPixelRegion({ width: sprite.width, height: sprite.height, start: spritePoint, read: compositePixelReader(sprite, activeFrameId) });
      if (!selected.ok) notify(pixelToolLimitMessage('Magic-wand selection', selected), 'warning');
      else commitGridSelection(pixelRegionPoints(selected.runs));
      setPreview([]); setBulkPreview([]); return;
    }
    if (tool === 'select' && combination === 'replace' && selection.some((entry) => entry.x === point.x && entry.y === point.y)) { setStart(point); setCursor(point); setPreview([]); setSelectionOffset({ x: 0, y: 0 }); return; }
    if (tool === 'select' || tool === 'lasso') {
      let draft: GridLassoDraft | undefined;
      try { draft = tool === 'lasso' ? createGridLassoDraft(point) : undefined; }
      catch (error) { notify(`${error instanceof Error ? error.message : 'Grid lasso could not start.'} Selection was unchanged.`, 'warning'); return; }
      const path = draft?.points ?? [];
      lassoDraftRef.current = draft;
      setSelectionOffset(undefined); setStart(point); setCursor(point); setLassoPath(path); setPreview(tool === 'lasso' ? [] : [point]); return;
    }
    if (sprite && !editableSpriteLayer(sprite, selectedEntityId)) {
      notify('Select a visible, unlocked pixel layer with visible, unlocked parent groups before drawing. No pixels changed.', 'warning');
      return;
    }
    if (tool === 'text' && sprite && activeFrameId) {
      setBitmapTextPoint(spritePoint);
      return;
    }
    if (tilemap) {
      if (!activeTileLayerEntry) {
        notify('Select a visible, unlocked tile layer before drawing. No map cell changed.', 'warning');
        return;
      }
      try {
        if (tool === 'terrain') wangTerrainGesturePlanRef.current = observeWangTerrainGesturePlan();
        else mapTileGesturePlanRef.current = observeMapTileGesturePlan();
      } catch (error) {
        notify(`${error instanceof Error ? error.message : 'The map authoring choice could not be admitted.'} Re-select the exact choice and try again. No map cell changed.`, 'warning');
        return;
      }
    }
    const bounds = sprite ? { width: sprite.width, height: sprite.height, kind: 'pixel' as const } : { width: tilemap!.width, height: tilemap!.height, kind: 'tile' as const };
    if ((tool === 'fill' || tool === 'replace') && sprite && activeFrameId) {
      if (spritePoint.x < 0 || spritePoint.y < 0 || spritePoint.x >= sprite.width || spritePoint.y >= sprite.height) return;
      const read = compositePixelReader(sprite, activeFrameId);
      const source = read(spritePoint.x, spritePoint.y);
      if (source === pixelIndex) { notify(tool === 'fill' ? 'This region already uses the selected palette index.' : 'The source and replacement palette indices are identical.', 'info'); return; }
      const result = tool === 'fill'
        ? floodPixelRegion({ width: sprite.width, height: sprite.height, start: spritePoint, read })
        : replacePixelRegion({ width: sprite.width, height: sprite.height, matchIndex: source, read });
      if (!result.ok) { notify(pixelToolLimitMessage(tool === 'fill' ? 'Pixel flood fill' : 'Pixel color replacement', result), 'warning'); return; }
      if (!result.runs.length) { notify('The pixel operation would not change any cells.', 'info'); return; }
      const pendingLock = acquireGestureLock({ documentId: document.id, region: { kind: bounds.kind, assetId: sprite.id, x: 0, y: 0, width: bounds.width, height: bounds.height } });
      setLockPromise(pendingLock); setStart(spritePoint); setCursor(point); setPreview([]); setBulkPreview(result.runs.map((run) => ({ ...run, index: pixelIndex }))); setStampPreview([]); setTileStampPreview([]);
      return;
    }
    setLockPromise(acquireGestureLock({ documentId: document.id, region: { kind: bounds.kind, assetId: sprite?.id ?? asset!.id, x: 0, y: 0, width: bounds.width, height: bounds.height } }));
    setStart(point); setCursor(point); setBulkPreview([]); setStampPreview([]); setTileStampPreview([]); updatePreview(point, point);
  };

  const ownsPanEvent = (event: ReactPointerEvent<HTMLCanvasElement>): boolean => {
    const gesture = panGestureRef.current;
    return Boolean(gesture && !event.defaultPrevented && event.pointerId === gesture.pointerId
      && event.currentTarget === gesture.source && canvasRef.current === gesture.source && gesture.source.isConnected
      && gesture.owner === setPan && frameActions.isCurrent());
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panGestureRef.current && !ownsPanEvent(event)) return;
    const captured = gestureContextRef.current;
    if (captured && !pixelGestureContextMatches(captured, readGestureContext())) { void cancelGesture(); notify('The canvas changed during the gesture. Nothing was applied; start a new gesture.', 'warning'); return; }
    const start = startRef.current;
    const mapObjectGesture = mapObjectGestureRef.current;
    const selectionOffset = selectionOffsetRef.current;
    const point = toPixel(event);
    if (mapObjectGesture && tilemap) { const entry = visibleMapLayers.find((candidate) => candidate.layer.id === mapObjectGesture.layerId); if (entry) setMapObjectGesture({ ...mapObjectGesture, current: toLayerMapObjectPoint(event, entry) }); setCursor(point); return; }
    if (!start) { setCursor(point); return; }
    if (panGestureRef.current) {
      const gesture = panGestureRef.current;
      const deltaX = event.clientX - gesture.clientX; const deltaY = event.clientY - gesture.clientY;
      setPan((current) => ({ x: current.x + deltaX, y: current.y + deltaY }));
      if (panGestureRef.current === gesture) panGestureRef.current = { ...gesture, clientX: event.clientX, clientY: event.clientY };
    } else if (selectionOffset && tool === 'select') setSelectionOffset({ x: point.x - start.x, y: point.y - start.y });
    else if (tool === 'lasso') {
      try {
        const current = lassoDraftRef.current;
        if (!current) return;
        const next = appendGridLassoPoint(current, point);
        if (!next) {
          notify(`Grid lasso is limited to ${MAX_GRID_LASSO_VERTICES.toLocaleString('en-US')} path vertices; selection was unchanged.`, 'warning');
          void cancelGesture();
          return;
        }
        lassoDraftRef.current = next;
        setLassoPath(next.points);
      } catch (error) {
        notify(`${error instanceof Error ? error.message : 'Grid lasso could not continue.'} Selection was unchanged.`, 'warning');
        void cancelGesture();
        return;
      }
    }
    else if (tool === 'fill' || tool === 'replace') { setCursor(point); return; }
    else updatePreview(start, point);
    setCursor(point);
  };

  const finish = async (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panGestureRef.current && !ownsPanEvent(event)) return;
    onPointerMove(event);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (tilemap && !isMapCanvasTool(tool)) {
      await cancelGesture();
      return;
    }
    if (panGestureRef.current) { panGestureRef.current = undefined; setStart(undefined); return; }
    const gestureContext = gestureContextRef.current;
    gestureContextRef.current = undefined;
    if (!gestureContext) return;
    const start = startRef.current;
    const mapObjectGesture = mapObjectGestureRef.current;
    const selectionOffset = selectionOffsetRef.current;
    const lockPromise = lockPromiseRef.current;
    const preview = previewRef.current;
    const bulkPreview = bulkPreviewRef.current;
    const stampPreview = stampPreviewRef.current;
    const tileStampPreview = tileStampPreviewRef.current;
    const gestureEpoch = gestureEpochRef.current;
    if (mapObjectGesture && tilemap) {
      const gesture = mapObjectGesture; setMapObjectGesture(undefined); const lock = await gesture.lockPromise; if (gestureEpoch !== gestureEpochRef.current || !pixelGestureContextMatches(gestureContext, readGestureContext()) || !lock?.acquired) { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); return; }
      try {
        const liveDocument = useEditorStore.getState().snapshot?.activeDocument;
        if (!liveDocument || liveDocument.kind !== 'pixel' || liveDocument.id !== document.id) { notify('The active document changed while the map-object gesture waited for its lock. Nothing was submitted.', 'warning'); return; }
        const liveMap = liveDocument.pixelAssets[tilemap.id];
        if (!liveMap || liveMap.type !== 'tilemap') { notify('The map no longer exists. Nothing was moved or resized.', 'warning'); return; }
        const layerError = mapObjectLayerWriteError(liveMap, gesture.layerId);
        if (layerError) { notify(`${layerError} Nothing was moved or resized.`, 'warning'); return; }
        if (liveMap.revision !== tilemap.revision) { notify('The map changed while the object gesture waited for its lock. Nothing was moved or resized.', 'warning'); return; }
        const sourceMap = liveMap;
        if (gesture.original.type === 'tile') {
          try { requireWritableTileObject(liveMap, gesture.layerId, gesture.objectId); }
          catch (error) { notify(`${error instanceof Error ? error.message : 'This tile object is not writable.'} Nothing was moved or resized.`, 'warning'); return; }
        }
        const layer = sourceMap.layers[gesture.layerId]; if (layer?.type !== 'object') return; const object = previewMapObject(gesture);
        if (gesture.current.x === gesture.start.x && gesture.current.y === gesture.start.y) return;
        const objects = (layer.objects ?? []).map((entry) => entry.id === object.id ? object : entry);
        await applyGuarded(gesture.mode === 'point' ? 'Move map object point' : gesture.mode === 'move' ? 'Move map object' : 'Resize map object', [mapObjectReplacementOperation(sourceMap, gesture.layerId, objects)], gestureContext.documentRevision);
      }
      finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      return;
    }
    if (!start && !selectionOffset && !lockPromise) return;
    const pendingLock = lockPromise;
    const pendingRuns = bulkPreview;
    const pendingMapTilePlan = mapTileGesturePlanRef.current;
    mapTileGesturePlanRef.current = undefined;
    const pendingWangTerrainPlan = wangTerrainGesturePlanRef.current;
    wangTerrainGesturePlanRef.current = undefined;
    const pendingLassoPath = lassoDraftRef.current?.points ?? [];
    if (tool === 'lasso' && pendingLassoPath.length === 0) return;
    const points = sprite && wrapEditing && tool !== 'select' && tool !== 'lasso'
      ? wrapPixelPoints(preview, sprite.width, sprite.height)
      : preview.filter((point) => tilemap?.infinite || (point.x >= 0 && point.y >= 0 && point.x < logical.gridWidth && point.y < logical.gridHeight));
    const placedStamp = sprite && wrapEditing ? wrapPixelPoints(stampPreview, sprite.width, sprite.height) : stampPreview; const placedTiles = tileStampPreview; setStart(undefined); setPreview([]); setBulkPreview([]); setLassoPath([]); setStampPreview([]); setTileStampPreview([]);
    lassoDraftRef.current = undefined;
    if (selectionOffset && tool === 'select') { const offset = selectionOffset; setSelectionOffset(undefined); if (offset.x || offset.y) await runSelectionCommand(() => transformSelection('move', offset)); return; }
    if (tool === 'select') { commitGridSelection(points); return; }
    if (tool === 'lasso') {
      try {
        const selected = rasterizeGridLasso(pendingLassoPath)
          .filter((point) => tilemap?.infinite || (point.x >= 0 && point.y >= 0 && point.x < logical.gridWidth && point.y < logical.gridHeight));
        commitGridSelection(selected);
      } catch (error) {
        notify(`${error instanceof Error ? error.message : 'Grid lasso could not be evaluated.'} Selection was unchanged.`, 'warning');
      }
      return;
    }
    if (points.length === 0 && pendingRuns.length === 0) { const emptyLock = await pendingLock; if (lockPromiseRef.current === pendingLock) setLockPromise(undefined); if (emptyLock?.lockId) await window.aidraw.releaseHumanLock(emptyLock.lockId); return; }
    const lock = await pendingLock;
    if (lockPromiseRef.current === pendingLock) setLockPromise(undefined);
    if (gestureEpoch !== gestureEpochRef.current || !pixelGestureContextMatches(gestureContext, readGestureContext()) || !lock?.acquired) { if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId); return; }
    try { if (sprite && activeFrameId) {
      const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id;
      const cel = layerId ? celFor(sprite, layerId, activeFrameId) : undefined;
      if (cel) {
        if (pendingRuns.length) await applyGuarded(tool === 'fill' ? 'Fill pixels' : 'Replace pixel color', [{ kind: 'pixel.cel.region', spriteId: sprite.id, celId: cel.id, runs: pendingRuns, expectedRevision: cel.revision }], gestureContext.documentRevision);
        else {
          const changes = tool === 'stamp'
            ? [...new Map(placedStamp.map((entry) => [`${entry.x},${entry.y}`, entry])).values()]
            : tool === 'dither'
            ? [...new Map(points.map((point) => [`${point.x},${point.y}`, { ...point, index: orderedDitherIndex(point.x, point.y, ditherMixIndex, pixelIndex, ditherCoverage, ditherMatrixSize, ditherPhaseX, ditherPhaseY) }])).values()]
            : tool === 'lighten' || tool === 'darken'
            ? [...new Map(points.map((point) => { const current = pixelAt(sprite, activeFrameId, point.x, point.y); return [`${point.x},${point.y}`, { ...point, index: stepPaletteByLuminance(activePaletteOverride ?? document.palette, current, tool === 'lighten' ? 'lighter' : 'darker') }] as const; })).values()]
            : uniqueChanges(points, tool === 'eraser' ? 0 : pixelIndex);
          await applyGuarded(`${tool === 'eraser' ? 'Erase' : 'Draw'} pixels`, [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes, expectedRevision: cel.revision }], gestureContext.documentRevision);
        }
      }
    } else if (tilemap) {
      const layer = activeTileLayerEntry?.layer;
      const layerId = layer?.type === 'tile' ? layer.id : undefined;
      if (layerId && layer?.type === 'tile' && layer.chunks) {
        if (tool === 'stamp' && placedTiles.length) {
          const operations: CanvasOperation[] = [{ kind: 'pixel.tilemap.set', mapId: tilemap.id, layerId, changes: placedTiles, expectedRevision: layer.revision }];
          if (pendingMapTilePlan?.expectedDocumentRevision !== undefined) await applyGuarded('Place Current tile stamp', operations, pendingMapTilePlan.expectedDocumentRevision);
          else await applyGuarded(pendingMapTilePlan ? 'Place Current tile stamp' : 'Place reusable tile stamp', operations, gestureContext.documentRevision);
        } else if (tool === 'terrain' && pendingWangTerrainPlan) {
          const gestureTileset = pendingWangTerrainPlan.tileset;
          const gestureSet = pendingWangTerrainPlan.wangSet;
          const terrainTileAt = (x: number, y: number) => {
            const gid = decodeTiledGid(readTileAt(layer.chunks!, x, y)).gid;
            if (gid === 0) return undefined;
            const resolved = resolveTilesetForGid(document, tilemap, gid);
            if (!resolved || resolved.tileset.id !== gestureTileset.id) throw new Error(`Terrain stroke cell (${x}, ${y}) contains GID ${gid} outside tileset ${gestureTileset.id}.`);
            return resolved.localId;
          };
          const contains = (x: number, y: number) => tilemap.infinite || (x >= 0 && y >= 0 && x < tilemap.width && y < tilemap.height);
          let plan: ReturnType<typeof planWangTerrainStroke>;
          try {
            plan = planWangTerrainStroke(gestureSet, points, pendingWangTerrainPlan.colorId, terrainTileAt, { erase: terrainErase, contains });
          } catch (error) {
            notify(`${error instanceof Error ? error.message : 'The Wang terrain stroke could not be planned.'} No terrain tiles changed.`, 'warning');
            return;
          }
          if (plan.status === 'unmatched') {
            const examples = plan.unmatched.slice(0, 3).map((entry) => `(${entry.x}, ${entry.y}) [${entry.wangId.join(',')}]`).join('; ');
            const remainder = plan.unmatched.length > 3 ? `; +${plan.unmatched.length - 3} more` : '';
            notify(`Terrain stroke was not applied: ${plan.unmatched.length} in-map cell${plan.unmatched.length === 1 ? '' : 's'} need exact Wang mappings: ${examples}${remainder}. No terrain tiles changed; add those mappings to “${gestureSet.name}” and retry.`, 'warning');
            return;
          }
          const changes = plan.changes.map((change) => ({ x: change.x, y: change.y, gid: change.tileId + gestureTileset.firstGid }));
          if (!changes.length) notify('The terrain stroke already matches the selected terrain; no tiles changed.', 'info');
          else {
            const label = terrainErase ? 'Erase Wang terrain' : 'Paint Wang terrain';
            const operations: CanvasOperation[] = [{ kind: 'pixel.tilemap.set', mapId: tilemap.id, layerId, changes, expectedRevision: layer.revision }];
            const committed = pendingWangTerrainPlan.expectedDocumentRevision === undefined
              ? await applyGuarded(label, operations, gestureContext.documentRevision)
              : await applyGuarded(label, operations, pendingWangTerrainPlan.expectedDocumentRevision);
            if (committed && plan.strokePointCount > 1) {
              notify(`${terrainErase ? 'Erased' : 'Painted'} ${plan.strokePointCount} terrain stroke cells with ${plan.repairChangeCount} neighboring repair${plan.repairChangeCount === 1 ? '' : 's'} in one undoable change.`, 'info');
            }
          }
        } else {
          if (tool !== 'eraser' && !pendingMapTilePlan) {
            notify('The Current tile choice was not retained for this gesture. No map cell changed; re-select the tile and try again.', 'warning');
            return;
          }
          const gestureTileset = pendingMapTilePlan?.tileset;
          const gestureVariantGroup = gestureTileset && !pendingMapTilePlan.imageCollection
            ? tileVariantGroup(gestureTileset.tiles[pendingMapTilePlan.tileId])
            : undefined;
          const changes = points.map((point) => ({
            ...point,
            gid: tool === 'eraser'
              ? 0
              : pendingMapTilePlan!.imageCollection
                ? pendingMapTilePlan!.rawGid
                : encodeTiledGid(
                    pendingMapTilePlan!.tileset.firstGid + chooseTileVariant(pendingMapTilePlan!.tileset, pendingMapTilePlan!.tileId, point.x, point.y, variantSeed),
                    pendingMapTilePlan!.transforms,
                  ),
          }));
          const operations: CanvasOperation[] = [{ kind: 'pixel.tilemap.set', mapId: tilemap.id, layerId, changes, expectedRevision: layer.revision }];
          const label = gestureVariantGroup ? `Paint ${gestureVariantGroup} variants` : 'Paint tiles';
          if (pendingMapTilePlan?.expectedDocumentRevision !== undefined) await applyGuarded(label, operations, pendingMapTilePlan.expectedDocumentRevision);
          else await applyGuarded(label, operations, gestureContext.documentRevision);
        }
      }
    } } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
  };

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || event.target !== canvasRef.current || canvasRef.current?.isConnected === false || !mountedRef.current || !frameActions.isCurrent()) return false;
    if (!Number.isFinite(event.deltaX) || !Number.isFinite(event.deltaY)) return false;
    if (event.ctrlKey) {
      if (event.deltaY === 0) return false;
      setZoom(useEditorStore.getState().zoom * (event.deltaY > 0 ? 0.5 : 2));
    } else {
      if (event.deltaX === 0 && event.deltaY === 0) return false;
      setPan((current) => ({ x: current.x - event.deltaX, y: current.y - event.deltaY }));
    }
    return true;
  };
  const canvasAvailable = Boolean(asset && (asset.type !== 'tileset' || (!isImageCollectionTileset(asset) && sprite)));
  useCanvasWheel(canvasRef, onWheel, canvasAvailable);

  const prepareMapObjectNudge = (offset: PixelPoint) => {
    const source: PixelSelectionAction = {
      context: { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: tilemap?.id ?? '', entityId: selectedEntityId, mapObjectSelection: selectedMapObjectOwner, tool },
      selection, epoch: gestureEpochRef.current,
    };
    return prepareMapObjectKeyboardNudge({
      map: tilemap,
      tool,
      selectedEntityId,
      documentId: document.id,
      selectionOwner: selectedMapObjectOwner,
      sourceCurrent: () => mountedRef.current && frameActions.isCurrent() && selectionActionCurrent(source),
      beginAction: beginSelectionAction,
      isCurrent: (action) => mountedRef.current && frameActions.isCurrent() && selectionActionCurrent(action),
      acquireLock: (mapId) => window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [mapId] }),
      apply: (operation, revision) => applyGuarded('Move map object', [operation], revision),
      releaseLock: (lockId) => window.aidraw.releaseHumanLock(lockId),
      notify,
    }, offset);
  };

  const prepareMapObjectDelete = () => {
    const source: PixelSelectionAction = {
      context: { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: tilemap?.id ?? '', entityId: selectedEntityId, mapObjectSelection: selectedMapObjectOwner, tool },
      selection, epoch: gestureEpochRef.current,
    };
    return prepareMapObjectKeyboardDelete({
      map: tilemap, tool, selectedEntityId, documentId: document.id, selectionOwner: selectedMapObjectOwner,
      sourceCurrent: () => mountedRef.current && frameActions.isCurrent() && selectionActionCurrent(source),
      beginAction: beginSelectionAction,
      isCurrent: (action, committed) => mountedRef.current && frameActions.isCurrent() && selectionActionCurrent(action, committed),
      acquireLock: (mapId) => window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [mapId] }),
      apply: (operation, revision) => applyGuarded('Delete map object', [operation], revision),
      releaseLock: (lockId) => window.aidraw.releaseHumanLock(lockId),
      selectLayer: setSelectedEntity,
      notify,
    });
  };

  const onCanvasKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (!mountedRef.current || !frameActions.isCurrent() || event.defaultPrevented || event.nativeEvent.isComposing || event.currentTarget?.isConnected === false || event.target !== event.currentTarget) return;
    const canvas = canvasRef.current;
    if (!canvas || event.currentTarget !== canvas) return;
    const dom = canvas.ownerDocument;
    if (dom !== globalThis.document || dom.activeElement !== canvas || !dom.hasFocus()) return;
    if (event.key === 'Escape' && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) return;
    if ((event.key === 'PageUp' || event.key === 'PageDown') && hasTimeline && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const current = currentTimelineSprite();
      const index = current?.frameIds.indexOf(readFrameId() ?? '') ?? -1;
      if (!current || index < 0) return;
      event.preventDefault(); event.stopPropagation();
      const next = Math.max(0, Math.min(current.frameIds.length - 1, index + (event.key === 'PageUp' ? -1 : 1)));
      selectFrame(current.frameIds[next]);
      return;
    }
    if (event.key === 'Escape' && (startRef.current || mapObjectGestureRef.current || lockPromiseRef.current || selectionOffsetRef.current || selectionNudgePendingRef.current)) {
      event.preventDefault(); event.stopPropagation(); void cancelGesture(); return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const removeObject = tilemap ? prepareMapObjectDelete() : undefined;
      if (!removeObject) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat || selectionNudgePendingRef.current) return;
      const pending = removeObject(); const token = {};
      selectionNudgePendingRef.current = token;
      void pending.catch(() => { if (frameActions.isCurrent() && selectionNudgePendingRef.current === token) notify('Could not confirm the map-object deletion. Check the object before trying again.', 'warning'); })
        .finally(() => { if (selectionNudgePendingRef.current === token) selectionNudgePendingRef.current = undefined; });
      return;
    }
    const offset = pixelSelectionNudgeOffset(event.nativeEvent);
    if (!offset) return;
    const moveObject = tilemap ? prepareMapObjectNudge(offset) : undefined;
    if (!moveObject && (!selectionRef.current.length || (!sprite && !tilemap))) return;
    event.preventDefault(); event.stopPropagation();
    if (selectionNudgePendingRef.current) return;
    // Starting the transform cancels the previous gesture before this command owns the pending slot.
    const pending = moveObject ? moveObject() : transformSelection('move', offset); const token = {};
    selectionNudgePendingRef.current = token;
    void pending.catch(() => { if (frameActions.isCurrent() && selectionNudgePendingRef.current === token) notify(moveObject ? 'Could not confirm the map-object move. Check the object before trying again.' : 'Could not confirm the selection move. Check the canvas before trying again.', 'warning'); })
      .finally(() => { if (selectionNudgePendingRef.current === token) selectionNudgePendingRef.current = undefined; });
  };

  const pauseFramePlayback = (resetDirection = true) => {
    if (readPlaying() === undefined) return;
    if (framePlaybackTimer.current !== undefined) window.clearTimeout(framePlaybackTimer.current);
    framePlaybackTimer.current = undefined;
    setPlaying(false);
    // Freeze the frame the user saw even if a timer already queued an update.
    setFrameId(activeFrameId);
    if (resetDirection) setPlayDirection(1);
  };

  const updatePalettePlayback = (playing: boolean) => {
    // The timeline owns this document/asset visit even while its frames are paused.
    if (!frameActions.isCurrent() || readPlaying() === undefined) return false;
    if (paletteCycleTimer.current !== undefined) window.clearInterval(paletteCycleTimer.current);
    paletteCycleTimer.current = undefined;
    setPaletteOffset(0);
    setPaletteTransport({ playing });
    return true;
  };
  const togglePaletteCycling = (event?: ReactMouseEvent<HTMLButtonElement>) => { if (event?.defaultPrevented) return; updatePalettePlayback(!paletteTransportRef.current.playing); };
  const selectPaletteCycle = (id: string) => {
    if (updatePalettePlayback(paletteTransportRef.current.playing)) setActivePaletteCycleId(id);
  };

  const beginFrameAction = () => {
    void cancelGesture();
    pauseFramePlayback();
    const observed = useEditorStore.getState();
    const selectedLayer = observed.selectedEntityId;
    const observedRevision = observed.snapshot?.activeDocument?.revision ?? document.revision;
    const accept = frameActions.begin();
    return () => {
      const current = useEditorStore.getState();
      // A later canonical edit (including Undo) also supersedes this action's
      // optional UI follow-up. The transaction result itself remains untouched.
      return selectedLayer === current.selectedEntityId && (current.snapshot?.activeDocument?.revision ?? Infinity) <= observedRevision + 1 && accept();
    };
  };

  const currentTimelineSprite = () => {
    if (!sprite || !frameActions.isCurrent()) return;
    const current = useEditorStore.getState().snapshot?.activeDocument;
    const asset = current?.kind === 'pixel' ? current.pixelAssets[sprite.id] : undefined;
    return asset?.type === 'sprite' ? asset : undefined;
  };

  const selectFrame = (nextFrameId: string) => {
    if (!currentTimelineSprite()?.frameIds.includes(nextFrameId)) return;
    void cancelGesture();
    pauseFramePlayback();
    frameActions.supersede();
    setFrameId(nextFrameId);
  };

  const togglePingPongPlayback = (event?: ReactMouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented || !frameActions.isCurrent()) return;
    const wasPlaying = readPlaying();
    if (wasPlaying === undefined) return;
    frameActions.supersede();
    pauseFramePlayback();
    setPingPong((value) => !value);
    if (wasPlaying) setPlaying(true);
  };

  const toggleFramePlayback = (event?: ReactMouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented || !frameActions.isCurrent()) return;
    const currentPlaying = readPlaying();
    if (currentPlaying === undefined) return;
    frameActions.supersede(); void cancelGesture();
    if (currentPlaying) { pauseFramePlayback(false); return; }
    if (!sprite) return;
    const playbackFrames = pixelAnimationFrames(sprite, selectedTagId);
    if (!playbackFrames.length) return;
    if (!playbackFrames.includes(activeFrameId ?? '')) {
      const direction = animationAdvisoryDirection(sprite.tags.find((tag) => tag.id === selectedTagId)?.direction, pingPong);
      setFrameId(direction === 'reverse' ? playbackFrames.at(-1)! : playbackFrames[0]);
      setPlayDirection(direction === 'reverse' ? -1 : 1);
    }
    setPlaying(true);
  };

  const isCurrentFrameSource = () => {
    return Boolean(sprite && readFrameId() === activeFrameId && currentTimelineSprite() === sprite);
  };

  const beginFrameEdit = () => {
    if (!isCurrentFrameSource() || frameEditRef.current?.owner === frameActions) return;
    const request = { owner: frameActions };
    setFrameEdit(request);
    const acceptSelection = beginFrameAction();
    return { acceptSelection, complete: () => {
      if (frameEditRef.current !== request) return;
      frameEditRef.current = undefined;
      if (mountedRef.current) setFrameEdit(undefined);
    } };
  };

  const addFrame = async (linked: boolean, button?: HTMLButtonElement) => {
    if (!sprite) return;
    const hadFocus = button?.ownerDocument.activeElement === button;
    const timeline = button?.closest<HTMLElement>('.timeline');
    const request = beginFrameEdit();
    if (!request) return;
    try {
      const timestamp = nowIso();
      const newFrameId = createId('frame');
      const frame = { id: newFrameId, revision: 0, name: `Frame ${sprite.frameIds.length + 1}`, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, durationMs: 100 };
      const cels = Object.values(sprite.layers).filter((layer) => layer.type === 'pixel').map((layer) => {
        const layerId = layer.id;
        const source = activeFrameId ? celFor(sprite, layerId, activeFrameId) : undefined;
        return {
          id: createId('cel'), revision: 0, name: pixelCelName(layer.name, frame.name), createdAt: timestamp, updatedAt: timestamp,
          createdBy: HUMAN_ACTOR.id, layerId, frameId: newFrameId, chunks: {}, linkedToCelId: linked ? source?.id : undefined,
        };
      });
      if (await apply(linked ? 'Add linked frame' : 'Add frame', [{ kind: 'pixel.frame.add', spriteId: sprite.id, frame, cels, index: sprite.frameIds.indexOf(activeFrameId!) + 1, expectedRevision: sprite.revision }]) && request.acceptSelection()) {
        if (button && hadFocus && timeline) frameSelectionFocus.current = { owner: frameActions, source: button, timeline, frameId: newFrameId, revisionLimit: document.revision + 1, ownsAction: frameActions.captureCurrentAction() };
        setFrameId(newFrameId);
      }
    } finally { request.complete(); }
  };

  const duplicateFrame = async (button?: HTMLButtonElement) => {
    if (!sprite || !activeFrameId) return;
    const hadFocus = button?.ownerDocument.activeElement === button;
    const timeline = button?.closest<HTMLElement>('.timeline');
    const request = beginFrameEdit();
    if (!request) return;
    try {
      const duplicate = duplicatePixelFrame(sprite, activeFrameId, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
      if (await apply('Duplicate frame', [{ kind: 'pixel.frame.add', spriteId: sprite.id, ...duplicate, expectedRevision: sprite.revision }]) && request.acceptSelection()) {
        if (button && hadFocus && timeline) frameSelectionFocus.current = { owner: frameActions, source: button, timeline, frameId: duplicate.frame.id, revisionLimit: document.revision + 1, ownsAction: frameActions.captureCurrentAction() };
        setFrameId(duplicate.frame.id);
      }
    } finally { request.complete(); }
  };

  const deleteFrame = async (button?: HTMLButtonElement) => {
    if (!sprite || !activeFrameId || sprite.frameIds.length <= 1 || !isCurrentFrameSource()) return;
    const hadFocus = button?.ownerDocument.activeElement === button;
    const timeline = button?.closest<HTMLElement>('.timeline');
    const request = beginFrameEdit();
    if (!request) return;
    try {
      const index = sprite.frameIds.indexOf(activeFrameId); const nextFrame = sprite.frameIds[index + 1] ?? sprite.frameIds[index - 1];
      if (await apply('Delete frame', [{ kind: 'pixel.frame.delete', spriteId: sprite.id, frameId: activeFrameId, expectedRevision: sprite.revision }]) && request.acceptSelection()) {
        if (button && hadFocus && timeline) frameSelectionFocus.current = { owner: frameActions, source: button, timeline, frameId: nextFrame, revisionLimit: document.revision + 1, ownsAction: frameActions.captureCurrentAction() };
        setFrameId(nextFrame);
      }
    } finally { request.complete(); }
  };

  const moveFrame = async (direction: -1 | 1) => {
    if (!sprite || !activeFrameId || !isCurrentFrameSource()) return;
    const index = sprite.frameIds.indexOf(activeFrameId); const target = index + direction; if (target < 0 || target >= sprite.frameIds.length) return;
    const request = beginFrameEdit();
    if (!request) return;
    try {
      await apply(direction < 0 ? 'Move frame left' : 'Move frame right', [{ kind: 'pixel.frame.move', spriteId: sprite.id, frameId: activeFrameId, direction: direction < 0 ? 'left' : 'right', expectedRevision: sprite.revision }]);
    } finally { request.complete(); }
  };

  const toggleCelLink = async () => {
    if (!sprite || !activeFrameId || !isCurrentFrameSource()) return;
    const rawCels = Object.values(sprite.cels).filter((cel) => cel.frameId === activeFrameId); const linked = rawCels.some((cel) => Boolean(cel.linkedToCelId));
    let operation: CanvasOperation;
    try { operation = planSpriteFrameCelLink(sprite, activeFrameId, !linked); }
    catch (error) { notify(error instanceof Error ? error.message : 'Those frame cels are unavailable. No cels changed.', 'warning'); return; }
    const request = beginFrameEdit();
    if (!request) return;
    try { await apply(linked ? 'Unlink frame cels' : 'Link frame cels', [operation]); }
    finally { request.complete(); }
  };

  const toggleCelExposureLink = async (layerId: string, targetFrameId: string) => {
    if (!sprite || currentTimelineSprite() !== sprite) return false;
    const layer = sprite.layers[layerId]; const raw = pixelRawCelForFrame(sprite, layerId, targetFrameId); const linked = Boolean(raw?.linkedToCelId);
    if (!layer || layer.type !== 'pixel' || !raw) { notify('That cel exposure is unavailable.', 'warning'); return; }
    if (!isWritableSpriteLayer(sprite, layerId)) { notify('Show and unlock the pixel layer and its parent groups before changing its cel exposure.', 'warning'); return; }
    if (!linked && sprite.frameIds.indexOf(targetFrameId) <= 0) { notify('The first frame has no previous cel to link.', 'warning'); return; }
    let operation: CanvasOperation;
    try { operation = planSpriteCelExposureLink(sprite, layerId, targetFrameId, !linked); }
    catch (error) { notify(error instanceof Error ? error.message : 'That cel exposure could not be changed.', 'warning'); return; }
    beginFrameAction();
    return apply(linked ? `Unlink ${layer.name} cel` : `Link ${layer.name} cel`, [operation]);
  };

  const togglePaletteOverride = async () => {
    if (!sprite || !activeFrameId || !isCurrentFrameSource()) return;
    const request = beginFrameEdit();
    if (!request) return;
    try {
      const paletteOverride = pixelFramePaletteOverride(sprite, activeFrameId) ? undefined : document.palette;
      await apply(paletteOverride ? 'Enable frame palette' : 'Use document palette', [{ kind: 'pixel.frame.palette.replace', spriteId: sprite.id, frameId: activeFrameId, paletteOverride, expectedRevision: sprite.revision }], document.revision);
    } finally { request.complete(); }
  };

  const changeOverrideColor = async (color: string) => {
    if (!sprite || !activeFrameId || !isCurrentFrameSource()) return;
    const currentPalette = pixelFramePaletteOverride(sprite, activeFrameId);
    if (!currentPalette?.[pixelIndex]) return;
    const currentColor = currentPalette[pixelIndex].color;
    const nextColor = paletteColorWithRgb(currentColor, color, pixelIndex);
    if (currentColor.toLowerCase() === nextColor.toLowerCase()) return;
    const request = beginFrameEdit();
    if (!request) return;
    try {
      const palette = structuredClone(currentPalette); palette[pixelIndex].color = nextColor;
      await apply('Edit frame palette color', [{ kind: 'pixel.frame.palette.replace', spriteId: sprite.id, frameId: activeFrameId, paletteOverride: palette, expectedRevision: sprite.revision }], document.revision);
    } finally { request.complete(); }
  };

  const openBitmapText = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || bitmapTextButtonRef.current?.source !== source || bitmapTextButtonRef.current?.lease !== bitmapTextButtonLease
      || !mountedRef.current || !isCurrentFrameSource() || frameEditRef.current?.owner === frameActions || bitmapTextPointRef.current || !sprite) return;
    const context = { documentId: document.id, documentRevision: document.revision, activeAssetId: document.activeAssetId, assetId: sprite.id, frameId: activeFrameId, entityId: selectedEntityId, tool };
    if (!pixelGestureContextMatches(context, readGestureContext()) || !editableSpriteLayer(sprite, selectedEntityId)) return;
    void cancelGesture(); pauseFramePlayback(); frameActions.supersede();
    setFontLibraryOpen(undefined); setGlyphMapperOpen(undefined); setGlyphSheetMapperOpen(undefined);
    setBitmapTextPoint({ x: 0, y: 0 });
  };

  const addBitmapText = async (request: BitmapTextRequest) => {
    const point = bitmapTextPoint;
    const origin = request.origin ?? point;
    const frame = activeFrameId;
    const font = document.bitmapFonts.find((entry) => entry.id === request.fontId);
    if (!sprite || !point || !origin || !frame || !request.text.trim() || !font) return;
    const action = beginSelectionAction();
    const current = () => bitmapTextPointRef.current === point && selectionActionCurrent(action);
    if (!current()) return;
    const authoredPoints = withSymmetry(bitmapTextCells(font, request.text, { x: origin.x, y: origin.y, letterSpacing: request.letterSpacing, lineSpacing: request.lineSpacing, scale: request.scale, align: request.align }));
    const points = wrapEditing ? wrapPixelPoints(authoredPoints, sprite.width, sprite.height) : authoredPoints.filter((entry) => entry.x >= 0 && entry.y >= 0 && entry.x < sprite.width && entry.y < sprite.height);
    if (!points.length) return;
    const bounds = pixelSelectionBounds(points)!;
    const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, region: { kind: 'pixel', assetId: sprite.id, ...bounds } });
    if (!lock.acquired) return;
    try {
      const layerId = editableSpriteLayer(sprite, selectedEntityId)?.id;
      const cel = layerId ? celFor(sprite, layerId, frame) : undefined;
      if (cel && current() && await applySelectionAction(action, 'Add bitmap text', [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: uniqueChanges(points, pixelIndex), expectedRevision: cel.revision }]) && bitmapTextPointRef.current === point) setBitmapTextPoint(undefined);
    } finally {
      if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId);
    }
  };

  const openGlyphMapper = (sheet: boolean) => {
    void cancelGesture(); pauseFramePlayback(); frameActions.supersede();
    setGlyphMapperOpen(sheet ? undefined : createId('glyph-dialog'));
    setGlyphSheetMapperOpen(sheet ? createId('glyph-sheet-dialog') : undefined);
  };

  const createBitmapFont = async (request: { name: string; lineHeight: number }): Promise<boolean> => {
    const current = currentBitmapDocument();
    const creation = createEmptyBitmapFont(current.bitmapFonts, { id: createId('bitmap-font'), ...request });
    const selectCreatedFont = beginBitmapFontCreation(fontLibraryOpen);
    const applied = await apply('Create bitmap font', [{ kind: 'pixel.bitmap-fonts.replace', fonts: creation.fonts }], current.revision);
    if (applied && bitmapDocumentIsCurrent()) {
      selectCreatedFont(creation.font.id);
      notify(`Created empty bitmap font ${creation.font.name}. Map characters with Glyph or Glyph sheet before painting text.`, 'success');
    }
    return applied;
  };

  const removeBitmapFont = async (request: BitmapFontDeleteRequest): Promise<boolean> => {
    const current = currentBitmapDocument();
    const deletion = deleteBitmapFont(current.bitmapFonts, request.expectedFont);
    const applied = await apply('Delete bitmap font', [{ kind: 'pixel.bitmap-fonts.replace', fonts: deletion.fonts }], current.revision);
    if (applied && bitmapDocumentIsCurrent()) {
      if (fontLibraryOpen && fontLibraryOpeningRef.current === fontLibraryOpen) setBitmapFontId(deletion.selectedFontId);
      notify(`Deleted bitmap font ${deletion.font.name}. Existing bitmap text remains rasterized in its cels.`, 'success');
    }
    return applied;
  };

  const renameSelectedBitmapFont = async (request: BitmapFontRenameRequest): Promise<boolean> => {
    const current = currentBitmapDocument();
    const renamed = renameBitmapFont(current.bitmapFonts, request.expectedFont, request.name);
    const applied = await apply('Rename bitmap font', [{ kind: 'pixel.bitmap-fonts.replace', fonts: renamed.fonts }], current.revision);
    if (applied && bitmapDocumentIsCurrent()) {
      notify(`Renamed bitmap font to ${renamed.font.name}.`, 'success');
    }
    return applied;
  };

  const editSelectedBitmapGlyph = async (request: BitmapFontGlyphEditRequest): Promise<boolean> => {
    const current = currentBitmapDocument();
    const edited = editBitmapFontGlyph(current.bitmapFonts, request.expectedFont, request.character, request.glyph, request.lineHeight);
    const applied = await apply('Edit bitmap font glyph', [{ kind: 'pixel.bitmap-fonts.replace', fonts: edited.fonts }], current.revision);
    if (applied && bitmapDocumentIsCurrent()) notify(`Updated ${request.character} in ${edited.font.name}.`, 'success');
    return applied;
  };

  const createSelectedBitmapGlyph = async (request: BitmapFontGlyphCreationRequest): Promise<boolean> => {
    const current = currentBitmapDocument();
    const created = createBlankBitmapFontGlyph(current.bitmapFonts, request.expectedFont, request.character);
    const applied = await apply('Add blank bitmap glyph', [{ kind: 'pixel.bitmap-fonts.replace', fonts: created.fonts }], current.revision);
    if (applied && bitmapDocumentIsCurrent()) notify(`Added blank ${request.character} to ${created.font.name}. Edit its size and ink in Fonts.`, 'success');
    return applied;
  };

  const removeSelectedBitmapGlyph = async (request: BitmapFontGlyphDeleteRequest): Promise<boolean> => {
    const current = currentBitmapDocument();
    const deleted = deleteBitmapFontGlyph(current.bitmapFonts, request.expectedFont, request.character);
    const applied = await apply('Delete bitmap font glyph', [{ kind: 'pixel.bitmap-fonts.replace', fonts: deleted.fonts }], current.revision);
    if (applied && bitmapDocumentIsCurrent()) notify(`Deleted ${request.character} from ${deleted.font.name}. Existing cel pixels remain unchanged.`, 'success');
    return applied;
  };

  const changeFrameProperties = async (values: SpriteFrameProperties): Promise<boolean> => {
    if (!sprite || !propertiesDraft) return false;
    const current = useEditorStore.getState().snapshot?.activeDocument;
    if (current?.kind !== 'pixel' || current.id !== document.id) { notify('The active document changed. Reopen the current frame editor.', 'warning'); return false; }
    let plan: ReturnType<typeof planSpriteFrameProperties>;
    try { plan = planSpriteFrameProperties(current, sprite.id, propertiesDraft, values); }
    catch (error) { notify(error instanceof Error ? error.message : 'The frame is unavailable. Reopen its editor.', 'warning'); return false; }
    if (!plan.operation) { updateTimeline({ propertiesDraft: undefined }); return true; }
    const acceptCompletion = beginFrameAction();
    const applied = await apply('Change frame properties', [plan.operation], plan.expectedDocumentRevision);
    if (applied && acceptCompletion()) updateTimeline({ propertiesDraft: undefined });
    return applied;
  };

  const openFrameRangeTiming = () => {
    if (!sprite || currentTimelineSprite() !== sprite || readPlaying() === undefined || frameEditRef.current?.owner === frameActions || frameTimingOpeningRef.current?.owner === frameActions) return;
    void cancelGesture(); pauseFramePlayback(); frameActions.supersede();
    const tag = sprite.tags.find((entry) => entry.id === selectedTagId);
    const fromIndex = tag ? sprite.frameIds.indexOf(tag.fromFrameId) : 0;
    const toIndex = tag ? sprite.frameIds.indexOf(tag.toFrameId) : sprite.frameIds.length - 1;
    setFrameTimingOpening({ id: createId('frame-timing'), owner: frameActions, draft: captureSpriteFrameRangeTiming(sprite),
      initial: { fromIndex, toIndex, durationMs: sprite.frames[activeFrameId ?? sprite.frameIds[0]].durationMs }, pending: false });
  };
  const closeFrameRangeTiming = () => {
    if (frameTimingOpen && frameTimingOpeningRef.current === frameTimingOpen && frameActions.isCurrent()) setFrameTimingOpening(undefined);
  };
  const changeFrameRangeTiming = async (values: SpriteFrameRangeTiming): Promise<boolean> => {
    const opening = frameTimingOpen;
    if (!opening || frameTimingOpeningRef.current !== opening || opening.pending || !frameActions.isCurrent()) return false;
    const current = useEditorStore.getState().snapshot?.activeDocument;
    if (current?.kind !== 'pixel' || current.id !== document.id) return false;
    let plan: ReturnType<typeof planSpriteFrameRangeTiming>;
    try { plan = planSpriteFrameRangeTiming(current, opening.draft, values); }
    catch (error) { notify(error instanceof Error ? error.message : 'The range changed. Reopen Timing.', 'warning'); return false; }
    if (!plan.operation) { closeFrameRangeTiming(); return true; }
    const request = beginFrameEdit();
    if (!request) return false;
    opening.pending = true;
    try {
      const applied = await apply('Change frame range timing', [plan.operation], plan.expectedDocumentRevision);
      if (applied && frameTimingOpeningRef.current === opening && frameActions.isCurrent()) setFrameTimingOpening(undefined);
      return applied;
    } finally { opening.pending = false; request.complete(); }
  };

  const openTagDialog = (tagId?: string) => {
    if (!sprite || currentTimelineSprite() !== sprite || readPlaying() === undefined) return;
    const tag = tagId ? sprite.tags.find((entry) => entry.id === tagId) : undefined;
    if (tagId && !tag) { notify('That animation tag is no longer available. Reopen the current sprite tag and try again.', 'warning'); return; }
    beginFrameAction();
    setTagDraftState({ documentId: document.id, activeAssetId: document.activeAssetId, spriteId: sprite.id, session: {}, original: tag ? structuredClone(tag) : undefined, draft: tag ? structuredClone(tag) : { name: `Animation ${sprite.tags.length + 1}`, fromFrameId: activeFrameId ?? sprite.frameIds[0], toFrameId: sprite.frameIds.at(-1)!, direction: pingPong ? 'ping-pong' : 'forward', color: '#31a6a0' } });
  };

  const changeTagDraft = (patch: Partial<TagDraft>) => {
    if (readPlaying() === undefined) return;
    setTagDraftState((current) => current && current.session === tagDraftState?.session && !current.busy ? { ...current, draft: { ...current.draft, ...patch } } : current);
  };
  const closeTagDialog = () => {
    if (readPlaying() === undefined) return;
    setTagDraftState((current) => current?.session === tagDraftState?.session ? undefined : current);
  };

  const changeTagRange = (field: 'from' | 'to', text: string) => {
    if (!sprite || readPlaying() === undefined) return;
    setTagDraftState((current) => current && current.session === tagDraftState?.session && !current.busy
      ? { ...current, range: { ...(current.range ?? createAnimationTagRangeDraft(sprite.frameIds, current.draft)), [field]: text } } : current);
  };
  const resetTagRange = () => {
    if (readPlaying() === undefined) return;
    setTagDraftState((current) => current && current.session === tagDraftState?.session && !current.busy && current.range ? { ...current, range: undefined, rangeResetUsed: true } : current);
  };

  const selectAnimationTag = (tagId?: string) => {
    const current = currentTimelineSprite();
    const wasPlaying = readPlaying();
    if (!current || wasPlaying === undefined) return;
    const tag = tagId ? current.tags.find((entry) => entry.id === tagId) : undefined;
    if (tagId && !tag) return;
    frameActions.supersede();
    void cancelGesture();
    // Retire the old range timer before a queued tick can overwrite this choice.
    // A fresh play intent also restarts a reselected range at its full duration.
    pauseFramePlayback(false);
    if (wasPlaying) setPlaying(true);
    if (!tag) { setSelectedTagSelection(undefined); return; }
    setSelectedTagSelection({ documentId: document.id, spriteId: current.id, tagId: tag.id });
    setPlayDirection(tag.direction === 'reverse' ? -1 : 1);
    setFrameId(tag.direction === 'reverse' ? tag.toFrameId : tag.fromFrameId);
  };

  const submitTag = async (remove = false) => {
    const captured = tagDraftStateRef.current;
    if (readPlaying() === undefined || !sprite || !captured || captured.session !== tagDraftState?.session || !tagDraft || captured.busy || tagSubmissions.current.has(captured.session)) return;
    if (!animationTagScopeMatches(captured, document.id, sprite.id)) return;
    const live = useEditorStore.getState().snapshot?.activeDocument;
    if (live?.kind !== 'pixel' || live.id !== captured.documentId || live.activeAssetId !== captured.activeAssetId) { notify('The active sprite changed. Reopen the current tag editor.', 'warning'); return; }
    const currentSprite = live.pixelAssets[captured.spriteId];
    if (currentSprite?.type !== 'sprite') return;
    let operation: CanvasOperation | undefined;
    try {
      if (remove) {
        if (!captured.original) return;
        operation = planAnimationTagDelete(currentSprite, captured.original);
      } else {
        const id = captured.draft.id ?? captured.creationId ?? createId('tag');
        // Keep this identity even when confirmation is lost; a deliberate retry
        // must not append another tag after the first one reached the document.
        if (!captured.draft.id && !captured.creationId) setTagDraftState((current) => current?.session === captured.session ? { ...current, creationId: id } : current);
        const range = resolveAnimationTagRange(currentSprite.frameIds, captured.draft, captured.range);
        operation = planAnimationTagEdit(currentSprite, { ...captured.draft, ...range, id }, captured.original);
      }
    } catch (error) { notify(error instanceof Error ? error.message : 'That tag is unavailable. Reopen its editor.', 'warning'); return; }
    const ownsDraft = () => readPlaying() !== undefined && tagDraftStateRef.current?.session === captured.session;
    const closeCaptured = () => { if (ownsDraft()) setTagDraftState((current) => current?.session === captured.session ? undefined : current); };
    if (!operation) { closeCaptured(); return; }
    tagSubmissions.current.add(captured.session);
    setTagDraftState((current) => current?.session === captured.session ? { ...current, busy: true } : current);
    beginFrameAction();
    try {
      if (await apply(remove ? 'Delete animation tag' : captured.original ? 'Edit animation tag' : 'Add animation tag', [operation], live.revision)) closeCaptured();
    } catch {
      if (ownsDraft()) notify('Could not confirm the tag update. Reopen the editor to check its current state.', 'warning');
    } finally {
      tagSubmissions.current.delete(captured.session);
      if (ownsDraft()) setTagDraftState((current) => current?.session === captured.session ? { ...current, busy: false } : current);
    }
  };

  useEffect(() => {
    let active = true;
    const onSelectionCommand = (event: Event) => {
      if (!active) return;
      const command = (event as CustomEvent<PixelSelectionCommand>).detail;
      if (command === 'clear' || command === 'select-all') beginSelectionAction();
      if (command === 'copy') void runSelectionCommand(() => copyLocalSelection());
      else if (command === 'cut') void runSelectionCommand(() => cutLocalSelection());
      else if (command === 'paste') void runSelectionCommand(() => pasteLocalSelection());
      else if (command === 'delete') void runSelectionCommand(() => deleteSelection());
      else if (command === 'clear') { lassoDraftRef.current = undefined; setSelection([]); setSelectionOffset(undefined); setLassoPath([]); }
      else if (command === 'select-all') {
        if (tilemap?.infinite) { notify('Select All is not finite on an infinite map; drag a bounded selection instead.', 'warning'); return; }
        const width = sprite?.width ?? tilemap?.width ?? 0; const height = sprite?.height ?? tilemap?.height ?? 0;
        if (width * height > 1_000_000) { notify('Select All is limited to one million cells.', 'warning'); return; }
        setSelection(Array.from({ length: width * height }, (_, index) => ({ x: index % width, y: Math.floor(index / width) })));
      }
    };
    window.addEventListener('aidraw:pixel-selection-command', onSelectionCommand);
    return () => { active = false; window.removeEventListener('aidraw:pixel-selection-command', onSelectionCommand); };
  });

  if (!asset) return <div className="empty-canvas">No pixel asset selected.</div>;
  if (asset.type === 'tileset' && isImageCollectionTileset(asset)) return <div className="empty-canvas"><Grid3X3 size={36} /><strong>Image collection tileset</strong><span>{Object.keys(asset.tiles).length} sparse PNG tile(s) · {asset.columns} display column(s). Per-tile artwork is read-only here; use this tileset from an orthogonal or isometric map.</span></div>;
  if (asset.type === 'tileset' && !sprite) return <div className="empty-canvas"><Grid3X3 size={36} /><strong>Missing tileset pixels</strong><span>The linked source sprite is unavailable.</span></div>;
  const propertiesFrame = propertiesDraft && sprite ? sprite.frames[propertiesDraft.frameId] : undefined;
  const propertiesFrameNumber = propertiesDraft && sprite ? sprite.frameIds.indexOf(propertiesDraft.frameId) + 1 : undefined;
  const tagRange = tagDraft && sprite ? animationTagRangeView(sprite.frameIds, tagDraft, tagDraftState?.range) : undefined;
  const tagDraftOrder = tagDraft?.id && sprite ? sprite.tags.findIndex((tag) => tag.id === tagDraft.id) : -1;
  const tagConflict = sprite && tagDraft && !tagDraftState?.busy
    ? animationTagDraftConflict(sprite, tagDraftState?.original, tagDraft.id)
      ?? (!tagDraft.id && tagDraftState?.creationId && sprite.tags.some((tag) => tag.id === tagDraftState.creationId) ? 'This tag is already present. Close this dialog and open the saved tag to review it.' : undefined)
    : undefined;
  const tagError = tagConflict ?? (!tagDraft?.name.trim() ? 'Enter a tag name.' : tagRange?.error);
  const activeFrameLinked = Boolean(sprite && activeFrameId && Object.values(sprite.cels).some((cel) => cel.frameId === activeFrameId && cel.linkedToCelId));
  const frameCelLinkBlocked = sprite && activeFrameId ? spriteFrameCelLinkBlockReason(sprite, activeFrameId, !activeFrameLinked) : 'Select a frame first.';

  return (
    <div className="canvas-container pixel-canvas-container" ref={containerRef}>
      <canvas
        id="aidraw-canvas"
        ref={canvasRef}
        role="application"
        aria-label={`Pixel-art canvas for ${document.name}`}
        aria-describedby="aidraw-canvas-keyboard-help"
        aria-keyshortcuts={`ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown${hasTimeline ? ' PageUp PageDown' : ''}`}
        tabIndex={0}
        className={`drawing-canvas pixel-canvas tool-${tool}`}
        style={{ width: size.width, height: size.height }}
        onPointerDown={(event) => void runGestureAction(async () => {
          if (event.defaultPrevented || event.currentTarget !== canvasRef.current || !event.currentTarget.isConnected || useEditorStore.getState().selectedTool !== tool) return;
          await onPointerDown(event);
        })}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => void runGestureAction(() => finish(event))}
        onPointerCancel={() => void cancelGesture()}
        onPointerLeave={() => !start && setCursor(undefined)}
        onKeyDown={onCanvasKeyDown}
      />
      <PlaybackLanes playbacks={playbacks} />
      {tileset && <div className="tileset-canvas-label"><Grid3X3 size={14} /><span><strong>Tileset source</strong><small>{tileset.tileWidth} × {tileset.tileHeight}px cells · metadata in Layers</small></span></div>}
      <ToolOptions><div className="pixel-floating-controls">
        {tilemap && !tilemap.tilesetIds.length && <button type="button" className="add-starter-tiles"
          title={tilemap.tileWidth * tilemap.tileHeight > 65536 ? 'Create one editable grass tile' : 'Add editable tiles. ' + starterLegend} onClick={async event => {
            if (!event.currentTarget.isConnected || event.defaultPrevented) return;
            try {
              if (!await apply('Add starter tiles', starterTiles(document, tilemap), document.revision)) return;
              const state = useEditorStore.getState();
              const active = state.snapshot?.activeDocument;
              if (active?.kind !== 'pixel' || active.id !== document.id || active.activeAssetId !== tilemap.id) return;
              setCurrentMapTileChoice(undefined);
              setCurrentMapTileDraft(undefined);
              state.setPixelIndex(1);
              state.setTool('pencil');
            } catch (error) { notify(error instanceof Error ? error.message : 'Could not add starter tiles.', 'warning'); }
          }}>+ Add starter tiles</button>}
        <button className={fontLibraryOpen ? 'is-active' : ''} aria-expanded={Boolean(fontLibraryOpen)} onClick={(event) => { if (event?.defaultPrevented) return; setFontLibraryOpen(createId('font-dialog')); setGlyphMapperOpen(undefined); setGlyphSheetMapperOpen(undefined); setBitmapTextPoint(undefined); }} title="Manage document-owned bitmap fonts and mapped glyphs"><CaseUpper size={EDITOR_DENSITY.secondaryIcon} /> Fonts</button>
        {(sprite || tilemap) && tool === 'hand' && <button ref={bindCanvasCenterSource} type="button" onClick={centerCanvas} title="Return this sprite or map to the centered view without changing zoom">Center canvas</button>}
        {(sprite || tilemap) && tool === 'hand' && <button ref={bindCoordinateNavigationSource} type="button" aria-expanded={Boolean(coordinateNavigationOpen)} aria-disabled={Boolean(coordinateNavigationOpen) || undefined} onClick={openCoordinateNavigation} title="Center this view on typed pixel or global tile coordinates">Go to coordinates</button>}
        {sprite && <button ref={bindBitmapTextButton} type="button" aria-label="Add bitmap text" aria-expanded={Boolean(bitmapTextPoint)} aria-disabled={frameEditPending || !editableSpriteLayer(sprite, selectedEntityId) || undefined} onClick={openBitmapText} title="Place bitmap text at exact pixel coordinates"><CaseUpper size={EDITOR_DENSITY.secondaryIcon} /> Add bitmap text</button>}
        {sprite && (tool === 'pencil' || tool === 'eraser' || tool === 'line' || tool === 'rectangle' || tool === 'ellipse') && <button ref={bindBrushPlacementSource} type="button" aria-disabled={frameEditPending || !editableSpriteLayer(sprite, selectedEntityId) || Boolean(brushPlacementOpen) || undefined} onClick={openBrushPlacement} title="Preview a captured footprint from typed pixel coordinates">{tool === 'eraser' ? 'Erase at coordinates' : ['line', 'rectangle', 'ellipse'].includes(tool) ? `Draw ${tool} at coordinates` : 'Paint at coordinates'}</button>}
        {((sprite || tilemap) && (tool === 'select' || tool === 'lasso') || sprite && tool === 'wand') && <button ref={bindRectangleSelectionSource} type="button" aria-disabled={frameEditPending || Boolean(rectangleSelectionOpen) || (!sprite && !rectangleSelectionMapLayer(tilemap!, selectedEntityId)) || undefined} onClick={openRectangleSelection} title={tool === 'lasso' ? 'Preview a closed bounded grid lasso from typed vertices' : tool === 'wand' ? 'Preview connected visible-composite pixels from a typed seed' : 'Preview a bounded pixel or tile rectangle from typed endpoints'}>{tool === 'lasso' ? 'Select polygon at coordinates' : tool === 'wand' ? 'Select connected pixels at coordinates' : 'Select rectangle at coordinates'}</button>}
        {sprite && tool === 'eyedropper' && <button ref={bindPixelSampleSource} type="button" aria-disabled={frameEditPending || Boolean(pixelSampleOpen) || undefined} onClick={openPixelSample} title="Preview a palette index from one typed coordinate in the visible frame">Sample color at coordinates</button>}
        {sprite && (tool === 'fill' || tool === 'replace') && <button ref={bindRegionPlacementSource} type="button" aria-disabled={frameEditPending || !editableSpriteLayer(sprite, selectedEntityId) || Boolean(regionPlacementOpen) || undefined} onClick={openRegionPlacement} title="Preview a captured region from a typed seed pixel">{tool === 'fill' ? 'Fill at coordinates' : 'Replace color at coordinates'}</button>}
        {tilemap && tool === 'terrain' && <button ref={bindTerrainPlacementSource} type="button" aria-disabled={!terrainTileset || !terrainSet || !terrainColor || !activeTileLayerEntry || Boolean(terrainPlacementOpen) || undefined} onClick={openTerrainPlacement} title="Preview one logical Wang terrain target and all required neighboring repairs">{terrainErase ? 'Erase terrain at coordinates' : 'Paint terrain at coordinates'}</button>}
        {tilemap && tool === 'tile-object' && <button ref={bindTileObjectPlacementSource} type="button" aria-disabled={!tileObjectTileset || !activeObjectLayerEntry || Boolean(tileObjectPlacementOpen) || undefined} onClick={openTileObjectPlacement} title="Place one captured tile object at a typed local map-pixel anchor">Place tile object at coordinates</button>}
        {tilemap && tool === 'pencil' && <button ref={bindCurrentTilePlacementSource} type="button" aria-disabled={!currentMapTileTileset || !activeTileLayerEntry || Boolean(currentTilePlacementOpen) || undefined} onClick={openCurrentTilePlacement} title="Place one exact Current tile from a typed logical X, Y coordinate">Place Current tile</button>}
        {tilemap && tool === 'eraser' && <button ref={bindCurrentTilePlacementSource} type="button" aria-disabled={!activeTileLayerEntry || Boolean(currentTilePlacementOpen) || undefined} onClick={openCurrentTilePlacement} title="Preview clearing one logical map tile from a typed X, Y coordinate">Erase tile at coordinates</button>}
        {tilemap && (tool === 'line' || tool === 'rectangle' || tool === 'ellipse') && <button ref={bindCurrentTilePlacementSource} type="button" aria-disabled={!currentMapTileTileset || !activeTileLayerEntry || Boolean(currentTilePlacementOpen) || undefined} onClick={openCurrentTilePlacement} title="Preview an outline of the exact Current tile from typed logical endpoints">{`Draw tile ${tool} at coordinates`}</button>}
        {hasTimeline && <button className={onionSkin ? 'is-active' : ''} aria-pressed={onionSkin} onClick={toggleOnionSkin} title="Onion skin"><Eye size={14} /> Onion</button>}
        {hasTimeline && <button ref={onionSettingsToggleRef} className={onionSettingsOpen ? 'is-active' : ''} aria-expanded={onionSettingsOpen} aria-controls="onion-skin-settings" onClick={(event) => { if (event.defaultPrevented) return; setOnionSettingsOpen((open) => !open); setExposureGridOpen(false); }} title="Configure bounded onion skin frames, tint, and opacity"><SlidersHorizontal size={13} /> Onion setup</button>}
        {sprite && <button className={wrapEditing ? 'is-active' : ''} aria-pressed={wrapEditing} onClick={(event) => { if (event.defaultPrevented) return; setWrapEditing((value) => !value); }} title="Preview and edit through repeated copies across opposite sprite edges"><Repeat2 size={14} /> Wrap edit</button>}
        {sprite && <label className="symmetry-mode-control"><FlipHorizontal2 size={14} /><span>Symmetry</span><select aria-label="Sprite symmetry mode" value={symmetry.mode} onChange={(event) => { if (event.defaultPrevented) return; saveSymmetryMode(event.target.value as typeof symmetry.mode); }}><option value="none">None</option><option value="horizontal">Horizontal</option><option value="vertical">Vertical</option><option value="both">Both</option></select></label>}
        {sprite && <button ref={symmetrySettingsToggleRef} className={symmetrySettingsOpen ? 'is-active' : ''} aria-expanded={symmetrySettingsOpen} aria-controls="sprite-symmetry-settings" onClick={(event) => { if (event.defaultPrevented) return; setSymmetrySettingsOpen((open) => !open); setOnionSettingsOpen(false); }} title="Set exact half-pixel symmetry axes for this sprite"><SlidersHorizontal size={13} /> Symmetry setup</button>}
        {sprite && <button className={paletteCycling ? 'is-active' : ''} aria-pressed={paletteCycling} onClick={togglePaletteCycling} title="Palette cycling preview"><Repeat2 size={14} /> Cycle</button>}
        {paletteCycling && document.paletteCycles.length > 0 && <select aria-label="Active palette cycle" value={activePaletteCycle?.id} onChange={(event) => { if (event.defaultPrevented) return; selectPaletteCycle(event.target.value); }} title="Named palette cycle">{document.paletteCycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{cycle.name}</option>)}</select>}
        {tool === 'terrain' && <><select key={JSON.stringify([document.id, tilemap?.id])} aria-label="Wang terrain tileset" value={terrainTileset?.id ?? ''} ref={bindTerrainChoice('tileset')} onChange={(event) => { if (event.defaultPrevented) return; if (!ownsTerrainChoice('tileset', event.currentTarget) || !tilemap) return; setTerrainTilesetChoice({ documentId: document.id, mapId: tilemap.id, tilesetId: event.currentTarget.value }); setTerrainSetId(undefined); setTerrainColorId(undefined); }}><option value="" disabled>Terrain tileset</option>{wangTerrainTilesets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select>{terrainTileset?.type === 'tileset' && <><select key={JSON.stringify([document.id, tilemap?.id, terrainTileset.id])} aria-label="Active Wang set" value={terrainSet?.id ?? ''} ref={bindTerrainChoice('set')} onChange={(event) => { if (event.defaultPrevented) return; if (ownsTerrainChoice('set', event.currentTarget)) { setTerrainSetId(event.currentTarget.value); setTerrainColorId(undefined); } }}><option value="" disabled>Wang set</option>{terrainTileset.wangSets.map((set) => <option key={set.id} value={set.id}>{set.name}</option>)}</select><select key={JSON.stringify([document.id, tilemap?.id, terrainTileset.id, terrainSet?.id])} aria-label="Active Wang color" value={terrainColor?.id ?? ''} ref={bindTerrainChoice('color')} onChange={(event) => { if (event.defaultPrevented) return; if (ownsTerrainChoice('color', event.currentTarget)) setTerrainColorId(Number(event.currentTarget.value)); }}><option value="" disabled>Terrain color</option>{terrainSet?.colors.map((color) => <option key={color.id} value={color.id}>{color.name}</option>)}</select><button className={terrainErase ? 'is-active' : ''} onClick={(event) => { if (event.defaultPrevented) return; setTerrainErase((value) => !value); }} title="Toggle terrain erase and neighbor repair"><Eraser size={13} /> {terrainErase ? 'Erase' : 'Paint'}</button></>}</>}
        {tilemap && tilemap.tilesetIds.length > 0 && tool !== 'terrain' && tool !== 'tile-object' && <CurrentMapTileControl
          document={document}
          map={tilemap}
          tilesets={authorableMapTileTilesets}
          tilesetId={currentMapTileTileset?.id}
          tileIdDraft={currentMapTileDraftValue}
          tilesetRef={registerTileTransformFallback}
          onTilesetChange={(tilesetId) => {
            const next = authorableMapTileTilesets.find((entry) => entry.id === tilesetId);
            if (!next) return;
            const update = selectCurrentMapTileset({ documentId: document.id, mapId: tilemap.id }, next, selectedTileId);
            setCurrentMapTileChoice(update.choice);
            setCurrentMapTileDraft(update.draft);
            if (update.nextPixelIndex !== undefined) setPixelIndex(update.nextPixelIndex);
          }}
          onTileIdDraftChange={(value) => {
            if (!currentMapTileTileset) return;
            const update = selectScopedMapTileId({ documentId: document.id, mapId: tilemap.id, tilesetId: currentMapTileTileset.id }, currentMapTileTileset, value);
            setCurrentMapTileDraft(update.draft);
            if (update.nextPixelIndex !== undefined) setPixelIndex(update.nextPixelIndex);
          }}
        />}
        {tool === 'tile-object' && tilemap && <>
          <select ref={bindTileObjectChoice('tileset')} key={JSON.stringify([document.id, tilemap.id])} aria-label="Tile object tileset" value={tileObjectTileset?.id ?? ''} onChange={(event) => { if (event.defaultPrevented) return; if (!ownsTileObjectChoice('tileset', event.currentTarget)) return; const tilesetId = event.currentTarget.value; setTileObjectTilesetChoice({ documentId: document.id, mapId: tilemap.id, tilesetId }); setTileObjectTileDraft(undefined); }} title="Exact attached atlas or image-collection tileset for the new tile object"><option value="" disabled>Attached tileset</option>{authorableTileObjectTilesets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select>
          <label className="tile-object-tile-control"><span>Tile ID</span>{tileObjectTileset && isImageCollectionTileset(tileObjectTileset)
            ? <CollectionTileChoice key={JSON.stringify([document.id, tilemap.id, tileObjectTileset.id])} aria-label="Tile object local tile ID" availableTileIds={tileObjectCollectionIds} value={tileObjectTileDraftValue} onChange={(value) => { const update = selectScopedMapTileId({ documentId: document.id, mapId: tilemap.id, tilesetId: tileObjectTileset.id }, tileObjectTileset, value); setTileObjectTileDraft(update.draft); if (update.nextPixelIndex !== undefined) setPixelIndex(update.nextPixelIndex); }} />
            : <input ref={bindTileObjectChoice('tile-id')} key={JSON.stringify([document.id, tilemap.id, tileObjectTileset?.id])} aria-label="Tile object local tile ID" type="number" min={0} max={Math.max(0, (tileObjectTileset?.columns ?? 1) * (tileObjectTileset?.rows ?? 1) - 1)} step={1} value={tileObjectTileDraftValue} onChange={(event) => { if (event.defaultPrevented) return; if (!ownsTileObjectChoice('tile-id', event.currentTarget) || !tileObjectTileset) return; const update = selectScopedMapTileId({ documentId: document.id, mapId: tilemap.id, tilesetId: tileObjectTileset.id }, tileObjectTileset, event.currentTarget.value); setTileObjectTileDraft(update.draft); if (update.nextPixelIndex !== undefined) setPixelIndex(update.nextPixelIndex); }} />}</label>
          <span title="Exact destination object layer">{activeObjectLayerEntry ? activeObjectLayerEntry.layer.name : 'Select object layer'}</span>
        </>}
        {tilemap && tool !== 'terrain' && terrainTileset?.type === 'tileset' && <>
          <button className={activeTileTransforms.hFlip ? 'is-active' : ''} disabled={!tileTransformFlagsAllowed(tileTransformCandidates.hFlip, terrainTileset.transformations)} onClick={(event) => { if (event.defaultPrevented) return; setTileTransforms(tileTransformCandidates.hFlip); }} title="Toggle the horizontal flag when the resulting transform is permitted"><FlipHorizontal2 size={13} /> Tile H</button>
          <button className={activeTileTransforms.vFlip ? 'is-active' : ''} disabled={!tileTransformFlagsAllowed(tileTransformCandidates.vFlip, terrainTileset.transformations)} onClick={(event) => { if (event.defaultPrevented) return; setTileTransforms(tileTransformCandidates.vFlip); }} title="Toggle the vertical flag when the resulting transform is permitted"><FlipVertical2 size={13} /> Tile V</button>
          <button className={activeTileTransforms.diagonal ? 'is-active' : ''} disabled={!tileTransformFlagsAllowed(tileTransformCandidates.diagonal, terrainTileset.transformations)} onClick={(event) => { if (event.defaultPrevented) return; setTileTransforms(tileTransformCandidates.diagonal); }} title="Toggle Tiled's diagonal-first flag when the resulting transform is permitted"><RotateCw size={13} /> Tile D</button>
          <button ref={tileTransformToggleRef} disabled={!tileTransformPickerAvailable} className={tileTransformPickerVisible ? 'is-active' : ''} aria-expanded={tileTransformPickerVisible} aria-controls="tile-transform-picker" onClick={(event) => { if (event.defaultPrevented) return; setTileTransformPickerOpen((open) => !open); }} title="Preview and choose all permitted tile transform combinations"><Grid3X3 size={13} /> Transforms</button>
        </>}
        {tilemap && tool !== 'terrain' && selectedVariantGroup && <TileVariantSeedControl key={`${document.id}:${tilemap.id}:variant-seed`} group={selectedVariantGroup} candidateCount={selectedVariantCount} seed={variantSeed} sourceRevision={tilemap.revision} onSeedBlur={(seed) => changeVariantSeed(seed, 'Change tile variant seed')} onNewStroke={() => changeVariantSeed(nextTileVariantSeed(variantSeed), 'Start new tile-variant stroke seed')} />}
        {tool === 'stamp' && (sprite || tilemap) && <>
          {sprite ? <select ref={bindReusableStampChoice('pixel')} key={JSON.stringify([document.id, 'pixel-stamps'])} aria-label="Active reusable stamp" value={reusableStampOptionValue(activeStamp?.id)} onChange={(event) => { if (event.defaultPrevented) return; if (ownsReusableStampChoice('pixel', event.currentTarget)) setStampChoice(reusableStampChoiceFromValue(event.currentTarget.value)); }} title="Reusable stamp library"><option value="builtin">Built-in plus</option>{document.stamps.map((stamp) => <option key={stamp.id} value={reusableStampOptionValue(stamp.id)}>{stamp.name}</option>)}</select> : <select ref={bindReusableStampChoice('tile')} key={JSON.stringify([document.id, 'tile-stamps'])} aria-label="Active reusable tile stamp" value={reusableStampOptionValue(activeTileStamp?.id)} onChange={(event) => { if (event.defaultPrevented) return; if (ownsReusableStampChoice('tile', event.currentTarget)) setTileStampChoice(reusableStampChoiceFromValue(event.currentTarget.value)); }} title="Reusable tile stamp library"><option value="builtin">Current tile</option>{document.tileStamps.map((stamp) => <option key={stamp.id} value={reusableStampOptionValue(stamp.id)}>{stamp.name}</option>)}</select>}
          <button disabled={!selection.length} onClick={() => openStampDialog(false)} title="Capture the current selection as a reusable stamp"><Copy size={13} /> Capture</button>
          <button onClick={() => openStampDialog(true)} title="Copy or import a bounded reusable stamp library as AIDraw JSON"><ClipboardPaste size={13} /> Library JSON</button>
          {sprite && <button ref={bindStampPlacementSource} type="button" aria-disabled={frameEditPending || !editableSpriteLayer(sprite, selectedEntityId) || Boolean(stampPlacementOpen) || undefined} onClick={openStampPlacement} title="Preview and paint this stamp at a typed X, Y anchor">Place stamp</button>}
          {tilemap && activeTileStamp && <button ref={bindTileStampPlacementSource} type="button" aria-disabled={!activeTileStamp || !activeTileLayerEntry || Boolean(tileStampPlacementOpen) || undefined} onClick={openTileStampPlacement} title="Place the selected saved map stamp at logical X, Y tile coordinates">Place saved stamp</button>}
          {tilemap && !activeTileStamp && <button ref={bindCurrentTilePlacementSource} type="button" aria-disabled={!currentMapTileTileset || !activeTileLayerEntry || Boolean(currentTilePlacementOpen) || undefined} onClick={openCurrentTilePlacement} title="Place the exact Current tile at logical X, Y tile coordinates">Place Current tile</button>}
          <Fragment key={JSON.stringify([document.id, sprite ? 'pixel-stamps' : 'tile-stamps', sprite ? activeStamp?.id : activeTileStamp?.id])}>
          <button disabled={sprite ? !activeStamp : !activeTileStamp} onClick={() => void transformActiveStamp('flip-horizontal')} title="Flip saved stamp horizontally"><FlipHorizontal2 size={13} /></button>
          <button disabled={sprite ? !activeStamp : !activeTileStamp} onClick={() => void transformActiveStamp('flip-vertical')} title="Flip saved stamp vertically"><FlipVertical2 size={13} /></button>
          <button disabled={sprite ? !activeStamp : !activeTileStamp} onClick={() => void transformActiveStamp('rotate-clockwise')} title="Rotate saved stamp 90° clockwise"><RotateCw size={13} /></button>
          <button disabled={sprite ? !activeStamp : !activeTileStamp} onClick={() => void transformActiveStamp('rotate-counterclockwise')} title="Rotate saved stamp 90° counterclockwise"><RotateCcw size={13} /></button>
          <button disabled={sprite ? !activeStamp : !activeTileStamp} onClick={(event) => void deleteActiveStamp(event.currentTarget)} title="Delete saved stamp"><Trash2 size={13} /></button>
          </Fragment>
        </>}
        {selection.length > 0 && <>
          <button onClick={prepareSelectionMove} title="Focus the canvas to move the selection by dragging or with arrow keys (Shift: ten cells)"><Move size={13} /> Move</button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => copyLocalSelection()); }} title="Copy exact indexed selection (Ctrl+C)"><Copy size={13} /> Copy</button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => cutLocalSelection()); }} title="Cut exact indexed selection (Ctrl+X)"><Scissors size={13} /> Cut</button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => transformSelection('flip-horizontal')); }} title="Flip selected pixels horizontally"><FlipHorizontal2 size={13} /> H</button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => transformSelection('flip-vertical')); }} title="Flip selected pixels vertically"><FlipVertical2 size={13} /> V</button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => transformSelection('rotate-clockwise')); }} title="Rotate selected cells 90° clockwise"><RotateCw size={13} /> CW</button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => transformSelection('rotate-counterclockwise')); }} title="Rotate selected cells 90° counterclockwise"><RotateCcw size={13} /> CCW</button>
          <button onClick={openSelectionScale} title="Scale selected cells by independent integer factors"><Scaling size={13} /> Scale</button>
          {sprite && <button onClick={(event) => { if (event?.defaultPrevented) return; openGlyphMapper(false); }} title="Map selected nonzero indexed cells to a reusable bitmap-font character"><CaseUpper size={EDITOR_DENSITY.secondaryIcon} /> Glyph</button>}
          {sprite && <button onClick={(event) => { if (event?.defaultPrevented) return; openGlyphMapper(true); }} title="Divide the indexed selection into uniform row-major bitmap-font glyph cells"><Table2 size={EDITOR_DENSITY.secondaryIcon} /> Glyph sheet</button>}
          <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => deleteSelection()); }} title="Delete selected pixels"><Trash2 size={13} /></button>
          <button onClick={(event) => { if (event?.defaultPrevented) return; beginSelectionAction(); setSelection([]); setSelectionOffset(undefined); }} title="Clear selection">Clear</button>
        </>}
        {clipboardAvailable && <button onClick={(event) => { if (event?.defaultPrevented) return; void runSelectionCommand(() => pasteLocalSelection()); }} title={tilemap ? 'Paste the project-local tile selection at the cursor (Ctrl+V)' : 'Paste the private indexed selection or standard PNG at the cursor (Ctrl+V)'}><ClipboardPaste size={13} /> Paste</button>}
        <span>{cursor ? `${cursor.x}, ${cursor.y}` : '—, —'}</span>
      </div></ToolOptions>
      {tileTransformPickerVisible && tilemap && terrainTileset?.type === 'tileset' && validAuthoringTileId !== undefined && <TileTransformPicker
        document={document}
        sprite={terrainSourceSprite}
        tileset={terrainTileset}
        tileId={validAuthoringTileId}
        value={activeTileTransforms}
        onChange={setTileTransforms}
        onClose={closeTileTransformPicker}
        onControlFocus={tileTransformFocus.onFocus}
        onControlBlur={tileTransformFocus.onBlur}
        defaultChoiceRef={registerTileTransformOriginal}
      />}
      {symmetrySettingsOpen && sprite && <SpriteSymmetrySettingsPanel
        key={JSON.stringify([document.id, sprite.id, sprite.width, sprite.height])}
        mode={symmetry.mode}
        horizontalAxis={symmetry.horizontalAxis}
        verticalAxis={symmetry.verticalAxis}
        width={sprite.width}
        height={sprite.height}
        source={symmetry.source}
        onModeChange={saveSymmetryMode}
        onAxesChange={saveSymmetryAxes}
        onClose={closeSymmetrySettings}
      />}
      {hasTimeline && sprite && (
        <section key={JSON.stringify([document.id, sprite.id])} className="timeline" aria-label="Sprite animation timeline">
          <div className="timeline-playback">
            <button aria-label="Previous frame" onClick={(event) => { if (!event.defaultPrevented) selectFrame(sprite.frameIds[Math.max(0, sprite.frameIds.indexOf(activeFrameId ?? '') - 1)]); }}><ChevronLeft size={15} /></button>
            <button aria-label={playing ? 'Pause animation' : 'Play animation'} className="play-button" onClick={toggleFramePlayback}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
            <button aria-label="Next frame" onClick={(event) => { if (!event.defaultPrevented) selectFrame(sprite.frameIds[Math.min(sprite.frameIds.length - 1, sprite.frameIds.indexOf(activeFrameId ?? '') + 1)]); }}><ChevronRight size={15} /></button>
            <button aria-label="Toggle ping-pong playback" aria-pressed={pingPong} className={pingPong ? 'is-active' : ''} title="Ping-pong playback" onClick={togglePingPongPlayback}><Repeat2 size={14} /></button>
          </div>
          <button ref={frameTimingButtonRef} className="timeline-range-timing" aria-label="Set frame range timing" aria-disabled={frameEditPending || undefined} title="Set a duration for a frame range or the whole animation" onClick={openFrameRangeTiming}>Timing</button>
          <div className="timeline-label"><strong>Animation</strong><small>{sprite.frameIds.length} {sprite.frameIds.length === 1 ? 'frame' : 'frames'} · {sprite.tags.length} tags</small><button ref={addAnimationTagRef} onClick={(event) => { if (!event.defaultPrevented) openTagDialog(); }}>+ Tag</button></div>
          <div className="timeline-frame-actions" aria-busy={frameEditPending || undefined}>
            <button key={JSON.stringify([document.id, sprite.id, 'move-left'])} aria-label="Move active frame left" aria-disabled={frameEditPending || sprite.frameIds.indexOf(activeFrameId ?? '') <= 0} onClick={(event) => { if (!event.defaultPrevented) void moveFrame(-1); }} title="Move active frame left"><ArrowLeft size={12} /></button>
            <button key={JSON.stringify([document.id, sprite.id, 'move-right'])} aria-label="Move active frame right" aria-disabled={frameEditPending || sprite.frameIds.indexOf(activeFrameId ?? '') >= sprite.frameIds.length - 1} onClick={(event) => { if (!event.defaultPrevented) void moveFrame(1); }} title="Move active frame right"><ArrowRight size={12} /></button>
            <button key={JSON.stringify([document.id, sprite.id, 'duplicate'])} aria-label="Duplicate active frame" aria-disabled={frameEditPending || undefined} aria-busy={frameEditPending || undefined} onClick={(event) => { if (!event.defaultPrevented) void duplicateFrame(event.currentTarget); }} title={frameEditPending ? 'Waiting for frame edit' : 'Duplicate active frame'}><Copy size={12} /></button>
            <button key={JSON.stringify([document.id, sprite.id, 'cel-link'])} aria-label={activeFrameLinked ? 'Unlink active frame cels' : 'Link active frame cels to previous frame'} aria-disabled={frameEditPending || Boolean(frameCelLinkBlocked) || undefined} className={activeFrameLinked ? 'is-active' : ''} onClick={(event) => { if (!event.defaultPrevented && !frameCelLinkBlocked) void toggleCelLink(); }} title={frameCelLinkBlocked ?? (activeFrameLinked ? 'Unlink active frame cels' : 'Link active frame cels to previous frame')}>{activeFrameLinked ? <Unlink2 size={12} /> : <Link2 size={12} />}</button>
            <button ref={exposureGridToggleRef} aria-label="Toggle cel exposure grid" aria-expanded={exposureGridOpen} className={exposureGridOpen ? 'is-active' : ''} onClick={(event) => { if (event.defaultPrevented) return; setExposureGridOpen((open) => !open); setOnionSettingsOpen(false); }} title="Open layer-by-frame cel exposure grid"><Table2 size={12} /></button>
            <button ref={framePaletteButtonRef} key={JSON.stringify([document.id, sprite.id, 'palette-override'])} aria-label={activePaletteOverride ? 'Use document palette' : 'Create per-frame palette override'} aria-disabled={frameEditPending || undefined} aria-pressed={Boolean(activePaletteOverride)} className={activePaletteOverride ? 'is-active' : ''} onClick={(event) => { if (!event.defaultPrevented) void togglePaletteOverride(); }} title={activePaletteOverride ? 'Use document palette' : 'Create per-frame palette override'}><Palette size={12} /></button>
            {activePaletteOverride?.[pixelIndex] && <input key={JSON.stringify([document.id, sprite.id, activeFrameId, pixelIndex])} ref={framePaletteColorRef} {...framePaletteColorFocus} aria-label="Active frame palette color" aria-disabled={frameEditPending || undefined} title="Change RGB; existing opacity is preserved" type="color" value={activePaletteOverride[pixelIndex].color.slice(0, 7)} onChange={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected && framePaletteColorRef.current === event.currentTarget) void changeOverrideColor(event.target.value); }} />}
            <button key={JSON.stringify([document.id, sprite.id, 'delete'])} aria-label="Delete active frame" aria-disabled={frameEditPending || sprite.frameIds.length <= 1} onClick={(event) => { if (!event.defaultPrevented) void deleteFrame(event.currentTarget); }} title="Delete active frame"><Trash2 size={12} /></button>
          </div>
          <AnimationTagStrip key={JSON.stringify(['tags', document.id, sprite.id])} spans={animationTagSpans} activeFrameIndex={activeFrameIndex} selectedTagId={selectedTagId} onSelect={selectAnimationTag} onEdit={openTagDialog} emptyFocusRef={addAnimationTagRef} />
          <SpriteFrameStrip
            key={JSON.stringify(['frames', document.id, sprite.id])}
            addButtonRef={addFrameRef}
            editPending={frameEditPending}
            sprite={sprite}
            palette={document.palette}
            activeFrameId={activeFrameId}
            memberships={animationTagMemberships}
            onSelect={selectFrame}
            onEditProperties={(id) => { const frame = sprite.frames[id]; if (frame) { selectFrame(id); updateTimeline({ propertiesDraft: { frameId: id, frameRevision: frame.revision, durationMs: frame.durationMs, name: frame.name } }); } }}
            onAdd={(linked, button) => void addFrame(linked, button)}
          />
        </section>
      )}
      {exposureGridOpen && sprite && activeFrameId && <CelExposureGrid key={`${document.id}:${sprite.id}`} sprite={sprite} activeFrameId={activeFrameId} activeLayerId={selectedEntityId} onSelect={(nextFrameId, layerId) => { selectFrame(nextFrameId); setSelectedEntity(layerId); }} onToggleLink={(layerId, nextFrameId) => toggleCelExposureLink(layerId, nextFrameId)} onClose={closeExposureGrid} />}
      {onionSettingsOpen && hasTimeline && sprite && <OnionSkinSettingsPanel settings={onionSettings} onChange={updateOnionSkinSettings} onClose={closeOnionSettings} />}
      {fontLibraryOpen && <BitmapFontLibraryDialog
        key={fontLibraryOpen}
        fonts={document.bitmapFonts}
        selectedFontId={selectedBitmapFontId}
        onSelectedFontChange={setBitmapFontId}
        onCreate={createBitmapFont}
        onDelete={removeBitmapFont}
        onRename={renameSelectedBitmapFont}
        onEditGlyph={editSelectedBitmapGlyph}
        onCreateGlyph={createSelectedBitmapGlyph}
        onDeleteGlyph={removeSelectedBitmapGlyph}
        onClose={() => setFontLibraryOpen(undefined)}
      />}
      {glyphMapperOpen && sprite && <BitmapGlyphMapperDialog
        key={glyphMapperOpen}
        fonts={document.bitmapFonts}
        capture={selectedGlyphCapture.capture}
        captureError={selectedGlyphCapture.error}
        selectedFontId={selectedBitmapFontId}
        onSelectedFontChange={setBitmapFontId}
        onManageFonts={() => { setGlyphMapperOpen(undefined); setFontLibraryOpen(createId('font-dialog')); }}
        onSubmit={async ({ fontId, character, advance, lineHeight }) => {
          const opening = glyphMapperOpen;
          const font = document.bitmapFonts.find((entry) => entry.id === fontId);
          const capture = selectedGlyphCapture.capture;
          if (!font || !capture) return false;
          const mapped = upsertBitmapFontGlyph(font, character, { ...capture.glyph, advance }, lineHeight);
          const applied = await apply('Map bitmap font glyph', [{ kind: 'pixel.bitmap-fonts.replace', fonts: document.bitmapFonts.map((entry) => entry.id === fontId ? mapped : entry) }]);
          if (applied) { notify(`Mapped ${character} in ${font.name}. Use the Text tool to paint it as editable indexed pixels.`, 'success'); setGlyphMapperOpen((current) => current === opening ? undefined : current); }
          return applied;
        }}
        onClose={() => setGlyphMapperOpen(undefined)}
      />}
      {glyphSheetMapperOpen && sprite && activeFrameId && <BitmapGlyphSheetMapperDialog
        key={glyphSheetMapperOpen}
        fonts={document.bitmapFonts}
        points={selection}
        readIndex={compositePixelReader(sprite, activeFrameId)}
        selectedFontId={selectedBitmapFontId}
        onSelectedFontChange={setBitmapFontId}
        onManageFonts={() => { setGlyphSheetMapperOpen(undefined); setFontLibraryOpen(createId('font-dialog')); }}
        onSubmit={async ({ fontId, characters, columns, advance, lineHeight }) => {
          const opening = glyphSheetMapperOpen;
          const font = document.bitmapFonts.find((entry) => entry.id === fontId);
          if (!font) return false;
          const mapping = mapBitmapFontGlyphSheet(font, selection, compositePixelReader(sprite, activeFrameId), characters, columns, advance, lineHeight);
          const applied = await apply('Map bitmap font glyph sheet', [{ kind: 'pixel.bitmap-fonts.replace', fonts: document.bitmapFonts.map((entry) => entry.id === fontId ? mapping.font : entry) }]);
          if (applied) {
            notify(`Mapped ${mapping.characterCount} glyphs in ${font.name}: ${mapping.newGlyphCount} new, ${mapping.replacedGlyphCount} replaced, ${mapping.blankGlyphCount} blank. Use the Text tool to paint them as editable indexed pixels.`, 'success');
            setGlyphSheetMapperOpen((current) => current === opening ? undefined : current);
          }
          return applied;
        }}
        onClose={() => setGlyphSheetMapperOpen(undefined)}
      />}
      {bitmapTextPoint && sprite && <BitmapTextDialog fonts={document.bitmapFonts} selectedFontId={selectedBitmapFontId} origin={bitmapTextPoint} spriteSize={{ width: sprite.width, height: sprite.height }} paletteIndex={pixelIndex} wrap={wrapEditing} onSelectedFontChange={setBitmapFontId} onManageFonts={() => { setBitmapTextPoint(undefined); setFontLibraryOpen(createId('font-dialog')); }} onSubmit={addBitmapText} onFontsReplace={(fonts) => apply('Replace bitmap font library', [{ kind: 'pixel.bitmap-fonts.replace', fonts }])} onClose={() => setBitmapTextPoint(undefined)} />}
      {rectangleSelectionOpen && <EntryDialog
        key={rectangleSelectionOpen.id}
        title={rectangleSelectionOpen.lasso ? 'Select polygon at coordinates' : rectangleSelectionOpen.wand ? 'Select connected pixels at coordinates' : 'Select rectangle at coordinates'}
        description={rectangleSelectionOpen.lasso ? 'Preview a closed grid lasso from at least three distinct whole signed X, Y vertices, then replace the selection. Sprite and map coordinates address logical cells. Existing vertex, candidate-cell and boundary-step limits apply before finite clipping; infinite maps accept negative cells. Wrap and symmetry do not affect lasso selection.' : rectangleSelectionOpen.wand ? 'Preview one four-connected region of the captured visible composite, then replace the grid selection. Transparent index zero is selectable. Wrap normalizes the seed without connecting opposite edges; brush and palette choices do not affect selection.' : rectangleSelectionOpen.kind === 'tile' ? 'Preview a bounded logical-cell rectangle on the captured tile layer, then replace the grid selection. Endpoints are inclusive; orthogonal and isometric maps use the same cell coordinates, and infinite maps accept negative cells.' : 'Preview a finite pixel rectangle on the captured frame, then replace the grid selection. Endpoints are inclusive; brush, palette, Wrap and symmetry do not affect selection.'}
        label={rectangleSelectionOpen.lasso ? 'Vertices X, Y; X, Y; X, Y' : rectangleSelectionOpen.wand ? 'Seed X, Y' : rectangleSelectionOpen.kind === 'tile' ? 'Start tile X, Y; end tile X, Y' : 'Start X, Y; end X, Y'}
        initialValue={rectangleSelectionOpen.lasso ? '0, 0; 1, 0; 0, 1' : rectangleSelectionOpen.wand ? '0, 0' : '0, 0; 0, 0'}
        submitLabel={rectangleSelectionOpen.kind === 'tile' ? 'Select tiles' : 'Select pixels'}
        maxLength={rectangleSelectionOpen.lasso ? 131_072 : rectangleSelectionOpen.wand ? 64 : 96}
        returnFocusRef={rectangleSelectionButtonRef}
        validate={(value) => rectangleSelectionError(rectangleSelectionOpen, value)}
        preview={(value) => previewRectangleSelection(rectangleSelectionOpen, value)}
        onSubmit={(value) => confirmRectangleSelection(rectangleSelectionOpen, value)}
        onClose={() => closeRectangleSelection(rectangleSelectionOpen)}
      />}
      {pixelSampleOpen && <EntryDialog
        key={pixelSampleOpen.id}
        title="Sample color at coordinates"
        description="Preview one pixel from the captured visible frame, then choose its palette index for painting. Locked layers can be sampled; Wrap stays fixed until you reopen."
        label="Pixel (X, Y)"
        initialValue="0, 0"
        submitLabel="Use palette index"
        maxLength={48}
        returnFocusRef={pixelSampleButtonRef}
        validate={(value) => pixelSampleError(pixelSampleOpen, value)}
        preview={(value) => previewPixelSample(pixelSampleOpen, value)}
        onSubmit={(value) => confirmPixelSample(pixelSampleOpen, value)}
        onClose={() => closePixelSample(pixelSampleOpen)}
      />}
      {regionPlacementOpen && <EntryDialog
        key={regionPlacementOpen.id}
        title={regionPlacementOpen.tool === 'fill' ? 'Fill at coordinates' : 'Replace color at coordinates'}
        description={regionPlacementOpen.tool === 'fill' ? 'Preview the four-connected region from a typed seed in the captured visible composite, then fill the selected cel. Palette and Wrap stay fixed until you reopen.' : 'Preview every matching visible-composite color across the captured frame, then replace it in the selected cel. Palette and Wrap stay fixed until you reopen.'}
        label="Seed (X, Y)"
        initialValue="0, 0"
        submitLabel={regionPlacementOpen.tool === 'fill' ? 'Fill pixels' : 'Replace pixels'}
        maxLength={48}
        returnFocusRef={regionPlacementButtonRef}
        validate={(value) => regionPlacementError(regionPlacementOpen, value)}
        preview={(value) => previewRegionPlacement(regionPlacementOpen, value)}
        onSubmit={(value) => paintRegionPlacement(regionPlacementOpen, value)}
        onClose={() => closeRegionPlacement(regionPlacementOpen)}
      />}
      {brushPlacementOpen && <EntryDialog
        key={brushPlacementOpen.id}
        title={brushPlacementOpen.tool === 'eraser' ? 'Erase at coordinates' : ['line', 'rectangle', 'ellipse'].includes(brushPlacementOpen.tool) ? `Draw ${brushPlacementOpen.tool} at coordinates` : 'Paint at coordinates'}
        description={['line', 'rectangle', 'ellipse'].includes(brushPlacementOpen.tool) ? 'Preview the one-pixel outline on the captured frame and layer. Palette, Wrap and symmetry stay fixed until you reopen.' : 'Preview one footprint on the captured frame and layer. Brush diameter, palette, Wrap and symmetry stay fixed until you reopen.'}
        label={['line', 'rectangle', 'ellipse'].includes(brushPlacementOpen.tool) ? 'Start X, Y; end X, Y' : 'Center (X, Y)'}
        initialValue={['line', 'rectangle', 'ellipse'].includes(brushPlacementOpen.tool) ? '0, 0; 0, 0' : '0, 0'}
        submitLabel={brushPlacementOpen.tool === 'eraser' ? 'Erase pixels' : ['line', 'rectangle', 'ellipse'].includes(brushPlacementOpen.tool) ? 'Draw outline' : 'Paint pixels'}
        maxLength={['line', 'rectangle', 'ellipse'].includes(brushPlacementOpen.tool) ? 96 : 48}
        returnFocusRef={brushPlacementButtonRef}
        validate={(value) => brushPlacementError(brushPlacementOpen, value)}
        preview={(value) => previewBrushPlacement(brushPlacementOpen, value)}
        onSubmit={(value) => paintPlacedBrush(brushPlacementOpen, value)}
        onClose={() => closeBrushPlacement(brushPlacementOpen)}
      />}
      {coordinateNavigationOpen && <EntryDialog
        key={coordinateNavigationOpen.id}
        title="Go to coordinates"
        description={coordinateNavigationOpen.sourceType === 'sprite' ? 'Center the view on a pixel coordinate while keeping your zoom. Coordinates outside the sprite are allowed.' : 'Center the view on a global grid tile coordinate while keeping your zoom. Coordinates outside the map are allowed.'}
        label={coordinateNavigationOpen.sourceType === 'sprite' ? 'X, Y (pixels)' : 'Global grid X, Y (tiles)'}
        initialValue="0, 0"
        submitLabel="Go"
        maxLength={48}
        returnFocusRef={coordinateNavigationButtonRef}
        validate={(value) => coordinateNavigationError(coordinateNavigationOpen, coordinateNavigationPose, value)}
        preview={(value) => previewCoordinateNavigation(coordinateNavigationOpen, coordinateNavigationPose, value)}
        onSubmit={(value) => goToCoordinates(coordinateNavigationOpen, coordinateNavigationPose, value)}
        onClose={() => closeCoordinateNavigation(coordinateNavigationOpen)}
      />}
      {terrainPlacementOpen && <EntryDialog
        key={terrainPlacementOpen.id}
        title={terrainPlacementOpen.erase ? 'Erase terrain at coordinates' : 'Paint terrain at coordinates'}
        description="Preview one captured Wang terrain target and all neighboring repairs. Logical X, Y work in orthogonal and isometric maps; infinite maps accept negative coordinates. Erase removes terrain color through the authored Wang mappings."
        label="Target X, Y (tiles)"
        initialValue="0, 0"
        submitLabel={terrainPlacementOpen.erase ? 'Erase terrain' : 'Paint terrain'}
        maxLength={48}
        returnFocusRef={terrainPlacementButtonRef}
        validate={(value) => terrainPlacementError(terrainPlacementOpen, value)}
        preview={(value) => previewTerrainPlacement(terrainPlacementOpen, value)}
        onSubmit={(value) => applyTerrainPlacement(terrainPlacementOpen, value)}
        onClose={() => closeTerrainPlacement(terrainPlacementOpen)}
      />}
      {tileObjectPlacementOpen && <EntryDialog
        key={tileObjectPlacementOpen.id}
        title="Place tile object at coordinates"
        description="Preview one captured tile and transforms on the selected object layer. X, Y are local map pixels in both orthogonal and isometric maps; negative and fractional coordinates are supported."
        label="Anchor X, Y (map pixels)"
        initialValue="0, 0"
        submitLabel="Place tile object"
        maxLength={96}
        returnFocusRef={tileObjectPlacementButtonRef}
        validate={(value) => tileObjectPlacementError(tileObjectPlacementOpen, value)}
        preview={(value) => previewTileObjectPlacement(tileObjectPlacementOpen, value)}
        onSubmit={(value) => placeTileObjectAtCoordinates(tileObjectPlacementOpen, value)}
        onClose={() => closeTileObjectPlacement(tileObjectPlacementOpen)}
      />}
      {currentTilePlacementOpen && <EntryDialog
        key={currentTilePlacementOpen.id}
        title={currentTilePlacementOpen.shape ? `Draw tile ${currentTilePlacementOpen.shape} at coordinates` : currentTilePlacementOpen.erase ? 'Erase tile at coordinates' : 'Place Current tile'}
        description={currentTilePlacementOpen.shape ? 'Preview an outline one tile wide on the captured layer. Every cell uses the captured Current tile and transforms. Logical endpoints work in orthogonal and isometric maps; infinite maps accept negative coordinates.' : currentTilePlacementOpen.erase ? 'Preview clearing one cell on the captured tile layer. Logical X, Y coordinates work in orthogonal and isometric maps; infinite maps accept negative coordinates.' : 'Preview one exact captured tile on this layer. Logical X, Y coordinates work in orthogonal and isometric maps; infinite maps accept negative coordinates.'}
        label={currentTilePlacementOpen.shape ? 'Start X, Y; end X, Y' : currentTilePlacementOpen.erase ? 'Coordinate (X, Y)' : 'Anchor (X, Y)'}
        initialValue={currentTilePlacementOpen.shape ? '0, 0; 0, 0' : '0, 0'}
        submitLabel={currentTilePlacementOpen.shape ? 'Paint outline' : currentTilePlacementOpen.erase ? 'Erase tile' : 'Paint tile'}
        maxLength={currentTilePlacementOpen.shape ? 96 : 48}
        returnFocusRef={currentTilePlacementButtonRef}
        validate={(value) => currentTilePlacementError(currentTilePlacementOpen, value)}
        preview={(value) => previewCurrentTilePlacement(currentTilePlacementOpen, value)}
        onSubmit={(value) => paintCurrentTilePlacement(currentTilePlacementOpen, value)}
        onClose={() => closeCurrentTilePlacement(currentTilePlacementOpen)}
      />}
      {tileStampPlacementOpen && <EntryDialog
        key={tileStampPlacementOpen.id}
        title="Place saved map stamp"
        description="Preview one placement on the captured tile layer. Logical X, Y tile coordinates work in orthogonal and isometric maps; infinite maps accept negative coordinates."
        label="Anchor (X, Y)"
        initialValue="0, 0"
        submitLabel="Paint stamp"
        maxLength={48}
        returnFocusRef={tileStampPlacementButtonRef}
        validate={(value) => tileStampPlacementError(tileStampPlacementOpen, value)}
        preview={(value) => previewTileStampPlacement(tileStampPlacementOpen, value)}
        onSubmit={(value) => paintPlacedTileStamp(tileStampPlacementOpen, value)}
        onClose={() => closeTileStampPlacement(tileStampPlacementOpen)}
      />}
      {stampPlacementOpen && <EntryDialog
        key={stampPlacementOpen.id}
        title="Place pixel stamp"
        description="Preview one placement on the captured frame and layer. The current stamp, symmetry and Wrap edit settings stay fixed until you reopen."
        label="Anchor (X, Y)"
        initialValue="0, 0"
        submitLabel="Paint stamp"
        maxLength={48}
        returnFocusRef={stampPlacementButtonRef}
        validate={(value) => stampPlacementError(stampPlacementOpen, value)}
        preview={(value) => previewStampPlacement(stampPlacementOpen, value)}
        onSubmit={(value) => paintPlacedStamp(stampPlacementOpen, value)}
        onClose={() => closeStampPlacement(stampPlacementOpen)}
      />}
      {stampCaptureOpen && (sprite || tilemap) && <EntryDialog
        key={stampCaptureOpen}
        title="Save reusable stamp"
        description={sprite ? "The current selection is captured with exact palette indices, including transparent cells and its center anchor." : "The current map selection is captured with exact 32-bit GIDs, transformations, empty cells, and its center anchor."}
        label="Stamp name"
        initialValue={`Stamp ${(sprite ? document.stamps : document.tileStamps).length + 1}`}
        submitLabel="Save stamp"
        maxLength={120}
        validate={(value) => !value.trim() ? 'Enter a stamp name.' : (sprite ? document.stamps : document.tileStamps).some((stamp) => stamp.name.toLocaleLowerCase() === value.trim().toLocaleLowerCase()) ? 'Use a unique stamp name.' : undefined}
        preview={() => { const bounds = pixelSelectionBounds(selection); return <><strong>Indexed footprint</strong><span>{bounds ? `${bounds.width} × ${bounds.height}${sprite ? 'px' : ' tiles'} · ${selection.length} selected cells` : 'Selection unavailable'}</span></>; }}
        onSubmit={captureSelectionAsStamp}
        onClose={() => setStampCaptureOpen(undefined)}
      />}
      {stampLibraryOpen && (sprite || tilemap) && <StampLibraryDialog
        key={stampLibraryOpen}
        document={document}
        map={tilemap}
        onApply={async (plan) => {
          const opening = stampLibraryOpen;
          if (!opening || stampLibraryOpeningRef.current !== opening || stampLibraryImportPendingRef.current === opening
            || plan.expectedDocumentId !== document.id || plan.expectedDocumentRevision !== document.revision
            || plan.kind !== (tilemap ? 'tile' : 'pixel') || (plan.expectedMapId && plan.expectedMapId !== tilemap?.id)) return false;
          const current = beginStampAction();
          if (!current()) return false;
          stampLibraryImportPendingRef.current = opening;
          let choiceCurrent = true;
          const observe = () => { if (!current(true) || stampLibraryOpeningRef.current !== opening) choiceCurrent = false; };
          const stopObserving = useEditorStore.subscribe(observe);
          try {
            const applied = await applyToActiveDocument(
              `Import reusable ${plan.kind} stamp library`,
              plan.operations,
              plan.expectedDocumentId,
              plan.expectedDocumentRevision,
            );
            observe();
            if (applied && choiceCurrent) {
              const activeId = plan.importedIds.at(-1);
              if (plan.kind === 'pixel') setActiveStampId(activeId);
              else setActiveTileStampId(activeId);
            }
            return applied;
          } finally {
            stopObserving();
            if (stampLibraryImportPendingRef.current === opening) stampLibraryImportPendingRef.current = undefined;
          }
        }}
        onClose={() => { if (stampLibraryOpeningRef.current === stampLibraryOpen) setStampLibraryOpen(undefined); }}
      />}
      {selectionScaleOpen && <EntryDialog
        key={selectionScaleOpen.id}
        title="Integer-scale selection"
        description="Nearest-neighbor integer scaling preserves every palette index or tile GID. Enter one factor for uniform scaling, or independent X × Y factors."
        label="Scale (X × Y)"
        initialValue="2 × 2"
        submitLabel="Scale selection"
        maxLength={12}
        validate={(value) => parseIntegerScale(value) ? undefined : 'Use whole-number factors from 1 through 64, for example 3 or 2 × 4.'}
        preview={(value) => { const scale = parseIntegerScale(value); const bounds = pixelSelectionBounds(selection); return <><strong>Nearest-neighbor result</strong><span>{scale && bounds ? `${bounds.width * scale.x} × ${bounds.height * scale.y}${sprite ? 'px' : ' tiles'} · up to ${selection.length * scale.x * scale.y} selected cells` : 'Enter a valid scale'}</span></>; }}
        onSubmit={async (value) => { const scale = parseIntegerScale(value); if (scale) await scaleSelection(scale.x, scale.y); }}
        onClose={closeSelectionScale}
      />}
      {propertiesFrame && propertiesDraft && <SpriteFramePropertiesDialog
        returnFocusRef={addFrameRef}
        key={`${propertiesDraft.frameId}:${propertiesDraft.frameRevision}`}
        frame={propertiesFrame}
        initial={propertiesDraft}
        frameNumber={propertiesFrameNumber!}
        onSubmit={changeFrameProperties}
        onClose={() => updateTimeline({ propertiesDraft: undefined })}
      />}
      {frameTimingOpen && sprite && <SpriteFrameRangeTimingDialog key={frameTimingOpen.id}
        sprite={sprite} draft={frameTimingOpen.draft} initial={frameTimingOpen.initial} returnFocusRef={frameTimingButtonRef}
        onSubmit={changeFrameRangeTiming} onClose={closeFrameRangeTiming}
      />}
      {tagDraft && sprite && <EditorDialog returnFocusRef={addAnimationTagRef} title={tagDraft.id && tagDraftOrder >= 0 ? `Edit animation tag ${tagDraftOrder + 1} of ${sprite.tags.length}` : 'Add animation tag'} description={tagDraft.id ? 'Edit this exact independent tag; overlapping ranges and duplicate names remain separate.' : 'Name one independent exact frame range and choose how tagged playback traverses it.'} onClose={closeTagDialog} className="animation-tag-dialog">
        <form aria-busy={Boolean(tagDraftState?.busy)} onSubmit={(event) => { event.preventDefault(); void submitTag(); }}>
          <div className="entry-dialog-body tag-dialog-grid">
            <label className="dialog-field tag-name-field"><span>Name</span><input ref={(source) => { if (source) tagNameSourceRef.current = { source, lease: tagMetadataLease }; else if (tagNameSourceRef.current?.lease === tagMetadataLease) tagNameSourceRef.current = undefined; }} autoFocus readOnly={tagDraftState?.busy} maxLength={120} value={tagDraft.name} onChange={(event) => { if (event.defaultPrevented) return; if (!event.currentTarget.isConnected || tagNameSourceRef.current?.source !== event.currentTarget || tagNameSourceRef.current?.lease !== tagMetadataLease) return; changeTagDraft({ name: event.currentTarget.value }); }} aria-invalid={!tagDraft.name.trim()} /></label>
            <AnimationTagRangeFields value={tagRange!} count={sprite.frameIds.length} busy={tagDraftState?.busy} canReset={Boolean(tagDraftState?.range)} retainReset={Boolean(tagDraftState?.rangeResetUsed)} onChange={changeTagRange} onReset={resetTagRange} />
            <label className="dialog-field"><span>Direction</span><select ref={(source) => { if (source) tagDirectionSourceRef.current = { source, lease: tagMetadataLease }; else if (tagDirectionSourceRef.current?.lease === tagMetadataLease) tagDirectionSourceRef.current = undefined; }} disabled={tagDraftState?.busy} value={tagDraft.direction} onChange={(event) => { if (event.defaultPrevented) return; if (!event.currentTarget.isConnected || tagDirectionSourceRef.current?.source !== event.currentTarget || tagDirectionSourceRef.current?.lease !== tagMetadataLease) return; changeTagDraft({ direction: event.currentTarget.value as TagDraft['direction'] }); }}><option value="forward">Forward</option><option value="reverse">Reverse</option><option value="ping-pong">Ping-pong</option></select></label>
            <label className="dialog-field"><span>Label color</span><input ref={(source) => { if (source) tagColorSourceRef.current = { source, lease: tagColorLease }; else if (tagColorSourceRef.current?.lease === tagColorLease) tagColorSourceRef.current = undefined; }} disabled={tagDraftState?.busy} type="color" value={tagDraft.color.slice(0, 7)} onChange={(event) => { if (event.defaultPrevented) return; if (!event.currentTarget.isConnected || tagColorSourceRef.current?.source !== event.currentTarget || tagColorSourceRef.current?.lease !== tagColorLease) return; changeTagDraft({ color: colorWithRgb(tagDraft.color, event.currentTarget.value) }); }} /></label>
            <div className="entry-dialog-preview tag-range-preview"><strong>Tagged range</strong><span>{tagError ?? `${tagRange!.toIndex - tagRange!.fromIndex + 1} frames · ${tagDraft.direction}`}</span></div>
            {tagError && <p className="entry-dialog-error" role="alert">{tagError}</p>}
          </div>
          <footer className="modal-footer">{tagDraft.id && <button type="button" className="danger-modal-button" aria-disabled={Boolean(tagConflict) || tagDraftState?.busy} onClick={() => void submitTag(true)}>Delete tag</button>}<button type="button" className="secondary-modal-button" onClick={closeTagDialog}>Cancel</button><button type="submit" className="primary-modal-button" aria-disabled={Boolean(tagError) || tagDraftState?.busy}>{tagDraftState?.busy ? 'Applying…' : tagDraft.id ? 'Save tag' : 'Add tag'}</button></footer>
        </form>
      </EditorDialog>}
    </div>
  );
}
