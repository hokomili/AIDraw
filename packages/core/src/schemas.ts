import { z } from 'zod';
import type { AIDrawDocument, IllustrationObject, PixelDocument } from './model';
import type { CanvasOperation, CanvasTransaction } from './operations';
import { assertPixelDocumentPaletteReferences } from './palette';
import { assertAcyclicReferences } from './reference-graph';
import { missingImageCollectionSources } from './references';
import { EDITABLE_SVG_PATH_NATIVE_ARC_CHORD, EDITABLE_SVG_PATH_NATIVE_ARC_EXTENT_EPSILON_DEGREES, inspectEditableSvgPathData, MAX_EDITABLE_SVG_PATH_CHARACTERS, MAX_EDITABLE_SVG_PATH_NODES } from './svg-path';

const OperationKindSchema = z.enum([
  'document.rename',
  'illustration.artboard.replace',
  'illustration.artboard.translate',
  'illustration.layer.add',
  'illustration.layer.replace',
  'illustration.layer.move',
  'illustration.layer.delete',
  'illustration.object.add',
  'illustration.object.replace',
  'illustration.object.move',
  'illustration.object.delete',
  'illustration.paint.stroke',
  'illustration.brush-presets.replace',
  'illustration.guides.replace',
  'illustration.snap-settings.replace',
  'illustration.animation.settings.replace',
  'illustration.animation.keyframe.upsert',
  'illustration.animation.keyframe.delete',
  'asset.add',
  'asset.delete',
  'provenance.add',
  'provenance.delete',
  'pixel.palette.replace',
  'pixel.palette.reorder',
  'pixel.palette-cycles.replace',
  'pixel.stamps.replace',
  'pixel.tile-stamps.replace',
  'pixel.bitmap-fonts.replace',
  'pixel.conversion.replace',
  'pixel.links.replace',
  'pixel.active-asset.set',
  'pixel.frame.add',
  'pixel.frame.replace',
  'pixel.frame.move',
  'pixel.frame.palette.replace',
  'pixel.animation.tag.replace',
  'pixel.layer.metadata.replace',
  'pixel.layer.move',
  'pixel.layer.add',
  'pixel.layer.delete',
  'pixel.tilemap.objects.replace',
  'pixel.tilemap.properties.replace',
  'pixel.tilemap.geometry.replace',
  'pixel.tilemap.mode.replace',
  'pixel.tileset.animation.replace',
  'pixel.tileset.tile.metadata.replace',
  'pixel.tileset.wang.replace',
  'pixel.cels.content.replace',
  'pixel.frames.timing.replace',
  'pixel.frame.delete',
  'pixel.asset.add',
  'pixel.asset.replace',
  'pixel.asset.delete',
  'pixel.cel.set',
  'pixel.cel.region',
  'pixel.tilemap.set',
  'pixel.tilemap.region',
]);

const IdSchema = z.string().min(1);
const ExpectedRevisionSchema = z.number().int().nonnegative().optional();
const FiniteNumberSchema = z.number().refine(Number.isFinite, 'Expected a finite number');
export const MAX_ILLUSTRATION_TEXT_LENGTH = 100_000;
const ColorInputSchema = z.string().regex(/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/);
const BlendModeInputSchema = z.enum([
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion',
]);
const TransformInputSchema = z.object({
  x: FiniteNumberSchema.min(-1_000_000).max(1_000_000),
  y: FiniteNumberSchema.min(-1_000_000).max(1_000_000),
  scaleX: FiniteNumberSchema.min(-10_000).max(10_000),
  scaleY: FiniteNumberSchema.min(-10_000).max(10_000),
  rotation: FiniteNumberSchema.min(-1_000_000).max(1_000_000),
  skewX: FiniteNumberSchema.min(-89.999).max(89.999),
  skewY: FiniteNumberSchema.min(-89.999).max(89.999),
}).strict();
const IllustrationObjectAuthoringTransformSchema = z.object({
  x: FiniteNumberSchema.min(-1_000_000).max(1_000_000).default(0),
  y: FiniteNumberSchema.min(-1_000_000).max(1_000_000).default(0),
  scaleX: FiniteNumberSchema.min(-10_000).max(10_000).default(1),
  scaleY: FiniteNumberSchema.min(-10_000).max(10_000).default(1),
  rotation: FiniteNumberSchema.min(-1_000_000).max(1_000_000).default(0),
  skewX: FiniteNumberSchema.min(-89.999).max(89.999).default(0),
  skewY: FiniteNumberSchema.min(-89.999).max(89.999).default(0),
}).strict().default({ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0 });
export const NewDocumentOptionsSchema = z.object({
  kind: z.enum(['illustration', 'sprite', 'tilemap', 'project']),
  name: z.string().trim().min(1).max(200).optional(),
  width: FiniteNumberSchema.int().min(1).max(8_192).optional(),
  height: FiniteNumberSchema.int().min(1).max(8_192).optional(),
  background: z.union([z.string().regex(/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/), z.null()]).optional(),
  orientation: z.enum(['orthogonal', 'isometric']).optional(),
  infinite: z.boolean().optional(),
  tileWidth: FiniteNumberSchema.int().min(1).max(1_024).optional(),
  tileHeight: FiniteNumberSchema.int().min(1).max(1_024).optional(),
}).strict();

export type NewDocumentOptionsInput = z.infer<typeof NewDocumentOptionsSchema>;
const InlineAssetMimeTypeSchema = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/apng']);
const DocumentAssetInputSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  mimeType: InlineAssetMimeTypeSchema,
  byteLength: FiniteNumberSchema.int().nonnegative().max(1_500_000),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  source: z.enum(['imported', 'generated', 'embedded', 'rendered']),
  data: z.string().min(4).max(2_000_000).optional(),
}).strict();
const LinkedAssetInputSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(200),
  mode: z.enum(['embedded', 'linked']),
  relativePath: z.string().min(1).max(2_048).refine((value) => !value.includes('\0') && !value.includes('\\') && !/^(?:[A-Za-z]:|\/)/.test(value), 'Linked asset paths must be portable relative paths using forward slashes').optional(),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
  cachedPreviewAssetId: IdSchema.optional(),
}).strict().superRefine((link, context) => {
  if (!link.sha256) context.addIssue({ code: 'custom', path: ['sha256'], message: 'Linked assets require a content hash' });
  if (!link.cachedPreviewAssetId) context.addIssue({ code: 'custom', path: ['cachedPreviewAssetId'], message: 'Linked assets require a cached source asset' });
  if (link.mode === 'linked' && !link.relativePath) context.addIssue({ code: 'custom', path: ['relativePath'], message: 'External links require a relative path' });
  if (link.mode === 'embedded' && link.relativePath !== undefined) context.addIssue({ code: 'custom', path: ['relativePath'], message: 'Embedded links cannot retain an external path' });
});
/** Read compatibility for provenance already present in authored documents and traces. */
const ProvenanceInputSchema = z.object({
  id: IdSchema,
  assetId: IdSchema,
  provider: z.enum(['openai', 'stability', 'comfyui', 'external']),
  modelOrWorkflow: z.string().min(1).max(500),
  prompt: z.string().max(100_000).optional(),
  negativePrompt: z.string().max(100_000).optional(),
  seed: FiniteNumberSchema.int().optional(),
  sourceAssetIds: z.array(IdSchema).max(64),
  maskAssetId: IdSchema.optional(),
  createdAt: z.string().min(1),
  conversion: z.record(z.string(), z.unknown()).optional(),
}).strict();
const EntityBaseInputShape = {
  id: IdSchema,
  revision: FiniteNumberSchema.int().nonnegative(),
  name: z.string().min(1).max(200),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  createdBy: IdSchema,
};
const ArtboardInputSchema = z.object({
  width: FiniteNumberSchema.int().min(1).max(8_192),
  height: FiniteNumberSchema.int().min(1).max(8_192),
  background: z.union([ColorInputSchema, z.null()]),
  colorSpace: z.literal('srgb'),
  dpi: FiniteNumberSchema.int().min(1).max(1_200),
}).strict();
const IllustrationKeyframeInputSchema = z.object({
  ...EntityBaseInputShape,
  objectId: IdSchema,
  timeMs: FiniteNumberSchema.int().min(0).max(600_000),
  transform: TransformInputSchema,
  opacity: FiniteNumberSchema.min(0).max(1),
  visible: z.boolean(),
  easing: z.enum(['linear', 'hold', 'ease-in-out']),
}).strict();
const IllustrationAnimationInputSchema = z.object({
  durationMs: FiniteNumberSchema.int().min(1).max(600_000),
  framesPerSecond: FiniteNumberSchema.int().min(1).max(120),
  playback: z.enum(['once', 'loop', 'ping-pong']),
  keyframeIds: z.array(IdSchema).max(10_000),
  keyframes: z.record(z.string(), IllustrationKeyframeInputSchema),
}).strict().superRefine((animation, context) => {
  if (new Set(animation.keyframeIds).size !== animation.keyframeIds.length) context.addIssue({ code: 'custom', path: ['keyframeIds'], message: 'Animation keyframe IDs must be unique' });
  if (Object.keys(animation.keyframes).length > 10_000) context.addIssue({ code: 'custom', path: ['keyframes'], message: 'Illustration animations are limited to 10,000 keyframes' });
  for (const [id, keyframe] of Object.entries(animation.keyframes)) {
    if (keyframe.id !== id) context.addIssue({ code: 'custom', path: ['keyframes', id, 'id'], message: 'Animation keyframe record keys must match entity IDs' });
    if (keyframe.timeMs > animation.durationMs) context.addIssue({ code: 'custom', path: ['keyframes', id, 'timeMs'], message: 'Animation keyframe time exceeds the animation duration' });
  }
  for (const id of animation.keyframeIds) if (!animation.keyframes[id]) context.addIssue({ code: 'custom', path: ['keyframeIds'], message: `Animation keyframe ${id} is missing` });
  for (const id of Object.keys(animation.keyframes)) if (!animation.keyframeIds.includes(id)) context.addIssue({ code: 'custom', path: ['keyframes', id], message: `Animation keyframe ${id} is not ordered` });
});
const PixelChangeSchema = z.object({
  x: FiniteNumberSchema.int().min(-16_777_216).max(16_777_216),
  y: FiniteNumberSchema.int().min(-16_777_216).max(16_777_216),
  index: FiniteNumberSchema.int().min(0).max(255),
});
const TileChangeSchema = z.object({
  x: FiniteNumberSchema.int().min(-16_777_216).max(16_777_216),
  y: FiniteNumberSchema.int().min(-16_777_216).max(16_777_216),
  gid: FiniteNumberSchema.int().min(0).max(0xffff_ffff),
});
const RunPositionShape = {
  x: FiniteNumberSchema.int().min(-16_777_216).max(16_777_216),
  y: FiniteNumberSchema.int().min(-16_777_216).max(16_777_216),
  length: FiniteNumberSchema.int().min(1).max(65_536),
};
const PixelIndexRunSchema = z.object({ ...RunPositionShape, index: FiniteNumberSchema.int().min(0).max(255) }).strict();
const TileGidRunSchema = z.object({ ...RunPositionShape, gid: FiniteNumberSchema.int().min(0).max(0xffff_ffff) }).strict();

