import { sameMapObjectSelection, type MapObjectSelection } from '../common/map-object-selection';
import { create } from 'zustand';
import type { Actor, CanvasOperation, Id } from '@aidraw/core';
import { CanvasOperationSchema, HUMAN_ACTOR, createId, generatedTransactionLabel, normalizeIllustrationObjectForReplacement, nowIso } from '@aidraw/core';
import type { ApplyTransactionResponse, NewDocumentOptions, WorkspaceSnapshot } from '../common/contracts';
import { DEFAULT_ONION_SKIN_PREFERENCES, parseOnionSkinPreferences, type OnionSkinPreferences } from '../common/onion-skin';
import { DEFAULT_ORDERED_DITHER_PREFERENCES, parseOrderedDitherPreferences, type OrderedDitherPreferences } from '../common/ordered-dither-preferences';
import { DEFAULT_SPRITE_SYMMETRY_PREFERENCES, parseSpriteSymmetryPreferences, type SpriteSymmetryPreferences } from '../common/sprite-symmetry';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, parseWorkspaceLayoutPreferences, preserveWorkspaceDisclosurePreferences, type WorkspaceLayoutPreferences } from '../common/workspace-layout';
import { defaultShortcutPreferences, parseShortcutPreferences, type ShortcutPreferences } from '../common/shortcut-preferences';
import type { ReplaySource } from './replay';

export type EditorTool =
  | 'select' | 'lasso' | 'hand' | 'zoom' | 'pen' | 'pencil' | 'brush' | 'eraser'
  | 'bezier' | 'node' | 'gradient' | 'crop' | 'line' | 'rectangle' | 'ellipse' | 'polygon' | 'star' | 'text' | 'eyedropper'
  | 'fill' | 'replace' | 'wand' | 'stamp' | 'dither' | 'lighten' | 'darken' | 'terrain' | 'tile-object';

type ToastTone = 'info' | 'success' | 'warning' | 'error';

interface EditorState {
  snapshot?: WorkspaceSnapshot;
  loading: boolean;
  initializationError?: string;
  selectedTool: EditorTool;
  primaryColor: string;
  secondaryColor: string;
  brushSize: number;
  brushPreset: string;
  opacity: number;
  zoom: number;
  canvasView?: { scale: number; minZoom: number; maxZoom: number; center(actualSize: boolean): void };
  pixelIndex: number;
  orderedDitherPreferences: OrderedDitherPreferences;
  ditherMixIndex: number;
  onionSkinPreferences: OnionSkinPreferences;
  symmetryPreferences: SpriteSymmetryPreferences;
  workspaceLayoutPreferences: WorkspaceLayoutPreferences;
  shortcutPreferences: ShortcutPreferences;
  rightPanel: WorkspaceLayoutPreferences['inspectorPanel'];
  selectedEntityId?: Id;
  selectedMapObjectOwner?: MapObjectSelection;
  selectedEntityIds: Id[];
  canvasViewport?: { x: number; y: number; width: number; height: number };
  canvasAnimation?: { activeAssetId?: Id; activeFrameId?: Id; activeTagId?: Id; illustrationTimeMs?: number; playing: boolean; onionSkin: boolean; direction: 'forward' | 'reverse' | 'ping-pong' };
  revealRequest?: { id: Id; documentId: Id; objectId: Id };
  reportPulse: number;
  playbacks: Record<Id, ReplaySource & { documentId: Id; actor: Actor; label: string; progress: number; operations: CanvasOperation[]; lane: number }>;
  toast?: { id: string; tone: ToastTone; message: string };
  initialize(): Promise<void>;
  setSnapshot(snapshot: WorkspaceSnapshot): void;
  setTool(tool: EditorTool): void;
  setColor(color: string): void;
  setSecondaryColor(color: string): void;
  setBrushSize(value: number): void;
  setBrushPreset(value: EditorState['brushPreset']): void;
  setOpacity(value: number): void;
  setZoom(value: number): void;
  setPixelIndex(value: number): void;
  setOrderedDitherPreferences(preferences: OrderedDitherPreferences): void;
  setDitherMixIndex(value: number): void;
  setOnionSkinPreferences(preferences: OnionSkinPreferences): void;
  setSpriteSymmetryPreferences(preferences: SpriteSymmetryPreferences): void;
  setWorkspaceLayoutPreferences(preferences: WorkspaceLayoutPreferences): void;
  setShortcutPreferences(preferences: ShortcutPreferences): void;
  setRightPanel(panel: EditorState['rightPanel']): void;
  setSelectedEntity(id?: Id): void;
  setSelectedMapObject(owner: MapObjectSelection): void;
  setSelectedEntities(ids: Id[]): void;
  toggleSelectedEntity(id: Id): void;
  setCanvasViewport(viewport?: EditorState['canvasViewport']): void;
  setCanvasAnimation(animation?: EditorState['canvasAnimation']): void;
  revealEntity(id: Id): void;
  notify(message: string, tone?: ToastTone): void;
  newDocument(options: NewDocumentOptions): Promise<void>;
  activate(documentId: Id): Promise<void>;
  apply(label: string, operations: CanvasOperation[], expectedDocumentId?: Id, expectedDocumentRevision?: number): Promise<boolean>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  save(saveAs?: boolean): Promise<void>;
  open(): Promise<void>;
}

