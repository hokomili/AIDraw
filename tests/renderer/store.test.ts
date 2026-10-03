import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTransaction as reduceTransaction, CanvasOperationSchema, CanvasTransactionSchema, HUMAN_ACTOR, IDENTITY_TRANSFORM, createIllustrationDocument, createPixelDocument, createPixelTilemap, nowIso, type AIDrawDocument, type CanvasOperation, type ShapeObject } from '@aidraw/core';
import type { AIDrawDesktopAPI, ApplyTransactionResponse, EditorBootstrapSnapshot, WorkspaceEvent, WorkspaceSnapshot } from '../../src/common/contracts';
import { DEFAULT_ONION_SKIN_PREFERENCES, type OnionSkinPreferences } from '../../src/common/onion-skin';
import { DEFAULT_ORDERED_DITHER_PREFERENCES, type OrderedDitherPreferences } from '../../src/common/ordered-dither-preferences';
import { DEFAULT_SPRITE_SYMMETRY_PREFERENCES, type SpriteSymmetryPreferences } from '../../src/common/sprite-symmetry';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, type WorkspaceLayoutPreferences } from '../../src/common/workspace-layout';
import { assignShortcut, defaultShortcutPreferences, type ShortcutPreferences } from '../../src/common/shortcut-preferences';
import { reconcileWorkspaceSnapshot, useEditorStore } from '../../src/renderer/store';

function snapshot(workspaceRevision: number, document: AIDrawDocument): WorkspaceSnapshot {
  return {
    workspaceRevision,
    documents: [{ id: document.id, name: document.name, kind: document.kind, dirty: document.dirty, revision: document.revision, filePath: document.filePath }],
    activeDocumentId: document.id,
    activeDocument: document,
    jobs: [],
    mcp: { running: true, sessions: [] },
    canUndo: false,
    canRedo: false,
    agentHistories: [],
    checkpoints: [],
  };
}

function bootstrapSnapshot(
  workspaceRevision: number,
  document: AIDrawDocument,
  onionSkinPreferences: OnionSkinPreferences = { ...DEFAULT_ONION_SKIN_PREFERENCES },
  symmetryPreferences: SpriteSymmetryPreferences = { mode: DEFAULT_SPRITE_SYMMETRY_PREFERENCES.mode, bindings: [] },
  orderedDitherPreferences: OrderedDitherPreferences = { current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current }, presets: [], activePresetId: null },
  workspaceLayoutPreferences: WorkspaceLayoutPreferences = { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES },
  shortcutPreferences: ShortcutPreferences = defaultShortcutPreferences(),
): EditorBootstrapSnapshot {
  return { ...snapshot(workspaceRevision, document), onionSkinPreferences, orderedDitherPreferences, symmetryPreferences, workspaceLayoutPreferences, shortcutPreferences };
}

const transientState = (current: WorkspaceSnapshot) => ({
  snapshot: current,
  selectedTool: 'bezier' as const,
  brushSize: 12,
  zoom: 2,
  selectedEntityId: 'old-object',
  selectedEntityIds: ['old-object'],
  canvasViewport: { x: 1, y: 2, width: 3, height: 4 },
  canvasAnimation: { illustrationTimeMs: 500, playing: true, onionSkin: false, direction: 'forward' as const },
  revealRequest: { id: 'old-reveal', documentId: current.activeDocumentId!, objectId: 'old-object' },
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
});