function validateRuns(runs: Array<{ x: number; y: number; length: number }>, context: z.RefinementCtx): void {
  const total = runs.reduce((sum, run) => Math.min(1_000_001, sum + run.length), 0);
  if (total > 1_000_000) context.addIssue({ code: 'custom', path: ['runs'], message: 'Region operations are limited to one million cells' });
  const ordered = runs.map((run, index) => ({ ...run, index })).sort((left, right) => left.y - right.y || left.x - right.x);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]; const current = ordered[index];
    if (previous.y === current.y && previous.x + previous.length > current.x) {
      context.addIssue({ code: 'custom', path: ['runs', current.index], message: 'Runs in one operation may not overlap' });
    }
  }
}
const RasterBrushDynamicsSchema = z.object({
  tip: z.enum(['round', 'flat', 'chalk', 'watercolor']),
  spacing: FiniteNumberSchema.min(0.01).max(4),
  stabilization: FiniteNumberSchema.min(0).max(1),
  scatter: FiniteNumberSchema.min(0).max(2),
  sizeJitter: FiniteNumberSchema.min(0).max(1),
  opacityJitter: FiniteNumberSchema.min(0).max(1),
  angle: FiniteNumberSchema.min(-180).max(180),
  roundness: FiniteNumberSchema.min(0.05).max(1),
  wetness: FiniteNumberSchema.min(0).max(1),
  granulation: FiniteNumberSchema.min(0).max(1),
  seed: FiniteNumberSchema.int().min(0).max(0xffff_ffff),
}).strict();
const RasterBrushPresetInputSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(200),
  size: FiniteNumberSchema.min(1).max(500),
  opacity: FiniteNumberSchema.min(0.01).max(1),
  hardness: FiniteNumberSchema.min(0).max(1),
  flow: FiniteNumberSchema.min(0.01).max(1),
  dynamics: RasterBrushDynamicsSchema.omit({ seed: true }),
}).strict();
const RasterBrushPresetsInputSchema = z.array(RasterBrushPresetInputSchema).max(256).superRefine((presets, context) => {
  const ids = new Set<string>();
  presets.forEach((preset, index) => { if (ids.has(preset.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Brush preset IDs must be unique' }); ids.add(preset.id); });
});
const PointSampleInputSchema = z.object({
  x: FiniteNumberSchema,
  y: FiniteNumberSchema,
  pressure: FiniteNumberSchema.min(0).max(1),
  time: FiniteNumberSchema.optional(),
}).strict();
const RasterStrokeInputSchema = z.object({
  id: IdSchema,
  actorId: IdSchema,
  points: z.array(PointSampleInputSchema).min(1).max(1_000_000),
  color: ColorInputSchema,
  size: FiniteNumberSchema.min(1).max(500),
  opacity: FiniteNumberSchema.min(0.01).max(1),
  hardness: FiniteNumberSchema.min(0).max(1),
  flow: FiniteNumberSchema.min(0.01).max(1),
  mode: z.enum(['paint', 'erase']),
  preset: z.enum(['hard-round', 'soft-round', 'pencil', 'marker', 'airbrush', 'eraser', 'watercolor', 'custom']),
  brushPresetId: IdSchema.optional(),
  dynamics: RasterBrushDynamicsSchema.optional(),
}).strict();
export const ImageFilterInputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.enum(['brightness', 'contrast', 'saturation']),
    value: FiniteNumberSchema.min(-1).max(1).describe('An additive adjustment from -1 to 1 inclusive; 0 is neutral. The rendered multiplier is 1 + value, so 0.2 means 120%, not 1.2.'),
  }).strict(),
  z.object({
    type: z.literal('hue'),
    value: FiniteNumberSchema.min(-180).max(180).describe('Hue rotation in degrees from -180 to 180 inclusive; 0 is neutral.'),
  }).strict(),
  z.object({
    type: z.literal('blur'),
    value: FiniteNumberSchema.min(0).max(40).describe('Blur radius in pixels from 0 to 40 inclusive; 0 is neutral.'),
  }).strict(),
]);
const ImageFiltersInputSchema = z.array(ImageFilterInputSchema).max(64);
const ColorStopInputSchema = z.object({
  offset: FiniteNumberSchema.min(0).max(1),
  color: ColorInputSchema,
  opacity: FiniteNumberSchema.min(0).max(1).optional(),
}).strict();
const PaintStyleInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('solid'), color: ColorInputSchema }).strict(),
  z.object({
    kind: z.enum(['linear-gradient', 'radial-gradient']),
    stops: z.array(ColorStopInputSchema).min(2).max(32),
    x1: FiniteNumberSchema,
    y1: FiniteNumberSchema,
    x2: FiniteNumberSchema,
    y2: FiniteNumberSchema,
  }).strict(),
]);
const StrokeStyleInputSchema = z.object({
  paint: PaintStyleInputSchema,
  width: FiniteNumberSchema.min(0).max(10_000),
  opacity: FiniteNumberSchema.min(0).max(1),
  lineCap: z.enum(['butt', 'round', 'square']),
  lineJoin: z.enum(['miter', 'round', 'bevel']),
  dash: z.array(FiniteNumberSchema.min(0).max(1_000_000)).max(256),
}).strict();
const VisibleStrokeAuthoringInputSchema = StrokeStyleInputSchema.default({
  paint: { kind: 'solid', color: '#000000' }, width: 1, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [],
});
const IllustrationLayerBaseInputShape = {
  ...EntityBaseInputShape,
  parentId: IdSchema.optional(),
  interchangeRole: z.literal('pdf-extracted-text').optional(),
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: FiniteNumberSchema.min(0).max(1),
  blendMode: BlendModeInputSchema,
  maskLayerId: IdSchema.optional(),
  filters: ImageFiltersInputSchema.optional(),
};
const IllustrationLayerInputSchema = z.discriminatedUnion('type', [
  z.object({ ...IllustrationLayerBaseInputShape, type: z.literal('group'), childIds: z.array(IdSchema).max(1_000_000) }).strict(),
  z.object({ ...IllustrationLayerBaseInputShape, type: z.literal('vector'), objectIds: z.array(IdSchema).max(1_000_000) }).strict(),
  z.object({
    ...IllustrationLayerBaseInputShape,
    type: z.literal('paint'),
    tileSize: z.literal(256),
    tileAssetIds: z.record(z.string(), IdSchema),
    tileCache: z.object({ version: z.literal(1), strokeCount: FiniteNumberSchema.int().nonnegative(), strokesSha256: z.string().regex(/^[0-9a-fA-F]{64}$/) }).strict().optional(),
    strokes: z.array(RasterStrokeInputSchema).max(1_000_000),
  }).strict(),
]).superRefine((layer, context) => {
  const ids = layer.type === 'group' ? layer.childIds : layer.type === 'vector' ? layer.objectIds : layer.strokes.map((stroke) => stroke.id);
  if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', path: [layer.type === 'group' ? 'childIds' : layer.type === 'vector' ? 'objectIds' : 'strokes'], message: 'Illustration layer membership IDs must be unique' });
  if (layer.type !== 'paint') return;
  const tiles = Object.entries(layer.tileAssetIds);
  if (tiles.length > 16_384 || tiles.some(([key]) => !/^-?\d+,-?\d+$/.test(key))) context.addIssue({ code: 'custom', path: ['tileAssetIds'], message: 'Paint tile indexes must contain at most 16,384 coordinate keys' });
  if (layer.tileCache && layer.tileCache.strokeCount > layer.strokes.length) context.addIssue({ code: 'custom', path: ['tileCache', 'strokeCount'], message: 'Paint tile cache cannot cover more strokes than the layer contains' });
});
const IllustrationObjectBaseInputShape = {
  ...EntityBaseInputShape,
  layerId: IdSchema,
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: FiniteNumberSchema.min(0).max(1),
  blendMode: BlendModeInputSchema,
  transform: TransformInputSchema,
  blur: FiniteNumberSchema.min(0).max(4_096).optional(),
  filters: ImageFiltersInputSchema.optional(),
  maskObjectId: IdSchema.optional(),
  shadow: z.object({ color: ColorInputSchema, blur: FiniteNumberSchema.min(0).max(4_096), offsetX: FiniteNumberSchema, offsetY: FiniteNumberSchema }).strict().optional(),
};
const TextStyleRangeInputSchema = z.object({
  start: FiniteNumberSchema.int().nonnegative().max(MAX_ILLUSTRATION_TEXT_LENGTH),
  end: FiniteNumberSchema.int().nonnegative().max(MAX_ILLUSTRATION_TEXT_LENGTH),
  fontFamily: z.string().trim().min(1).max(200),
  fontSize: FiniteNumberSchema.min(1).max(500),
  fontWeight: FiniteNumberSchema.int().min(100).max(900),
  fontStyle: z.enum(['normal', 'italic']),
  color: ColorInputSchema,
  letterSpacing: FiniteNumberSchema.min(-20).max(100),
  underline: z.boolean().optional(),
}).strict().refine((range) => range.end >= range.start, { path: ['end'], message: 'Text range end must not precede its start' });
const IllustrationVectorStrokeInputSchema = z.object({
    ...IllustrationObjectBaseInputShape,
    type: z.literal('vector-stroke'),
    points: z.array(PointSampleInputSchema).min(1).max(1_000_000),
    brush: z.object({
      size: FiniteNumberSchema.min(1).max(500),
      thinning: FiniteNumberSchema.min(-1).max(1),
      smoothing: FiniteNumberSchema.min(0).max(1),
      streamline: FiniteNumberSchema.min(0).max(1),
      simulatePressure: z.boolean(),
      color: ColorInputSchema,
    }).strict(),
    pathData: z.string().max(2_000_000).optional(),
  }).strict();
const IllustrationPathPersistenceInputSchema = z.object({ ...IllustrationObjectBaseInputShape, type: z.literal('path'), pathData: z.string().min(1).max(2_000_000), closed: z.boolean(), fill: PaintStyleInputSchema, stroke: StrokeStyleInputSchema, fillRule: z.enum(['nonzero', 'evenodd']) }).strict();
const IllustrationPathMutationInputSchema = z.object({ ...IllustrationObjectBaseInputShape, type: z.literal('path'), pathData: z.string().min(1).max(MAX_EDITABLE_SVG_PATH_CHARACTERS).describe(`Renderable, node/arc-editable SVG data: exactly one simple subpath, 2–${MAX_EDITABLE_SVG_PATH_NODES.toLocaleString('en-US')} effective native nodes after arc conversion and close coalescing, every arc command has endpoints at least ${EDITABLE_SVG_PATH_NATIVE_ARC_CHORD} document units apart, every nonzero-radius arc spans more than ${EDITABLE_SVG_PATH_NATIVE_ARC_EXTENT_EPSILON_DEGREES}° after ellipse normalization, and at most 1,000,000 characters.`), closed: z.boolean(), fill: PaintStyleInputSchema, stroke: StrokeStyleInputSchema, fillRule: z.enum(['nonzero', 'evenodd']) }).strict();
const IllustrationShapePersistenceInputSchema = z.object({
    ...IllustrationObjectBaseInputShape,
    type: z.literal('shape'),
    shape: z.enum(['rectangle', 'ellipse', 'line', 'arrow', 'polygon', 'star']),
    width: FiniteNumberSchema.min(0).max(1_000_000),
    height: FiniteNumberSchema.min(0).max(1_000_000),
    sides: FiniteNumberSchema.int().min(3).max(1_000).optional(),
    innerRadius: FiniteNumberSchema.min(0).max(1).optional(),
    fill: PaintStyleInputSchema,
    stroke: StrokeStyleInputSchema,
    cornerRadius: FiniteNumberSchema.min(0).max(1_000_000).optional(),
  }).strict();
const IllustrationTextInputSchema = z.object({
    ...IllustrationObjectBaseInputShape,
    type: z.literal('text'),
    text: z.string().max(MAX_ILLUSTRATION_TEXT_LENGTH),
    width: FiniteNumberSchema.min(0).max(1_000_000),
    height: FiniteNumberSchema.min(0).max(1_000_000),
    align: z.enum(['left', 'center', 'right', 'justify']),
    lineHeight: FiniteNumberSchema.min(0.1).max(10),
    ranges: z.array(TextStyleRangeInputSchema).max(100_000),
  }).strict();
const IllustrationImageInputSchema = z.object({
    ...IllustrationObjectBaseInputShape,
    type: z.literal('image'),
    assetId: IdSchema,
    width: FiniteNumberSchema.positive().max(1_000_000),
    height: FiniteNumberSchema.positive().max(1_000_000),
    sourceWidth: FiniteNumberSchema.positive().max(1_000_000).optional(),
    sourceHeight: FiniteNumberSchema.positive().max(1_000_000).optional(),
    crop: z.object({ x: FiniteNumberSchema.nonnegative(), y: FiniteNumberSchema.nonnegative(), width: FiniteNumberSchema.positive(), height: FiniteNumberSchema.positive() }).strict().optional(),
    filters: ImageFiltersInputSchema,
  }).strict();
const IllustrationGroupInputSchema = z.object({ ...IllustrationObjectBaseInputShape, type: z.literal('group'), childIds: z.array(IdSchema).max(1_000_000) }).strict();

function validateIllustrationObjectPersistentConstraints(object: IllustrationObject, context: z.RefinementCtx): void {
  if (object.type === 'group' && new Set(object.childIds).size !== object.childIds.length) context.addIssue({ code: 'custom', path: ['childIds'], message: 'Object-group child IDs must be unique' });
  if (object.type === 'text' && object.ranges.some((range) => range.end > object.text.length)) context.addIssue({ code: 'custom', path: ['ranges'], message: 'Text style ranges must fit inside the text' });
  if (object.type === 'image' && object.crop && object.sourceWidth !== undefined && object.sourceHeight !== undefined && (object.crop.x + object.crop.width > object.sourceWidth || object.crop.y + object.crop.height > object.sourceHeight)) context.addIssue({ code: 'custom', path: ['crop'], message: 'Image crop must fit inside source geometry' });
}

export const IllustrationObjectInputSchema = z.discriminatedUnion('type', [
  IllustrationVectorStrokeInputSchema,
  IllustrationPathPersistenceInputSchema,
  IllustrationShapePersistenceInputSchema,
  IllustrationTextInputSchema,
  IllustrationImageInputSchema,
  IllustrationGroupInputSchema,
]).superRefine(validateIllustrationObjectPersistentConstraints);

