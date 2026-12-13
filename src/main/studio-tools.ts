import { z } from 'zod';
import { AgentTools } from './agent-tools';
import type { ToolAnnotations, CallToolResult } from '@modelcontextprotocol/server';
import { CanvasOperationSchema, createIllustrationDocument, createId, type AIDrawDocument, type Actor, type AsyncJob } from '@aidraw/core';
import type { DocumentService } from './document-service';
import { starterGids } from '../common/starter-tiles';
import { describeEdit, previewRequest, type PreviewMode } from './studio-feedback';
import { MAX_OBSERVATION_PIXELS, type CaptureObservation } from './capture-observation';
import { AIDRAW_HELP_TOPICS, aidrawHelp } from './mcp-guide';
import { operationPreconditions } from './mcp-operation-guide';
import { previewInput, spriteInput, mapInput, paintInput, drawInput, planSprite, planMap, planPaint, planDraw } from './studio-art';

export const STUDIO_INSTRUCTIONS = 'Make editable game art. sprite_create and map_create accept text rows, colors and optional animation or tiles. For icons use draw with newDocument and shapes. For existing art use canvas_observe, then paint_rows, draw or canvas_apply. aidraw_help searches all operations and gives exact schemas. No join required. Use explicit documentId and revision. Keep the returned ID for document_export and save-as. File access requires approval or trust. Check outcome before continuing. Use target for a new stroke. After a lost reply use canvas_observe with your clientOperationId.';

type Data = Record<string, unknown>;
type Invoke = (input: Data, revision?: number) => Promise<Data>;
type ToolConfig<T extends z.ZodObject> = {
  title: string; description: string; inputSchema: T; outputSchema?: z.ZodObject; annotations: ToolAnnotations;
};
const pageSize = 12000;
const offset = z.number().int().min(0).optional().describe('Next character offset for a large JSON result.');
const taskWords: Record<string, string> = {
  sprite_create: 'new sprite pixel art animation frame loop character',
  map_create: 'new map tile tileset atlas level starter grass water sand rock',
  paint_rows: 'edit repaint clear pixel sprite tiles map cells starter',
  draw: 'new draw icon illustration vector shape path text rectangle ellipse',
  canvas_observe: 'view preview inspect screenshot png image compare layer',
  asset_import: 'open import palette sprite sheet slice aseprite tiled',
  document_manage: 'new save open list activate close documents',
  history_manage: 'rollback undo redo restore checkpoint history merge',
  document_export: 'save export render png svg gif apng tiled pdf psd jpeg webp sprite sheet',
  session_manage: 'human session occupancy presence',
  job_manage: 'approval status wait cancel batch job',
};
const descriptions: Record<string, string> = {
  document_manage: 'List, create, activate, open, save or close artwork. Use new + kind=illustration for icons. save-as needs documentId and path.',
  session_manage: 'Optional agent identity, presence and human activity. No join needed to work.',
  history_manage: 'Undo or redo your edits, replay a transaction, create or restore checkpoints and merge assets.',
  canvas_observe: 'Inspect layers, objects, animation, tiles, palette and revisions with a PNG. Use detail=full for original records or entityId to retrieve one.',
  asset_import: 'Import artwork, slice a sprite sheet, load a palette or relink a project asset. Supply an absolute path.',
  document_export: 'Export PNG, SVG, PDF, PSD, WebP, JPEG, GIF, APNG, sprite sheet or Tiled. Supply format, documentId and absolute path.',
  job_manage: 'Inspect, wait for or cancel your own jobs. Start or resume a durable batch.',
};