describe('renderer workspace ordering and document isolation', () => {
  it.each([
    { name: 'L'.repeat(200), prefix: 'Hide ', suffix: '' },
    { name: '🎨'.repeat(100), prefix: 'Link ', suffix: ' cel' },
    { name: '🎨'.repeat(100), prefix: 'Update: ', suffix: '' },
    { name: 'L'.repeat(200), prefix: '', suffix: '' },
    { name: 'Body', prefix: 'Hide ', suffix: '' },
  ])('admits generated labels while preserving the full authored name ($prefix)', async ({ name, prefix, suffix }) => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId];
    if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    const layer = sprite.layers[sprite.layerIds[0]]; layer.name = name;
    const next = structuredClone(sprite); next.layers[layer.id].visible = false;
    const label = prefix + name + suffix; let receivedLabel = ''; let resultDocument: AIDrawDocument | undefined;
    const applyTransaction = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (input) => {
      const transaction = CanvasTransactionSchema.parse(input); receivedLabel = transaction.label;
      resultDocument = reduceTransaction(document, transaction).document;
      return { status: 'committed', revision: resultDocument.revision, transactionId: transaction.id };
    });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } });
    useEditorStore.setState({ snapshot: snapshot(1, document), toast: undefined });
    await expect(useEditorStore.getState().apply(label, [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: sprite.revision }], document.id, document.revision)).resolves.toBe(true);
    expect(receivedLabel.length).toBeLessThanOrEqual(200); expect(Buffer.from(receivedLabel).toString('utf8')).toBe(receivedLabel);
    if (label.length <= 200) expect(receivedLabel).toBe(label); else expect(receivedLabel.endsWith('…')).toBe(true);
    if (resultDocument?.kind !== 'pixel') throw new Error('Expected committed pixel document');
    const result = resultDocument.pixelAssets[sprite.id]; if (result.type !== 'sprite') throw new Error('Expected sprite');
    expect(result.layers[layer.id]).toMatchObject({ name, visible: false }); expect(layer.visible).toBe(true);
  });

  it('contains failed bootstrap and exposes a recoverable loading error', async () => {
    const bootstrap = vi.fn().mockRejectedValue(new Error('Connection lost'));
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { bootstrap, onEvent: vi.fn(() => vi.fn()) } } });
    useEditorStore.setState({ snapshot: undefined, loading: true });
    await expect(useEditorStore.getState().initialize()).resolves.toBeUndefined();
    expect(useEditorStore.getState().loading).toBe(false); expect(useEditorStore.getState()).toMatchObject({ initializationError: expect.stringContaining('could not load') });
    expect(bootstrap).toHaveBeenCalledOnce();
  });

  it('admits one bootstrap while initialization is pending', async () => {
    const document = createPixelDocument('sprite'); let resolve!: (value: EditorBootstrapSnapshot) => void;
    const pending = new Promise<EditorBootstrapSnapshot>((done) => { resolve = done; }); const bootstrap = vi.fn(() => pending); const onEvent = vi.fn(() => vi.fn());
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { bootstrap, onEvent } } }); useEditorStore.setState({ snapshot: undefined, loading: true });
    const first = useEditorStore.getState().initialize(); const second = useEditorStore.getState().initialize();
    resolve(bootstrapSnapshot(1, document)); await Promise.all([first, second]); expect(bootstrap).toHaveBeenCalledOnce(); expect(onEvent).toHaveBeenCalledOnce();
  });

  it('contains synchronous subscription failure without attempting bootstrap', async () => {
    const bootstrap = vi.fn(); Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { bootstrap, onEvent: () => { throw new Error('Preload unavailable'); } } } });
    useEditorStore.setState({ snapshot: undefined, loading: true }); await expect(useEditorStore.getState().initialize()).resolves.toBeUndefined();
    expect(useEditorStore.getState().loading).toBe(false); expect(bootstrap).not.toHaveBeenCalled();
  });

  it('retries explicitly, retires the previous subscription, and hydrates preferences without losing a newer event', async () => {
    const old = createIllustrationDocument('Loaded'); const newer = createPixelDocument('sprite', 'Already received');
    const callbacks: Array<(event: WorkspaceEvent) => void> = []; const stop = vi.fn(); let resolve!: (value: EditorBootstrapSnapshot) => void;
    const bootstrap = vi.fn().mockRejectedValueOnce(new Error('Lost reply')).mockImplementationOnce(() => new Promise<EditorBootstrapSnapshot>((done) => { resolve = done; }));
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { bootstrap, onEvent: (callback: (event: WorkspaceEvent) => void) => { callbacks.push(callback); return stop; } } } });
    useEditorStore.setState({ snapshot: undefined, loading: true, reportPulse: 0 });
    await useEditorStore.getState().initialize(); callbacks[0]({ type: 'workspace', snapshot: snapshot(3, newer) });
    expect(useEditorStore.getState().initializationError).toBeTruthy();
    const retry = useEditorStore.getState().initialize(); expect(useEditorStore.getState().initializationError).toBeUndefined(); expect(useEditorStore.getState().loading).toBe(true); expect(stop).toHaveBeenCalledOnce();
    callbacks[0]({ type: 'workspace', snapshot: snapshot(99, old) }); expect(useEditorStore.getState().snapshot?.activeDocumentId).toBe(newer.id);
    const durable = { ...DEFAULT_ONION_SKIN_PREFERENCES, enabled: false, previousFrames: 4 }; resolve(bootstrapSnapshot(2, old, durable)); await retry;
    expect(bootstrap).toHaveBeenCalledTimes(2); expect(useEditorStore.getState().snapshot?.activeDocumentId).toBe(newer.id); expect(useEditorStore.getState().onionSkinPreferences).toEqual(durable); expect(useEditorStore.getState().loading).toBe(false);
  });

  it.each(['missing', 'mismatched', 'invalid-revision'] as const)('keeps malformed %s bootstrap recoverable', async (kind) => {
    const document = createPixelDocument('sprite'); const value = bootstrapSnapshot(1, document);
    if (kind === 'missing') { value.activeDocument = undefined; value.activeDocumentId = undefined; }
    else if (kind === 'mismatched') value.activeDocumentId = 'wrong';
    else value.workspaceRevision = -1;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { bootstrap: async () => value, onEvent: () => vi.fn() } } });
    useEditorStore.setState({ snapshot: undefined, loading: true }); await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().loading).toBe(false); expect(useEditorStore.getState().initializationError).toBeTruthy(); expect(useEditorStore.getState().snapshot).toBeUndefined();
  });

  it('retains successful, cancelled and warning file-command results without fabricating workspace state', async () => {
    const document = createPixelDocument('sprite'); const initial = snapshot(1, document);
    const saveDocument = vi.fn().mockResolvedValueOnce({ saved: true, filePath: 'drawing.aidraw' }).mockResolvedValueOnce({ saved: false });
    const saveDocumentAs = vi.fn().mockResolvedValueOnce({ saved: true, filePath: 'copy.aidraw' });
    const openDocuments = vi.fn().mockResolvedValueOnce({ opened: ['one'], warnings: [] }).mockResolvedValueOnce({ opened: ['one'], warnings: ['Recovered image warning'] }).mockResolvedValueOnce({ opened: [], warnings: [] });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { saveDocument, saveDocumentAs, openDocuments }, setTimeout: vi.fn() } });
    useEditorStore.setState({ snapshot: initial, toast: undefined });
    await useEditorStore.getState().save(); expect(saveDocument).toHaveBeenCalledWith(document.id); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'success', message: 'Saved drawing.aidraw' });
    useEditorStore.setState({ toast: undefined }); await useEditorStore.getState().save(); expect(useEditorStore.getState().toast).toBeUndefined();
    await useEditorStore.getState().save(true); expect(saveDocumentAs).toHaveBeenCalledExactlyOnceWith(document.id); expect(useEditorStore.getState().toast?.message).toBe('Saved copy.aidraw');
    await useEditorStore.getState().open(); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'success', message: 'Opened 1 document.' });
    await useEditorStore.getState().open(); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: 'Recovered image warning' });
    useEditorStore.setState({ toast: undefined }); await useEditorStore.getState().open(); expect(useEditorStore.getState().toast).toBeUndefined(); expect(useEditorStore.getState().snapshot).toBe(initial);
  });

  it('retains ordered activation responses and accepts an explicit retry after failure', async () => {
    const old = createIllustrationDocument('Old tab'); const current = createPixelDocument('sprite', 'Current tab');
    const activateDocument = vi.fn().mockRejectedValueOnce(new Error('Lost reply')).mockResolvedValueOnce(snapshot(3, old)).mockResolvedValueOnce(snapshot(5, old));
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { activateDocument }, setTimeout: vi.fn() } });
    useEditorStore.setState({ snapshot: snapshot(4, current), toast: undefined });
    await useEditorStore.getState().activate(old.id); expect(activateDocument).toHaveBeenCalledOnce(); expect(useEditorStore.getState().snapshot?.activeDocumentId).toBe(current.id);
    await useEditorStore.getState().activate(old.id); expect(useEditorStore.getState().snapshot?.activeDocumentId).toBe(current.id);
    await useEditorStore.getState().activate(old.id); expect(useEditorStore.getState().snapshot?.activeDocumentId).toBe(old.id); expect(activateDocument).toHaveBeenCalledTimes(3);
  });

  it.each(['activate', 'save', 'save-as', 'open'] as const)('contains a %s failure and preserves an already received workspace event', async (action) => {
    const document = createPixelDocument('sprite', 'Before'); const newer = createIllustrationDocument('Delivered workspace');
    const call = vi.fn(async () => { useEditorStore.getState().setSnapshot(snapshot(2, newer)); throw new Error('Reply lost'); });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { activateDocument: call, saveDocument: call, saveDocumentAs: call, openDocuments: call }, setTimeout: vi.fn() } });
    useEditorStore.setState({ snapshot: snapshot(1, document), toast: undefined });
    const pending = action === 'activate' ? useEditorStore.getState().activate(newer.id) : action === 'open' ? useEditorStore.getState().open() : useEditorStore.getState().save(action === 'save-as');
    await expect(pending).resolves.toBeUndefined(); expect(call).toHaveBeenCalledOnce(); expect(useEditorStore.getState().snapshot?.activeDocumentId).toBe(newer.id);
    expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not be confirmed') });
  });

  it('preserves a delivered canonical snapshot when the edit reply is lost, without rollback or automatic retry', async () => {
    const document = createPixelDocument('sprite', 'Before'); let committed = 0;
    const applyTransaction = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (transaction) => {
      const result = reduceTransaction(document, transaction); committed += 1;
      useEditorStore.getState().setSnapshot(snapshot(2, result.document)); throw new Error('Reply lost after commit');
    });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } });
    useEditorStore.setState({ snapshot: snapshot(1, document), toast: undefined });
    await expect(useEditorStore.getState().apply('Rename', [{ kind: 'document.rename', name: 'After' }], document.id, document.revision)).resolves.toBe(false);
    expect(committed).toBe(1); expect(applyTransaction).toHaveBeenCalledOnce(); expect(useEditorStore.getState().snapshot?.activeDocument).toMatchObject({ name: 'After', revision: document.revision + 1 });
    expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not be confirmed') });
  });

  it('retains confirmed response semantics and permits an explicit request after a transport failure', async () => {
    const document = createPixelDocument('sprite'); const applyTransaction = vi.fn<AIDrawDesktopAPI['applyTransaction']>().mockRejectedValueOnce(new Error('Disconnected'));
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } });
    useEditorStore.setState({ snapshot: snapshot(1, document), toast: undefined });
    const run = () => useEditorStore.getState().apply('Rename', [{ kind: 'document.rename', name: 'After' }], document.id, document.revision);
    await expect(run()).resolves.toBe(false); expect(applyTransaction).toHaveBeenCalledOnce();
    for (const status of ['committed', 'duplicate', 'conflict', 'busy', 'locked', 'cancelled'] as const) {
      useEditorStore.setState({ toast: undefined }); applyTransaction.mockResolvedValueOnce({ status, message: 'Confirmed ' + status });
      await expect(run()).resolves.toBe(status === 'committed' || status === 'duplicate');
      if (status === 'committed' || status === 'duplicate') expect(useEditorStore.getState().toast).toBeUndefined();
      else expect(useEditorStore.getState().toast?.message).toBe('Confirmed ' + status);
    }
    expect(applyTransaction).toHaveBeenCalledTimes(7); expect(new Set(applyTransaction.mock.calls.map(([transaction]) => transaction.clientOperationId)).size).toBe(7);
  });

  it.each(['apply', 'undo', 'redo'] as const)('reports an uncertain %s transport failure without replay', async (action) => {
    const document = createPixelDocument('sprite', 'Transport failure'); const before = snapshot(1, document);
    const call = vi.fn(async () => { throw new Error('IPC reply lost'); });
    const api = { applyTransaction: call, undo: call, redo: call };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout: vi.fn() } });
    useEditorStore.setState({ snapshot: before, toast: undefined });
    const result = action === 'apply' ? useEditorStore.getState().apply('Rename', [{ kind: 'document.rename', name: 'New name' }], document.id, document.revision) : useEditorStore.getState()[action]();
    await expect(result).resolves.toBe(action === 'apply' ? false : undefined);
    expect(call).toHaveBeenCalledOnce(); expect(useEditorStore.getState().snapshot).toBe(before);
    expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not be confirmed') });
  });

  it('rejects an older activation response and clears all document-scoped transient state in one patch', () => {
    const first = createIllustrationDocument('First illustration');
    const second = createPixelDocument('sprite', 'Second sprite');
    const current = transientState(snapshot(4, first));
    const accepted = reconcileWorkspaceSnapshot(current, snapshot(6, second));
    const next = { ...current, ...accepted };

    expect(next.snapshot?.activeDocumentId).toBe(second.id);
    expect(next).toMatchObject({ selectedTool: 'pencil', brushSize: 1, zoom: 1, selectedEntityIds: [] });
    expect(next.selectedEntityId).toBeUndefined();
    expect(next.canvasViewport).toBeUndefined();
    expect(next.canvasAnimation).toBeUndefined();
    expect(next.revealRequest).toBeUndefined();
    expect(reconcileWorkspaceSnapshot(next, snapshot(5, first))).toEqual({});
  });

  it('subscribes before bootstrap and keeps the newer canonical event when hydration resolves late', async () => {
    const first = createIllustrationDocument('Bootstrap snapshot');
    const second = createIllustrationDocument('Live event snapshot');
    let resolveBootstrap!: (value: EditorBootstrapSnapshot) => void;
    const bootstrap = new Promise<EditorBootstrapSnapshot>((resolve) => { resolveBootstrap = resolve; });
    let onEvent: ((event: WorkspaceEvent) => void) | undefined;
    const unsubscribe = vi.fn();
    const api = {
      bootstrap: vi.fn(() => bootstrap),
      onEvent: vi.fn((callback: (event: WorkspaceEvent) => void) => { onEvent = callback; return unsubscribe; }),
    } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api } });
    useEditorStore.setState({ ...transientState(snapshot(0, first)), loading: true });

    const initialization = useEditorStore.getState().initialize();
    expect(onEvent).toBeTypeOf('function');
    onEvent!({ type: 'workspace', snapshot: snapshot(2, second) });
    resolveBootstrap(bootstrapSnapshot(1, first));
    await initialization;

    expect(useEditorStore.getState().loading).toBe(false);
    expect(useEditorStore.getState().snapshot?.activeDocumentId).toBe(second.id);
    expect(useEditorStore.getState().snapshot?.workspaceRevision).toBe(2);
  });

  it('surfaces recovered-image repair as one bounded bootstrap warning', async () => {
    const document = createIllustrationDocument('Recovered document');
    const warning = 'Recovery omitted 2 invalid embedded image payloads across 1 recovered document; the recovered document state and asset metadata were preserved.';
    const recovered = { ...bootstrapSnapshot(1, document), recoveryWarnings: [warning] };
    const setTimeout = vi.fn();
    const api = {
      bootstrap: vi.fn(async () => recovered),
      onEvent: vi.fn(() => vi.fn()),
    } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout } });
    useEditorStore.setState({ snapshot: undefined, loading: true, toast: undefined });

    await useEditorStore.getState().initialize();

    expect(useEditorStore.getState().snapshot).toEqual(recovered);
    expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: warning });
    expect(setTimeout).toHaveBeenCalledOnce();
  });

  it('hydrates main-owned onion preferences before editing and never publishes renderer defaults during bootstrap', async () => {
    const first = createPixelDocument('sprite', 'Persistent onion preferences');
    const second = createPixelDocument('sprite', 'Other pixel document');
    const durable = { ...DEFAULT_ONION_SKIN_PREFERENCES, enabled: false, previousFrames: 4, nextFrames: 2, previousTint: '#123456' };
    let bootstrapCalls = 0;
    const setOnionSkinPreferences = vi.fn();
    const api = {
      bootstrap: vi.fn(async () => bootstrapSnapshot(++bootstrapCalls, first, durable)),
      onEvent: vi.fn(() => vi.fn()),
      setOnionSkinPreferences,
    } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api } });
    useEditorStore.setState({
      snapshot: undefined,
      loading: true,
      onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES },
    });

    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().loading).toBe(false);
    expect(useEditorStore.getState().onionSkinPreferences).toEqual(durable);
    expect(setOnionSkinPreferences).not.toHaveBeenCalled();

    useEditorStore.getState().setSnapshot(snapshot(2, second));
    expect(useEditorStore.getState().onionSkinPreferences).toEqual(durable);

    // A replacement renderer starts from compiled defaults and must hydrate the same main-owned value.
    useEditorStore.setState({ snapshot: undefined, loading: true, onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES } });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().onionSkinPreferences).toEqual(durable);
    expect(setOnionSkinPreferences).not.toHaveBeenCalled();
  });

  it('keeps a failed preference change usable in the editor, reports persistence failure, and allows a later save', async () => {
    const document = createPixelDocument('sprite', 'Onion save failure');
    const before = snapshot(3, document);
    const setTimeout = vi.fn();
    const applyTransaction = vi.fn();
    const setOnionSkinPreferences = vi.fn()
      .mockResolvedValueOnce({ saved: false, message: 'Onion skin changed in this editor, but AIDraw could not save it. The previous saved preference remains.' })
      .mockResolvedValueOnce({ saved: true, preferences: { ...DEFAULT_ONION_SKIN_PREFERENCES, nextFrames: 4 } });
    const api = { setOnionSkinPreferences, applyTransaction } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout } });
    useEditorStore.setState({
      snapshot: before,
      toast: undefined,
      onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES },
    });

    const failedIntent = { ...DEFAULT_ONION_SKIN_PREFERENCES, enabled: false, previousOpacity: 0.5 };
    useEditorStore.getState().setOnionSkinPreferences(failedIntent);
    await vi.waitFor(() => expect(setOnionSkinPreferences).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not save') }));
    expect(useEditorStore.getState().onionSkinPreferences).toEqual(failedIntent);
    expect(useEditorStore.getState().snapshot).toEqual(before);
    expect(applyTransaction).not.toHaveBeenCalled();

    const recoveredIntent = { ...DEFAULT_ONION_SKIN_PREFERENCES, nextFrames: 4 };
    useEditorStore.getState().setOnionSkinPreferences(recoveredIntent);
    await vi.waitFor(() => expect(setOnionSkinPreferences).toHaveBeenCalledTimes(2));
    expect(useEditorStore.getState().onionSkinPreferences).toEqual(recoveredIntent);
    expect(useEditorStore.getState().snapshot).toEqual(before);
    expect(applyTransaction).not.toHaveBeenCalled();
  });

  it('hydrates workspace layout before the canvas, keeps it across shell replacement, and retries failed persistence without touching artwork', async () => {
    const document = createPixelDocument('sprite', 'Persistent workspace layout');
    const durable: WorkspaceLayoutPreferences = { inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true, inspectorPanel: 'animation' };
    const recovered: WorkspaceLayoutPreferences = { inspectorCollapsed: false, inspectorExpandedWidth: 448, mapSetupExpanded: false, inspectorPanel: 'activity' };
    let bootstrapCalls = 0;
    const setTimeout = vi.fn();
    const applyTransaction = vi.fn();
    const setWorkspaceLayoutPreferences = vi.fn()
      .mockResolvedValueOnce({ saved: false, message: 'Workspace layout changed in this editor, but AIDraw could not save it. The previous saved layout remains.' })
      .mockResolvedValueOnce({ saved: true, preferences: recovered });
    const api = {
      bootstrap: vi.fn(async () => bootstrapSnapshot(
        ++bootstrapCalls,
        document,
        undefined,
        undefined,
        undefined,
        durable,
      )),
      onEvent: vi.fn(() => vi.fn()),
      setWorkspaceLayoutPreferences,
      applyTransaction,
    } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout } });
    useEditorStore.setState({
      snapshot: undefined,
      loading: true,
      workspaceLayoutPreferences: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES },
      toast: undefined,
    });

    await useEditorStore.getState().initialize();
    const canonicalSnapshot = structuredClone(useEditorStore.getState().snapshot);
    expect(useEditorStore.getState().loading).toBe(false);
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(durable);
    expect(useEditorStore.getState().rightPanel).toBe('animation');
    expect(setWorkspaceLayoutPreferences).not.toHaveBeenCalled();

    useEditorStore.getState().setWorkspaceLayoutPreferences(recovered);
    await vi.waitFor(() => expect(setWorkspaceLayoutPreferences).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not save') }));
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(recovered);
    expect(useEditorStore.getState().rightPanel).toBe('activity');
    expect(useEditorStore.getState().snapshot).toEqual(canonicalSnapshot);
    expect(applyTransaction).not.toHaveBeenCalled();

    useEditorStore.getState().setWorkspaceLayoutPreferences(recovered);
    await vi.waitFor(() => expect(setWorkspaceLayoutPreferences).toHaveBeenCalledTimes(2));
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(recovered);
    expect(useEditorStore.getState().snapshot).toEqual(canonicalSnapshot);
    expect(applyTransaction).not.toHaveBeenCalled();

    useEditorStore.setState({
      snapshot: undefined,
      loading: true,
      workspaceLayoutPreferences: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES },
    });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(durable);
    expect(useEditorStore.getState().rightPanel).toBe('animation');
    expect(setWorkspaceLayoutPreferences).toHaveBeenCalledTimes(2);
  });

  it('hydrates the complete shortcut map before the guide and tools, keeps it across shell replacement, and retries failed persistence without touching artwork', async () => {
    const document = createPixelDocument('sprite', 'Persistent shortcuts');
    const durableResult = assignShortcut(defaultShortcutPreferences(), 'tool:pixel:pencil', 'Q');
    const recoveredResult = assignShortcut(defaultShortcutPreferences(), 'toggle-inspector', 'Primary+B');
    if (!durableResult.accepted || !recoveredResult.accepted) throw new Error('Shortcut fixture failed.');
    const durable = durableResult.preferences;
    const recovered = recoveredResult.preferences;
    let bootstrapCalls = 0;
    const setTimeout = vi.fn();
    const applyTransaction = vi.fn();
    const setShortcutPreferences = vi.fn()
      .mockResolvedValueOnce({ saved: false, message: 'Keyboard shortcuts changed in this editor, but AIDraw could not save them. The previous saved mapping remains.' })
      .mockResolvedValueOnce({ saved: true, preferences: recovered });
    const api = {
      bootstrap: vi.fn(async () => bootstrapSnapshot(
        ++bootstrapCalls,
        document,
        undefined,
        undefined,
        undefined,
        undefined,
        durable,
      )),
      onEvent: vi.fn(() => vi.fn()),
      setShortcutPreferences,
      applyTransaction,
    } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout } });
    useEditorStore.setState({
      snapshot: undefined,
      loading: true,
      shortcutPreferences: defaultShortcutPreferences(),
      toast: undefined,
    });

    await useEditorStore.getState().initialize();
    const canonicalSnapshot = structuredClone(useEditorStore.getState().snapshot);
    expect(useEditorStore.getState().shortcutPreferences).toEqual(durable);
    expect(setShortcutPreferences).not.toHaveBeenCalled();

    useEditorStore.getState().setShortcutPreferences(recovered);
    await vi.waitFor(() => expect(setShortcutPreferences).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not save') }));
    expect(useEditorStore.getState().shortcutPreferences).toEqual(recovered);
    expect(useEditorStore.getState().snapshot).toEqual(canonicalSnapshot);
    expect(applyTransaction).not.toHaveBeenCalled();

    useEditorStore.getState().setShortcutPreferences(recovered);
    await vi.waitFor(() => expect(setShortcutPreferences).toHaveBeenCalledTimes(2));
    useEditorStore.setState({ snapshot: undefined, loading: true, shortcutPreferences: defaultShortcutPreferences() });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().shortcutPreferences).toEqual(durable);
    expect(setShortcutPreferences).toHaveBeenCalledTimes(2);
  });

  it('hydrates dither configuration and presets before editing, keeps palette context local, and retries after save failure', async () => {
    const document = createPixelDocument('sprite', 'Persistent dither preferences');
    const durable: OrderedDitherPreferences = {
      current: { matrixSize: 8, coverage: 0.375, phaseX: 7, phaseY: 2 },
      presets: [{ id: 'preset-a', name: 'Fine shade', matrixSize: 8, coverage: 0.375, phaseX: 7, phaseY: 2 }],
      activePresetId: 'preset-a',
    };
    const replacement: OrderedDitherPreferences = { ...durable, current: { ...durable.current, coverage: 0.5 }, activePresetId: null };
    let bootstrapCalls = 0;
    const setTimeout = vi.fn();
    const applyTransaction = vi.fn();
    const setOrderedDitherPreferences = vi.fn()
      .mockResolvedValueOnce({ saved: false, message: 'Ordered dither settings changed in this editor, but AIDraw could not save them. The previous saved preference remains.' })
      .mockResolvedValueOnce({ saved: true, preferences: replacement });
    const api = {
      bootstrap: vi.fn(async () => bootstrapSnapshot(++bootstrapCalls, document, { ...DEFAULT_ONION_SKIN_PREFERENCES }, { mode: 'none', bindings: [] }, durable)),
      onEvent: vi.fn(() => vi.fn()),
      setOrderedDitherPreferences,
      applyTransaction,
    } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout } });
    useEditorStore.setState({
      snapshot: undefined,
      loading: true,
      ditherMixIndex: 6,
      orderedDitherPreferences: { current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current }, presets: [], activePresetId: null },
      toast: undefined,
    });

    await useEditorStore.getState().initialize();
    const hydratedSnapshot = structuredClone(useEditorStore.getState().snapshot);
    expect(useEditorStore.getState().orderedDitherPreferences).toEqual(durable);
    expect(useEditorStore.getState().ditherMixIndex).toBe(6);
    expect(setOrderedDitherPreferences).not.toHaveBeenCalled();

    useEditorStore.getState().setOrderedDitherPreferences(replacement);
    await vi.waitFor(() => expect(setOrderedDitherPreferences).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not save') }));
    expect(useEditorStore.getState().orderedDitherPreferences).toEqual(replacement);
    expect(useEditorStore.getState().ditherMixIndex).toBe(6);
    expect(useEditorStore.getState().snapshot).toEqual(hydratedSnapshot);
    expect(applyTransaction).not.toHaveBeenCalled();

    useEditorStore.getState().setOrderedDitherPreferences(replacement);
    await vi.waitFor(() => expect(setOrderedDitherPreferences).toHaveBeenCalledTimes(2));
    useEditorStore.setState({ snapshot: undefined, loading: true, orderedDitherPreferences: { current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current }, presets: [], activePresetId: null } });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().orderedDitherPreferences).toEqual(durable);
    expect(useEditorStore.getState().ditherMixIndex).toBe(6);
  });

  it('hydrates exact symmetry bindings before canvas mount across shell replacement and keeps failed live intent retryable', async () => {
    const document = createPixelDocument('sprite', 'Persistent symmetry preferences');
    const durable: SpriteSymmetryPreferences = { mode: 'both', bindings: [{ documentId: document.id, spriteId: document.activeAssetId, width: 64, height: 64, horizontalAxis: 12.5, verticalAxis: 31.5 }] };
    const replacement: SpriteSymmetryPreferences = { ...durable, mode: 'horizontal', bindings: [{ ...durable.bindings[0], horizontalAxis: 20 }] };
    let bootstrapCalls = 0;
    const setTimeout = vi.fn();
    const setSpriteSymmetryPreferences = vi.fn()
      .mockResolvedValueOnce({ saved: false, message: 'Sprite symmetry changed in this editor, but AIDraw could not save it. The previous saved preference remains.' })
      .mockResolvedValueOnce({ saved: true, preferences: replacement });
    const api = {
      bootstrap: vi.fn(async () => bootstrapSnapshot(++bootstrapCalls, document, { ...DEFAULT_ONION_SKIN_PREFERENCES }, durable)),
      onEvent: vi.fn(() => vi.fn()),
      setSpriteSymmetryPreferences,
    } as unknown as AIDrawDesktopAPI;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout } });
    useEditorStore.setState({ snapshot: undefined, loading: true, symmetryPreferences: { mode: 'none', bindings: [] }, toast: undefined });

    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().symmetryPreferences).toEqual(durable);
    expect(setSpriteSymmetryPreferences).not.toHaveBeenCalled();

    useEditorStore.getState().setSpriteSymmetryPreferences(replacement);
    await vi.waitFor(() => expect(setSpriteSymmetryPreferences).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: expect.stringContaining('could not save') }));
    expect(useEditorStore.getState().symmetryPreferences).toEqual(replacement);

    useEditorStore.getState().setSpriteSymmetryPreferences(replacement);
    await vi.waitFor(() => expect(setSpriteSymmetryPreferences).toHaveBeenCalledTimes(2));
    useEditorStore.setState({ snapshot: undefined, loading: true, symmetryPreferences: { mode: 'none', bindings: [] } });
    await useEditorStore.getState().initialize();
    expect(useEditorStore.getState().symmetryPreferences).toEqual(durable);
  });

  it('cancels a late canvas gesture instead of routing old-document operations into the new active tab', async () => {
    const first = createIllustrationDocument('Gesture source');
    const second = createIllustrationDocument('Current tab');
    const applyTransaction = vi.fn();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction } } });
    useEditorStore.setState({ snapshot: snapshot(3, second) });

    await expect(useEditorStore.getState().apply('Late first-tab preview', [{ kind: 'document.rename', name: 'Wrong target' }], first.id)).resolves.toBe(false);
    expect(applyTransaction).not.toHaveBeenCalled();
  });

  it('normalizes a readable predecessor shape before every native replacement dispatch', async () => {
    const document = createIllustrationDocument('Predecessor shape edit');
    const layer = Object.values(document.layers).find((entry) => entry.type === 'vector');
    if (!layer || layer.type !== 'vector') throw new Error('Expected vector layer');
    const timestamp = nowIso();
    const predecessor = {
      id: 'predecessor-rectangle', revision: 4, name: 'Readable predecessor rectangle', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
      layerId: layer.id, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { ...IDENTITY_TRANSFORM },
      type: 'shape' as const, shape: 'rectangle' as const, width: 40, height: 30, sides: 6, innerRadius: 0.45,
      fill: { kind: 'solid' as const, color: '#8268dd' },
      stroke: { paint: { kind: 'none' as const }, width: 0, opacity: 1, lineCap: 'round' as const, lineJoin: 'round' as const, dash: [] },
    } as ShapeObject;
    document.objects[predecessor.id] = predecessor;
    layer.objectIds.push(predecessor.id);
    const applyTransaction = vi.fn(async (transaction: { operations: CanvasOperation[] }) => {
      expect(transaction.operations).toHaveLength(1);
      return { status: 'committed' as const, revision: document.revision + 1 };
    });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction } } });
    useEditorStore.setState({ snapshot: snapshot(8, document) });

    await expect(useEditorStore.getState().apply('Move predecessor rectangle', [{
      kind: 'illustration.object.replace', object: { ...predecessor, transform: { ...predecessor.transform, x: 12 } }, expectedRevision: predecessor.revision,
    }])).resolves.toBe(true);

    const sent = applyTransaction.mock.calls[0]?.[0];
    const operation = sent?.operations[0];
    expect(CanvasOperationSchema.safeParse(operation).success).toBe(true);
    if (operation?.kind !== 'illustration.object.replace') throw new Error('Expected normalized object replacement');
    expect(operation.object).toMatchObject({ id: predecessor.id, shape: 'rectangle', cornerRadius: 0, transform: { x: 12 } });
    expect(operation.object).not.toHaveProperty('sides');
    expect(operation.object).not.toHaveProperty('innerRadius');
  });

  it('forwards an exact planning revision as a canonical transaction precondition', async () => {
    const document = createPixelDocument('sprite', 'Guarded renderer transaction');
    const applyTransaction = vi.fn(async () => ({ status: 'committed' as const, revision: document.revision + 1 }));
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction } } });
    useEditorStore.setState({ snapshot: snapshot(7, document) });

    await expect(useEditorStore.getState().apply(
      'Paste standard PNG selection',
      [{ kind: 'document.rename', name: 'Guard carrier' }],
      document.id,
      document.revision,
    )).resolves.toBe(true);
    expect(applyTransaction).toHaveBeenCalledWith(expect.objectContaining({
      documentId: document.id,
      expectedDocumentRevision: document.revision,
      label: 'Paste standard PNG selection',
    }));
  });
});