function validateIllustrationObjectMutationGeometry(object: IllustrationObject, context: z.RefinementCtx): void {
  if (object.type === 'path') {
    try {
      const path = inspectEditableSvgPathData(object.pathData);
      if (path.closed !== object.closed) {
        context.addIssue({ code: 'custom', path: ['closed'], message: 'Path closed must match the final SVG close-path command' });
      }
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['pathData'], message: error instanceof Error ? error.message : 'Invalid SVG path data' });
    }
  }
  if (object.type !== 'image') return;
  const hasSourceWidth = object.sourceWidth !== undefined;
  const hasSourceHeight = object.sourceHeight !== undefined;
  if (hasSourceWidth !== hasSourceHeight) {
    context.addIssue({ code: 'custom', path: ['sourceWidth'], message: 'Image sourceWidth and sourceHeight must be supplied together' });
  }
  if (!object.crop) return;
  if (!hasSourceWidth || !hasSourceHeight) {
    context.addIssue({ code: 'custom', path: ['crop'], message: 'Image crops require complete source dimensions' });
  } else if (object.crop.x + object.crop.width > object.sourceWidth! || object.crop.y + object.crop.height > object.sourceHeight!) {
    context.addIssue({ code: 'custom', path: ['crop'], message: 'Image crop must fit inside source geometry' });
  }
}

const IllustrationShapeMutationBaseInputShape = {
  ...IllustrationObjectBaseInputShape,
  type: z.literal('shape'),
  width: FiniteNumberSchema.min(0).max(1_000_000),
  height: FiniteNumberSchema.min(0).max(1_000_000),
  stroke: StrokeStyleInputSchema,
};
const ClosedIllustrationShapeMutationBaseInputShape = {
  ...IllustrationShapeMutationBaseInputShape,
  fill: PaintStyleInputSchema,
};
const OpenIllustrationShapeMutationBaseInputShape = {
  ...IllustrationShapeMutationBaseInputShape,
  fill: z.object({ kind: z.literal('none') }).strict().describe('Line and arrow geometry has no fill-rendering surface; canonical add/replacement therefore requires exactly { kind: "none" }.'),
};
const IllustrationShapeAddInputSchema = z.discriminatedUnion('shape', [
  z.object({ ...ClosedIllustrationShapeMutationBaseInputShape, shape: z.literal('rectangle'), cornerRadius: FiniteNumberSchema.min(0).max(1_000_000).default(0) }).strict(),
  z.object({ ...ClosedIllustrationShapeMutationBaseInputShape, shape: z.literal('ellipse') }).strict(),
  z.object({ ...OpenIllustrationShapeMutationBaseInputShape, shape: z.literal('line') }).strict(),
  z.object({ ...OpenIllustrationShapeMutationBaseInputShape, shape: z.literal('arrow') }).strict(),
  z.object({ ...ClosedIllustrationShapeMutationBaseInputShape, shape: z.literal('polygon'), sides: FiniteNumberSchema.int().min(3).max(1_000).default(6) }).strict(),
  z.object({
    ...ClosedIllustrationShapeMutationBaseInputShape,
    shape: z.literal('star'),
    sides: FiniteNumberSchema.int().min(3).max(1_000).default(5),
    innerRadius: FiniteNumberSchema.min(0).max(1).default(0.45),
  }).strict(),
]);
const IllustrationShapeReplacementInputSchema = z.discriminatedUnion('shape', [
  z.object({ ...ClosedIllustrationShapeMutationBaseInputShape, shape: z.literal('rectangle'), cornerRadius: FiniteNumberSchema.min(0).max(1_000_000).describe('Required complete replacement geometry. A readable predecessor rectangle that omitted this field rendered as 0; supply 0 to preserve that appearance.') }).strict(),
  z.object({ ...ClosedIllustrationShapeMutationBaseInputShape, shape: z.literal('ellipse') }).strict(),
  z.object({ ...OpenIllustrationShapeMutationBaseInputShape, shape: z.literal('line') }).strict(),
  z.object({ ...OpenIllustrationShapeMutationBaseInputShape, shape: z.literal('arrow') }).strict(),
  z.object({ ...ClosedIllustrationShapeMutationBaseInputShape, shape: z.literal('polygon'), sides: FiniteNumberSchema.int().min(3).max(1_000).describe('Required complete replacement geometry. A readable predecessor polygon that omitted this field rendered with 6 sides; supply 6 to preserve that appearance.') }).strict(),
  z.object({
    ...ClosedIllustrationShapeMutationBaseInputShape,
    shape: z.literal('star'),
    sides: FiniteNumberSchema.int().min(3).max(1_000).describe('Required complete replacement geometry. A readable predecessor star that omitted this field rendered with 5 sides; supply 5 to preserve that appearance.'),
    innerRadius: FiniteNumberSchema.min(0).max(1).describe('Required complete replacement geometry. A readable predecessor star that omitted this field rendered with innerRadius 0.45; supply 0.45 to preserve that appearance.'),
  }).strict(),
]);

/**
 * Strict hostile-input boundary for a new canonical illustration-object mutation.
 * Persistent documents retain the broader compatibility schema above, but newly
 * authored shapes expose and accept only fields that affect their exact subtype.
 */
export const IllustrationObjectMutationInputSchema = z.union([
  IllustrationVectorStrokeInputSchema,
  IllustrationPathMutationInputSchema,
  IllustrationShapeReplacementInputSchema,
  IllustrationTextInputSchema,
  IllustrationImageInputSchema,
  IllustrationGroupInputSchema,
]).superRefine(validateIllustrationObjectPersistentConstraints).superRefine(validateIllustrationObjectMutationGeometry);

const IllustrationObjectAddInputSchema = z.union([
  IllustrationVectorStrokeInputSchema,
  IllustrationPathMutationInputSchema,
  IllustrationShapeAddInputSchema,
  IllustrationTextInputSchema,
  IllustrationImageInputSchema,
  IllustrationGroupInputSchema,
]).superRefine(validateIllustrationObjectPersistentConstraints).superRefine(validateIllustrationObjectMutationGeometry);

/**
 * Converts one already-readable object to the strict replacement contract for a
 * trusted native or server-authored edit. This is deliberately not part of the
 * public replacement parser: hostile callers must supply complete subtype
 * geometry and may not smuggle inert compatibility fields into canonical state.
 */
export function normalizeIllustrationObjectForReplacement(object: IllustrationObject): IllustrationObject {
  if (object.type !== 'shape') return IllustrationObjectMutationInputSchema.parse(object) as IllustrationObject;
  const normalized = structuredClone(object) as unknown as Record<string, unknown>;
  delete normalized.cornerRadius;
  delete normalized.sides;
  delete normalized.innerRadius;
  if (object.shape === 'rectangle') normalized.cornerRadius = object.cornerRadius ?? 0;
  else if (object.shape === 'line' || object.shape === 'arrow') normalized.fill = { kind: 'none' };
  else if (object.shape === 'polygon') normalized.sides = object.sides ?? 6;
  else if (object.shape === 'star') {
    normalized.sides = object.sides ?? 5;
    normalized.innerRadius = object.innerRadius ?? 0.45;
  }
  return IllustrationObjectMutationInputSchema.parse(normalized) as IllustrationObject;
}

const IllustrationObjectAuthoringBaseInputShape = {
  id: IdSchema.describe('Caller-chosen unique object ID; obtain existing IDs from canvas_observe and never reuse one.'),
  name: z.string().min(1).max(200).describe('Human-readable object name.'),
  layerId: IdSchema.describe('Exact writable vector-layer ID returned by canvas_observe.'),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  opacity: FiniteNumberSchema.min(0).max(1).default(1),
  blendMode: BlendModeInputSchema.default('normal'),
  transform: IllustrationObjectAuthoringTransformSchema,
  blur: FiniteNumberSchema.min(0).max(4_096).optional(),
  filters: ImageFiltersInputSchema.optional(),
  maskObjectId: IdSchema.optional(),
  shadow: z.object({ color: ColorInputSchema, blur: FiniteNumberSchema.min(0).max(4_096), offsetX: FiniteNumberSchema, offsetY: FiniteNumberSchema }).strict().optional(),
  revision: FiniteNumberSchema.int().nonnegative().optional().describe('Compatibility input only; ignored for add. The server starts the object at revision 0.'),
  createdAt: z.string().min(1).optional().describe('Compatibility input only; ignored for add. The server supplies its commit time.'),
  updatedAt: z.string().min(1).optional().describe('Compatibility input only; ignored for add. The server supplies its commit time.'),
  createdBy: IdSchema.optional().describe('Compatibility input only; ignored for add. The authenticated MCP actor owns attribution.'),
};

const IllustrationObjectAuthoringPointSchema = z.object({
  x: FiniteNumberSchema,
  y: FiniteNumberSchema,
  pressure: FiniteNumberSchema.min(0).max(1).default(0.5),
  time: FiniteNumberSchema.optional(),
}).strict();

const ClosedShapeAuthoringInputShape = {
  ...IllustrationObjectAuthoringBaseInputShape,
  type: z.literal('shape'),
  width: FiniteNumberSchema.min(0).max(1_000_000),
  height: FiniteNumberSchema.min(0).max(1_000_000),
  fill: PaintStyleInputSchema.default({ kind: 'solid', color: '#000000' }),
  stroke: VisibleStrokeAuthoringInputSchema,
};
const OpenShapeAuthoringInputShape = {
  ...IllustrationObjectAuthoringBaseInputShape,
  type: z.literal('shape'),
  width: FiniteNumberSchema.min(0).max(1_000_000),
  height: FiniteNumberSchema.min(0).max(1_000_000),
  fill: z.object({ kind: z.literal('none') }).strict().default({ kind: 'none' }),
  stroke: VisibleStrokeAuthoringInputSchema,
};
const IllustrationShapeAuthoringInputSchema = z.discriminatedUnion('shape', [
  z.object({ ...ClosedShapeAuthoringInputShape, shape: z.literal('rectangle'), cornerRadius: FiniteNumberSchema.min(0).max(1_000_000).default(0) }).strict(),
  z.object({ ...ClosedShapeAuthoringInputShape, shape: z.literal('ellipse') }).strict(),
  z.object({ ...OpenShapeAuthoringInputShape, shape: z.literal('line') }).strict(),
  z.object({ ...OpenShapeAuthoringInputShape, shape: z.literal('arrow') }).strict(),
  z.object({ ...ClosedShapeAuthoringInputShape, shape: z.literal('polygon'), sides: FiniteNumberSchema.int().min(3).max(1_000).default(6) }).strict(),
  z.object({
    ...ClosedShapeAuthoringInputShape,
    shape: z.literal('star'),
    sides: FiniteNumberSchema.int().min(3).max(1_000).default(5),
    innerRadius: FiniteNumberSchema.min(0).max(1).default(0.45),
  }).strict(),
]);

/**
 * Public MCP authoring input for illustration.object.add. Persistent entity metadata is
 * optional compatibility input and is replaced with authenticated server-owned values.
 */