function summary(doc: AIDrawDocument) {
  const info = { documentId: doc.id, name: doc.name, revision: doc.revision, kind: doc.kind };
  const brief = (item: { id: string; name: string; revision: number; type: string; locked?: boolean; visible?: boolean }) => {
    const { id, name, revision, type, locked, visible } = item;
    return { id, name, type, revision, locked, visible };
  };
  if (doc.kind === 'illustration') return {
    ...info, artboard: doc.artboard, layers: Object.values(doc.layers).map(brief),
    objects: Object.values(doc.objects).map(item => ({ ...brief(item), layerId: item.layerId })),
  };
  return { ...info, activeAssetId: doc.activeAssetId, palette: doc.palette.map(entry => entry.color),
    assets: doc.assetIds.map(id => {
      const asset = doc.pixelAssets[id];
      if (asset.type === 'tileset') return { ...brief(asset), firstGid: asset.firstGid, columns: asset.columns, rows: asset.rows,
        tileWidth: asset.tileWidth, tileHeight: asset.tileHeight, spriteAssetId: asset.spriteAssetId, terrain: asset.wangSets.map(s => s.name) };
      const shared = { ...brief(asset), width: asset.width, height: asset.height, layers: Object.values(asset.layers).map(brief) };
      if (asset.type === 'tilemap') return { ...shared, orientation: asset.orientation, infinite: asset.infinite, tilesetIds: asset.tilesetIds,
        tileWidth: asset.tileWidth, tileHeight: asset.tileHeight };
      return { ...shared, tags: asset.tags, frames: asset.frameIds.map(frameId => {
        const { id, name, durationMs, revision } = asset.frames[frameId];
        return { id, name, durationMs, revision };
      }), cels: Object.values(asset.cels).map(({ id, frameId, layerId, revision, linkedToCelId }) => ({ id, frameId, layerId, revision, linkedToCelId })) };
    }) };
}

function entity(doc: AIDrawDocument, id: string) {
  if (doc.kind === 'illustration') return Object.values(doc.objects).find(o => o.id === id) ?? Object.values(doc.layers).find(l => l.id === id);
  for (const asset of Object.values(doc.pixelAssets)) {
    if (asset.id === id) return asset;
    if (asset.type !== 'tileset' && Object.hasOwn(asset.layers, id)) return asset.layers[id];
    if (asset.type === 'sprite') {
      if (Object.hasOwn(asset.frames, id)) return asset.frames[id];
      if (Object.hasOwn(asset.cels, id)) return asset.cels[id];
    }
  }
}

function result(value: Data, images: string[] = [], start = 0): CallToolResult {
  const error = !!value.error || value.closed === false || ['failed','cancelled','conflict','busy','locked','denied'].includes(String(value.status)) || value.replaying === false;
  const json = JSON.stringify(value);
  const end = start + pageSize;
  const text = start || json.length > pageSize
    ? JSON.stringify({ documentId: value.documentId, revision: value.revision, status: value.status, clientOperationId: value.clientOperationId,
      outcome: value.outcome, receipt: value.receipt, currentRevision: value.currentRevision, affected: value.affected,
      target: value.target, next: value.next, jobId: value.jobId, transactionId: value.transactionId, gids: value.gids, offset: start, total: json.length,
      part: json.slice(start, end), nextOffset: end < json.length ? end : undefined,
      hint: 'For reads, repeat with nextOffset as offset. For writes, inspect with canvas_observe instead of repeating.' })
    : json;
  return { ...(error ? { isError: true } : {}), content: [{ type: 'text', text },
    ...images.map(data => ({ type: 'image' as const, data, mimeType: 'image/png' }))] };
}

function failure(error: unknown) {
  const message = error instanceof z.ZodError
    ? error.issues.slice(0, 4).map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join(' · ')
    : error instanceof Error ? error.message : 'Invalid tool input.';
  return result({ error: 'request_failed', message: message.slice(0, 900), guidance: 'Check aidraw_help for the operation or observe the document before editing.' });
}

function takeImage(image: unknown, images: string[]) {
  if (!image || typeof image !== 'object' || !('data' in image) || typeof image.data !== 'string') return image;
  const { data, ...meta } = image;
  if (data.length > 900000) return { error: 'preview_too_large', guidance: 'Request a smaller region with canvas_observe.' };
  images.push(data);
  return meta;
}

const compactApply = z.strictObject({
  preview: previewInput,
  documentId: z.string().min(1), revision: z.number().int().nonnegative().optional(),
  clientOperationId: z.string().min(1).max(200).optional().describe('Supply a stable ID to deduplicate exact retries.'),
  label: z.string().min(1).max(200).optional(),
  operations: z.array(z.looseObject({ kind: z.string() })).min(1).max(256).describe('Use aidraw_help({operation}) for exact fields and revision requirements.'),
  playback: z.strictObject({ mode: z.enum(['instant','animated']), speed: z.number().min(0.25).max(4).optional() }).optional(),
  batch: z.strictObject({ jobId: z.string(), resumeToken: z.string(), sequence: z.number().int() }).optional(),
});