const applyFeedbackModes = ['pixel', 'illustration'] as const;
const applyFailureReplies = ['reject', 'conflict', 'busy', 'locked', 'cancelled'] as const;
type ApplyFailureReply = typeof applyFailureReplies[number];
function applyFeedbackDeferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
function applyFeedbackFixture(mode: typeof applyFeedbackModes[number]) {
  const document = mode === 'pixel' ? createPixelDocument('project', 'Before') : createIllustrationDocument('Before');
  if (document.kind === 'pixel') { const map = createPixelTilemap('Other map'); document.assetIds.push(map.id); document.pixelAssets[map.id] = map; }
  const response = applyFeedbackDeferred<ApplyTransactionResponse>(), bridge = vi.fn<AIDrawDesktopAPI['applyTransaction']>(() => response.promise), timer = vi.fn(), stops: ReturnType<typeof vi.fn>[] = [];
  const subscribe = useEditorStore.subscribe.bind(useEditorStore);
  vi.spyOn(useEditorStore, 'subscribe').mockImplementation(listener => { const stop = vi.fn(subscribe(listener)); stops.push(stop); return stop; });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction: bridge }, setTimeout: timer } });
  const toast = { id: 'newer-toast', tone: 'success' as const, message: 'Current work confirmed' }; useEditorStore.setState({ snapshot: snapshot(1, document), toast });
  const pending = useEditorStore.getState().apply('Rename', [{ kind: 'document.rename', name: 'After' }], document.id, document.revision);
  const retire = (kind: 'other-document' | 'visit-return' | 'absent-document', returning: AIDrawDocument = document) => {
    let revision = useEditorStore.getState().snapshot!.workspaceRevision;
    if (kind === 'absent-document') useEditorStore.getState().setSnapshot({ ...snapshot(++revision, document), activeDocument: undefined, activeDocumentId: undefined });
    else { const other = mode === 'pixel' ? createIllustrationDocument('Other document') : createPixelDocument('sprite', 'Other document'); useEditorStore.getState().setSnapshot(snapshot(++revision, other)); if (kind === 'visit-return') useEditorStore.getState().setSnapshot(snapshot(++revision, returning)); }
    useEditorStore.setState({ toast });
  };
  const fail = (reply: ApplyFailureReply) => { if (reply === 'reject') response.reject(new Error('Lost apply reply')); else response.resolve({ status: reply, message: 'Original document refused' }); };
  const clean = () => { expect(stops.every(stop => stop.mock.calls.length === 1)).toBe(true); };
  return { document, response, bridge, timer, pending, toast, retire, fail, clean };
}
describe('store apply feedback ownership', () => {
  it.each(applyFeedbackModes.flatMap(mode => (['other-document', 'visit-return', 'absent-document'] as const).flatMap(retirement => applyFailureReplies.map(reply => ({ mode, retirement, reply })))) )('keeps retired $mode $reply feedback quiet after $retirement', async ({ mode, retirement, reply }) => {
    const f = applyFeedbackFixture(mode); f.retire(retirement); const before = structuredClone(useEditorStore.getState().snapshot); f.fail(reply); expect(await f.pending).toBe(false);
    expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toEqual(before); expect(f.bridge).toHaveBeenCalledOnce(); expect(f.bridge.mock.calls[0][0]).toMatchObject({ documentId: f.document.id, expectedDocumentRevision: f.document.revision, operations: [{ kind: 'document.rename', name: 'After' }] }); f.clean();
  });
  it.each(applyFeedbackModes.flatMap(mode => applyFailureReplies.map(reply => ({ mode, reply }))))('retains current $mode $reply feedback after same-document publication', async ({ mode, reply }) => {
    const f = applyFeedbackFixture(mode), current = structuredClone(f.document); current.revision++; current.name = 'Delivered current work'; if (current.kind === 'pixel') current.activeAssetId = current.assetIds[1]; useEditorStore.getState().setSnapshot(snapshot(2, current));
    f.fail(reply); expect(await f.pending).toBe(false); expect(useEditorStore.getState().toast).toMatchObject({ tone: reply === 'conflict' ? 'error' : 'warning', message: reply === 'reject' ? 'The edit could not be confirmed. Check the document before trying again.' : 'Original document refused' });
    expect(f.timer).toHaveBeenCalledOnce(); expect(useEditorStore.getState().snapshot?.activeDocument).toEqual(current); expect(f.bridge).toHaveBeenCalledOnce(); f.clean();
  });
  it.each(applyFeedbackModes.flatMap(mode => (['other-document', 'visit-return', 'absent-document'] as const).flatMap(retirement => (['committed', 'duplicate'] as const).map(status => ({ mode, retirement, status })))) )('retains retired $mode $status response after $retirement', async ({ mode, retirement, status }) => {
    const f = applyFeedbackFixture(mode); f.retire(retirement); const before = structuredClone(useEditorStore.getState().snapshot); f.response.resolve({ status, revision: f.document.revision + 1 }); expect(await f.pending).toBe(true);
    expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toEqual(before); expect(f.bridge).toHaveBeenCalledOnce(); f.clean();
  });
  it.each(applyFeedbackModes.flatMap(mode => (['other-document', 'visit-return'] as const).map(retirement => ({ mode, retirement }))))('retains the delivered $mode canonical commit after $retirement loses its reply', async ({ mode, retirement }) => {
    const f = applyFeedbackFixture(mode), applied = reduceTransaction(f.document, f.bridge.mock.calls[0][0]); useEditorStore.getState().setSnapshot(snapshot(2, applied.document)); f.retire(retirement, applied.document); const before = structuredClone(useEditorStore.getState().snapshot); f.fail('reject'); expect(await f.pending).toBe(false);
    expect(applied.document.name).toBe('After'); expect(applied.document.revision).toBe(f.document.revision + 1); expect(f.document.name).toBe('Before'); expect(useEditorStore.getState().snapshot).toEqual(before); expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); expect(f.bridge).toHaveBeenCalledOnce(); f.clean();
  });
  it.each(applyFeedbackModes)('permits a later owned %s request after a retired uncertain result', async (mode) => {
    const f = applyFeedbackFixture(mode); f.retire('visit-return'); f.fail('reject'); expect(await f.pending).toBe(false); expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.bridge).toHaveBeenCalledOnce();
    f.bridge.mockRejectedValueOnce(new Error('New owned reply lost')); expect(await useEditorStore.getState().apply('Explicit retry', [{ kind: 'document.rename', name: 'New intent' }], f.document.id, f.document.revision)).toBe(false);
    expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: 'The edit could not be confirmed. Check the document before trying again.' }); expect(f.timer).toHaveBeenCalledOnce(); expect(f.bridge).toHaveBeenCalledTimes(2); expect(f.bridge.mock.calls[0][0].clientOperationId).not.toBe(f.bridge.mock.calls[1][0].clientOperationId); f.clean();
  });
});