export const IllustrationObjectAuthoringInputSchema = z.union([
  z.object({
    ...IllustrationObjectAuthoringBaseInputShape,
    type: z.literal('vector-stroke'),
    points: z.array(IllustrationObjectAuthoringPointSchema).min(1).max(1_000_000),
    brush: z.object({
      size: FiniteNumberSchema.min(1).max(500).default(4),
      thinning: FiniteNumberSchema.min(-1).max(1).default(0.5),
      smoothing: FiniteNumberSchema.min(0).max(1).default(0.5),
      streamline: FiniteNumberSchema.min(0).max(1).default(0.5),
      simulatePressure: z.boolean().default(true),
      color: ColorInputSchema.default('#000000'),
    }).strict().default({ size: 4, thinning: 0.5, smoothing: 0.5, streamline: 0.5, simulatePressure: true, color: '#000000' }),
    pathData: z.string().max(2_000_000).optional(),
  }).strict(),
  z.object({
    ...IllustrationObjectAuthoringBaseInputShape,
    type: z.literal('path'),
    pathData: z.string().min(1).max(MAX_EDITABLE_SVG_PATH_CHARACTERS).describe(`Renderable, node/arc-editable SVG data: exactly one simple subpath, 2–${MAX_EDITABLE_SVG_PATH_NODES.toLocaleString('en-US')} effective native nodes after arc conversion and close coalescing, every arc command has endpoints at least ${EDITABLE_SVG_PATH_NATIVE_ARC_CHORD} document units apart, every nonzero-radius arc spans more than ${EDITABLE_SVG_PATH_NATIVE_ARC_EXTENT_EPSILON_DEGREES}° after ellipse normalization, and at most 1,000,000 characters.`),
    closed: z.boolean().optional().describe('Optional closure assertion. When omitted, AIDraw derives it from the final SVG close-path command; when supplied, it must match.'),
    fill: PaintStyleInputSchema.default({ kind: 'none' }),
    stroke: VisibleStrokeAuthoringInputSchema,
    fillRule: z.enum(['nonzero', 'evenodd']).default('nonzero'),
  }).strict(),
  IllustrationShapeAuthoringInputSchema,
  z.object({
    ...IllustrationObjectAuthoringBaseInputShape,
    type: z.literal('text'),
    text: z.string().max(MAX_ILLUSTRATION_TEXT_LENGTH),
    width: FiniteNumberSchema.min(0).max(1_000_000).default(600),
    height: FiniteNumberSchema.min(0).max(1_000_000).default(80),
    align: z.enum(['left', 'center', 'right', 'justify']).default('left'),
    lineHeight: FiniteNumberSchema.min(0.1).max(10).default(1.2),
    ranges: z.array(TextStyleRangeInputSchema).max(100_000).default([]).describe('Optional complete style ranges; each end must fit within the authored text.'),
  }).strict(),
  z.object({
    ...IllustrationObjectAuthoringBaseInputShape,
    type: z.literal('image'),
    assetId: IdSchema,
    width: FiniteNumberSchema.positive().max(1_000_000),
    height: FiniteNumberSchema.positive().max(1_000_000),
    sourceWidth: FiniteNumberSchema.positive().max(1_000_000).optional(),
    sourceHeight: FiniteNumberSchema.positive().max(1_000_000).optional(),
    crop: z.object({ x: FiniteNumberSchema.nonnegative(), y: FiniteNumberSchema.nonnegative(), width: FiniteNumberSchema.positive(), height: FiniteNumberSchema.positive() }).strict().optional().describe('Optional source-space crop. AIDraw derives source dimensions from the embedded asset and rejects out-of-bounds crops.'),
    filters: ImageFiltersInputSchema.default([]),
  }).strict(),
  z.object({
    ...IllustrationObjectAuthoringBaseInputShape,
    type: z.literal('group'),
    childIds: z.array(IdSchema).max(1_000_000).default([]).describe('Unique existing object IDs from the same vector layer.'),
  }).strict(),
]).superRefine((object, context) => {
  if (object.type === 'group' && new Set(object.childIds).size !== object.childIds.length) context.addIssue({ code: 'custom', path: ['childIds'], message: 'Object-group child IDs must be unique' });
  if (object.type === 'text' && object.ranges.some((range) => range.end > object.text.length)) context.addIssue({ code: 'custom', path: ['ranges'], message: 'Text style ranges must fit inside the text' });
  if (object.type === 'path') {
    try {
      const path = inspectEditableSvgPathData(object.pathData);
      if (object.closed !== undefined && object.closed !== path.closed) context.addIssue({ code: 'custom', path: ['closed'], message: 'Path closed must match the final SVG close-path command' });
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['pathData'], message: error instanceof Error ? error.message : 'Invalid SVG path data' });
    }
  }
  if (object.type === 'image') {
    const hasSourceWidth = object.sourceWidth !== undefined;
    const hasSourceHeight = object.sourceHeight !== undefined;
    if (hasSourceWidth !== hasSourceHeight) context.addIssue({ code: 'custom', path: ['sourceWidth'], message: 'Image sourceWidth and sourceHeight must be supplied together' });
    if (object.crop && hasSourceWidth && hasSourceHeight && (object.crop.x + object.crop.width > object.sourceWidth! || object.crop.y + object.crop.height > object.sourceHeight!)) context.addIssue({ code: 'custom', path: ['crop'], message: 'Image crop must fit inside source geometry' });
  }
}).describe('Complete public editable illustration object contract for illustration.object.add. Common presentation fields have deterministic defaults; type-specific geometry remains strict.');

export type IllustrationObjectAuthoringInput = z.input<typeof IllustrationObjectAuthoringInputSchema>;

export function materializeIllustrationObjectAuthoringInput(input: unknown, actorId: string, timestamp: string): IllustrationObject {
  const parsed = IllustrationObjectAuthoringInputSchema.parse(input);
  const authored = { ...parsed } as Record<string, unknown>;
  for (const field of ['revision', 'createdAt', 'updatedAt', 'createdBy']) delete authored[field];
  if (parsed.type === 'path') authored.closed = inspectEditableSvgPathData(parsed.pathData).closed;
  const materialized = { ...authored, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: actorId };
  // Image source dimensions are derived from the document's validated embedded asset
  // by the commit policy, which owns that document-dependent check.
  return (parsed.type === 'image' ? IllustrationObjectInputSchema : IllustrationObjectMutationInputSchema).parse(materialized) as IllustrationObject;
}
const IllustrationLayerIdsInputSchema = z.array(IdSchema).max(1_000_000).refine((ids) => new Set(ids).size === ids.length, { message: 'Illustration root layer IDs must be unique' });
const IllustrationLayersInputSchema = z.record(z.string(), IllustrationLayerInputSchema).superRefine((layers, context) => {
  for (const [id, layer] of Object.entries(layers)) if (layer.id !== id) context.addIssue({ code: 'custom', path: [id, 'id'], message: 'Illustration layer record keys must match entity IDs' });
});
const IllustrationObjectsInputSchema = z.record(z.string(), IllustrationObjectInputSchema).superRefine((objects, context) => {
  for (const [id, object] of Object.entries(objects)) if (object.id !== id) context.addIssue({ code: 'custom', path: [id, 'id'], message: 'Illustration object record keys must match entity IDs' });
});
const BitmapGlyphInputSchema = z.object({ width: FiniteNumberSchema.int().min(1).max(64), advance: FiniteNumberSchema.int().min(1).max(128), rows: z.array(z.string().regex(/^[.#]{1,64}$/)).min(1).max(64) }).strict().superRefine((glyph, context) => { glyph.rows.forEach((row, index) => { if (row.length !== glyph.width) context.addIssue({ code: 'custom', path: ['rows', index], message: 'Every bitmap glyph row must match its width' }); }); });
const BitmapFontInputSchema = z.object({ id: IdSchema, name: z.string().trim().min(1).max(200), lineHeight: FiniteNumberSchema.int().min(1).max(128), glyphs: z.record(z.string().min(1).max(4), BitmapGlyphInputSchema) }).strict();
const IllustrationGuideInputSchema = z.object({ id: IdSchema, orientation: z.enum(['horizontal', 'vertical']), position: FiniteNumberSchema.min(-1_000_000).max(1_000_000), color: z.string().regex(/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/), locked: z.boolean() }).strict();
const IllustrationGuidesInputSchema = z.array(IllustrationGuideInputSchema).max(1_024).superRefine((guides, context) => {
  const ids = new Set<string>();
  guides.forEach((guide, index) => { if (ids.has(guide.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: 'Guide IDs must be unique' }); ids.add(guide.id); });
});
const IllustrationSnapSettingsInputSchema = z.object({ artboard: z.boolean(), objects: z.boolean(), guides: z.boolean(), grid: z.boolean(), pixel: z.boolean(), gridSize: FiniteNumberSchema.min(1).max(4_096), tolerance: FiniteNumberSchema.min(0).max(128) }).strict();
const MAX_PIXEL_COORDINATE = 16_777_216;
export const MAX_COLLISION_POINT_COORDINATE = MAX_PIXEL_COORDINATE;
export const MAX_COLLISION_POINTS = 65_536;
export const MAX_TILESET_DRAWING_OFFSET = MAX_PIXEL_COORDINATE;
export const MAX_TILEMAP_LAYER_OFFSET = MAX_PIXEL_COORDINATE;
const MAX_PIXEL_DIMENSION = 8_192;
const PixelSpriteDependencyGuardInputSchema = z.object({
  spriteId: IdSchema,
  expectedRevision: FiniteNumberSchema.int().nonnegative(),
  width: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
  height: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
}).strict();
// Match the established Tiled importer ceilings; this boundary adds no new resource policy.
const MAX_TILESET_TILES = 1_048_576;
const MAX_TILESET_COLLISION_OBJECTS = 100_000;
const MAX_WANG_SETS = 1_024;
const CANONICAL_BASE64_PATTERN = /^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/;
const PropertyValueInputSchema = z.union([z.string(), FiniteNumberSchema, z.boolean()]);
const PropertiesRecordInputSchema = z.record(z.string(), PropertyValueInputSchema);
const PropertiesInputJsonSchema = z.toJSONSchema(PropertiesRecordInputSchema, { io: 'input' });
delete PropertiesInputJsonSchema.$schema;
// Zod records omit __proto__. Scalar metadata must retain that own key without invoking a prototype setter.
export const PropertiesInputSchema = z.unknown().superRefine((value, context) => {
  const parsed = PropertiesRecordInputSchema.safeParse(value);
  if (!parsed.success) { for (const issue of parsed.error.issues) context.addIssue({ code: 'custom', path: issue.path, message: issue.message }); return; }
  const source = value as Record<string, unknown>;
  if (Object.hasOwn(source, '__proto__')) {
    const reserved = PropertyValueInputSchema.safeParse(source.__proto__);
    if (!reserved.success) for (const issue of reserved.error.issues) context.addIssue({ code: 'custom', path: ['__proto__', ...issue.path], message: issue.message });
  }
}).transform((value) => Object.fromEntries(Object.entries(value as Record<string, string | number | boolean>))).meta(PropertiesInputJsonSchema);
const ChunkCoordinateInputSchema = FiniteNumberSchema.int().min(-MAX_PIXEL_COORDINATE).max(MAX_PIXEL_COORDINATE).refine((value) => value % 32 === 0, 'Chunk origins must align to the 32-pixel grid');

function canonicalBase64InputSchema(decodedByteLength: number): z.ZodString {
  return z.string().length(Math.ceil(decodedByteLength / 3) * 4).regex(CANONICAL_BASE64_PATTERN, 'Chunk data must use canonical base64');
}

function validateChunkKeys(chunks: Record<string, { x: number; y: number }>, context: z.RefinementCtx): void {
  for (const [key, chunk] of Object.entries(chunks)) {
    const expected = `${chunk.x / 32},${chunk.y / 32}`;
    if (key !== expected) context.addIssue({ code: 'custom', path: [key], message: `Chunk record key must be ${expected}` });
  }
}

function validateUniqueStringIds(entries: Array<{ id: string }>, context: z.RefinementCtx, message: string): void {
  const ids = new Set<string>();
  entries.forEach((entry, index) => {
    if (ids.has(entry.id)) context.addIssue({ code: 'custom', path: [index, 'id'], message });
    ids.add(entry.id);
  });
}

const FrameInputSchema = z.object({
  ...EntityBaseInputShape,
  durationMs: FiniteNumberSchema.int().min(1).max(60_000),
}).strict();
const PixelChunkInputSchema = z.object({
  x: ChunkCoordinateInputSchema,
  y: ChunkCoordinateInputSchema,
  width: z.literal(32),
  height: z.literal(32),
  data: canonicalBase64InputSchema(32 * 32),
}).strict();
const PixelChunksInputSchema = z.record(z.string(), PixelChunkInputSchema).superRefine(validateChunkKeys);
const TilemapChunkInputSchema = z.object({
  x: ChunkCoordinateInputSchema,
  y: ChunkCoordinateInputSchema,
  width: z.literal(32),
  height: z.literal(32),
  data: canonicalBase64InputSchema(32 * 32 * 4),
}).strict();
const TilemapChunksInputSchema = z.record(z.string(), TilemapChunkInputSchema).superRefine(validateChunkKeys);
export const CelInputSchema = z.object({
  ...EntityBaseInputShape,
  layerId: IdSchema,
  frameId: IdSchema,
  chunks: PixelChunksInputSchema,
  linkedToCelId: IdSchema.optional(),
}).strict();
export const PixelCelContentsInputSchema = z.array(z.object({ celId: IdSchema, chunks: PixelChunksInputSchema, linkedToCelId: IdSchema.optional() }).strict()).min(1).max(10_000).superRefine((cels, context) => {
  const ids = new Set<string>();
  cels.forEach((cel, index) => { if (ids.has(cel.celId)) context.addIssue({ code: 'custom', path: [index, 'celId'], message: 'Cel content IDs must be unique.' }); ids.add(cel.celId); });
});
const PaletteEntryInputSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  color: z.string().regex(/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/),
}).strict();
const PaletteInputSchema = z.array(PaletteEntryInputSchema).min(1).max(256).superRefine((palette, context) => {
  if (!palette[0]?.color.toLowerCase().endsWith('00') || palette[0].color.length !== 9) context.addIssue({ code: 'custom', path: [0, 'color'], message: 'Palette index 0 must be transparent RGBA' });
  validateUniqueStringIds(palette, context, 'Palette entry IDs must be unique');
});
const AnimationTagInputSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(200),
  fromFrameId: IdSchema,
  toFrameId: IdSchema,
  direction: z.enum(['forward', 'reverse', 'ping-pong']),
  color: z.string().regex(/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/),
}).strict();
const AnimationTagsInputSchema = z.array(AnimationTagInputSchema).max(10_000).superRefine((tags, context) => validateUniqueStringIds(tags, context, 'Animation tag IDs must be unique'));
const PixelStampInputSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(200),
  width: FiniteNumberSchema.int().min(1).max(8_192),
  height: FiniteNumberSchema.int().min(1).max(8_192),
  anchorX: FiniteNumberSchema.int().nonnegative(),
  anchorY: FiniteNumberSchema.int().nonnegative(),
  cells: z.array(z.object({ x: FiniteNumberSchema.int().nonnegative(), y: FiniteNumberSchema.int().nonnegative(), index: FiniteNumberSchema.int().min(0).max(255) }).strict()).min(1).max(65_536),
}).strict().superRefine((stamp, context) => {
  if (stamp.anchorX >= stamp.width || stamp.anchorY >= stamp.height) context.addIssue({ code: 'custom', path: ['anchorX'], message: 'Stamp anchor must fit inside its bounds' });
  const seen = new Set<string>();
  stamp.cells.forEach((cell, index) => {
    if (cell.x >= stamp.width || cell.y >= stamp.height) context.addIssue({ code: 'custom', path: ['cells', index], message: 'Stamp cell must fit inside its bounds' });
    const key = `${cell.x},${cell.y}`; if (seen.has(key)) context.addIssue({ code: 'custom', path: ['cells', index], message: 'Stamp cells may not overlap' }); seen.add(key);
  });
});
const PixelStampsInputSchema = z.array(PixelStampInputSchema).max(1_024).superRefine((stamps, context) => validateUniqueStringIds(stamps, context, 'Pixel stamp IDs must be unique'));
const PaletteCycleInputSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(200),
  fromIndex: FiniteNumberSchema.int().min(1).max(255),
  toIndex: FiniteNumberSchema.int().min(1).max(255),
  direction: z.enum(['forward', 'reverse']),
  stepMs: FiniteNumberSchema.int().min(16).max(60_000),
}).strict().refine((cycle) => cycle.toIndex >= cycle.fromIndex, { path: ['toIndex'], message: 'Cycle end index must be at or after its start' });
const PaletteCyclesInputSchema = z.array(PaletteCycleInputSchema).max(256).superRefine((cycles, context) => validateUniqueStringIds(cycles, context, 'Palette cycle IDs must be unique'));
const TileStampInputSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(200),
  width: FiniteNumberSchema.int().min(1).max(8_192),
  height: FiniteNumberSchema.int().min(1).max(8_192),
  anchorX: FiniteNumberSchema.int().nonnegative(),
  anchorY: FiniteNumberSchema.int().nonnegative(),
  cells: z.array(z.object({ x: FiniteNumberSchema.int().nonnegative(), y: FiniteNumberSchema.int().nonnegative(), gid: FiniteNumberSchema.int().min(0).max(0xffff_ffff) }).strict()).min(1).max(65_536),
}).strict().superRefine((stamp, context) => {
  if (stamp.anchorX >= stamp.width || stamp.anchorY >= stamp.height) context.addIssue({ code: 'custom', path: ['anchorX'], message: 'Stamp anchor must fit inside its bounds' });
  const seen = new Set<string>(); stamp.cells.forEach((cell, index) => { if (cell.x >= stamp.width || cell.y >= stamp.height) context.addIssue({ code: 'custom', path: ['cells', index], message: 'Stamp cell must fit inside its bounds' }); const key = cell.x + ',' + cell.y; if (seen.has(key)) context.addIssue({ code: 'custom', path: ['cells', index], message: 'Stamp cells may not overlap' }); seen.add(key); });
});
const TileStampsInputSchema = z.array(TileStampInputSchema).max(1_024).superRefine((stamps, context) => validateUniqueStringIds(stamps, context, 'Tile stamp IDs must be unique'));
const BitmapFontsInputSchema = z.array(BitmapFontInputSchema).min(1).max(64).superRefine((fonts, context) => validateUniqueStringIds(fonts, context, 'Bitmap font IDs must be unique'));
const LinkedAssetsInputSchema = z.array(LinkedAssetInputSchema).max(1_024).superRefine((links, context) => validateUniqueStringIds(links, context, 'Linked asset IDs must be unique'));
const PixelConversionDefaultsInputSchema = z.object({
  resample: z.literal('area'),
  paletteMetric: z.literal('oklab'),
  dithering: z.enum(['none', 'bayer-4x4', 'floyd-steinberg']),
  alphaThreshold: FiniteNumberSchema.min(0).max(1),
}).strict();