// Both surfaces share the exact validators, authenticated actor and mutation scheduler.
// Only the compact surface changes discovery, result presentation and task shortcuts.
export function studioRegistry(server: AgentTools, studio: boolean, documents: DocumentService, actor: Actor,
  capture: CaptureObservation, kinds: string[], schemaFor: (kind: string) => unknown) {
  const calls = new Map<string, Invoke>();
  const invoke = (name: string, input: Data, revision?: number) => calls.get(name)!(input, revision);

  function inspect(id: string, guidance: string, clientOperationId?: string) {
    return { tool: 'canvas_observe', arguments: { documentId: id, clientOperationId, includePng: false }, guidance };
  }

  async function preview(value: Data, id: string, mode: PreviewMode, options: { creation?: boolean; starter?: boolean } = {}) {
    const key = typeof value.clientOperationId === 'string' ? value.clientOperationId : undefined;
    const receipt = key && documents.getEditReceipt(id, key);
    const committed = value.status === 'committed' || value.status === 'duplicate';
    if (!committed) {
      // The document may already have advanced before a persistence or transport failure.
      if (receipt) return result({ ...value, documentId: id, outcome: 'unknown', receipt,
        next: inspect(id, 'A matching operation already exists. Inspect the document before making any further edit.', key) });
      return result({ ...value, documentId: id, outcome: value.status === 'unknown' ? 'unknown' : 'not_applied' });
    }
    const transactionId = typeof value.transactionId === 'string' ? value.transactionId : undefined;
    const revision = typeof value.revision === 'number' ? value.revision : undefined;
    const partial = receipt && receipt.transactionId === transactionId && receipt.outcome === 'partial';
    const feedback: Data = { ...value, documentId: id, outcome: partial ? 'partial' : 'committed' };
    const incarnation = documents.getDocumentIncarnation(id);
    function finishPreview(images: string[] = []) {
      // An artist can keep painting while the image worker runs. The images still
      // represent the pinned edit, but its target must no longer be offered as current.
      const currentRevision = documents.getDocumentRevision(id);
      if (currentRevision !== revision || documents.getDocumentIncarnation(id) !== incarnation) {
        delete feedback.target;
        feedback.currentRevision = currentRevision;
        feedback.next = inspect(id, 'The document changed during rendering. Observe it before continuing.', key);
      }
      return result(feedback, images);
    }
    // Feedback is ancillary. Once a write is acknowledged no renderer or summary error may turn it into a failed edit.
    try {
      const pair = mode === 'compare' && transactionId ? documents.getLastComparison(id, transactionId) : undefined;
      const doc = pair?.after ?? documents.getDocument(id);
      feedback.currentRevision = doc?.revision;
      if (!doc || revision !== doc.revision || !transactionId) {
        feedback.next = inspect(id, 'This edit is no longer the current revision. Observe the current artwork before continuing.', key);
        if (mode !== 'none') feedback.png = { error: 'revision_unavailable' };
        return result(feedback);
      }
      const change = documents.getChanges(id, revision - 1).find(entry => entry.transaction.id === transactionId);
      if (!change) {
        feedback.next = inspect(id, 'Read the current document before continuing.', key);
        return result(feedback);
      }
      const ops = change.transaction.operations;
      const starterSet = options.starter && ops.length === 4 && ops[1].kind === 'pixel.asset.add'
        && ops[1].asset.type === 'tileset' && ops[3].kind === 'pixel.tilemap.region' ? ops[1].asset : undefined;
      if (starterSet) feedback.gids = starterGids(starterSet.firstGid, starterSet.columns);
      const details = describeEdit(doc, starterSet ? ops.slice(-1) : ops, !!options.creation);
      Object.assign(feedback, details);
      if (partial) {
        delete feedback.target;
        feedback.next = inspect(id, 'Playback stopped after a partial commit. Check what was painted and submit only the remaining work under a new ID.', key);
      } else if (details.target) {
        feedback.next = { tool: doc.kind === 'pixel' ? 'paint_rows' : 'draw', arguments: details.target,
          requires: doc.kind === 'pixel' ? ['rows', 'legend'] : ['shapes'],
          guidance: doc.kind === 'pixel' ? 'Add x, y, rows and legend for the next stroke. Use a fresh operation ID.' : 'Add shapes for the next edit. Use a fresh operation ID.' };
      } else {
        feedback.next = inspect(id, 'Read the changed document before editing another target.');
      }
      const brief = summary(doc);
      feedback.document = JSON.stringify(brief).length < 7000 ? brief : {
        documentId: id, kind: doc.kind, revision, truncated: true, guidance: 'Read individual records with canvas_observe and entityId.',
      };
      if (mode === 'none') return result(feedback);
      const request = previewRequest(doc, details, !!options.creation);
      if (!request) return result({ ...feedback, png: { error: 'outside_preview', guidance: 'Inspect the map data with canvas_observe.' } });
      const images: string[] = [];
      if (mode === 'compare') {
        if (!pair) return result({ ...feedback, comparison: { available: false, error: 'comparison_unavailable' } });
        const limit = Math.floor(MAX_OBSERVATION_PIXELS / 2);
        const before = takeImage(await capture(pair.before, request, limit), images);
        const after = takeImage(await capture(pair.after, request, limit), images);
        const available = images.length === 2;
        feedback.comparison = { available, beforeRevision: pair.before.revision, afterRevision: revision, before, after };
        return finishPreview(available ? images : []);
      }
      feedback.png = takeImage(await capture(doc, request), images);
      return finishPreview(images);
    } catch {
      const failed = { available: false, error: 'preview_unavailable', guidance: 'The edit committed. Request a smaller canvas_observe region.' };
      if (mode !== 'none') feedback[mode === 'compare' ? 'comparison' : 'png'] = failed;
      feedback.next ??= inspect(id, 'Read the committed edit before continuing.', key);
      return finishPreview();
    }
  }

  async function apply(input: Data, options: { creation?: boolean; starter?: boolean; gids?: Record<string, number> } = {}) {
    const { revision, preview: mode, ...request } = compactApply.parse(input);
    if (request.batch && !request.clientOperationId) return result({ error: 'batch_requires_clientOperationId' });
    const clientOperationId = request.clientOperationId ?? createId('edit');
    let response: Data;
    try {
      response = await invoke('canvas_apply', { ...request, clientOperationId, label: request.label ?? request.operations[0].kind.slice(0, 200),
        playback: request.playback ?? { mode: 'instant', speed: 1 } }, revision);
    } catch (error) {
      if (error instanceof z.ZodError) return failure(error);
      response = { status: 'unknown', error: 'unconfirmed_write',
        next: inspect(request.documentId, 'Inspect this operation before retrying. An absent receipt cannot prove that no edit was made.', clientOperationId) };
    }
    return preview({ ...response, clientOperationId, gids: response.status === 'committed' ? options.gids : undefined },
      request.documentId, mode, options);
  }

  async function dispatch(name: string, args: Data) {
    const { offset, detail, entityId, clientOperationId, preview: mode, ...input } = args;
    const id = typeof input.documentId === 'string' ? input.documentId : documents.getActiveDocumentId();
    const start = Number(offset ?? 0);
    if (start && name !== 'canvas_observe' && !['list', 'inspect', 'checkpoint-list'].includes(String(input.action))) {
      return result({ error: 'offset_requires_read', guidance: 'Do not repeat a write. Inspect the document instead.' });
    }
    if (clientOperationId && (!input.documentId || input.checkpointId)) {
      return result({ error: 'receipt_requires_current_document', guidance: 'Use an explicit documentId without a checkpoint.' });
    }
    const receipt = id && typeof clientOperationId === 'string' ? documents.getEditReceipt(id, clientOperationId) ?? { outcome: 'unknown',
      guidance: 'No retained receipt. Inspect current state and history before writing. Do not automatically replay.' } : undefined;
    const data = await invoke(name, input);
    if (data.error) return result(data);
    if (name === 'canvas_observe') {
      const images: string[] = [];
      const doc = data.document as AIDrawDocument | undefined;
      if (entityId && !doc) return result({ error: 'entity_requires_snapshot', guidance: 'Omit fragment and sinceRevision when requesting an entity.' });
      if (doc && entityId) {
        const record = entity(doc, String(entityId));
        if (!record) return result({ error: 'entity_not_found', documentId: doc.id });
        data.document = record;
      } else if (doc && detail !== 'full') data.document = summary(doc);
      if (data.png) data.png = takeImage(data.png, images);
      const pair = data.comparison as Data | undefined;
      if (pair?.available) {
        pair.before = takeImage(pair.before, images);
        pair.after = takeImage(pair.after, images);
      }
      return result({ documentId: id, receipt, ...data }, start ? [] : images, start);
    }
    if (name === 'document_manage' && data.activeDocument) return result(summary(data.activeDocument as AIDrawDocument));
    if (name === 'document_manage' && Array.isArray(data.documents)) {
      data.documents = data.documents.map(({ id, name, kind, revision, dirty }) => ({ id, name, kind, revision, dirty }));
    }
    if (name === 'history_manage' && id && data.status === 'committed') return preview(data, id, previewInput.parse(mode));
    if (data.status === 'queued' && typeof data.jobId === 'string') {
      const job = await invoke('job_manage', { action: 'wait', jobId: data.jobId, timeoutMs: 5000 });
      return result({ jobId: data.jobId, ...job, ...completedFiles(documents.getJob(data.jobId)) });
    }
    if (name === 'job_manage' && typeof data.id === 'string') Object.assign(data, completedFiles(documents.getJob(data.id)));
    return result(data, [], start);
  }

  function completedFiles(job?: AsyncJob) {
    if (!job || job.actor.id !== actor.id || job.status !== 'completed' || job.kind === 'batch') return {};
    const output = (job.result as { output?: { opened?: string[]; imported?: string[]; warnings?: unknown[] } } | undefined)?.output;
    return { documentIds: output?.opened ?? output?.imported, warningCount: output?.warnings?.length };
  }

  function add<T extends z.ZodObject>(name: string, description: string, inputSchema: T, annotations: ToolAnnotations,
    handler: (input: z.output<T>) => Promise<CallToolResult>) {
    server.registerTool(name, { description, inputSchema: inputSchema as z.ZodObject, annotations }, async input => {
      try { return await handler(input as z.output<T>); }
      catch (error) { return failure(error); }
    });
  }

  function register<T extends z.ZodObject>(name: string, config: ToolConfig<T>,
    handler: (input: z.output<T>, revision?: number) => Promise<{ content: { type: 'text'; text: string }[]; structuredContent: Data }>) {
    if (!studio) {
      server.registerTool(name, config as ToolConfig<z.ZodObject>, async input => handler(input as z.output<T>));
      return;
    }
    calls.set(name, async (input, revision) => (await handler(config.inputSchema.parse(input), revision)).structuredContent);
    if (name === 'aidraw_help' || name === 'canvas_apply') return;
    const schema = name === 'canvas_observe' ? z.strictObject({ ...config.inputSchema.shape,
      clientOperationId: z.string().min(1).max(200).optional().describe('Look up a prior edit on an explicit documentId. Absence is inconclusive.'),
      includePng: z.boolean().default(true), detail: z.enum(['summary', 'full']).default('summary'), entityId: z.string().optional(), offset,
    }) : name === 'history_manage' ? z.strictObject({ ...config.inputSchema.shape, preview: previewInput, offset })
      : ['document_manage', 'job_manage', 'session_manage'].includes(name)
      ? z.strictObject({ ...config.inputSchema.shape, offset }) : config.inputSchema;
    add(name, descriptions[name], schema, config.annotations, input => dispatch(name, input));
  }

  function finish() {
    if (!studio) return;
    const edit = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
    const create = { ...edit, destructiveHint: false };
    add('aidraw_help', 'Find operations by keyword (terrain, palette, mask, frame, path, layer, etc.), or supply an exact operation for its input schema.',
      z.strictObject({ query: z.string().trim().min(1).max(120).optional(), operation: z.string().max(200).optional(),
        topic: z.enum(AIDRAW_HELP_TOPICS).optional(), offset }), { readOnlyHint: true, openWorldHint: false }, async input => {
        if (input.operation) {
          if (!kinds.includes(input.operation)) return result({ error: 'unknown_operation', guidance: 'Search by query instead.' });
          return result({ kind: input.operation, preconditions: operationPreconditions(input.operation), inputSchema: schemaFor(input.operation) }, [], input.offset);
        }
        if (input.query || input.topic === 'operations') {
          const words = input.query?.toLowerCase().split(/[.\s_-]+/).filter(Boolean)
            .map(word => word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word) ?? [];
          const tools = words.length ? Object.entries(taskWords)
            .filter(([, description]) => words.every(word => description.includes(word))).map(([name]) => name) : undefined;
          const operationKinds = kinds.filter(kind => words.every(word => kind.includes(word) ||
            operationPreconditions(kind).slice(3).some(rule => rule.toLowerCase().includes(word))));
          return result({ tools, operationKinds, next: 'Use a matching tool directly, or pass one operation to aidraw_help and submit it in canvas_apply.operations.' }, [], input.offset);
        }
        if (input.topic && input.topic !== 'quickstart') {
          const topic = aidrawHelp(input.topic);
          return result({ ...topic, invariants: [STUDIO_INSTRUCTIONS, ...topic.invariants.slice(1)] }, [], input.offset);
        }
        return result({ summary: STUDIO_INSTRUCTIONS, examples: [
          { tool: 'sprite_create', arguments: { name: 'Spark', colors: { x: '#f48a35' }, rows: ['.x.', 'xxx', '.x.'] } },
          { tool: 'map_create', arguments: { name: 'Meadow', rows: ['GGW', 'GSW'] } },
          { tool: 'draw', arguments: { newDocument: { name: 'Coin', width: 48, height: 48 }, shapes: [{ type: 'ellipse', x: 4, y: 4, width: 40, height: 40, fill: '#ffbf44' }] } },
          { tool: 'aidraw_help', arguments: { query: 'terrain' } },
        ] });
      });
    add('canvas_apply', 'Apply up to 256 operations in one undoable edit. Covers animation, cels, palettes, tilesets, terrain, collisions, masks, paths and every advanced edit.', compactApply, edit, input => apply(input));
    const createArt = async (plan: ReturnType<typeof planSprite> | ReturnType<typeof planMap> |
      { doc: ReturnType<typeof createIllustrationDocument>; operations: ReturnType<typeof planDraw> }, preview: PreviewMode) => {
      const { doc, operations } = plan;
      // Illustration adds receive IDs, revisions and attribution in the public operation planner.
      if (doc.kind === 'pixel') for (const operation of operations) CanvasOperationSchema.parse(operation);
      if (Buffer.byteLength(JSON.stringify(operations)) > 1800000) throw new Error('Use a smaller canvas or fewer frames.');
      documents.addAgentDocument(doc);
      const initialVersion = documents.getDocumentCloseVersion(doc.id);
      let response: CallToolResult;
      try {
        response = await apply({ documentId: doc.id, label: 'Create ' + doc.name, operations, revision: 0, preview },
          { creation: true, gids: 'gids' in plan ? plan.gids : undefined });
      } catch (error) {
        response = failure(error);
      }
      if (!response.isError) return response;
      // Only discard the exact untouched placeholder. Keep any intervening edits or checkpoints.
      if (initialVersion && initialVersion === documents.getDocumentCloseVersion(doc.id) && !documents.getHumanOccupancy(doc.id).locks.length) {
        await documents.close(doc.id);
        return response;
      }
      return result({ error: 'creation_incomplete', documentId: doc.id, guidance: 'Inspect the document before retrying.' });
    };
    add('sprite_create', 'Create an editable indexed sprite or tagged animation in one call from text rows and a color legend. Dot means transparent.', spriteInput, create, input => createArt(planSprite(input, actor.id), input.preview));
    add('map_create', 'Create an editable map from text rows with starter or custom tiles.', mapInput, create, input => createArt(planMap(input, actor.id), input.preview));
    add('paint_rows', 'Paint a sprite or map. Reuse target and add rows and legend. Defaults to first layer and frame.', paintInput, edit, async input => {
      const doc = documents.getDocument(input.documentId);
      if (!doc) return result({ error: 'document_not_open' });
      const duplicate = input.clientOperationId && documents.getCommittedOperationResult(doc.id, input.clientOperationId);
      if (duplicate) return preview({ ...duplicate, clientOperationId: input.clientOperationId }, doc.id, input.preview,
        { starter: input.legend === 'starter' });
      const { operations, gids } = planPaint(doc, input, actor.id);
      return apply({ documentId: doc.id, clientOperationId: input.clientOperationId, revision: input.revision,
        label: 'Paint rows', operations, preview: input.preview }, { starter: !!gids, gids });
    });
    add('draw', 'Draw editable icons, paths, rectangles, ellipses or text. Provide newDocument to create or documentId + revision to edit. Shapes need width and height, paths need SVG path data.', drawInput, edit, async input => {
      if (input.newDocument) {
        if (input.documentId || input.revision !== undefined || input.layerId || input.clientOperationId) {
          throw new Error('Use newDocument alone to create artwork. To edit, supply documentId and revision instead.');
        }
        const { name, ...artboard } = input.newDocument;
        const doc = createIllustrationDocument(name);
        Object.assign(doc.artboard, artboard);
        return createArt({ doc, operations: planDraw(doc, input) }, input.preview);
      }
      if (!input.documentId || input.revision === undefined) throw new Error('Supply newDocument or an existing documentId and revision.');
      const doc = documents.getDocument(input.documentId);
      if (!doc) return result({ error: 'document_not_open' });
      return apply({ documentId: doc.id, clientOperationId: input.clientOperationId, revision: input.revision, label: 'Draw objects', preview: input.preview, operations: planDraw(doc, input) });
    });
  }
  return { register, finish };
}