const historyActions = ['undo', 'redo'] as const;
const historyFailures = ['reject', 'conflict', 'cancelled', 'duplicate'] as const;
function historyFeedbackFixture(mode: typeof applyFeedbackModes[number], action: typeof historyActions[number], canonical = false) {
  let document: AIDrawDocument = mode === 'pixel' ? createPixelDocument('project', 'Before') : createIllustrationDocument('Before');
  if (document.kind === 'pixel') { const map = createPixelTilemap('Other map'); document.assetIds.push(map.id); document.pixelAssets[map.id] = map; }
  let published: AIDrawDocument | undefined;
  if (canonical) {
    const renamed = reduceTransaction(document, { id: 'rename', clientOperationId: 'rename-op', documentId: document.id, actor: HUMAN_ACTOR, label: 'Rename', createdAt: nowIso(), expectedDocumentRevision: document.revision, operations: [{ kind: 'document.rename', name: 'After' }] });
    const undone = reduceTransaction(renamed.document, renamed.inverse);
    if (action === 'undo') { document = renamed.document; published = undone.document; }
    else { document = undone.document; published = reduceTransaction(undone.document, undone.inverse).document; }
  }
  const response = applyFeedbackDeferred<ApplyTransactionResponse>(), bridge = vi.fn<AIDrawDesktopAPI['undo']>(() => response.promise), timer = vi.fn(), stops: ReturnType<typeof vi.fn>[] = [];
  const subscribe = useEditorStore.subscribe.bind(useEditorStore); vi.spyOn(useEditorStore, 'subscribe').mockImplementation(listener => { const stop = vi.fn(subscribe(listener)); stops.push(stop); return stop; });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { undo: bridge, redo: bridge }, setTimeout: timer } });
  const toast = { id: 'current-history-toast', tone: 'success' as const, message: 'Current work confirmed' }; useEditorStore.setState({ snapshot: snapshot(1, document), toast });
  const pending = useEditorStore.getState()[action]();
  const retire = (kind: 'other-document' | 'visit-return' | 'absent-document', returning: AIDrawDocument = document) => {
    let revision = useEditorStore.getState().snapshot!.workspaceRevision;
    if (kind === 'absent-document') useEditorStore.getState().setSnapshot({ ...snapshot(++revision, document), activeDocument: undefined, activeDocumentId: undefined });
    else { const other = mode === 'pixel' ? createIllustrationDocument('Other document') : createPixelDocument('sprite', 'Other document'); useEditorStore.getState().setSnapshot(snapshot(++revision, other)); if (kind === 'visit-return') useEditorStore.getState().setSnapshot(snapshot(++revision, returning)); }
    useEditorStore.setState({ toast });
  };
  const fail = (reply: typeof historyFailures[number]) => { if (reply === 'reject') response.reject(new Error('Lost history reply')); else response.resolve({ status: reply, message: 'Original history refused' }); };
  const clean = () => { expect(stops.every(stop => stop.mock.calls.length === 1)).toBe(true); };
  return { document, published, response, bridge, timer, toast, pending, retire, fail, clean, action };
}
describe('store history feedback ownership', () => {
  it.each(applyFeedbackModes.flatMap(mode => historyActions.flatMap(action => (['other-document', 'visit-return', 'absent-document'] as const).flatMap(retirement => historyFailures.map(reply => ({ mode, action, retirement, reply }))))))('keeps retired $mode $action $reply feedback quiet after $retirement', async ({ mode, action, retirement, reply }) => {
    const f = historyFeedbackFixture(mode, action); f.retire(retirement); const before = structuredClone(useEditorStore.getState().snapshot); f.fail(reply); await expect(f.pending).resolves.toBeUndefined();
    expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toEqual(before); expect(f.bridge).toHaveBeenCalledExactlyOnceWith(f.document.id); f.clean();
  });
  it.each(applyFeedbackModes.flatMap(mode => historyActions.flatMap(action => historyFailures.map(reply => ({ mode, action, reply })))))('retains current $mode $action $reply feedback after publication', async ({ mode, action, reply }) => {
    const f = historyFeedbackFixture(mode, action), current = structuredClone(f.document); current.revision++; if (current.kind === 'pixel') current.activeAssetId = current.assetIds[1]; useEditorStore.getState().setSnapshot(snapshot(2, current)); f.fail(reply); await expect(f.pending).resolves.toBeUndefined();
    expect(useEditorStore.getState().toast).toMatchObject({ tone: reply === 'reject' ? 'warning' : 'info', message: reply === 'reject' ? `${action === 'undo' ? 'Undo' : 'Redo'} could not be confirmed. Check the document before trying again.` : 'Original history refused' }); expect(f.timer).toHaveBeenCalledOnce(); expect(useEditorStore.getState().snapshot?.activeDocument).toEqual(current); expect(f.bridge).toHaveBeenCalledExactlyOnceWith(f.document.id); f.clean();
  });
  it.each(applyFeedbackModes.flatMap(mode => historyActions.flatMap(action => (['other-document', 'visit-return', 'absent-document'] as const).map(retirement => ({ mode, action, retirement })))))('retains confirmed $mode $action response after $retirement', async ({ mode, action, retirement }) => {
    const f = historyFeedbackFixture(mode, action); f.retire(retirement); const before = structuredClone(useEditorStore.getState().snapshot); f.response.resolve({ status: 'committed' }); await expect(f.pending).resolves.toBeUndefined();
    expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toEqual(before); expect(f.bridge).toHaveBeenCalledExactlyOnceWith(f.document.id); f.clean();
  });
  it.each(applyFeedbackModes.flatMap(mode => historyActions.flatMap(action => (['current', 'visit-return'] as const).map(scope => ({ mode, action, scope })))))('retains the delivered $mode $action snapshot with $scope lost-reply ownership', async ({ mode, action, scope }) => {
    const f = historyFeedbackFixture(mode, action, true); if (!f.published) throw new Error('Missing canonical history publication'); useEditorStore.getState().setSnapshot(snapshot(2, f.published)); if (scope === 'visit-return') f.retire('visit-return', f.published); const before = structuredClone(useEditorStore.getState().snapshot); f.fail('reject'); await expect(f.pending).resolves.toBeUndefined();
    expect(f.published.name).toBe(action === 'undo' ? 'Before' : 'After'); expect(f.published.revision).toBe(f.document.revision + 1); expect(useEditorStore.getState().snapshot).toEqual(before); expect(f.bridge).toHaveBeenCalledExactlyOnceWith(f.document.id);
    if (scope === 'current') { expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: `${action === 'undo' ? 'Undo' : 'Redo'} could not be confirmed. Check the document before trying again.` }); expect(f.timer).toHaveBeenCalledOnce(); }
    else { expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); } f.clean();
  });
  it.each(historyActions)('permits a later owned %s after a retired uncertain request', async (action) => {
    const f = historyFeedbackFixture('pixel', action); f.retire('visit-return'); f.fail('reject'); await expect(f.pending).resolves.toBeUndefined(); expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.bridge).toHaveBeenCalledOnce();
    f.bridge.mockRejectedValueOnce(new Error('New owned reply lost')); await expect(useEditorStore.getState()[action]()).resolves.toBeUndefined(); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: `${action === 'undo' ? 'Undo' : 'Redo'} could not be confirmed. Check the document before trying again.` }); expect(f.timer).toHaveBeenCalledOnce(); expect(f.bridge).toHaveBeenCalledTimes(2); expect(f.bridge.mock.calls).toEqual([[f.document.id], [f.document.id]]); f.clean();
  });
});