const OrderedEntityIdsInputSchema = z.array(IdSchema).superRefine((ids, context) => {
  const seen = new Set<string>(); ids.forEach((id, index) => { if (seen.has(id)) context.addIssue({ code: 'custom', path: [index], message: 'Ordered entity IDs must be unique' }); seen.add(id); });
});
const PixelLayerBaseInputShape = {
  ...EntityBaseInputShape,
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: FiniteNumberSchema.min(0).max(1),
  blendMode: BlendModeInputSchema,
  parentId: IdSchema.optional(),
};
const PixelLayerMetadataOffsetInputSchema = FiniteNumberSchema.int().min(-MAX_TILEMAP_LAYER_OFFSET).max(MAX_TILEMAP_LAYER_OFFSET);
const PixelLayerMetadataChangesShape = {
  name: EntityBaseInputShape.name.optional(), visible: z.boolean().optional(), locked: z.boolean().optional(),
  opacity: FiniteNumberSchema.min(0).max(1).optional(), blendMode: BlendModeInputSchema.optional(),
  offsetX: PixelLayerMetadataOffsetInputSchema.optional(), offsetY: PixelLayerMetadataOffsetInputSchema.optional(),
  parallaxX: FiniteNumberSchema.optional(), parallaxY: FiniteNumberSchema.optional(),
};
// At least one named field is required in both Zod admission and the served JSON schema.
export const PixelLayerMetadataChangesInputSchema = z.union([
  z.object({ ...PixelLayerMetadataChangesShape, name: EntityBaseInputShape.name }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, visible: z.boolean() }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, locked: z.boolean() }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, opacity: FiniteNumberSchema.min(0).max(1) }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, blendMode: BlendModeInputSchema }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, offsetX: PixelLayerMetadataOffsetInputSchema }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, offsetY: PixelLayerMetadataOffsetInputSchema }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, parallaxX: FiniteNumberSchema }).strict(),
  z.object({ ...PixelLayerMetadataChangesShape, parallaxY: FiniteNumberSchema }).strict(),
]);
export const PixelLayerInputSchema = z.discriminatedUnion('type', [
  z.object({ ...PixelLayerBaseInputShape, type: z.literal('pixel') }).strict(),
  z.object({ ...PixelLayerBaseInputShape, type: z.literal('group'), childIds: OrderedEntityIdsInputSchema }).strict(),
]);
const PixelLayersInputSchema = z.record(z.string(), PixelLayerInputSchema).superRefine((layers, context) => {
  for (const [id, layer] of Object.entries(layers)) if (id !== layer.id) context.addIssue({ code: 'custom', path: [id, 'id'], message: 'Pixel layer record keys must match entity IDs' });
});
const PixelFramesInputSchema = z.record(z.string(), FrameInputSchema).superRefine((frames, context) => {
  for (const [id, frame] of Object.entries(frames)) if (id !== frame.id) context.addIssue({ code: 'custom', path: [id, 'id'], message: 'Pixel frame record keys must match entity IDs' });
});
const PixelCelsInputSchema = z.record(z.string(), CelInputSchema).superRefine((cels, context) => {
  const exposures = new Set<string>();
  for (const [id, cel] of Object.entries(cels)) {
    if (id !== cel.id) context.addIssue({ code: 'custom', path: [id, 'id'], message: 'Pixel cel record keys must match entity IDs' });
    const exposure = `${cel.layerId}\0${cel.frameId}`;
    if (exposures.has(exposure)) context.addIssue({ code: 'custom', path: [id], message: 'Each pixel layer/frame exposure must have at most one cel' });
    exposures.add(exposure);
  }
});
const PixelPaletteOverridesInputSchema = z.record(z.string(), PaletteInputSchema);

const CollisionShapeInputSchema = z.object({
  id: IdSchema,
  type: z.enum(['rectangle', 'ellipse', 'polygon', 'polyline']),
  x: FiniteNumberSchema.min(-MAX_PIXEL_COORDINATE).max(MAX_PIXEL_COORDINATE),
  y: FiniteNumberSchema.min(-MAX_PIXEL_COORDINATE).max(MAX_PIXEL_COORDINATE),
  width: FiniteNumberSchema.nonnegative().max(MAX_PIXEL_COORDINATE).optional(),
  height: FiniteNumberSchema.nonnegative().max(MAX_PIXEL_COORDINATE).optional(),
  points: z.array(z.object({ x: FiniteNumberSchema.min(-MAX_COLLISION_POINT_COORDINATE).max(MAX_COLLISION_POINT_COORDINATE), y: FiniteNumberSchema.min(-MAX_COLLISION_POINT_COORDINATE).max(MAX_COLLISION_POINT_COORDINATE) }).strict()).max(MAX_COLLISION_POINTS).optional(),
  properties: PropertiesInputSchema,
}).strict().superRefine((object, context) => {
  if ((object.type === 'rectangle' || object.type === 'ellipse') && (object.width === undefined || object.height === undefined)) context.addIssue({ code: 'custom', message: 'Rectangle and ellipse map objects require width and height' });
  if ((object.type === 'polygon' || object.type === 'polyline') && (!object.points || object.points.length < 2)) context.addIssue({ code: 'custom', path: ['points'], message: 'Polygon and polyline map objects require at least two points' });
});
const CollisionShapesInputSchema = z.array(CollisionShapeInputSchema).max(100_000).superRefine((objects, context) => validateUniqueStringIds(objects, context, 'Map object IDs must be unique'));
const TileMapObjectInputSchema = z.object({
  id: IdSchema,
  type: z.literal('tile'),
  gid: FiniteNumberSchema.int().min(1).max(0xffff_ffff)
    .refine((value) => (value & 0x0fff_ffff) !== 0 && (value & 0x1000_0000) === 0, 'Tile objects require a nonzero orthogonal/isometric Tiled GID'),
  x: FiniteNumberSchema.min(-MAX_PIXEL_COORDINATE).max(MAX_PIXEL_COORDINATE),
  y: FiniteNumberSchema.min(-MAX_PIXEL_COORDINATE).max(MAX_PIXEL_COORDINATE),
  width: FiniteNumberSchema.min(1).max(MAX_PIXEL_COORDINATE),
  height: FiniteNumberSchema.min(1).max(MAX_PIXEL_COORDINATE),
  rotation: FiniteNumberSchema.min(-MAX_PIXEL_COORDINATE).max(MAX_PIXEL_COORDINATE),
  name: z.string().max(200),
  className: z.string().max(200),
  properties: PropertiesInputSchema,
}).strict();
export const MapObjectsInputSchema = z.array(z.union([CollisionShapeInputSchema, TileMapObjectInputSchema])).max(100_000)
  .superRefine((objects, context) => validateUniqueStringIds(objects, context, 'Map object IDs must be unique'));
const TileAnimationInputSchema = z.array(z.object({ tileId: FiniteNumberSchema.int().nonnegative(), durationMs: FiniteNumberSchema.int().min(1).max(Number.MAX_SAFE_INTEGER) }).strict());
export const AtlasTileAnimationInputSchema = TileAnimationInputSchema.max(MAX_TILESET_TILES, 'Tileset animation metadata exceeds the established one-million-frame limit');
const TileDefinitionInputSchema = z.object({
  id: FiniteNumberSchema.int().nonnegative(),
  sourceX: FiniteNumberSchema.nonnegative().max(MAX_PIXEL_COORDINATE),
  sourceY: FiniteNumberSchema.nonnegative().max(MAX_PIXEL_COORDINATE),
  imageAssetId: IdSchema.optional(),
  probability: FiniteNumberSchema.nonnegative(),
  animation: TileAnimationInputSchema,
  collisions: CollisionShapesInputSchema,
  properties: PropertiesInputSchema,
}).strict();
export const PixelTilesetTileMetadataChangesInputSchema = TileDefinitionInputSchema.pick({ probability: true, properties: true, collisions: true }).partial().strict()
  .refine(changes => Object.keys(changes).length > 0 && Object.values(changes).every(value => value !== undefined), 'Supply one or more defined tile metadata fields').meta({ minProperties: 1 });
const WangColorInputSchema = z.object({
  id: FiniteNumberSchema.int().min(1).max(255),
  name: z.string().trim().min(1).max(100),
  color: ColorInputSchema,
  tileId: FiniteNumberSchema.int().nonnegative(),
  probability: FiniteNumberSchema.nonnegative(),
}).strict();
const WangIdInputSchema = z.tuple([
  FiniteNumberSchema.int().min(0).max(255), FiniteNumberSchema.int().min(0).max(255),
  FiniteNumberSchema.int().min(0).max(255), FiniteNumberSchema.int().min(0).max(255),
  FiniteNumberSchema.int().min(0).max(255), FiniteNumberSchema.int().min(0).max(255),
  FiniteNumberSchema.int().min(0).max(255), FiniteNumberSchema.int().min(0).max(255),
]);
const WangTileInputSchema = z.object({ tileId: FiniteNumberSchema.int().nonnegative(), wangId: WangIdInputSchema }).strict();
const WangSetInputSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(100),
  type: z.enum(['edge', 'corner', 'mixed']),
  colors: z.array(WangColorInputSchema).max(255),
  tiles: z.array(WangTileInputSchema).max(MAX_TILESET_TILES),
}).strict().superRefine((set, context) => {
  const colors = new Set<number>();
  set.colors.forEach((color, index) => { if (colors.has(color.id)) context.addIssue({ code: 'custom', path: ['colors', index, 'id'], message: 'Wang color IDs must be unique' }); colors.add(color.id); });
  const tiles = new Set<number>();
  set.tiles.forEach((tile, index) => {
    if (tiles.has(tile.tileId)) context.addIssue({ code: 'custom', path: ['tiles', index, 'tileId'], message: 'Wang tile IDs must be unique' });
    tiles.add(tile.tileId);
    tile.wangId.forEach((colorId, slot) => { if (colorId > 0 && !colors.has(colorId)) context.addIssue({ code: 'custom', path: ['tiles', index, 'wangId', slot], message: `Wang tile references missing color ${colorId}` }); });
  });
});