let unsubscribe: (() => void) | undefined;
let initialization: Promise<void> | undefined;
let subscriptionGeneration = 0;

type WorkspaceReconcileState = Pick<EditorState,
  'snapshot' | 'selectedTool' | 'brushSize' | 'zoom' | 'selectedEntityId' | 'selectedEntityIds' | 'selectedMapObjectOwner' |
  'canvasViewport' | 'canvasAnimation' | 'revealRequest'
>;

export function reconcileWorkspaceSnapshot(state: WorkspaceReconcileState, snapshot: WorkspaceSnapshot): Partial<EditorState> {
  if (!Number.isSafeInteger(snapshot.workspaceRevision) || snapshot.workspaceRevision < 0) return {};
  if (snapshot.activeDocumentId !== snapshot.activeDocument?.id) return {};
  if (state.snapshot && snapshot.workspaceRevision < state.snapshot.workspaceRevision) return {};
  if (state.snapshot?.activeDocumentId === snapshot.activeDocumentId) {
    const owner = state.selectedMapObjectOwner, document = snapshot.activeDocument;
    if (owner && (document?.kind !== 'pixel' || document.id !== owner.documentId || document.activeAssetId !== owner.mapId || document.pixelAssets[owner.mapId]?.type !== 'tilemap')) {
      return { snapshot, selectedMapObjectOwner: undefined, selectedEntityId: undefined, selectedEntityIds: [] };
    }
    return { snapshot };
  }
  return {
    snapshot,
    selectedTool: snapshot.activeDocument?.kind === 'pixel' ? 'pencil' : 'select',
    brushSize: snapshot.activeDocument?.kind === 'pixel' ? 1 : state.brushSize,
    zoom: 1,
    selectedEntityId: undefined,
    selectedMapObjectOwner: undefined,
    selectedEntityIds: [],
    canvasViewport: undefined,
    canvasAnimation: undefined,
    revealRequest: undefined,
  };
}

export function safePlaybackOperations(value: unknown): CanvasOperation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((operation) => {
    const parsed = CanvasOperationSchema.safeParse(operation);
    return parsed.success ? [parsed.data] : [];
  });
}

function observeActiveDocumentVisit(documentId?: Id): { current(): boolean; stop(): void } {
  let owned = true;
  const current = () => owned && useEditorStore.getState().snapshot?.activeDocumentId === documentId;
  const stop = useEditorStore.subscribe(() => { if (!current()) owned = false; });
  return { current, stop };
}