const preferenceFeedbackFamilies = [
  { name: 'onion', key: 'onionSkinPreferences', method: 'setOnionSkinPreferences', first: { ...DEFAULT_ONION_SKIN_PREFERENCES, previousFrames: 2 }, next: { ...DEFAULT_ONION_SKIN_PREFERENCES, nextFrames: 3 }, fallback: 'Onion skin changed in this editor, but AIDraw could not save it. The previous saved preference remains.' },
  { name: 'dither', key: 'orderedDitherPreferences', method: 'setOrderedDitherPreferences', first: { current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current, coverage: 0.25 }, presets: [], activePresetId: null }, next: { current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current, coverage: 0.75 }, presets: [], activePresetId: null }, fallback: 'Ordered dither settings changed in this editor, but AIDraw could not save them. The previous saved preference remains.' },
  { name: 'symmetry', key: 'symmetryPreferences', method: 'setSpriteSymmetryPreferences', first: { mode: 'horizontal', bindings: [] }, next: { mode: 'vertical', bindings: [] }, fallback: 'Sprite symmetry changed in this editor, but AIDraw could not save it. The previous saved preference remains.' },
  { name: 'layout', key: 'workspaceLayoutPreferences', method: 'setWorkspaceLayoutPreferences', first: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, inspectorPanel: 'animation', inspectorExpandedWidth: 400 }, next: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, inspectorPanel: 'activity', inspectorExpandedWidth: 456 }, fallback: 'Workspace layout changed in this editor, but AIDraw could not save it. The previous saved layout remains.' },
  { name: 'shortcuts', key: 'shortcutPreferences', method: 'setShortcutPreferences', first: defaultShortcutPreferences(), next: (() => { const result = assignShortcut(defaultShortcutPreferences(), 'toggle-inspector', 'Primary+B'); if (!result.accepted) throw new Error('Shortcut fixture rejected'); return result.preferences; })(), fallback: 'Keyboard shortcuts changed in this editor, but AIDraw could not save them. The previous saved mapping remains.' },
] as const;
type PreferenceFeedbackFamily = typeof preferenceFeedbackFamilies[number];
type PreferenceFeedbackReply = { saved: true; preferences: unknown } | { saved: false; message: string };
function preferenceFeedbackFixture(family: PreferenceFeedbackFamily) {
  const document = createPixelDocument('project', 'Preference artwork'), response = applyFeedbackDeferred<PreferenceFeedbackReply>(), responses = [response], timer = vi.fn(), applyTransaction = vi.fn();
  const bridge = vi.fn<(value: unknown) => Promise<PreferenceFeedbackReply>>((): Promise<PreferenceFeedbackReply> => { const current = bridge.mock.calls.length === 1 ? response : applyFeedbackDeferred<PreferenceFeedbackReply>(); if (current !== response) responses.push(current); return current.promise; });
  const otherBridge = vi.fn((value: unknown) => Promise.resolve({ saved: true, preferences: value }));
  const api = Object.fromEntries(preferenceFeedbackFamilies.map(entry => [entry.method, entry.method === family.method ? bridge : otherBridge]));
  Object.assign(api, { applyTransaction, bootstrap: vi.fn(async () => ({ ...bootstrapSnapshot(2, document), [family.key]: structuredClone(family.next) })), onEvent: vi.fn(() => vi.fn()) });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: api, setTimeout: timer } });
  const toast = { id: 'current-preference-toast', tone: 'success' as const, message: 'Newer current work confirmed' };
  useEditorStore.setState({ snapshot: snapshot(1, document), toast, onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES }, orderedDitherPreferences: { current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current }, presets: [], activePresetId: null }, symmetryPreferences: { mode: 'none', bindings: [] }, workspaceLayoutPreferences: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES }, shortcutPreferences: defaultShortcutPreferences(), rightPanel: 'layers' });
  const call = (value: unknown) => useEditorStore.getState()[family.method](value as never);
  call(family.first); const firstOwned = useEditorStore.getState()[family.key];
  const settle = async (index: number, reply: 'reject' | 'refused' | 'saved') => { const current = responses[index]; if (!current) throw new Error('Missing preference request'); if (reply === 'reject') current.reject(new Error('Preference reply lost')); else current.resolve(reply === 'refused' ? { saved: false, message: 'Original preference refused' } : { saved: true, preferences: bridge.mock.calls[index][0] }); await current.promise.catch(() => undefined); await Promise.resolve(); await Promise.resolve(); };
  const assertCalls = (values: unknown[]) => { expect(bridge.mock.calls).toEqual(values.map(value => [value])); expect(applyTransaction).not.toHaveBeenCalled(); };
  return { family, document, response, responses, timer, applyTransaction, bridge, otherBridge, api, toast, call, firstOwned, settle, assertCalls };
}
const preferenceFailures = ['reject', 'refused'] as const;
describe('store preference feedback ownership', () => {
  it.each(preferenceFeedbackFamilies.flatMap(family => preferenceFailures.flatMap(reply => (['different-value', 'same-value', 'value-return'] as const).map(retirement => ({ family, reply, retirement })))))('keeps retired $family.name $reply feedback quiet after $retirement', async ({ family, reply, retirement }) => {
    const f = preferenceFeedbackFixture(family), values: unknown[] = [family.first]; f.call(retirement === 'same-value' ? family.first : family.next); values.push(retirement === 'same-value' ? family.first : family.next);
    if (retirement === 'value-return') { f.call(family.first); values.push(family.first); }
    const current = useEditorStore.getState()[family.key]; expect(current).not.toBe(f.firstOwned); for (let index = 1; index < values.length; index++) await f.settle(index, 'saved');
    const before = structuredClone(useEditorStore.getState().snapshot); await f.settle(0, reply); expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); expect(useEditorStore.getState()[family.key]).toBe(current); expect(current).toEqual(values.at(-1)); expect(useEditorStore.getState().snapshot).toEqual(before); f.assertCalls(values);
    if (family.key === 'workspaceLayoutPreferences') expect(useEditorStore.getState().rightPanel).toBe((current as WorkspaceLayoutPreferences).inspectorPanel);
  });
  it.each(preferenceFeedbackFamilies.flatMap(family => preferenceFailures.map(reply => ({ family, reply }))))('keeps hydrated $family.name $reply feedback quiet without publishing defaults', async ({ family, reply }) => {
    const f = preferenceFeedbackFixture(family); await useEditorStore.getState().initialize(); const current = useEditorStore.getState()[family.key], before = structuredClone(useEditorStore.getState().snapshot); expect(current).not.toBe(f.firstOwned); expect(current).toEqual(family.next); await f.settle(0, reply);
    expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); expect(useEditorStore.getState()[family.key]).toBe(current); expect(useEditorStore.getState().snapshot).toEqual(before); expect(f.api.bootstrap).toHaveBeenCalledOnce(); expect(f.api.onEvent).toHaveBeenCalledOnce(); expect(f.otherBridge).not.toHaveBeenCalled(); f.assertCalls([family.first]);
  });
  it.each(preferenceFeedbackFamilies.flatMap(family => preferenceFailures.flatMap(reply => (['same-document', 'other-document', 'other-family'] as const).map(publication => ({ family, reply, publication })))))('retains current $family.name $reply warning across $publication', async ({ family, reply, publication }) => {
    const f = preferenceFeedbackFixture(family);
    if (publication === 'same-document') { const result = reduceTransaction(f.document, { id: 'preference-publication', clientOperationId: 'preference-publication-op', documentId: f.document.id, actor: HUMAN_ACTOR, label: 'Current artwork', createdAt: nowIso(), expectedDocumentRevision: f.document.revision, operations: [{ kind: 'document.rename', name: 'Current artwork' }] }); useEditorStore.getState().setSnapshot(snapshot(2, result.document)); }
    else if (publication === 'other-document') useEditorStore.getState().setSnapshot(snapshot(2, createIllustrationDocument('Other active artwork')));
    else { const other = family.name === 'onion' ? preferenceFeedbackFamilies[3] : preferenceFeedbackFamilies[0]; useEditorStore.getState()[other.method](other.next as never); await Promise.resolve(); }
    const before = structuredClone(useEditorStore.getState().snapshot); await f.settle(0, reply); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: reply === 'reject' ? family.fallback : 'Original preference refused' }); expect(f.timer).toHaveBeenCalledOnce(); expect(useEditorStore.getState()[family.key]).toBe(f.firstOwned); expect(useEditorStore.getState()[family.key]).toEqual(family.first); expect(useEditorStore.getState().snapshot).toEqual(before); f.assertCalls([family.first]); if (publication === 'other-family') expect(f.otherBridge).toHaveBeenCalledOnce();
  });
  it.each(preferenceFeedbackFamilies)('retains newer $name uncertainty when an older save succeeds', async family => {
    const f = preferenceFeedbackFixture(family); f.call(family.next); await f.settle(1, 'reject'); const warning = useEditorStore.getState().toast, current = useEditorStore.getState()[family.key], before = structuredClone(useEditorStore.getState().snapshot); expect(warning).toMatchObject({ tone: 'warning', message: family.fallback }); await f.settle(0, 'saved');
    expect(useEditorStore.getState().toast).toEqual(warning); expect(f.timer).toHaveBeenCalledOnce(); expect(useEditorStore.getState()[family.key]).toBe(current); expect(current).toEqual(family.next); expect(useEditorStore.getState().snapshot).toEqual(before); f.assertCalls([family.first, family.next]);
  });
  it.each(preferenceFeedbackFamilies)('permits a later explicit $name retry after retired uncertainty', async family => {
    const f = preferenceFeedbackFixture(family); f.call(family.next); await f.settle(1, 'saved'); await f.settle(0, 'reject'); expect(useEditorStore.getState().toast).toEqual(f.toast); expect(f.timer).not.toHaveBeenCalled(); f.assertCalls([family.first, family.next]);
    f.call(family.next); await f.settle(2, 'reject'); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: family.fallback }); expect(f.timer).toHaveBeenCalledOnce(); expect(useEditorStore.getState()[family.key]).toEqual(family.next); expect(useEditorStore.getState().snapshot?.activeDocument).toEqual(f.document); f.assertCalls([family.first, family.next, family.next]);
  });
});