export const AtlasWangSetsInputSchema = z.array(WangSetInputSchema).max(MAX_WANG_SETS);

const TilemapLayerBaseInputShape = {
  ...EntityBaseInputShape,
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: FiniteNumberSchema.min(0).max(1),
  parentId: IdSchema.optional(),
  offsetX: FiniteNumberSchema.int().min(-MAX_TILEMAP_LAYER_OFFSET).max(MAX_TILEMAP_LAYER_OFFSET).default(0),
  offsetY: FiniteNumberSchema.int().min(-MAX_TILEMAP_LAYER_OFFSET).max(MAX_TILEMAP_LAYER_OFFSET).default(0),
  parallaxX: FiniteNumberSchema,
  parallaxY: FiniteNumberSchema,
};
export const TilemapLayerInputSchema = z.discriminatedUnion('type', [
  z.object({ ...TilemapLayerBaseInputShape, type: z.literal('tile'), chunks: TilemapChunksInputSchema }).strict(),
  z.object({ ...TilemapLayerBaseInputShape, type: z.literal('object'), objects: MapObjectsInputSchema }).strict(),
  z.object({ ...TilemapLayerBaseInputShape, type: z.literal('group'), childIds: OrderedEntityIdsInputSchema }).strict(),
]);
const TilemapLayersInputSchema = z.record(z.string(), TilemapLayerInputSchema).superRefine((layers, context) => {
  for (const [id, layer] of Object.entries(layers)) if (id !== layer.id) context.addIssue({ code: 'custom', path: [id, 'id'], message: 'Tilemap layer record keys must match entity IDs' });
});

const PixelSpriteInputSchema = z.object({
  ...EntityBaseInputShape,
  type: z.literal('sprite'),
  width: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
  height: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
  layerIds: OrderedEntityIdsInputSchema.min(1),
  layers: PixelLayersInputSchema,
  frameIds: OrderedEntityIdsInputSchema.min(1),
  frames: PixelFramesInputSchema,
  cels: PixelCelsInputSchema,
  tags: AnimationTagsInputSchema,
  paletteOverrides: PixelPaletteOverridesInputSchema,
}).strict().superRefine((sprite, context) => {
  sprite.layerIds.forEach((id, index) => { if (!Object.hasOwn(sprite.layers, id)) context.addIssue({ code: 'custom', path: ['layerIds', index], message: `Sprite layer ${id} is missing` }); });
  sprite.frameIds.forEach((id, index) => { if (!Object.hasOwn(sprite.frames, id)) context.addIssue({ code: 'custom', path: ['frameIds', index], message: `Sprite frame ${id} is missing` }); });
  for (const [id, cel] of Object.entries(sprite.cels)) {
    if (!Object.hasOwn(sprite.layers, cel.layerId)) context.addIssue({ code: 'custom', path: ['cels', id, 'layerId'], message: `Cel ${id} references missing layer ${cel.layerId}` });
    if (!Object.hasOwn(sprite.frames, cel.frameId)) context.addIssue({ code: 'custom', path: ['cels', id, 'frameId'], message: `Cel ${id} references missing frame ${cel.frameId}` });
  }
  for (const frameId of Object.keys(sprite.paletteOverrides)) if (!Object.hasOwn(sprite.frames, frameId)) context.addIssue({ code: 'custom', path: ['paletteOverrides', frameId], message: `Palette override references missing frame ${frameId}` });
  for (const [index, tag] of sprite.tags.entries()) {
    const from = sprite.frameIds.indexOf(tag.fromFrameId); const to = sprite.frameIds.indexOf(tag.toFrameId);
    if (from < 0 || to < from) context.addIssue({ code: 'custom', path: ['tags', index], message: `Animation tag ${tag.id} has an invalid frame range` });
  }
});
export const PixelTilesetInputSchema = z.object({
  ...EntityBaseInputShape,
  type: z.literal('tileset'),
  firstGid: FiniteNumberSchema.int().min(1).max(0xffff_ffff),
  tileWidth: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
  tileHeight: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
  margin: FiniteNumberSchema.int().nonnegative().max(MAX_PIXEL_COORDINATE),
  spacing: FiniteNumberSchema.int().nonnegative().max(MAX_PIXEL_COORDINATE),
  tileOffset: z.object({
    x: FiniteNumberSchema.int().min(-MAX_TILESET_DRAWING_OFFSET).max(MAX_TILESET_DRAWING_OFFSET),
    y: FiniteNumberSchema.int().min(-MAX_TILESET_DRAWING_OFFSET).max(MAX_TILESET_DRAWING_OFFSET),
  }).strict().default({ x: 0, y: 0 }),
  objectAlignment: z.enum([
    'unspecified', 'topleft', 'top', 'topright', 'left', 'center', 'right', 'bottomleft', 'bottom', 'bottomright',
  ]).default('unspecified'),
  columns: FiniteNumberSchema.int().min(0).max(MAX_TILESET_TILES),
  rows: FiniteNumberSchema.int().min(0).max(MAX_TILESET_TILES),
  spriteAssetId: IdSchema.optional(),
  tiles: z.record(z.string(), TileDefinitionInputSchema),
  wangSets: AtlasWangSetsInputSchema,
  transformations: z.object({ hFlip: z.boolean(), vFlip: z.boolean(), rotate: z.boolean() }).strict(),
}).strict().superRefine((tileset, context) => {
  const tileDefinitions = Object.entries(tileset.tiles);
  const imageCollection = tileset.spriteAssetId === undefined;
  const tileCount = imageCollection ? tileDefinitions.length : tileset.columns * tileset.rows;
  if (imageCollection) {
    if (tileset.rows !== 0) context.addIssue({ code: 'custom', path: ['rows'], message: 'Image-collection tilesets require zero atlas rows' });
    if (tileset.margin !== 0 || tileset.spacing !== 0) context.addIssue({ code: 'custom', path: ['margin'], message: 'Image-collection tilesets cannot use atlas margin or spacing' });
    if (!tileDefinitions.length) context.addIssue({ code: 'custom', path: ['tiles'], message: 'Image-collection tilesets require at least one tile image' });
  } else {
    if (tileset.columns < 1 || tileset.rows < 1) context.addIssue({ code: 'custom', path: ['columns'], message: 'Atlas tilesets require positive columns and rows' });
    if (!Number.isSafeInteger(tileCount) || tileCount > MAX_TILESET_TILES) context.addIssue({ code: 'custom', path: ['columns'], message: 'Tileset slice exceeds the established one-million-tile limit' });
  }
  if (tileDefinitions.length > MAX_TILESET_TILES) context.addIssue({ code: 'custom', path: ['tiles'], message: 'Tileset metadata exceeds the established one-million-tile limit' });
  let animationFrames = 0; let collisionObjects = 0;
  for (const [key, tile] of tileDefinitions) {
    animationFrames += tile.animation.length; collisionObjects += tile.collisions.length;
    if (key !== String(tile.id)) context.addIssue({ code: 'custom', path: ['tiles', key, 'id'], message: 'Tile record keys must match tile IDs' });
    if (imageCollection) {
      if (tile.id >= MAX_TILESET_TILES) context.addIssue({ code: 'custom', path: ['tiles', key, 'id'], message: `Tile ${tile.id} exceeds the image-collection local-ID limit` });
      if (!tile.imageAssetId) context.addIssue({ code: 'custom', path: ['tiles', key, 'imageAssetId'], message: `Tile ${tile.id} is missing its image sprite` });
      tile.animation.forEach((frame, index) => { if (!tileset.tiles[String(frame.tileId)]?.imageAssetId) context.addIssue({ code: 'custom', path: ['tiles', key, 'animation', index, 'tileId'], message: `Animated tile ${frame.tileId} is missing from the image collection` }); });
    } else {
      if (tile.imageAssetId) context.addIssue({ code: 'custom', path: ['tiles', key, 'imageAssetId'], message: 'Atlas tiles cannot own per-tile image sprites' });
      if (tile.id >= tileCount) context.addIssue({ code: 'custom', path: ['tiles', key, 'id'], message: `Tile ${tile.id} falls outside the tileset slice` });
      tile.animation.forEach((frame, index) => { if (frame.tileId >= tileCount) context.addIssue({ code: 'custom', path: ['tiles', key, 'animation', index, 'tileId'], message: `Animated tile ${frame.tileId} falls outside the tileset slice` }); });
    }
  }
  if (animationFrames > MAX_TILESET_TILES) context.addIssue({ code: 'custom', path: ['tiles'], message: 'Tileset animation metadata exceeds the established one-million-frame limit' });
  if (collisionObjects > MAX_TILESET_COLLISION_OBJECTS) context.addIssue({ code: 'custom', path: ['tiles'], message: 'Tileset collision metadata exceeds the established 100,000-object limit' });
  const wangSetIds = new Set<string>(); let wangTiles = 0;
  tileset.wangSets.forEach((set, setIndex) => {
    if (wangSetIds.has(set.id)) context.addIssue({ code: 'custom', path: ['wangSets', setIndex, 'id'], message: 'Wang set IDs must be unique' });
    wangSetIds.add(set.id); wangTiles += set.tiles.length;
    set.colors.forEach((color, colorIndex) => {
      if (imageCollection ? !tileset.tiles[String(color.tileId)]?.imageAssetId : color.tileId >= tileCount) context.addIssue({ code: 'custom', path: ['wangSets', setIndex, 'colors', colorIndex, 'tileId'], message: imageCollection ? 'Wang color representative tile is missing from the image collection' : 'Wang color representative tile falls outside the tileset slice' });
    });
    set.tiles.forEach((tile, tileIndex) => {
      if (imageCollection ? !tileset.tiles[String(tile.tileId)]?.imageAssetId : tile.tileId >= tileCount) context.addIssue({ code: 'custom', path: ['wangSets', setIndex, 'tiles', tileIndex, 'tileId'], message: imageCollection ? 'Wang tile is missing from the image collection' : 'Wang tile falls outside the tileset slice' });
    });
  });
  if (wangTiles > MAX_TILESET_TILES) context.addIssue({ code: 'custom', path: ['wangSets'], message: 'Wang terrain metadata exceeds the established one-million-tile limit' });
});
const PixelTilemapInputSchema = z.object({
  ...EntityBaseInputShape,
  type: z.literal('tilemap'),
  orientation: z.enum(['orthogonal', 'isometric']),
  infinite: z.boolean(),
  width: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_COORDINATE),
  height: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_COORDINATE),
  tileWidth: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
  tileHeight: FiniteNumberSchema.int().min(1).max(MAX_PIXEL_DIMENSION),
  tilesetIds: OrderedEntityIdsInputSchema,
  layerIds: OrderedEntityIdsInputSchema.min(1),
  layers: TilemapLayersInputSchema,
  properties: PropertiesInputSchema,
}).strict().superRefine((tilemap, context) => {
  tilemap.layerIds.forEach((id, index) => { if (!tilemap.layers[id]) context.addIssue({ code: 'custom', path: ['layerIds', index], message: `Tilemap layer ${id} is missing` }); });
});
export const PixelTilemapModeInputSchema = z.object({ orientation: PixelTilemapInputSchema.shape.orientation, infinite: PixelTilemapInputSchema.shape.infinite }).strict();
export const PixelTilemapGeometryChangesInputSchema = z.object({
  width: PixelTilemapInputSchema.shape.width.optional(),
  height: PixelTilemapInputSchema.shape.height.optional(),
  tileWidth: PixelTilemapInputSchema.shape.tileWidth.optional(),
  tileHeight: PixelTilemapInputSchema.shape.tileHeight.optional(),
}).strict().refine((changes) => Object.keys(changes).length > 0 && Object.values(changes).every(value => value !== undefined), 'Supply one or more defined map geometry fields').meta({ minProperties: 1 });