export const useEditorStore = create<EditorState>((set, get) => ({
  loading: true,
  selectedTool: 'select',
  primaryColor: '#27213c',
  secondaryColor: '#fffdf7',
  brushSize: 12,
  brushPreset: 'hard-round',
  opacity: 1,
  zoom: 1,
  pixelIndex: 1,
  orderedDitherPreferences: {
    current: { ...DEFAULT_ORDERED_DITHER_PREFERENCES.current },
    presets: [],
    activePresetId: null,
  },
  ditherMixIndex: 0,
  onionSkinPreferences: { ...DEFAULT_ONION_SKIN_PREFERENCES },
  symmetryPreferences: { mode: DEFAULT_SPRITE_SYMMETRY_PREFERENCES.mode, bindings: [] },
  workspaceLayoutPreferences: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES },
  shortcutPreferences: defaultShortcutPreferences(),
  rightPanel: 'layers',
  playbacks: {},
  reportPulse: 0,
  selectedEntityIds: [],

  initialize: () => initialization ??= (async () => {
    set({ loading: true, initializationError: undefined });
    const generation = ++subscriptionGeneration;
    try {
      const previousUnsubscribe = unsubscribe;
      unsubscribe = undefined;
      previousUnsubscribe?.();
      unsubscribe = window.aidraw.onEvent((event) => {
        if (generation !== subscriptionGeneration) return;
        if (event.type === 'workspace') set((state) => reconcileWorkspaceSnapshot(state, event.snapshot));
        else if (event.type === 'playback') set((state) => {
          const playbacks = { ...state.playbacks };
          if (event.status === 'playing') {
            const previous = playbacks[event.transactionId];
            playbacks[event.transactionId] = {
              documentId: event.documentId,
              actor: event.actor,
              label: event.label,
              progress: Number.isFinite(event.progress) ? Math.max(0, Math.min(1, event.progress)) : 0,
              operations: safePlaybackOperations(event.operations),
              lane: event.lane,
              replay: event.replay ?? previous?.replay ?? false,
              sourceOperations: event.sourceOperations
                ? safePlaybackOperations(event.sourceOperations)
                : previous?.sourceOperations ?? [],
            };
          }
          else delete playbacks[event.transactionId];
          return { playbacks };
        });
        else if (event.type === 'interchange-report') set((state) => ({ reportPulse: state.reportPulse + 1 }));
      });
      const snapshot = await window.aidraw.bootstrap();
      if (!Number.isSafeInteger(snapshot.workspaceRevision) || snapshot.workspaceRevision < 0 || !snapshot.activeDocument || snapshot.activeDocumentId !== snapshot.activeDocument.id) {
        throw new Error('Workspace bootstrap did not return an active document.');
      }
      set((state) => ({
        ...reconcileWorkspaceSnapshot(state, snapshot),
        onionSkinPreferences: structuredClone(snapshot.onionSkinPreferences),
        orderedDitherPreferences: structuredClone(snapshot.orderedDitherPreferences),
        symmetryPreferences: structuredClone(snapshot.symmetryPreferences),
        workspaceLayoutPreferences: structuredClone(snapshot.workspaceLayoutPreferences),
        rightPanel: snapshot.workspaceLayoutPreferences.inspectorPanel,
        shortcutPreferences: structuredClone(snapshot.shortcutPreferences),
        loading: false,
      }));
      if (snapshot.recoveryWarnings?.length) get().notify(snapshot.recoveryWarnings.join(' '), 'warning');
    } catch {
      set({ loading: false, initializationError: 'AIDraw could not load the workspace. Try loading it again.' });
    }
  })().finally(() => { initialization = undefined; }),
  setSnapshot: (snapshot) => set((state) => reconcileWorkspaceSnapshot(state, snapshot)),
  setTool: (selectedTool) => set({ selectedTool }),
  setColor: (primaryColor) => set({ primaryColor }),
  setSecondaryColor: (secondaryColor) => set({ secondaryColor }),
  setBrushSize: (brushSize) => set({ brushSize: Math.max(1, Math.min(500, brushSize)) }),
  setBrushPreset: (brushPreset) => set({ brushPreset }),
  setOpacity: (opacity) => set({ opacity: Math.max(0.01, Math.min(1, opacity)) }),
  setZoom: (zoom) => set(({ canvasView }) => ({
    zoom: Math.max(canvasView?.minZoom ?? 0.05, Math.min(canvasView?.maxZoom ?? 64, zoom)),
  })),
  setPixelIndex: (pixelIndex) => set({ pixelIndex }),
  setOrderedDitherPreferences: (value) => {
    const orderedDitherPreferences = parseOrderedDitherPreferences(value);
    set({ orderedDitherPreferences });
    void window.aidraw.setOrderedDitherPreferences(orderedDitherPreferences)
      .then((result) => { if (get().orderedDitherPreferences === orderedDitherPreferences && !result.saved) get().notify(result.message, 'warning'); })
      .catch(() => { if (get().orderedDitherPreferences === orderedDitherPreferences) get().notify('Ordered dither settings changed in this editor, but AIDraw could not save them. The previous saved preference remains.', 'warning'); });
  },
  setDitherMixIndex: (ditherMixIndex) => set({ ditherMixIndex: Math.max(0, Math.min(255, Math.trunc(ditherMixIndex))) }),
  setOnionSkinPreferences: (value) => {
    const onionSkinPreferences = parseOnionSkinPreferences(value);
    set({ onionSkinPreferences });
    void window.aidraw.setOnionSkinPreferences(onionSkinPreferences)
      .then((result) => { if (get().onionSkinPreferences === onionSkinPreferences && !result.saved) get().notify(result.message, 'warning'); })
      .catch(() => { if (get().onionSkinPreferences === onionSkinPreferences) get().notify('Onion skin changed in this editor, but AIDraw could not save it. The previous saved preference remains.', 'warning'); });
  },
  setSpriteSymmetryPreferences: (value) => {
    const symmetryPreferences = parseSpriteSymmetryPreferences(value);
    set({ symmetryPreferences });
    void window.aidraw.setSpriteSymmetryPreferences(symmetryPreferences)
      .then((result) => { if (get().symmetryPreferences === symmetryPreferences && !result.saved) get().notify(result.message, 'warning'); })
      .catch(() => { if (get().symmetryPreferences === symmetryPreferences) get().notify('Sprite symmetry changed in this editor, but AIDraw could not save it. The previous saved preference remains.', 'warning'); });
  },
  setWorkspaceLayoutPreferences: (value) => {
    const workspaceLayoutPreferences = preserveWorkspaceDisclosurePreferences(parseWorkspaceLayoutPreferences(value), get().workspaceLayoutPreferences);
    set({ workspaceLayoutPreferences, rightPanel: workspaceLayoutPreferences.inspectorPanel });
    void window.aidraw.setWorkspaceLayoutPreferences(workspaceLayoutPreferences)
      .then((result) => { if (get().workspaceLayoutPreferences === workspaceLayoutPreferences && !result.saved) get().notify(result.message, 'warning'); })
      .catch(() => { if (get().workspaceLayoutPreferences === workspaceLayoutPreferences) get().notify('Workspace layout changed in this editor, but AIDraw could not save it. The previous saved layout remains.', 'warning'); });
  },
  setShortcutPreferences: (value) => {
    const shortcutPreferences = parseShortcutPreferences(value);
    set({ shortcutPreferences });
    void window.aidraw.setShortcutPreferences(shortcutPreferences)
      .then((result) => { if (get().shortcutPreferences === shortcutPreferences && !result.saved) get().notify(result.message, 'warning'); })
      .catch(() => { if (get().shortcutPreferences === shortcutPreferences) get().notify('Keyboard shortcuts changed in this editor, but AIDraw could not save them. The previous saved mapping remains.', 'warning'); });
  },
  setRightPanel: (inspectorPanel) => get().setWorkspaceLayoutPreferences({ ...get().workspaceLayoutPreferences, inspectorPanel }),
  setSelectedEntity: (selectedEntityId) => set({ selectedEntityId, selectedEntityIds: selectedEntityId ? [selectedEntityId] : [], selectedMapObjectOwner: undefined }),
  setSelectedMapObject: (owner) => set((state) => {
    const document = state.snapshot?.activeDocument;
    const map = document?.kind === 'pixel' && Object.hasOwn(document.pixelAssets, owner.mapId) ? document.pixelAssets[owner.mapId] : undefined;
    if (document?.kind !== 'pixel' || document.id !== owner.documentId || document.activeAssetId !== owner.mapId || map?.type !== 'tilemap' || !Object.hasOwn(map.layers, owner.layerId) || map.layers[owner.layerId].type !== 'object' || !owner.objectId) return {};
    if (sameMapObjectSelection(state.selectedMapObjectOwner, owner) && state.selectedEntityId === owner.objectId && state.selectedEntityIds.length === 1 && state.selectedEntityIds[0] === owner.objectId) return {};
    return { selectedMapObjectOwner: { ...owner }, selectedEntityId: owner.objectId, selectedEntityIds: [owner.objectId] };
  }),
  setSelectedEntities: (selectedEntityIds) => set({ selectedEntityIds, selectedEntityId: selectedEntityIds.at(-1), selectedMapObjectOwner: undefined }),
  toggleSelectedEntity: (id) => set((state) => { const selectedEntityIds = state.selectedEntityIds.includes(id) ? state.selectedEntityIds.filter((entry) => entry !== id) : [...state.selectedEntityIds, id]; return { selectedEntityIds, selectedEntityId: selectedEntityIds.at(-1), selectedMapObjectOwner: undefined }; }),
  setCanvasViewport: (canvasViewport) => set({ canvasViewport }),
  setCanvasAnimation: (canvasAnimation) => set({ canvasAnimation }),
  revealEntity: (objectId) => set((state) => {
    const documentId = state.snapshot?.activeDocumentId;
    if (!documentId) return state;
    return {
      selectedEntityId: objectId,
      selectedMapObjectOwner: undefined,
      selectedEntityIds: [objectId],
      selectedTool: 'select',
      revealRequest: { id: createId('reveal'), documentId, objectId },
    };
  }),
  notify: (message, tone = 'info') => {
    const id = createId('toast');
    set({ toast: { id, tone, message } });
    window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: undefined });
    }, 3200);
  },
  newDocument: async (options) => {
    const snapshot = await window.aidraw.newDocument(options);
    set((state) => reconcileWorkspaceSnapshot({ ...state, brushSize: snapshot.activeDocument?.kind === 'pixel' ? state.brushSize : 12 }, snapshot));
  },
  activate: async (documentId) => {
    try {
      const snapshot = await window.aidraw.activateDocument(documentId);
      set((state) => reconcileWorkspaceSnapshot(state, snapshot));
    } catch {
      get().notify('Document activation could not be confirmed. Check the active tab before trying again.', 'warning');
    }
  },
  apply: async (label, operations, expectedDocumentId, expectedDocumentRevision) => {
    const document = get().snapshot?.activeDocument;
    if (!document || operations.length === 0 || (expectedDocumentId && document.id !== expectedDocumentId)) return false;
    const normalizedOperations = operations.map((operation): CanvasOperation => operation.kind === 'illustration.object.replace'
      ? { ...operation, object: normalizeIllustrationObjectForReplacement(operation.object) }
      : operation);
    let response: ApplyTransactionResponse;
    let feedbackCurrent = true;
    const ownsFeedback = () => feedbackCurrent && get().snapshot?.activeDocument?.id === document.id;
    const stopObserving = useEditorStore.subscribe(() => { if (!ownsFeedback()) feedbackCurrent = false; });
    try {
      response = await window.aidraw.applyTransaction({
        id: createId('tx'),
        clientOperationId: createId('human-op'),
        documentId: document.id,
        ...(expectedDocumentRevision === undefined ? {} : { expectedDocumentRevision }),
        actor: HUMAN_ACTOR,
        label: generatedTransactionLabel(label),
        createdAt: nowIso(),
        operations: normalizedOperations,
        playback: { mode: 'instant', speed: 1 },
      });
    } catch {
      if (ownsFeedback()) get().notify('The edit could not be confirmed. Check the document before trying again.', 'warning');
      return false;
    } finally { stopObserving(); }
    if (response.status !== 'committed' && response.status !== 'duplicate') {
      if (ownsFeedback()) get().notify(response.message ?? 'The action could not be applied.', response.status === 'conflict' ? 'error' : 'warning');
      return false;
    }
    return true;
  },
  undo: async () => {
    const documentId = get().snapshot?.activeDocumentId;
    const feedback = observeActiveDocumentVisit(documentId);
    try {
      const response = await window.aidraw.undo(documentId);
      if (feedback.current() && response.status !== 'committed') get().notify(response.message ?? 'Nothing to undo.');
    } catch {
      if (feedback.current()) get().notify('Undo could not be confirmed. Check the document before trying again.', 'warning');
    } finally { feedback.stop(); }
  },
  redo: async () => {
    const documentId = get().snapshot?.activeDocumentId;
    const feedback = observeActiveDocumentVisit(documentId);
    try {
      const response = await window.aidraw.redo(documentId);
      if (feedback.current() && response.status !== 'committed') get().notify(response.message ?? 'Nothing to redo.');
    } catch {
      if (feedback.current()) get().notify('Redo could not be confirmed. Check the document before trying again.', 'warning');
    } finally { feedback.stop(); }
  },
  save: async (saveAs = false) => {
    const id = get().snapshot?.activeDocumentId;
    try {
      const result = saveAs ? await window.aidraw.saveDocumentAs(id) : await window.aidraw.saveDocument(id);
      if (result.saved) get().notify(`Saved ${result.filePath ?? 'document'}`, 'success');
    } catch {
      get().notify('Save completion could not be confirmed. Check the document and destination before saving again.', 'warning');
    }
  },
  open: async () => {
    try {
      const result = await window.aidraw.openDocuments();
      if (result.warnings.length) get().notify(result.warnings.join(' '), 'warning');
      else if (result.opened.length) get().notify(`Opened ${result.opened.length} document${result.opened.length === 1 ? '' : 's'}.`, 'success');
    } catch {
      get().notify('Opening documents could not be confirmed. Check the workspace before trying again.', 'warning');
    }
  },
}));