const CanonicalPixelAssetInputSchema = z.discriminatedUnion('type', [PixelSpriteInputSchema, PixelTilesetInputSchema, PixelTilemapInputSchema]);
const PixelAssetInputSchema = CanonicalPixelAssetInputSchema.superRefine((asset, context) => {
  if (asset.type === 'sprite' || asset.type === 'tilemap') {
    const message = `Pixel ${asset.type} layer hierarchy contains a cycle.`;
    try { assertAcyclicGroupChildren(asset.layers, message); }
    catch { context.addIssue({ code: 'custom', path: ['layers'], message }); }
  }
  if (asset.type !== 'sprite') return;
  let missingTarget = false;
  for (const [id, cel] of Object.entries(asset.cels)) if (cel.linkedToCelId && !Object.hasOwn(asset.cels, cel.linkedToCelId)) {
    missingTarget = true;
    context.addIssue({ code: 'custom', path: ['cels', id, 'linkedToCelId'], message: `Cel ${id} references missing linked cel ${cel.linkedToCelId}` });
  }
  if (!missingTarget) {
    try { assertAcyclicReferences(asset.cels, (cel) => cel.linkedToCelId ? [cel.linkedToCelId] : [], 'Pixel sprite cel links contain a cycle.'); }
    catch { context.addIssue({ code: 'custom', path: ['cels'], message: 'Pixel sprite cel links contain a cycle.' }); }
  }
});
const PixelAssetRecordsInputSchema = z.record(z.string(), CanonicalPixelAssetInputSchema).superRefine((assets, context) => {
  for (const [id, asset] of Object.entries(assets)) if (id !== asset.id) context.addIssue({ code: 'custom', path: [id, 'id'], message: 'Pixel asset record keys must match entity IDs' });
});
const PersistedPixelAssetStateInputSchema = z.object({
  scope: z.enum(['standalone', 'project']),
  standaloneType: z.enum(['sprite', 'tilemap']).optional(),
  assetIds: OrderedEntityIdsInputSchema.min(1),
  pixelAssets: PixelAssetRecordsInputSchema,
  activeAssetId: IdSchema,
}).strict().superRefine((state, context) => {
  state.assetIds.forEach((id, index) => { if (!state.pixelAssets[id]) context.addIssue({ code: 'custom', path: ['assetIds', index], message: `Ordered pixel asset ${id} is missing` }); });
  for (const id of Object.keys(state.pixelAssets)) if (!state.assetIds.includes(id)) context.addIssue({ code: 'custom', path: ['pixelAssets', id], message: `Pixel asset ${id} is not ordered` });
  if (!state.pixelAssets[state.activeAssetId]) context.addIssue({ code: 'custom', path: ['activeAssetId'], message: 'The active pixel asset must exist' });
  for (const { tilesetId, tileId } of missingImageCollectionSources(state.pixelAssets as PixelDocument['pixelAssets'])) {
    context.addIssue({ code: 'custom', path: ['pixelAssets', tilesetId, 'tiles', tileId, 'imageAssetId'], message: `Image-collection tile ${tileId} is missing its source sprite` });
  }
});
const PersistedPixelLibrariesInputSchema = z.object({
  paletteCycles: PaletteCyclesInputSchema,
  stamps: PixelStampsInputSchema,
  tileStamps: TileStampsInputSchema,
  bitmapFonts: BitmapFontsInputSchema,
}).strict();

const TargetedOperationSchemas: Record<z.infer<typeof OperationKindSchema>, z.ZodType> = {
  'document.rename': z.object({ name: z.string().min(1).max(200) }).loose(),
  'illustration.artboard.replace': z.object({
    artboard: ArtboardInputSchema,
    expectedRevision: ExpectedRevisionSchema,
  }).loose(),
  'illustration.artboard.translate': z.object({
    kind: z.literal('illustration.artboard.translate'),
    artboard: ArtboardInputSchema,
    offsetX: FiniteNumberSchema.int().min(-8_192).max(8_192),
    offsetY: FiniteNumberSchema.int().min(-8_192).max(8_192),
    expectedRevision: ExpectedRevisionSchema,
  }).strict(),
  'asset.add': z.object({ asset: DocumentAssetInputSchema }).loose(),
  'asset.delete': z.object({ assetId: IdSchema }).loose(),
  'provenance.add': z.object({ provenance: ProvenanceInputSchema, index: z.number().int().nonnegative().optional() }).loose(),
  'provenance.delete': z.object({ provenanceId: IdSchema }).loose(),
  'illustration.layer.add': z.object({ kind: z.literal('illustration.layer.add'), layer: IllustrationLayerInputSchema, index: FiniteNumberSchema.int().nonnegative().max(1_000_000).optional() }).strict(),
  'illustration.layer.replace': z.object({ kind: z.literal('illustration.layer.replace'), layer: IllustrationLayerInputSchema, expectedRevision: ExpectedRevisionSchema }).strict(),
  'illustration.layer.move': z.object({ kind: z.literal('illustration.layer.move'), layerId: IdSchema, parentId: IdSchema.optional(), index: FiniteNumberSchema.int().nonnegative().max(1_000_000).optional(), expectedRevision: ExpectedRevisionSchema }).strict(),
  'illustration.layer.delete': z.object({ kind: z.literal('illustration.layer.delete'), layerId: IdSchema, expectedRevision: ExpectedRevisionSchema }).strict(),
  'illustration.object.add': z.object({ kind: z.literal('illustration.object.add'), object: IllustrationObjectAddInputSchema, index: FiniteNumberSchema.int().nonnegative().max(1_000_000).optional(), parentGroupId: IdSchema.optional(), groupIndex: FiniteNumberSchema.int().nonnegative().max(1_000_000).optional() }).strict().superRefine((operation, context) => {
    if (operation.groupIndex !== undefined && operation.parentGroupId === undefined) context.addIssue({ code: 'custom', path: ['groupIndex'], message: 'groupIndex requires parentGroupId' });
  }),
  'illustration.object.replace': z.object({ kind: z.literal('illustration.object.replace'), object: IllustrationObjectMutationInputSchema, expectedRevision: ExpectedRevisionSchema }).strict(),
  'illustration.object.move': z.object({
    kind: z.literal('illustration.object.move'),
    objectId: IdSchema,
    layerId: IdSchema,
    index: z.number().int().nonnegative().optional(),
    parentGroupId: IdSchema.optional(),
    groupIndex: z.number().int().nonnegative().optional(),
    expectedRevision: ExpectedRevisionSchema,
  }).strict().superRefine((operation, context) => {
    if (operation.groupIndex !== undefined && operation.parentGroupId === undefined) context.addIssue({ code: 'custom', path: ['groupIndex'], message: 'groupIndex requires parentGroupId' });
  }),
  'illustration.object.delete': z.object({ kind: z.literal('illustration.object.delete'), objectId: IdSchema, expectedRevision: ExpectedRevisionSchema }).strict(),
  'illustration.paint.stroke': z.object({
    layerId: IdSchema,
    stroke: RasterStrokeInputSchema,
    expectedRevision: ExpectedRevisionSchema,
  }).loose(),
  'illustration.brush-presets.replace': z.object({ kind: z.literal('illustration.brush-presets.replace'), presets: RasterBrushPresetsInputSchema }).strict(),
  'illustration.guides.replace': z.object({ kind: z.literal('illustration.guides.replace'), guides: IllustrationGuidesInputSchema, expectedRevision: ExpectedRevisionSchema }).strict(),
  'illustration.snap-settings.replace': z.object({ kind: z.literal('illustration.snap-settings.replace'), settings: IllustrationSnapSettingsInputSchema, expectedRevision: ExpectedRevisionSchema }).strict(),
  'illustration.animation.settings.replace': z.object({
    kind: z.literal('illustration.animation.settings.replace'),
    settings: z.object({
      durationMs: FiniteNumberSchema.int().min(1).max(600_000),
      framesPerSecond: FiniteNumberSchema.int().min(1).max(120),
      playback: z.enum(['once', 'loop', 'ping-pong']),
    }).strict(),
    expectedRevision: ExpectedRevisionSchema,
  }).strict(),
  'illustration.animation.keyframe.upsert': z.object({
    kind: z.literal('illustration.animation.keyframe.upsert'),
    keyframe: IllustrationKeyframeInputSchema,
    index: FiniteNumberSchema.int().nonnegative().max(10_000).optional(),
    expectedRevision: ExpectedRevisionSchema,
  }).strict(),
  'illustration.animation.keyframe.delete': z.object({
    kind: z.literal('illustration.animation.keyframe.delete'),
    keyframeId: IdSchema,
    expectedRevision: ExpectedRevisionSchema,
  }).strict(),
  'pixel.active-asset.set': z.object({ assetId: IdSchema }).loose(),
  'pixel.palette.replace': z.object({ palette: PaletteInputSchema }).loose(),
  'pixel.palette.reorder': z.object({ kind: z.literal('pixel.palette.reorder'), entryIds: z.array(IdSchema).min(1).max(256), expectedRevision: ExpectedRevisionSchema }).strict().superRefine(({ entryIds }, context) => { if (new Set(entryIds).size !== entryIds.length) context.addIssue({ code: 'custom', path: ['entryIds'], message: 'Palette reorder IDs must be unique' }); }),
  'pixel.stamps.replace': z.object({ stamps: PixelStampsInputSchema }).loose(),
  'pixel.tile-stamps.replace': z.object({ stamps: TileStampsInputSchema }).loose(),
  'pixel.bitmap-fonts.replace': z.object({ fonts: BitmapFontsInputSchema }).loose(),
  'pixel.palette-cycles.replace': z.object({ cycles: PaletteCyclesInputSchema }).loose(),
  'pixel.conversion.replace': z.object({
    conversionDefaults: PixelConversionDefaultsInputSchema,
  }).loose(),
  'pixel.links.replace': z.object({ kind: z.literal('pixel.links.replace'), linkedAssets: LinkedAssetsInputSchema, expectedRevision: ExpectedRevisionSchema }).strict(),
  'pixel.frame.add': z.object({
    spriteId: IdSchema,
    frame: FrameInputSchema,
    cels: z.array(CelInputSchema).max(10_000),
    paletteOverride: PaletteInputSchema.optional(),
    index: z.number().int().nonnegative().optional(),
    expectedRevision: ExpectedRevisionSchema,
  }).loose(),
  'pixel.frame.replace': z.object({ spriteId: IdSchema, frame: FrameInputSchema, expectedRevision: ExpectedRevisionSchema }).loose(),
  'pixel.frame.move': z.object({ kind: z.literal('pixel.frame.move'), spriteId: IdSchema, frameId: IdSchema, direction: z.enum(['left', 'right']), expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.frame.palette.replace': z.object({ kind: z.literal('pixel.frame.palette.replace'), spriteId: IdSchema, frameId: IdSchema, paletteOverride: PaletteInputSchema.optional(), expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.animation.tag.replace': z.object({ kind: z.literal('pixel.animation.tag.replace'), spriteId: IdSchema, tagId: IdSchema, tag: AnimationTagInputSchema.optional(), index: z.number().int().min(0).max(9_999).optional(), expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.layer.metadata.replace': z.object({ kind: z.literal('pixel.layer.metadata.replace'), assetId: IdSchema, layerId: IdSchema, changes: PixelLayerMetadataChangesInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.layer.move': z.object({ kind: z.literal('pixel.layer.move'), assetId: IdSchema, layerId: IdSchema, parentId: IdSchema.optional(), index: z.number().int().nonnegative().optional(), expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.layer.add': z.object({ kind: z.literal('pixel.layer.add'), assetId: IdSchema, layer: z.union([PixelLayerInputSchema, TilemapLayerInputSchema]), cels: z.array(CelInputSchema).max(10_000), index: z.number().int().nonnegative().optional(), expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.layer.delete': z.object({ kind: z.literal('pixel.layer.delete'), assetId: IdSchema, layerId: IdSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.tilemap.objects.replace': z.object({ kind: z.literal('pixel.tilemap.objects.replace'), mapId: IdSchema, layerId: IdSchema, objects: MapObjectsInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.tilemap.properties.replace': z.object({ kind: z.literal('pixel.tilemap.properties.replace'), mapId: IdSchema, properties: PropertiesInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.tilemap.geometry.replace': z.object({ kind: z.literal('pixel.tilemap.geometry.replace'), mapId: IdSchema, changes: PixelTilemapGeometryChangesInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.tilemap.mode.replace': z.object({ kind: z.literal('pixel.tilemap.mode.replace'), mapId: IdSchema, mode: PixelTilemapModeInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.tileset.animation.replace': z.object({ kind: z.literal('pixel.tileset.animation.replace'), tilesetId: IdSchema, tileId: FiniteNumberSchema.int().nonnegative(), animation: AtlasTileAnimationInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.tileset.tile.metadata.replace': z.object({ kind: z.literal('pixel.tileset.tile.metadata.replace'), tilesetId: IdSchema, tileId: FiniteNumberSchema.int().nonnegative(), changes: PixelTilesetTileMetadataChangesInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.tileset.wang.replace': z.object({ kind: z.literal('pixel.tileset.wang.replace'), tilesetId: IdSchema, wangSets: AtlasWangSetsInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.cels.content.replace': z.object({ kind: z.literal('pixel.cels.content.replace'), spriteId: IdSchema, cels: PixelCelContentsInputSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
  'pixel.frames.timing.replace': z.object({
    kind: z.literal('pixel.frames.timing.replace'),
    spriteId: IdSchema,
    frames: z.array(z.object({ frameId: IdSchema, durationMs: FiniteNumberSchema.int().min(1).max(60_000) }).strict()).min(1).max(10_000),
    expectedRevision: ExpectedRevisionSchema,
  }).strict().superRefine(({ frames }, context) => {
    if (new Set(frames.map((frame) => frame.frameId)).size !== frames.length) context.addIssue({ code: 'custom', path: ['frames'], message: 'Frame timing IDs must be unique' });
  }),
  'pixel.frame.delete': z.object({ spriteId: IdSchema, frameId: IdSchema, expectedRevision: ExpectedRevisionSchema }).loose(),
  'pixel.asset.add': z.object({ asset: PixelAssetInputSchema, index: z.number().int().nonnegative().optional() }).loose(),
  'pixel.asset.replace': z.object({
    asset: PixelAssetInputSchema,
    expectedRevision: ExpectedRevisionSchema,
    expectedSpriteDependencies: z.array(PixelSpriteDependencyGuardInputSchema).min(1).max(1_024).optional(),
  }).loose().superRefine(({ expectedSpriteDependencies }, context) => {
    const ids = new Set<string>();
    expectedSpriteDependencies?.forEach(({ spriteId }, index) => {
      if (ids.has(spriteId)) context.addIssue({ code: 'custom', path: ['expectedSpriteDependencies', index, 'spriteId'], message: 'Expected sprite dependencies must be unique' });
      ids.add(spriteId);
    });
  }),
  'pixel.asset.delete': z.object({ assetId: IdSchema, expectedRevision: ExpectedRevisionSchema }).loose(),
  'pixel.cel.set': z.object({
    spriteId: IdSchema,
    celId: IdSchema,
    changes: z.array(PixelChangeSchema).max(1_000_000),
    expectedRevision: ExpectedRevisionSchema,
  }).loose(),
  'pixel.cel.region': z.object({
    spriteId: IdSchema,
    celId: IdSchema,
    runs: z.array(PixelIndexRunSchema).min(1).max(65_536),
    expectedRevision: ExpectedRevisionSchema,
    conversion: z.object({
      sourceAssetId: IdSchema,
      resample: z.literal('area'),
      paletteMetric: z.literal('oklab'),
      dithering: z.enum(['none', 'bayer-4x4', 'floyd-steinberg']),
      alphaThreshold: FiniteNumberSchema.min(0).max(1),
      width: FiniteNumberSchema.int().positive().max(8_192),
      height: FiniteNumberSchema.int().positive().max(8_192),
    }).strict().optional(),
  }).loose().superRefine(({ runs }, context) => validateRuns(runs, context)),
  'pixel.tilemap.set': z.object({
    mapId: IdSchema,
    layerId: IdSchema,
    changes: z.array(TileChangeSchema).max(1_000_000),
    expectedRevision: ExpectedRevisionSchema,
  }).loose(),
  'pixel.tilemap.region': z.object({
    mapId: IdSchema,
    layerId: IdSchema,
    runs: z.array(TileGidRunSchema).min(1).max(65_536),
    expectedRevision: ExpectedRevisionSchema,
  }).loose().superRefine(({ runs }, context) => validateRuns(runs, context)),
};

export const ActorSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['human', 'agent', 'system']),
  name: z.string().min(1).max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6,8}$/),
  client: z.object({
    model: z.string().trim().min(1).max(200).optional(),
    reasoningEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']).optional(),
    taskId: z.string().trim().min(1).max(200).optional(),
  }).strict().optional(),
});

const ActivityEntryInputSchema = z.object({
  id: IdSchema,
  transactionId: IdSchema,
  actor: ActorSchema,
  label: z.string().min(1).max(200),
  timestamp: z.string().min(1),
  status: z.enum(['committed', 'partial', 'undone', 'failed', 'cancelled']),
  operationCount: FiniteNumberSchema.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  details: z.string().optional(),
}).strict();

export const CANVAS_OPERATION_KINDS = Object.freeze([...OperationKindSchema.options]);

/** Describe the same payload validator used by canonical transaction admission. */
export function canvasOperationInputJsonSchema(kind: (typeof CANVAS_OPERATION_KINDS)[number]) {
  const schema = z.toJSONSchema(TargetedOperationSchemas[kind], { io: 'input' });
  return {
    ...schema,
    properties: { ...schema.properties, kind: { type: 'string' as const, const: kind } },
    required: [...new Set(['kind', ...(schema.required ?? [])])],
  };
}

export const CanvasOperationSchema = z
  .object({
    kind: OperationKindSchema,
  })
  .loose()
  .superRefine((value, context) => {
    const validator = TargetedOperationSchemas[value.kind];
    const result = validator.safeParse(value);
    if (!result.success) for (const issue of result.error.issues) context.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  })
  .transform((value) => (value.kind === 'illustration.object.add' || value.kind === 'illustration.object.replace'
    || value.kind === 'pixel.asset.add' || value.kind === 'pixel.asset.replace'
    ? TargetedOperationSchemas[value.kind].parse(value)
    : value) as CanvasOperation);

export const CanvasTransactionSchema = z
  .object({
    id: z.string().min(1),
    clientOperationId: z.string().min(1).max(200),
    documentId: z.string().min(1),
    expectedDocumentRevision: ExpectedRevisionSchema,
    actor: ActorSchema,
    label: z.string().min(1).max(200),
    createdAt: z.string(),
    operations: z.array(CanvasOperationSchema).max(256),
    playback: z
      .object({
        mode: z.enum(['animated', 'instant']),
        speed: z.number().min(0.25).max(4),
      })
      .optional(),
  })
  .transform((value) => value as CanvasTransaction);

export const PersistedDocumentSchema = z
  .object({
    schemaVersion: z.literal(2),
    id: z.string().min(1),
    revision: z.number().int().nonnegative(),
    name: z.string().min(1),
    kind: z.enum(['illustration', 'pixel']),
    createdAt: z.string(),
    updatedAt: z.string(),
    dirty: z.boolean(),
    assets: z.record(z.string(), z.unknown()),
    activity: z.array(ActivityEntryInputSchema),
    provenance: z.array(ProvenanceInputSchema),
  })
  .loose()
  .superRefine((value, context) => {
    const activityIds = new Set<string>();
    for (const [index, entry] of value.activity.entries()) {
      if (activityIds.has(entry.id)) context.addIssue({ code: 'custom', path: ['activity', index, 'id'], message: `Duplicate activity ID: ${entry.id}` });
      activityIds.add(entry.id);
    }
    const provenanceIds = new Set<string>();
    for (const [index, entry] of value.provenance.entries()) {
      if (provenanceIds.has(entry.id)) context.addIssue({ code: 'custom', path: ['provenance', index, 'id'], message: `Duplicate provenance ID: ${entry.id}` });
      provenanceIds.add(entry.id);
    }
  })
  .transform((value) => value as unknown as AIDrawDocument);

function assertAcyclicGroupChildren(entries: Record<string, any>, cycleError: string): void {
  assertAcyclicReferences(entries, (entry) => entry?.type === 'group' && Array.isArray(entry.childIds) ? entry.childIds.filter((id: unknown): id is string => typeof id === 'string') : [], cycleError);
}

/**
 * Pixel recovery deliberately normalizes older or incomplete records first.
 * This second boundary proves that the value returned to canonical consumers
 * is nevertheless exact, bounded, and safe for recursive render/export code.
 */
export function validateNormalizedPixelDocument(document: PixelDocument): PixelDocument {
  const palette = PaletteInputSchema.safeParse(document.palette);
  if (!palette.success) throw new Error('Invalid persisted pixel palette metadata.');

  const libraries = PersistedPixelLibrariesInputSchema.safeParse({
    paletteCycles: document.paletteCycles,
    stamps: document.stamps,
    tileStamps: document.tileStamps,
    bitmapFonts: document.bitmapFonts,
  });
  if (!libraries.success || libraries.data.paletteCycles.some((cycle) => cycle.toIndex >= palette.data.length)) throw new Error('Invalid persisted pixel library metadata.');

  const assets = PersistedPixelAssetStateInputSchema.safeParse({
    scope: document.scope,
    standaloneType: document.standaloneType,
    assetIds: document.assetIds,
    pixelAssets: document.pixelAssets,
    activeAssetId: document.activeAssetId,
  });
  if (!assets.success) throw new Error('Invalid persisted pixel asset metadata.');
  try {
    assertPixelDocumentPaletteReferences(palette.data, libraries.data.stamps, assets.data.pixelAssets as PixelDocument['pixelAssets']);
  } catch {
    throw new Error('Invalid persisted pixel palette references.');
  }

  const links = LinkedAssetsInputSchema.safeParse(document.linkedAssets);
  if (!links.success) throw new Error('Invalid persisted pixel link metadata.');
  const conversion = PixelConversionDefaultsInputSchema.safeParse(document.conversionDefaults);
  if (!conversion.success) throw new Error('Invalid persisted pixel conversion metadata.');

  document.palette = palette.data;
  document.paletteCycles = libraries.data.paletteCycles;
  document.stamps = libraries.data.stamps;
  document.tileStamps = libraries.data.tileStamps;
  document.bitmapFonts = libraries.data.bitmapFonts;
  document.assetIds = assets.data.assetIds;
  document.pixelAssets = assets.data.pixelAssets as PixelDocument['pixelAssets'];
  document.activeAssetId = assets.data.activeAssetId;
  document.linkedAssets = links.data;
  document.conversionDefaults = conversion.data;
  for (const asset of Object.values(document.pixelAssets)) {
    if (asset.type === 'sprite') assertAcyclicGroupChildren(asset.layers, 'Pixel sprite layer hierarchy contains a cycle.');
    else if (asset.type === 'tilemap') assertAcyclicGroupChildren(asset.layers, 'Pixel tilemap layer hierarchy contains a cycle.');
  }
  return document;
}

export function validateDocument(value: unknown): AIDrawDocument {
  const parsed = PersistedDocumentSchema.safeParse(value);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'activity')) throw new Error('Invalid persisted document activity metadata.');
    if (parsed.error.issues.some((issue) => issue.path[0] === 'provenance')) throw new Error('Invalid persisted document provenance metadata.');
    throw parsed.error;
  }
  const document = parsed.data;
  if (document.kind === 'illustration') {
    if (!Array.isArray(document.brushPresets)) document.brushPresets = [];
    if (!Array.isArray(document.guides)) document.guides = [];
    document.snapSettings ??= { artboard: true, objects: true, guides: true, grid: false, pixel: false, gridSize: 16, tolerance: 8 };
    document.animation ??= { durationMs: 2_000, framesPerSecond: 12, playback: 'loop', keyframeIds: [], keyframes: {} };
    const artboard = ArtboardInputSchema.safeParse(document.artboard);
    if (!artboard.success) throw new Error('Invalid persisted illustration artboard metadata.');
    const layerIds = IllustrationLayerIdsInputSchema.safeParse(document.layerIds);
    if (!layerIds.success) throw new Error('Invalid persisted illustration layer ordering.');
    const layers = IllustrationLayersInputSchema.safeParse(document.layers);
    if (!layers.success) throw new Error('Invalid persisted illustration layer metadata.');
    const objects = IllustrationObjectsInputSchema.safeParse(document.objects);
    if (!objects.success) throw new Error('Invalid persisted illustration object metadata.');
    const brushPresets = RasterBrushPresetsInputSchema.safeParse(document.brushPresets);
    if (!brushPresets.success) throw new Error('Invalid persisted illustration brush preset metadata.');
    const guides = IllustrationGuidesInputSchema.safeParse(document.guides);
    if (!guides.success) throw new Error('Invalid persisted illustration guide metadata.');
    const snapSettings = IllustrationSnapSettingsInputSchema.safeParse(document.snapSettings);
    if (!snapSettings.success) throw new Error('Invalid persisted illustration snap settings.');
    const animation = IllustrationAnimationInputSchema.safeParse(document.animation);
    if (!animation.success) throw new Error(`Invalid illustration animation: ${animation.error.issues.map((issue) => issue.message).join('; ')}`);
    document.artboard = artboard.data;
    document.layerIds = layerIds.data;
    document.layers = layers.data;
    document.objects = objects.data;
    document.brushPresets = brushPresets.data;
    document.guides = guides.data;
    document.snapSettings = snapSettings.data;
    document.animation = animation.data;
    assertAcyclicGroupChildren(document.layers, 'Illustration layer hierarchy contains a cycle.');
    assertAcyclicGroupChildren(document.objects, 'Illustration object hierarchy contains a cycle.');
  } else if (!Array.isArray(document.assetIds) || typeof document.pixelAssets !== 'object') {
    throw new Error('Invalid pixel document structure');
  } else {
    for (const asset of Object.values(document.pixelAssets)) {
      if (asset?.type === 'sprite' && asset.layers && typeof asset.layers === 'object' && !Array.isArray(asset.layers)) {
        assertAcyclicGroupChildren(asset.layers, 'Pixel sprite layer hierarchy contains a cycle.');
      } else if (asset?.type === 'tilemap' && asset.layers && typeof asset.layers === 'object' && !Array.isArray(asset.layers)) {
        assertAcyclicGroupChildren(asset.layers, 'Pixel tilemap layer hierarchy contains a cycle.');
      }
    }
  }
  return document;
}
